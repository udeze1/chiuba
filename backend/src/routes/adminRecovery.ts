import { Router } from "express";
import { supabase } from "../lib/supabase";
import { hasPermission, logAdminAction } from "../lib/security";
import { notifyRecoveryEvent, retryFailedRecoveryNotifications } from "../lib/recoveryNotifications";

// Staff review of (1) account-recovery cases and (2) BVN/NIN conflicts. Mounted at /admin/review, so the admin guard (authMiddleware + requireAdmin + MFA + limiter, applied to every
// /admin path) covers it. Two NARROW permissions, held by no role by default (a super-admin wildcard role has them): review_account_recovery, review_identity_conflicts. They are
// referenced ONLY in this file, and nothing in this file touches a ledger, balance, transaction or any money function: a reviewer decides a case, nothing more.
// Decisions are made by the database functions (atomic, replay-safe, self-review and duplicate-review refused) and are written to audit_logs there and to admin_actions here.
// What a reviewer sees is limited to what is needed to open a verification: a case reference, kind, timing and a masked phone number. No identity numbers, hashes, documents or the
// OTHER holder of a contested identifier are ever returned.
const router = Router();

export const RECOVERY_PERMISSION = "review_account_recovery";
export const IDENTITY_PERMISSION = "review_identity_conflicts";
const maskPhone = (p: string | null | undefined) => (p ? `${p.slice(0, 4)}${"•".repeat(Math.max(0, p.length - 8))}${p.slice(-4)}` : "—");

/** What a reviewer must attest before an APPROVAL is accepted. (Rejection needs only a reason.) */
export const REQUIRED_APPROVAL_CHECKS: Record<"forgot_pin" | "lost_number" | "forgot_transaction_pin", string[]> = {
  forgot_pin: ["identity_details_match", "selfie_compared"],
  forgot_transaction_pin: ["identity_details_match", "selfie_compared"],
  lost_number: ["identity_details_match", "selfie_compared", "ownership_proof"],
};

const HTTP_FOR_OUTCOME: Record<string, number> = {
  approved: 200, approved_partial: 200, rejected: 200, resolved: 200,
  not_found: 404, not_pending: 409, already_resolved: 409, expired: 409,
  self_review_forbidden: 403, opener_cannot_review: 403, duplicate_review: 409,
  reason_required: 400, invalid_decision: 400, invalid_outcome: 400, reviewer_required: 400, not_held: 409, claimant_already_has_one: 409,
};

// ── account recovery ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
router.get("/recovery-cases", async (req, res) => {
  if (!hasPermission(req.adminRole, RECOVERY_PERMISSION)) { res.status(403).json({ error: `Missing permission: ${RECOVERY_PERMISSION}` }); return; }
  try {
    const status = typeof req.query.status === "string" && ["pending", "approved", "rejected", "completed", "expired"].includes(req.query.status) ? req.query.status : "pending";
    const { data, error } = await supabase.from("account_recovery_cases")
      .select("id, user_id, kind, status, opened_at, expires_at, device_established_in_session, required_approvals, approvals, approval_valid_until, completion_state, applied_at, replacement_phone, checks")
      .eq("status", status).order("opened_at", { ascending: true }).limit(100);
    if (error) throw error;
    const rows = (data ?? []) as { id: string; user_id: string; kind: string; status: string; opened_at: string; expires_at: string; device_established_in_session: boolean; required_approvals: number; approvals: unknown[]; approval_valid_until: string | null; completion_state: string | null; applied_at: string | null; replacement_phone: string | null; checks: Record<string, unknown> | null }[];
    const ids = [...new Set(rows.map(r => r.user_id))];
    const { data: users } = ids.length ? await supabase.from("users").select("id, phone_number").in("id", ids) : { data: [] };
    const phone = new Map(((users ?? []) as { id: string; phone_number: string }[]).map(u => [u.id, u.phone_number]));
    res.json({ success: true, cases: rows.map(r => ({
      id: r.id, kind: r.kind, status: r.status, openedAt: r.opened_at, expiresAt: r.expires_at, deviceEstablishedInSession: r.device_established_in_session,
      approvals: Array.isArray(r.approvals) ? r.approvals.length : 0, requiredApprovals: r.required_approvals, approvalValidUntil: r.approval_valid_until,
      customerRef: r.user_id.slice(0, 8), customerPhone: maskPhone(phone.get(r.user_id)),
      // for lost-number cases: has the final phone-number change actually been applied? (approval alone changes nothing)
      numberChangeApplied: r.completion_state === "applied", completionState: r.completion_state, appliedAt: r.applied_at, replacementPhone: maskPhone(r.replacement_phone), identityNumberMatches: r.checks?.identity_number_matches === true,
    })) });
  } catch (err) { console.error("[RECOVERY] list failed:", err instanceof Error ? err.message : err); res.status(500).json({ error: "Could not load recovery cases" }); }
});

router.post("/recovery-cases/:id/decision", async (req, res) => {
  if (!hasPermission(req.adminRole, RECOVERY_PERMISSION)) { res.status(403).json({ error: `Missing permission: ${RECOVERY_PERMISSION}` }); return; }
  const id = String(req.params.id);
  const { decision, reason, checks } = (req.body ?? {}) as { decision?: unknown; reason?: unknown; checks?: unknown };
  if (decision !== "approve" && decision !== "reject") { res.status(400).json({ error: "decision must be 'approve' or 'reject'", code: "invalid_decision" }); return; }
  if (typeof reason !== "string" || reason.trim().length < 10) { res.status(400).json({ error: "A reason of at least 10 characters is required", code: "reason_required" }); return; }
  const attested: Record<string, boolean> = {};
  if (checks && typeof checks === "object") for (const [k, v] of Object.entries(checks as Record<string, unknown>)) if (typeof v === "boolean" && /^[a-z_]{3,40}$/.test(k)) attested[k] = v;
  try {
    const { data: row } = await supabase.from("account_recovery_cases").select("id, kind, user_id").eq("id", id).maybeSingle();     // (user_id is used only to address the notification)
    const c = row as { id: string; kind: "forgot_pin" | "lost_number" | "forgot_transaction_pin"; user_id: string } | null;
    if (!c) { res.status(404).json({ error: "Case not found", code: "not_found" }); return; }
    if (decision === "approve") {
      const missing = REQUIRED_APPROVAL_CHECKS[c.kind].filter(k => attested[k] !== true);
      if (missing.length > 0) { res.status(400).json({ error: "Approval requires every verification check to be confirmed", code: "checks_required", missing }); return; }
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).rpc("decide_account_recovery_case", { p_case_id: id, p_reviewer: req.userId, p_decision: decision, p_reason: reason.trim(), p_checks: attested });
    if (error) throw new Error(error.message);
    const outcome = String((data as { outcome?: string })?.outcome);
    await logAdminAction({ actorId: req.userId, actionType: `account_recovery_${decision}`, targetEntityType: "account_recovery_case", targetEntityId: id, reason: reason.trim(), metadata: { outcome, kind: c.kind } })
      .catch(e => console.error("[RECOVERY] admin action log failed:", (e as Error).message));
    // Tell the people concerned (lost-number cases only; a forgot-PIN case has no new number to tell). Delivery is recorded and can never change the decision.
    if (c.kind === "lost_number" && (outcome === "approved" || outcome === "rejected")) {
      const { data: full } = await supabase.from("account_recovery_cases").select("replacement_phone").eq("id", id).maybeSingle();
      await notifyRecoveryEvent({ event: outcome, caseId: id, userId: c.user_id, replacementPhone: (full as { replacement_phone?: string | null } | null)?.replacement_phone ?? null })
        .catch(e => console.error("[RECOVERY] notify failed:", (e as Error).message));
    }
    res.status(HTTP_FOR_OUTCOME[outcome] ?? 409).json({ success: HTTP_FOR_OUTCOME[outcome] === 200, outcome });
  } catch (err) { console.error("[RECOVERY] decision failed:", err instanceof Error ? err.message : err); res.status(500).json({ error: "Could not record the decision" }); }
});

// Failed recovery messages are recorded; this retries them (at most 3 attempts each, enforced by the database) and lists what is still failing.
router.get("/recovery-notifications", async (req, res) => {
  if (!hasPermission(req.adminRole, RECOVERY_PERMISSION)) { res.status(403).json({ error: `Missing permission: ${RECOVERY_PERMISSION}` }); return; }
  const { data } = await supabase.from("recovery_notifications").select("id, case_id, event, audience, destination_masked, status, attempts, provider_mock, last_error, updated_at").in("status", ["failed", "pending", "skipped"]).order("updated_at", { ascending: false }).limit(100);
  res.json({ success: true, notifications: data ?? [] });
});
router.post("/recovery-notifications/retry", async (req, res) => {
  if (!hasPermission(req.adminRole, RECOVERY_PERMISSION)) { res.status(403).json({ error: `Missing permission: ${RECOVERY_PERMISSION}` }); return; }
  try { res.json({ success: true, attempted: await retryFailedRecoveryNotifications() }); } catch (err) { console.error("[RECOVERY] retry failed:", err instanceof Error ? err.message : err); res.status(500).json({ error: "Could not retry" }); }
});

// Staff open a lost-number case (from a verified support request); it needs TWO different approvers and the opener may not be one of them.
router.post("/recovery-cases", async (req, res) => {
  if (!hasPermission(req.adminRole, RECOVERY_PERMISSION)) { res.status(403).json({ error: `Missing permission: ${RECOVERY_PERMISSION}` }); return; }
  const { userId, note } = (req.body ?? {}) as { userId?: unknown; note?: unknown };
  if (typeof userId !== "string" || !/^[0-9a-f-]{36}$/i.test(userId)) { res.status(400).json({ error: "userId is required" }); return; }
  if (typeof note !== "string" || note.trim().length < 10) { res.status(400).json({ error: "A note referencing the support request is required" }); return; }
  if (userId === req.userId) { res.status(403).json({ error: "You cannot open a recovery case for your own account", code: "self_review_forbidden" }); return; }
  try {
    const { data: u } = await supabase.from("users").select("id").eq("id", userId).maybeSingle();
    if (!u) { res.status(404).json({ error: "Customer not found" }); return; }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).rpc("open_account_recovery_case", { p_user_id: userId, p_kind: "lost_number", p_session_id: null, p_device_id: null, p_established: false, p_admin: req.userId });
    if (error) throw new Error(error.message);
    await logAdminAction({ actorId: req.userId, actionType: "account_recovery_open_lost_number", targetEntityType: "user", targetEntityId: userId, reason: note.trim(), metadata: { outcome: (data as { outcome?: string })?.outcome } })
      .catch(e => console.error("[RECOVERY] admin action log failed:", (e as Error).message));
    res.status(201).json({ success: true, outcome: (data as { outcome?: string })?.outcome, caseId: (data as { case_id?: string })?.case_id });
  } catch (err) { console.error("[RECOVERY] open failed:", err instanceof Error ? err.message : err); res.status(500).json({ error: "Could not open the case" }); }
});

// ── BVN / NIN conflicts ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
router.get("/identity-conflicts", async (req, res) => {
  if (!hasPermission(req.adminRole, IDENTITY_PERMISSION)) { res.status(403).json({ error: `Missing permission: ${IDENTITY_PERMISSION}` }); return; }
  try {
    const { data, error } = await supabase.from("identity_conflict_cases").select("id, identifier_type, kind, opened_at, claimant_user_id").eq("status", "open").order("opened_at", { ascending: true }).limit(100);
    if (error) throw error;
    const rows = (data ?? []) as { id: string; identifier_type: string; kind: string; opened_at: string; claimant_user_id: string }[];
    const ids = [...new Set(rows.map(r => r.claimant_user_id))];
    const { data: users } = ids.length ? await supabase.from("users").select("id, phone_number").in("id", ids) : { data: [] };
    const phone = new Map(((users ?? []) as { id: string; phone_number: string }[]).map(u => [u.id, u.phone_number]));
    // deliberately NOT returned: the identifier, its hash, and anything about the other holder
    res.json({ success: true, cases: rows.map(r => ({ id: r.id, identifierType: r.identifier_type, kind: r.kind, openedAt: r.opened_at, customerRef: r.claimant_user_id.slice(0, 8), customerPhone: maskPhone(phone.get(r.claimant_user_id)) })) });
  } catch (err) { console.error("[IDENTITY] conflict list failed:", err instanceof Error ? err.message : err); res.status(500).json({ error: "Could not load identity cases" }); }
});

// The minimum evidence a reviewer needs to decide ONE case. Derived from real records; it returns facts about the CLAIMING account only (masked phone, ages, flags, counts). It never returns the
// identifier or its hash, and nothing about whoever else holds it (only that it is held with no owner, or owned, and how many other open cases share it).
export const MOCK_PROVIDER_NAME = "MOCK VERIFIED USER";                  // the literal name the development identity provider (lib/kyc/vfdProvider.ts, mock mode) returns for any 11 digits
router.get("/identity-conflicts/:id", async (req, res) => {
  if (!hasPermission(req.adminRole, IDENTITY_PERMISSION)) { res.status(403).json({ error: `Missing permission: ${IDENTITY_PERMISSION}` }); return; }
  try {
    const id = String(req.params.id);
    const { data: k } = await supabase.from("identity_conflict_cases").select("id, identifier_type, identifier_hash, claimant_user_id, kind, status, opened_at, outcome, resolved_at").eq("id", id).maybeSingle();
    const c = k as { id: string; identifier_type: "BVN" | "NIN"; identifier_hash: string; claimant_user_id: string; kind: string; status: string; opened_at: string; outcome: string | null; resolved_at: string | null } | null;
    if (!c) { res.status(404).json({ error: "Case not found" }); return; }
    const uid = c.claimant_user_id;
    const [{ data: prof }, { data: usr }, { data: iv }, { data: claim }, { data: sib }, { data: accts }, { data: txs }, { data: grp }, { data: dev }, { data: chk }] = await Promise.all([
      supabase.from("profiles").select("full_name, created_at, onboarding_completed, pin_set, kyc_tier, kyc_status, account_status").eq("user_id", uid).maybeSingle(),
      supabase.from("users").select("phone_number, last_login_at").eq("id", uid).maybeSingle(),
      supabase.from("identity_verification").select("bvn_verified, nin_verified, selfie_verified, provider").eq("user_id", uid).maybeSingle(),
      supabase.from("identity_claims").select("status").eq("identifier_type", c.identifier_type).eq("identifier_hash", c.identifier_hash).maybeSingle(),
      supabase.from("identity_conflict_cases").select("id").eq("identifier_type", c.identifier_type).eq("identifier_hash", c.identifier_hash).eq("status", "open").neq("id", c.id).limit(50),
      supabase.from("accounts").select("balance").eq("owner_id", uid).eq("owner_type", "user"),
      supabase.from("transactions").select("id").eq("initiated_by", uid).limit(1),
      supabase.from("group_members").select("id").eq("user_id", uid).limit(1),
      supabase.from("devices").select("id").eq("user_id", uid).limit(1),
      supabase.from(c.identifier_type === "BVN" ? "bvn_checks" : "nin_checks").select("provider, match_score, checked_at").eq("user_id", uid).order("checked_at", { ascending: false }).limit(1),
    ]);
    const p = prof as { full_name: string | null; created_at: string; onboarding_completed: boolean | null; pin_set: boolean | null; kyc_tier: number | null; kyc_status: string | null; account_status: string | null } | null;
    const bal = ((accts ?? []) as { balance: number }[]).reduce((a, r) => a + Number(r.balance ?? 0), 0);
    const check = ((chk ?? []) as { provider: string | null; match_score: number | null }[])[0];
    const mockName = (p?.full_name ?? "").trim().toUpperCase() === MOCK_PROVIDER_NAME;
    const hasFinancial = bal !== 0 || ((txs ?? []) as unknown[]).length > 0;
    const hasGroups = ((grp ?? []) as unknown[]).length > 0;
    res.json({ success: true, evidence: {
      caseId: c.id, identifierType: c.identifier_type, kind: c.kind, status: c.status, openedAt: c.opened_at, outcome: c.outcome, resolvedAt: c.resolved_at,
      identifierState: (claim as { status?: string } | null)?.status === "held_for_review" ? "held, no owner" : "owned by an account",
      otherOpenCasesForSameIdentifier: ((sib ?? []) as unknown[]).length,
      claimant: { customerRef: uid.slice(0, 8), customerPhone: maskPhone((usr as { phone_number?: string } | null)?.phone_number), accountCreatedAt: p?.created_at ?? null, accountStatus: p?.account_status ?? null, onboardingCompleted: p?.onboarding_completed ?? null, pinSet: p?.pin_set ?? null,
        kycTier: p?.kyc_tier ?? null, lastLoginAt: (usr as { last_login_at?: string | null } | null)?.last_login_at ?? null, verificationProvider: (iv as { provider?: string } | null)?.provider ?? null,
        verifiedNameIsMockProviderOutput: mockName, providerMatchScorePresent: check?.match_score != null, hasFinancialHistory: hasFinancial, hasGroupMembership: hasGroups, hasDevice: ((dev ?? []) as unknown[]).length > 0 },
      // A HINT for the reviewer, never a decision: the development identity provider returns the same fake name for any digits, so a shared identifier among such accounts is not evidence that they are one person.
      provenanceHint: mockName && check?.match_score == null ? "created through the mock identity provider (not a real identity check)" : "no indication of mock origin: treat as a genuine customer until shown otherwise",
      caution: hasFinancial || hasGroups ? "This account has financial or group history: never delete, merge or move anything; preserve it." : null,
    } });
  } catch (err) { console.error("[IDENTITY] evidence failed:", err instanceof Error ? err.message : err); res.status(500).json({ error: "Could not load the case" }); }
});

router.post("/identity-conflicts/:id/resolve", async (req, res) => {
  if (!hasPermission(req.adminRole, IDENTITY_PERMISSION)) { res.status(403).json({ error: `Missing permission: ${IDENTITY_PERMISSION}` }); return; }
  const id = String(req.params.id);
  const { outcome, reason } = (req.body ?? {}) as { outcome?: unknown; reason?: unknown };
  if (outcome !== "keep_existing" && outcome !== "assign_held_to_claimant") { res.status(400).json({ error: "outcome must be 'keep_existing' or 'assign_held_to_claimant'", code: "invalid_outcome" }); return; }
  if (typeof reason !== "string" || reason.trim().length < 10) { res.status(400).json({ error: "A reason of at least 10 characters is required", code: "reason_required" }); return; }
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).rpc("resolve_identity_conflict", { p_case_id: id, p_reviewer: req.userId, p_outcome: outcome, p_reason: reason.trim() });
    if (error) throw new Error(error.message);
    const result = String((data as { outcome?: string })?.outcome);
    await logAdminAction({ actorId: req.userId, actionType: "identity_conflict_resolve", targetEntityType: "identity_conflict_case", targetEntityId: id, reason: reason.trim(), metadata: { requested: outcome, outcome: result } })
      .catch(e => console.error("[IDENTITY] admin action log failed:", (e as Error).message));
    res.status(HTTP_FOR_OUTCOME[result] ?? 409).json({ success: HTTP_FOR_OUTCOME[result] === 200, outcome: result });
  } catch (err) { console.error("[IDENTITY] resolve failed:", err instanceof Error ? err.message : err); res.status(500).json({ error: "Could not record the decision" }); }
});

export default router;

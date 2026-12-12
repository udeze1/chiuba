import { supabase } from "./supabase";
import { getBoundDevice } from "./deviceBinding";

// ── The founder-approved account recovery policy (3 December 2026), enforced at the application boundary ─────────────────────────────────────────────────
// "No account-recovery case may be approved unless the reviewer can genuinely verify the customer's identity and independently confirm through a separate contact channel
// that the customer initiated the request." Also: the requesting phone is identified, the reviewer sees which phone receives access, competing requests block approval,
// and phone number, SMS code, being first, an assumed photo comparison or a newly added email never qualify.
//
// DATABASE LIMITS (no migration authorised): one open case per customer and kind; evidence and competing requests are kept in the case's `checks` JSON (which is not append-only);
// the database decision function itself does not enforce this policy, so it holds only for decisions and completions that go through this application.

/** Ways of verifying identity the founder has accepted. A physical meeting may support identity verification (D4); it is NOT a contact channel. */
export const APPROVED_IDENTITY_METHODS: string[] = ["in_person_original_id"];
/**
 * Separate contact channels the founder has accepted for confirming that the customer started the request. NONE is ACTIVE today: SMS, the phone number and push reach the phone in question, and generated
 * addresses are not customer contacts. A previously verified email channel IS built (lib/recoveryEmailChannel.ts, the staff route POST /admin/review/recovery-cases/:id/contact-code, the 7-day eligibility rule; founder 8 and 9 December 2026)
 * but it is switched OFF until counsel confirms it (counselConfirmedEmailChannel in lib/pinResetSafeguard.ts; a synthetic-test switch exists outside production only). While this list is empty NO recovery case can be approved or completed.
 * Activating a channel is a founder decision made on counsel's written answer.
 */

// The temporary review-only reset safeguard lives in its own import-free file so the start-up gate can read it.
import { pinResetSafeguard, APPROVED_CONTACT_CHANNELS } from "./pinResetSafeguard";
export { pinResetSafeguard, APPROVED_CONTACT_CHANNELS };

export type RecoveryKind = "forgot_pin" | "lost_number" | "forgot_transaction_pin";

/** What a reviewer must attest before an approval is considered. No photo comparison: no usable identity photograph is held. */
export const REQUIRED_APPROVAL_CHECKS: Record<RecoveryKind, string[]> = {
  forgot_pin: ["identity_details_match"],
  forgot_transaction_pin: ["identity_details_match"],
  lost_number: ["identity_details_match", "ownership_proof"],
};

/** Keys in `checks` written only by the server; a reviewer's request can never set them. */
export const RESERVED_CHECK_KEYS = ["policy_evidence", "competing_requests", "identity_number_matches", "contact_code", "bound_device_at_open", "claimant_phone"];

export type CompetingRequest = { device_id: string | null; at: string };
export type PolicyCase = { id: string; user_id: string; kind: RecoveryKind; status: string; device_id: string | null; opened_at: string | null; checks: Record<string, unknown> | null };
export const POLICY_CASE_COLUMNS = "id, user_id, kind, status, device_id, opened_at, checks";

export type PolicyEvidence = { identityMethod: string; identityNotes: string; contactChannel: string; contactNotes: string; contactedAt: string; receivingDeviceId: string };
export type PolicyBlock = { code: "device_unidentified" | "competing_request" | "no_approved_channel" | "identity_evidence_required" | "contact_confirmation_required" | "device_confirmation_required"; message: string };

export function recordedCompetitors(c: Pick<PolicyCase, "checks" | "device_id">): CompetingRequest[] {
  const list = (c.checks as { competing_requests?: unknown } | null)?.competing_requests;
  return Array.isArray(list) ? (list as CompetingRequest[]).filter(r => !c.device_id || r.device_id !== c.device_id) : [];
}

// D2 (batch of 9 December 2026). The competing phones and the phone bound at filing are kept in the case's `checks` JSON, and writing them is a read-modify-write on that JSON: two requests that overlap can
// overwrite each other's entry, and the database offers no atomic merge for it (that needs a new database function, which is NOT built: D2 stays OPEN). So every claimant is ALSO recorded as its own INSERT-ONLY
// audit row, and the approval block reads the UNION of both: a lost update in `checks` can no longer hide a competitor or the bound-phone record from the block, and a claimant whose row could not be written is
// refused (fail closed) by the routes. This is defence in depth, not a proof of cross-process atomicity.
export const CLAIMANT_AUDIT_ACTION = "recovery_claimant_recorded";
export type ClaimantRecord = { claimant: string; role: "first" | "competing"; bound_device_at_open?: string | null; device_type?: string | null; os_version?: string | null };
/** Insert one claimant row. false = it could NOT be written (the caller must refuse and not rely on the case's checks). Never throws. */
export async function recordClaimant(caseId: string, userId: string, rec: ClaimantRecord): Promise<boolean> {
  try {
    const { error } = await supabase.from("audit_logs").insert({ action: CLAIMANT_AUDIT_ACTION, user_id: userId, entity_id: caseId, entity_type: "account_recovery_case", metadata: rec, created_at: new Date().toISOString() });
    if (error) { console.error("[RECOVERY] claimant row not written:", error.message); return false; }
    return true;
  } catch (err) { console.error("[RECOVERY] claimant row not written:", err instanceof Error ? err.message : err); return false; }
}
/** Every claimant row of a case. Throws on a read error, so callers fail closed. */
export async function claimantRecordsFor(caseId: string): Promise<ClaimantRecord[]> {
  const { data, error } = await supabase.from("audit_logs").select("metadata").eq("action", CLAIMANT_AUDIT_ACTION).eq("entity_id", caseId);
  if (error) throw new Error(`claimant record lookup failed: ${error.message}`);
  return ((data ?? []) as { metadata: ClaimantRecord | null }[]).map(r => r.metadata).filter((m): m is ClaimantRecord => !!m && typeof m.claimant === "string" && (m.role === "first" || m.role === "competing"));
}

/** Why another phone is competing for this account. Throws on a lookup error, so callers fail closed. */
export async function competitionFor(c: PolicyCase, opts: { includeBoundDevice: boolean }): Promise<string[]> {
  const reasons: string[] = [];
  const claimants = await claimantRecordsFor(c.id);
  const auditCompetitors = claimants.filter(r => r.role === "competing" && r.claimant !== c.device_id);
  if (recordedCompetitors(c).length > 0 || auditCompetitors.length > 0) reasons.push("another phone has also asked to recover this account");
  const { data, error } = await supabase.from("account_recovery_cases").select("id, device_id").eq("user_id", c.user_id).in("status", ["pending", "approved"]);
  if (error) throw new Error(`recovery case lookup failed: ${error.message}`);
  if (((data ?? []) as { id: string; device_id: string | null }[]).some(o => o.id !== c.id && (!o.device_id || o.device_id !== c.device_id))) reasons.push("another open recovery request for this account names a different or unknown phone");
  // LOST NUMBER (8 December 2026): the requesting phone is by definition not the signed-in one, so that comparison would refuse every case. Instead, any use of the account's Login PIN after the request
  // means someone still has the old access: block, both at approval and at completion.
  // B2 (9 December 2026, switch off): a forgotten-PIN request FILED from a phone that is not bound names that claimant phone and, server-written, the phone that was bound when it was filed. Such a case is
  // treated like a lost-number one (the claimant is by definition not the signed-in phone, and any use of the account's PIN since the request means someone still has the old access), and the bound phone is
  // compared with the one recorded at filing, not with the claimant. A forgotten-PIN case that carries no such record keeps the original comparison.
  const boundAtOpen = (c.checks as { bound_device_at_open?: unknown } | null)?.bound_device_at_open ?? claimants.find(r => r.role === "first" && r.claimant === c.device_id)?.bound_device_at_open;
  const fromUnboundPhone = c.kind === "forgot_pin" && typeof boundAtOpen === "string";
  if (c.kind === "lost_number" || fromUnboundPhone) {
    const used = await supabase.from("auth_session_proofs").select("pin_verified_at").eq("user_id", c.user_id).gt("pin_verified_at", c.opened_at ?? "").limit(1);
    if (used.error) throw new Error(`sign-in proof lookup failed: ${used.error.message}`);
    if (used.data?.length) reasons.push("the account has been used with its PIN since this request was made");
    if (fromUnboundPhone && opts.includeBoundDevice) {
      const bound = await getBoundDevice(c.user_id);
      if (bound && bound.device_id !== boundAtOpen) reasons.push("the account's registered phone has changed since this request was made");
    }
  } else if (opts.includeBoundDevice && c.device_id) {
    const bound = await getBoundDevice(c.user_id);
    if (bound && bound.device_id !== c.device_id) reasons.push("the account is now signed in on a different phone from the one in this request");
  }
  return reasons;
}

const NOTE_MIN = 20, NOTE_MAX = 500;
/** A free-text note: long enough to say something, and never an identity or phone number. */
const usableNote = (v: unknown): v is string => typeof v === "string" && v.trim().length >= NOTE_MIN && v.trim().length <= NOTE_MAX && !/\d[\d\s-]{5,}\d/.test(v);

export function validateEvidence(c: PolicyCase, raw: unknown, now: number = Date.now()): { ok: true; evidence: PolicyEvidence } | { ok: false; block: PolicyBlock } {
  const e = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const no = (code: PolicyBlock["code"], message: string) => ({ ok: false as const, block: { code, message } });
  if (typeof e.identityMethod !== "string" || !APPROVED_IDENTITY_METHODS.includes(e.identityMethod) || !usableNote(e.identityNotes))
    return no("identity_evidence_required", "Record how identity was genuinely verified (an accepted method and a note of what was checked, without identity or phone numbers).");
  if (typeof e.contactChannel !== "string" || !APPROVED_CONTACT_CHANNELS.includes(e.contactChannel) || !usableNote(e.contactNotes))
    return no("contact_confirmation_required", "Record the independent confirmation received through an accepted separate contact channel.");
  const at = typeof e.contactedAt === "string" ? new Date(e.contactedAt).getTime() : NaN;
  const opened = c.opened_at ? new Date(c.opened_at).getTime() : NaN;
  if (!Number.isFinite(at) || at > now + 60_000 || !Number.isFinite(opened) || at < opened)
    return no("contact_confirmation_required", "The confirmation time must be after this request was made and not in the future.");
  if (typeof e.receivingDeviceId !== "string" || e.receivingDeviceId !== c.device_id)
    return no("device_confirmation_required", "Confirm the exact phone that will receive access.");
  return { ok: true, evidence: { identityMethod: e.identityMethod, identityNotes: (e.identityNotes as string).trim(), contactChannel: e.contactChannel, contactNotes: (e.contactNotes as string).trim(), contactedAt: new Date(at).toISOString(), receivingDeviceId: c.device_id! } };
}

/** Reasons no approval is possible whatever the reviewer records. Shown on the review screen and enforced on approval. */
export async function standingBlocks(c: PolicyCase): Promise<PolicyBlock[]> {
  const blocks: PolicyBlock[] = [];
  if (!c.device_id) blocks.push({ code: "device_unidentified", message: "This request does not identify the phone that made it, so it cannot be approved." });
  for (const r of await competitionFor(c, { includeBoundDevice: true })) blocks.push({ code: "competing_request", message: `Approval is blocked: ${r}.` });
  if (APPROVED_CONTACT_CHANNELS.length === 0) blocks.push({ code: "no_approved_channel", message: "No separate contact channel has been accepted yet, so independent confirmation cannot be recorded." });
  return blocks;
}

/** Checked again when an approval is about to be used: it must carry the policy evidence, and no other phone may be competing. */
export async function approvalStillUsable(caseId: string): Promise<"usable" | "verification_incomplete" | "error"> {
  try {
    const { data, error } = await supabase.from("account_recovery_cases").select(POLICY_CASE_COLUMNS).eq("id", caseId).maybeSingle();
    if (error) return "error";
    const c = data as PolicyCase | null;
    if (!c || c.status !== "approved") return "usable";                 // the database function decides every other state (not found, not approved, already completed)
    const stored = (c.checks as { policy_evidence?: unknown } | null)?.policy_evidence;
    if (!c.device_id || !validateEvidence(c, stored).ok) return "verification_incomplete";
    return (await competitionFor(c, { includeBoundDevice: false })).length > 0 ? "verification_incomplete" : "usable";
  } catch (err) { console.error("[RECOVERY] approval check failed:", err instanceof Error ? err.message : err); return "error"; }
}

/** Remember that a DIFFERENT phone asked for the same recovery while a case is open. Returns false if it could not be recorded. */
export async function recordCompetingRequest(caseId: string, deviceId: string | null): Promise<boolean> {
  const { data, error } = await supabase.from("account_recovery_cases").select(POLICY_CASE_COLUMNS).eq("id", caseId).maybeSingle();
  const c = data as PolicyCase | null;
  if (error || !c) return false;
  if (deviceId && c.device_id === deviceId) return true;                // the same phone asking again is not competition
  // D2: the competitor is first written as its OWN insert-only row (a read-modify-write on `checks` below can lose it); if that row cannot be written the request is refused, never silently merged.
  if (!(await recordClaimant(caseId, c.user_id, { claimant: deviceId ?? "unidentified", role: "competing" }))) return false;
  const list = ((c.checks as { competing_requests?: CompetingRequest[] } | null)?.competing_requests ?? []).slice(-19);
  if (list.some(r => r.device_id === deviceId)) return true;
  const next = { ...(c.checks ?? {}), competing_requests: [...list, { device_id: deviceId, at: new Date().toISOString() }] };
  const { data: written, error: writeError } = await supabase.from("account_recovery_cases").update({ checks: next }).eq("id", caseId).in("status", ["pending", "approved"]).select("id");
  return !writeError && !!written && (written as unknown[]).length === 1;
}

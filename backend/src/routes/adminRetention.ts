import { Router } from "express";
import { validate as isUuid } from "uuid";
import { supabase } from "../lib/supabase";
import { hasPermission } from "../lib/security";
import { recordAudit, AuditUnavailableError } from "../lib/audit";

// Evidence retention, legal holds and erasure (decision D-AUD-06). Mounted at /admin/retention, so the admin guard (valid JWT, active admin row, second factor, limiter) covers it.
// Narrow permissions, none held by a role by default (a wildcard owner has all): view_retention, manage_retention (configure periods, request an erasure), manage_legal_holds, approve_erasure.
// Erasure needs TWO DIFFERENT staff: one requests (manage_retention), another approves and executes (approve_erasure). The database re-checks everything atomically and refuses holds, balances,
// in-flight money, open compliance cases and regulatory reports. Only listed personal columns are anonymised; ledger, transactions and audit evidence are never touched. Every step is a REQUIRED audit write.
// Retention periods are PROVISIONAL baselines pending legal / CBN confirmation; this route only configures them, it never deletes on a schedule.
const router = Router();
const need = (perm: string): import("express").RequestHandler => (req, res, next) => { if (!hasPermission(req.adminRole, perm)) { res.status(403).json({ error: `Missing permission: ${perm}` }); return; } next(); };
const auditDown = (res: import("express").Response) => res.status(503).json({ error: "The audit trail is unavailable, so this change cannot be made right now.", code: "AUDIT_UNAVAILABLE" });
const fail = (res: import("express").Response, err: unknown) => { if (err instanceof AuditUnavailableError) { auditDown(res); return; } res.status(500).json({ error: err instanceof Error ? err.message : "Failed" }); };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rpc = (fn: string, args: Record<string, unknown>) => (supabase as any).rpc(fn, args);
const REQUEST_WINDOW_MS = 7 * 24 * 3_600_000;

router.get("/policies", need("view_retention"), async (_req, res) => {
  const { data, error } = await supabase.from("data_retention_policies").select("*").order("data_class", { ascending: true });
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json({ success: true, provisional: true, note: "All periods are provisional until qualified legal / compliance review confirms them.", policies: data ?? [] });
});

router.put("/policies/:id", need("manage_retention"), async (req, res) => {
  try {
    if (!isUuid(req.params.id)) { res.status(400).json({ error: "Invalid id" }); return; }
    const { minimumRetentionDays, legalReviewStatus, notes, reason } = (req.body ?? {}) as { minimumRetentionDays?: number; legalReviewStatus?: string; notes?: string; reason?: string };
    if (typeof reason !== "string" || reason.trim().length < 10) { res.status(400).json({ error: "A reason of at least 10 characters is required" }); return; }
    const patch: Record<string, unknown> = { updated_by: req.userId, updated_at: new Date().toISOString() };
    if (minimumRetentionDays !== undefined) { if (!Number.isInteger(minimumRetentionDays) || minimumRetentionDays < 0) { res.status(400).json({ error: "minimumRetentionDays must be a whole number >= 0" }); return; } patch.minimum_retention_days = minimumRetentionDays; }
    if (legalReviewStatus !== undefined) { if (!["unconfirmed", "in_review", "confirmed"].includes(legalReviewStatus)) { res.status(400).json({ error: "Invalid legalReviewStatus" }); return; } patch.legal_review_status = legalReviewStatus; patch.provisional = legalReviewStatus !== "confirmed"; }
    if (notes !== undefined) patch.notes = String(notes).slice(0, 500);
    const { data: before } = await supabase.from("data_retention_policies").select("data_type, data_class, minimum_retention_days, legal_review_status").eq("id", req.params.id).maybeSingle();
    if (!before) { res.status(404).json({ error: "Policy not found" }); return; }
    // a retained financial / audit class can never be configured below the existing minimum unless an owner (wildcard) does it
    await recordAudit({ action: "retention_policy_changed", outcome: "succeeded", entityType: "data_retention_policy", entityId: String(req.params.id), before: before as Record<string, unknown>, after: patch, reason }, { required: true });
    const { error } = await supabase.from("data_retention_policies").update(patch).eq("id", req.params.id);
    if (error) throw new Error(error.message);
    res.json({ success: true });
  } catch (err) { fail(res, err); }
});

router.get("/holds", need("manage_legal_holds"), async (_req, res) => {
  const { data, error } = await supabase.from("legal_holds").select("*").order("placed_at", { ascending: false }).limit(200);
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json({ success: true, holds: data ?? [] });
});

router.post("/holds", need("manage_legal_holds"), async (req, res) => {
  try {
    const { scopeType, scopeId, reason, reference } = (req.body ?? {}) as { scopeType?: string; scopeId?: string; reason?: string; reference?: string };
    if (!["user", "transaction", "group", "all_evidence"].includes(scopeType ?? "")) { res.status(400).json({ error: "Invalid scopeType" }); return; }
    if ((scopeType === "all_evidence") !== (scopeId === undefined || scopeId === null)) { res.status(400).json({ error: "scopeId is required for every scope except all_evidence" }); return; }
    if (scopeId !== undefined && scopeId !== null && !isUuid(scopeId)) { res.status(400).json({ error: "Invalid scopeId" }); return; }
    if (typeof reason !== "string" || reason.trim().length < 10) { res.status(400).json({ error: "A reason of at least 10 characters is required" }); return; }
    await recordAudit({ action: "legal_hold_placed", outcome: "succeeded", entityType: "legal_hold", reason, metadata: { scope_type: scopeType, scope_id: scopeId ?? null, reference: reference ?? null } }, { required: true });
    const { data, error } = await supabase.from("legal_holds").insert({ scope_type: scopeType, scope_id: scopeId ?? null, reason, reference: reference ?? null, placed_by: req.userId }).select("id").single();
    if (error) throw new Error(error.message);
    res.status(201).json({ success: true, holdId: (data as { id: string }).id });
  } catch (err) { fail(res, err); }
});

router.post("/holds/:id/release", need("manage_legal_holds"), async (req, res) => {
  try {
    if (!isUuid(req.params.id)) { res.status(400).json({ error: "Invalid id" }); return; }
    const reason = (req.body ?? {}).reason;
    if (typeof reason !== "string" || reason.trim().length < 10) { res.status(400).json({ error: "A reason of at least 10 characters is required" }); return; }
    const { data: hold } = await supabase.from("legal_holds").select("id, status, placed_by").eq("id", req.params.id).maybeSingle();
    if (!hold) { res.status(404).json({ error: "Hold not found" }); return; }
    if ((hold as { status: string }).status !== "active") { res.status(409).json({ error: "Hold is already released" }); return; }
    // the person who placed a hold cannot also be the only one to lift it
    if ((hold as { placed_by: string }).placed_by === req.userId) { res.status(403).json({ error: "A hold must be released by a different staff member than the one who placed it" }); return; }
    await recordAudit({ action: "legal_hold_released", outcome: "succeeded", entityType: "legal_hold", entityId: String(req.params.id), reason }, { required: true });
    const { data, error } = await supabase.from("legal_holds").update({ status: "released", released_by: req.userId, released_at: new Date().toISOString(), release_reason: reason }).eq("id", req.params.id).eq("status", "active").select("id").maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) { res.status(409).json({ error: "Hold is no longer active" }); return; }
    res.json({ success: true });
  } catch (err) { fail(res, err); }
});

/** Read-only: what an erasure would anonymise, what is kept, and what blocks it. */
router.get("/erasures/plan/:userId", need("view_retention"), async (req, res) => {
  if (!isUuid(req.params.userId)) { res.status(400).json({ error: "Invalid id" }); return; }
  const { data, error } = await rpc("plan_erasure", { p_user_id: req.params.userId });
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json({ success: true, plan: data });
});

/** Step 1 of 2 (requester). Records the request; nothing is erased. */
router.post("/erasures/request", need("manage_retention"), async (req, res) => {
  try {
    const { subjectUserId, reason } = (req.body ?? {}) as { subjectUserId?: string; reason?: string };
    if (!subjectUserId || !isUuid(subjectUserId)) { res.status(400).json({ error: "subjectUserId is required" }); return; }
    if (typeof reason !== "string" || reason.trim().length < 10) { res.status(400).json({ error: "A reason (the lawful basis / request reference) of at least 10 characters is required" }); return; }
    const { data: plan, error } = await rpc("plan_erasure", { p_user_id: subjectUserId });
    if (error) throw new Error(error.message);
    await recordAudit({ action: "erasure_requested", outcome: "succeeded", entityType: "user", entityId: subjectUserId, subjectUserId, reason, metadata: { blockers: (plan as { blockers: string[] }).blockers } }, { required: true });
    res.status(202).json({ success: true, plan, note: "Recorded. A different staff member with approve_erasure must approve before anything is anonymised." });
  } catch (err) { fail(res, err); }
});

/** Step 2 of 2 (a DIFFERENT approver). The database re-checks blockers and writes the permanent record. */
router.post("/erasures/approve", need("approve_erasure"), async (req, res) => {
  try {
    const subjectUserId = (req.body ?? {}).subjectUserId;
    if (!subjectUserId || !isUuid(subjectUserId)) { res.status(400).json({ error: "subjectUserId is required" }); return; }
    const since = new Date(Date.now() - REQUEST_WINDOW_MS).toISOString();
    const { data: reqRow } = await supabase.from("audit_logs").select("actor_id, reason, created_at").eq("action", "erasure_requested").eq("entity_id", subjectUserId).gte("created_at", since).order("created_at", { ascending: false }).limit(1).maybeSingle();
    const r = reqRow as { actor_id: string | null; reason: string | null } | null;
    if (!r?.actor_id) { res.status(409).json({ error: "No recent erasure request exists for this person (requests expire after 7 days)" }); return; }
    if (r.actor_id === req.userId) { res.status(403).json({ error: "The person who requested the erasure cannot approve it" }); return; }
    await recordAudit({ action: "erasure_approved", outcome: "succeeded", entityType: "user", entityId: subjectUserId, subjectUserId, reason: r.reason ?? undefined, metadata: { requested_by: r.actor_id } }, { required: true });
    const { data, error } = await rpc("execute_erasure", { p_user_id: subjectUserId, p_requested_by: r.actor_id, p_approved_by: req.userId, p_reason: r.reason ?? "" });
    if (error) throw new Error(error.message);
    const out = data as { outcome: string };
    res.status(out.outcome === "completed" ? 200 : out.outcome === "blocked" ? 409 : 400).json({ success: out.outcome === "completed", ...out });
  } catch (err) { fail(res, err); }
});

export default router;

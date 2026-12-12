import { Router } from "express";
import { newAuditKey, auditBestEffort } from "../lib/auditReliable";
import { validate as isUuid } from "uuid";
import { supabase } from "../lib/supabase";
import { hasPermission } from "../lib/security";
import { recordAudit, AuditUnavailableError } from "../lib/audit";
import { detectAuditDiscrepancies } from "../lib/auditOperations";

// Operations view of audit health and of payment attempts whose outcome is missing or unresolved. Mounted at /admin/audit-ops (the admin guard covers every /admin path). Three NARROW permissions, none held
// by any role by default (a super-admin wildcard role has them): view_audit_health (read the report and the findings), investigate_audit_discrepancies (claim and resolve a finding, run the check).
// Investigating a finding records WHAT the investigator established; it never moves money: nothing here touches a ledger, balance, transaction or money function. If the transaction really needs
// correcting, that is a separate, separately-permissioned action (reversals / reconciliation), and the finding then points at it.
// Every state change is recorded in the audit trail (REQUIRED: if it cannot be written the change is refused) with the staff member as actor and a before/after.
const router = Router();
export const AUDIT_HEALTH_PERMISSION = "view_audit_health";
export const AUDIT_INVESTIGATE_PERMISSION = "investigate_audit_discrepancies";
const RESOLUTIONS = ["outcome_confirmed_success", "outcome_confirmed_failed", "reversal_confirmed", "no_money_moved", "escalated_to_provider", "duplicate", "other"] as const;

const deny = (res: import("express").Response, perm: string) => res.status(403).json({ error: `Missing permission: ${perm}` });
const auditDown = (res: import("express").Response) => res.status(503).json({ error: "The audit trail is unavailable, so this change cannot be made right now.", code: "AUDIT_UNAVAILABLE" });

router.get("/health", async (req, res) => {
  if (!hasPermission(req.adminRole, AUDIT_HEALTH_PERMISSION) && !hasPermission(req.adminRole, AUDIT_INVESTIGATE_PERMISSION)) { deny(res, AUDIT_HEALTH_PERMISSION); return; }
  try {
    const hours = Math.min(168, Math.max(1, Number(req.query.hours) || 24));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).rpc("audit_health_report", { p_hours: hours });
    if (error) throw new Error(error.message);
    res.json({ success: true, report: data, how_to_read: HOW_TO_READ });
  } catch (err) {
    await recordAudit({ action: "trace_service_failed", outcome: "failed", entityType: "audit_health", reason: (err as Error).message.slice(0, 200) }).catch(() => false);
    res.status(500).json({ error: "Could not load the audit health report" });
  }
});

router.get("/discrepancies", async (req, res) => {
  if (!hasPermission(req.adminRole, AUDIT_HEALTH_PERMISSION) && !hasPermission(req.adminRole, AUDIT_INVESTIGATE_PERMISSION)) { deny(res, AUDIT_HEALTH_PERMISSION); return; }
  try {
    const status = typeof req.query.status === "string" && ["open", "investigating", "resolved"].includes(req.query.status) ? req.query.status : null;
    let q = supabase.from("audit_discrepancies").select("id, kind, source_audit_id, request_id, correlation_id, subject_user_id, transaction_id, transaction_status, attempted_at, first_detected_at, last_seen_at, detection_count, status, investigator_id, resolution, resolved_at").order("attempted_at", { ascending: true }).limit(200);
    q = status ? q.eq("status", status) : q.neq("status", "resolved");
    const { data, error } = await q; if (error) throw error;
    res.json({ success: true, discrepancies: data ?? [] });
  } catch (err) { res.status(500).json({ error: err instanceof Error ? err.message : "Could not load findings" }); }
});

router.post("/run-check", async (req, res) => {
  if (!hasPermission(req.adminRole, AUDIT_INVESTIGATE_PERMISSION)) { deny(res, AUDIT_INVESTIGATE_PERMISSION); return; }
  try { res.json({ success: true, result: await detectAuditDiscrepancies() }); } catch (err) { res.status(500).json({ error: err instanceof Error ? err.message : "Check failed" }); }
});

router.post("/discrepancies/:id/claim", async (req, res) => {
  if (!hasPermission(req.adminRole, AUDIT_INVESTIGATE_PERMISSION)) { deny(res, AUDIT_INVESTIGATE_PERMISSION); return; }
  try {
    const id = req.params.id; if (!isUuid(id)) { res.status(400).json({ error: "Invalid id" }); return; }
    const { data: before } = await supabase.from("audit_discrepancies").select("id, status, investigator_id, transaction_id").eq("id", id).maybeSingle();
    if (!before) { res.status(404).json({ error: "Finding not found" }); return; }
    const b = before as { status: string; investigator_id: string | null; transaction_id: string | null };
    if (b.status === "resolved") { res.status(409).json({ error: "Already resolved" }); return; }
    if (b.status === "investigating" && b.investigator_id && b.investigator_id !== req.userId) { res.status(409).json({ error: "Someone else is already investigating this" }); return; }
    await recordAudit({ action: "audit_discrepancy_claimed", outcome: "succeeded", entityType: "audit_discrepancy", entityId: id, transactionId: b.transaction_id, before: { status: b.status, investigator_id: b.investigator_id }, after: { status: "investigating", investigator_id: req.userId } }, { required: true });
    const { data, error } = await supabase.from("audit_discrepancies").update({ status: "investigating", investigator_id: req.userId }).eq("id", id).neq("status", "resolved").select("id, status").maybeSingle();
    if (error) throw error;
    if (!data) { res.status(409).json({ error: "Already resolved" }); return; }
    await auditBestEffort({ key: newAuditKey(),  actorId: req.userId, actionType: "claim_audit_discrepancy", targetEntityType: "audit_discrepancy", targetEntityId: id, beforeState: { status: b.status }, afterState: { status: "investigating" } });
    res.json({ success: true, status: "investigating" });
  } catch (err) { if (err instanceof AuditUnavailableError) { auditDown(res); return; } res.status(500).json({ error: err instanceof Error ? err.message : "Claim failed" }); }
});

router.post("/discrepancies/:id/resolve", async (req, res) => {
  if (!hasPermission(req.adminRole, AUDIT_INVESTIGATE_PERMISSION)) { deny(res, AUDIT_INVESTIGATE_PERMISSION); return; }
  try {
    const id = req.params.id; if (!isUuid(id)) { res.status(400).json({ error: "Invalid id" }); return; }
    const { resolution, note } = (req.body ?? {}) as { resolution?: string; note?: string };
    if (!resolution || !(RESOLUTIONS as readonly string[]).includes(resolution)) { res.status(400).json({ error: `resolution must be one of: ${RESOLUTIONS.join(", ")}` }); return; }
    if (typeof note !== "string" || note.trim().length < 10) { res.status(400).json({ error: "A note of at least 10 characters saying what was established is required" }); return; }
    const { data: before } = await supabase.from("audit_discrepancies").select("id, status, transaction_id, kind").eq("id", id).maybeSingle();
    if (!before) { res.status(404).json({ error: "Finding not found" }); return; }
    const b = before as { status: string; transaction_id: string | null; kind: string };
    if (b.status === "resolved") { res.status(409).json({ error: "Already resolved" }); return; }
    await recordAudit({ action: "audit_discrepancy_resolved", outcome: "succeeded", entityType: "audit_discrepancy", entityId: id, transactionId: b.transaction_id, reason: resolution, before: { status: b.status }, after: { status: "resolved", resolution }, metadata: { kind: b.kind, note_length: note.trim().length } }, { required: true });
    const { data, error } = await supabase.from("audit_discrepancies").update({ status: "resolved", resolution, resolution_note: note.trim().slice(0, 1000), resolved_by: req.userId, resolved_at: new Date().toISOString() }).eq("id", id).neq("status", "resolved").select("id").maybeSingle();
    if (error) throw error;
    if (!data) { res.status(409).json({ error: "Already resolved" }); return; }
    await auditBestEffort({ key: newAuditKey(),  actorId: req.userId, actionType: "resolve_audit_discrepancy", targetEntityType: "audit_discrepancy", targetEntityId: id, beforeState: { status: b.status }, afterState: { status: "resolved", resolution }, reason: note.trim().slice(0, 500) });
    res.json({ success: true, status: "resolved", resolution });
  } catch (err) { if (err instanceof AuditUnavailableError) { auditDown(res); return; } res.status(500).json({ error: err instanceof Error ? err.message : "Resolve failed" }); }
});

const HOW_TO_READ = {
  recorded_audit_write_failures: "A RECORDED failure: an audit write failed and a note was kept (evidence_capture_failures). Investigate the database / connectivity; required writes refuse the payment, best-effort ones were lost.",
  transactions_without_audit_record: "An UNRECORDED failure: money moved through a customer route but no audit record names it. Treat as an incident: find the route, the request and the cause.",
  open_attempts_without_outcome: "A MISSING outcome: the attempt was recorded, no outcome followed. It does NOT mean the payment failed; open the finding, read the linked transaction and establish what happened.",
  open_unknown_outcomes: "An UNCERTAIN financial outcome: the provider's answer was unknown or pending and the transaction is still unsettled. Check the provider status or wait for the settlement job; escalate to the provider if overdue.",
  in_flight_attempts: "Attempts younger than the grace period: normal, not a finding.",
  trace_service_failures: "The evidence trace or health report itself failed; check the database function and the audit table.",
};

export default router;

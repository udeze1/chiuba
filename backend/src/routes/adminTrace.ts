import { Router } from "express";
import { validate as isUuid } from "uuid";
import { supabase } from "../lib/supabase";
import { hasPermission } from "../lib/security";
import { recordAudit, AuditUnavailableError } from "../lib/audit";
import { correlationUuid } from "../lib/requestContext";

// Financial evidence for investigators: "what happened to this money, and who did what?" in one read-only call. Mounted at /admin/trace, so the admin guard (authMiddleware + requireAdmin + MFA +
// limiter, applied to every /admin path) covers it. One NARROW permission, held by no role by default (a super-admin wildcard role has it): view_financial_trace.
// Looking at evidence is itself an audited act: each read writes a REQUIRED audit record naming the staff member and what they opened; if that record cannot be written, nothing is returned.
// Nothing here writes to a ledger, balance, transaction or money function. The trace carries identifiers, statuses, amounts and masked context, never PINs, OTPs, tokens, keys or full BVN/NIN.
const router = Router();
export const TRACE_PERMISSION = "view_financial_trace";

router.get("/transaction/:ref", async (req, res) => {
  if (!hasPermission(req.adminRole, TRACE_PERMISSION)) { res.status(403).json({ error: `Missing permission: ${TRACE_PERMISSION}` }); return; }
  try {
    const ref = req.params.ref;
    let transactionId: string | null = isUuid(ref) ? ref : null;
    if (!transactionId) {
      const { data } = await supabase.from("transactions").select("id").eq("reference", ref).maybeSingle();
      transactionId = (data as { id?: string } | null)?.id ?? null;
    }
    if (!transactionId) { res.status(404).json({ error: "No transaction found for that id or reference" }); return; }
    // the read is audited FIRST and the answer is withheld if the audit record cannot be written
    await recordAudit({ action: "financial_trace_viewed", outcome: "succeeded", entityType: "transaction", entityId: transactionId, transactionId, metadata: { by: "reference_or_id" } }, { required: true });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).rpc("financial_trace", { p_transaction_id: transactionId });
    if (error) throw new Error(error.message);
    if (!data || (data as { found?: boolean }).found === false) { res.status(404).json({ error: "No transaction found for that id or reference" }); return; }
    res.json({ success: true, trace: data });
  } catch (err) {
    if (err instanceof AuditUnavailableError) { res.status(503).json({ error: "The evidence log is unavailable, so this record cannot be shown right now.", code: "AUDIT_UNAVAILABLE" }); return; }
    console.error("[TRACE] failed:", err instanceof Error ? err.message : err);
    await recordAudit({ action: "trace_service_failed", outcome: "failed", entityType: "transaction", reason: err instanceof Error ? err.message.slice(0, 200) : "unknown" }).catch(() => false);      // the failure of the evidence service is itself evidence (counted in the audit health report)
    res.status(500).json({ error: "Could not load the trace" });
  }
});

/** Everything one request caused (the requestId a customer, support or an error response quotes). */
router.get("/request/:requestId", async (req, res) => {
  if (!hasPermission(req.adminRole, TRACE_PERMISSION)) { res.status(403).json({ error: `Missing permission: ${TRACE_PERMISSION}` }); return; }
  try {
    const requestId = req.params.requestId.slice(0, 128);
    await recordAudit({ action: "request_trace_viewed", outcome: "succeeded", entityType: "http_request", metadata: { request_id: requestId } }, { required: true });
    const correlation = correlationUuid(requestId);
    const [audit, events] = await Promise.all([
      supabase.from("audit_logs").select("id, action, outcome, actor_type, actor_id, user_id, transaction_id, reason, source, metadata, created_at").eq("correlation_id", correlation).order("created_at", { ascending: true }).limit(200),
      supabase.from("events").select("id, event_type, status, transaction_id, source, created_at").eq("correlation_id", correlation).order("created_at", { ascending: true }).limit(200),
    ]);
    res.json({ success: true, requestId, correlationId: correlation, audit: audit.data ?? [], events: events.data ?? [] });
  } catch (err) {
    if (err instanceof AuditUnavailableError) { res.status(503).json({ error: "The evidence log is unavailable, so this record cannot be shown right now.", code: "AUDIT_UNAVAILABLE" }); return; }
    res.status(500).json({ error: "Could not load the trace" });
  }
});

export default router;

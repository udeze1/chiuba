import { Router } from "express";
import { validate as isUuid } from "uuid";
import { supabase } from "../lib/supabase";
import { hasPermission } from "../lib/security";
import { recordAudit, AuditUnavailableError } from "../lib/audit";
import { runPendingTransactionEscalation, loadPendingThresholds } from "../lib/pendingEscalation";
import { getOperatingFundsReport } from "../lib/operatingFunds";
import { getMirrorReport } from "../lib/mirrorControls";
import { buildDrilldown } from "../lib/opsDrilldown";
import { buildMoneyControlChecks } from "../lib/opsMoneyChecks";

// Money-integrity visibility for operators. Mounted at /admin/money-integrity, so the admin guard (valid JWT, active admin row, second factor, limiter) covers it. READ ONLY: both database functions
// only SELECT (proved by running them inside a READ ONLY transaction). Permission: view_money_integrity, or the existing view_financial_trace that auditors, finance, operations and compliance templates
// already hold; the owner wildcard has everything. Reading one transaction's lifecycle is an audited act like the financial trace (a REQUIRED audit record, nothing shown without it); the aggregate report
// is audited best-effort (it exposes counts and sample ids, not customer detail).
const router = Router();
export const MONEY_INTEGRITY_PERMISSION = "view_money_integrity";
const allowed = (role: Parameters<typeof hasPermission>[0]) => hasPermission(role, MONEY_INTEGRITY_PERMISSION) || hasPermission(role, "view_financial_trace");
const deny = (res: import("express").Response) => res.status(403).json({ error: `Missing permission: ${MONEY_INTEGRITY_PERMISSION}` });
const num = (v: unknown, d: number, min: number, max: number) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : d; };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rpc = (fn: string, args: Record<string, unknown>) => (supabase as any).rpc(fn, args);

/** The conservation / accounting / ageing invariants in one document (see migration 20261111100000). */
router.get("/report", async (req, res) => {
  if (!allowed(req.adminRole)) { deny(res); return; }
  try {
    const overdueMinutes = num(req.query.overdueMinutes, 60, 1, 60 * 24 * 14);
    const sample = num(req.query.sample, 10, 0, 50);
    const excludeTestFixtures = req.query.excludeTestFixtures === "true";
    const { data, error } = await rpc("money_integrity_report", { p_overdue_minutes: overdueMinutes, p_sample: sample, p_exclude_test_fixtures: excludeTestFixtures });
    if (error) throw new Error(error.message);
    await recordAudit({ action: "money_integrity_report_viewed", outcome: "succeeded", entityType: "money_integrity_report", metadata: { overdue_minutes: overdueMinutes, exclude_test_fixtures: excludeTestFixtures, verdict: (data as { verdict?: string })?.verdict } }).catch(() => false);
    res.json({ success: true, report: data });
  } catch (err) {
    console.error("[MONEY INTEGRITY] report failed:", err instanceof Error ? err.message : err);
    res.status(500).json({ error: "Could not build the money-integrity report" });
  }
});

/** How much of the data is system-marked test-origin, next to the legacy name-prefix data that is NOT marked (docs/evidence/money_movement_closure/test_origin_marker_design_2026-11-12.md). Read only; a database without the marker answers installed:false. */
router.get("/test-origin", async (req, res) => {
  if (!allowed(req.adminRole)) { deny(res); return; }
  try {
    const { data, error } = await rpc("test_origin_summary", {});
    if (error) {
      if (/PGRST202|42883|Could not find the function|does not exist/i.test(`${error.code ?? ""} ${error.message ?? ""}`)) { res.json({ success: true, installed: false, note: "The test-origin marker is not installed in this database." }); return; }
      throw new Error(error.message);
    }
    await recordAudit({ action: "test_origin_summary_viewed", outcome: "succeeded", entityType: "test_origin_summary" }).catch(() => false);
    res.json({ success: true, installed: true, summary: data });
  } catch (err) {
    console.error("[MONEY INTEGRITY] test-origin summary failed:", err instanceof Error ? err.message : err);
    res.status(500).json({ error: "Could not build the test-origin summary" });
  }
});

/** One transaction's whole lifecycle: the derived outcome with its anomalies, plus the full financial trace. By id or by reference. */
router.get("/transaction/:ref", async (req, res) => {
  if (!allowed(req.adminRole)) { deny(res); return; }
  try {
    const ref = String(req.params.ref);
    let transactionId: string | null = isUuid(ref) ? ref : null;
    if (!transactionId) {
      const { data } = await supabase.from("transactions").select("id").eq("reference", ref).maybeSingle();
      transactionId = (data as { id?: string } | null)?.id ?? null;
    }
    if (!transactionId) { res.status(404).json({ error: "No transaction found for that id or reference" }); return; }
    await recordAudit({ action: "money_lifecycle_viewed", outcome: "succeeded", entityType: "transaction", entityId: transactionId, transactionId }, { required: true });
    const [canonical, trace] = await Promise.all([rpc("canonical_transaction_outcome", { p_transaction_id: transactionId }), rpc("financial_trace", { p_transaction_id: transactionId })]);
    if (canonical.error) throw new Error(canonical.error.message);
    if (trace.error) throw new Error(trace.error.message);
    if (!canonical.data || (canonical.data as { found?: boolean }).found === false) { res.status(404).json({ error: "No transaction found for that id or reference" }); return; }
    res.json({ success: true, canonical: canonical.data, trace: trace.data });
  } catch (err) {
    if (err instanceof AuditUnavailableError) { res.status(503).json({ error: "The evidence log is unavailable, so this record cannot be shown right now.", code: "AUDIT_UNAVAILABLE" }); return; }
    console.error("[MONEY INTEGRITY] lifecycle failed:", err instanceof Error ? err.message : err);
    res.status(500).json({ error: "Could not load the transaction lifecycle" });
  }
});

/** D-MF-07: what is past its pending threshold right now (read-only; the same scan the scheduled job runs, without raising an alert event). */
router.get("/pending-thresholds", async (req, res) => {
  if (!allowed(req.adminRole)) { deny(res); return; }
  res.json({ success: true, provisional: true, thresholds: loadPendingThresholds(), note: "Alert thresholds only. Nothing is failed, refunded or retried because of them." });
});

/** D-MF-05: company operating funds, kept separate from customer money. */
router.get("/operating-funds", async (req, res) => {
  if (!allowed(req.adminRole)) { deny(res); return; }
  try { res.json({ success: true, report: await getOperatingFundsReport() }); } catch { res.status(500).json({ error: "Could not read operating funds" }); }
});

/** Founder drill-down, READ ONLY: the list of money-control checks with their status, and for one check the plain-language answers plus the underlying rows. Nothing here changes anything. */
router.get("/drilldown", async (req, res) => {
  if (!allowed(req.adminRole)) { deny(res); return; }
  try { const checks = await buildMoneyControlChecks(); res.json({ success: true, generatedAt: new Date().toISOString(), checks: checks.map(c => ({ key: c.key, label: c.label, status: c.status, summary: c.summary, asOf: c.asOf })) }); }
  catch { res.status(500).json({ error: "Could not build the money-control list" }); }
});
router.get("/drilldown/:key", async (req, res) => {
  if (!allowed(req.adminRole)) { deny(res); return; }
  try {
    const d = await buildDrilldown(String(req.params.key));
    if (!d) { res.status(404).json({ error: "Unknown money-control check" }); return; }
    await recordAudit({ action: "money_control_drilldown_viewed", outcome: "succeeded", entityType: "money_control", metadata: { key: d.key, status: d.status } }).catch(() => false);
    res.json({ success: true, drilldown: d });
  } catch (err) { console.error("[MONEY INTEGRITY] drilldown failed:", err instanceof Error ? err.message : err); res.status(500).json({ error: "Could not build this drill-down" }); }
});

/** D-MF-04: the bank mirror in plain words: what is missing from it, whether an opening balance has been verified, and that customer money is a separate record. */
router.get("/mirror", async (req, res) => {
  if (!allowed(req.adminRole)) { deny(res); return; }
  try { res.json({ success: true, report: await getMirrorReport() }); } catch { res.status(500).json({ error: "Could not read the bank mirror" }); }
});

/** D-MF-08: recorded provider callbacks (redacted payloads; never any secret). Read needs the money-integrity permission and is an audited act. */
router.get("/webhook-events", async (req, res) => {
  if (!allowed(req.adminRole)) { deny(res); return; }
  try {
    const limit = num(req.query.limit, 50, 1, 200);
    let q = supabase.from("provider_webhook_events").select("id, received_at, provider, provider_event_type, provider_reference, body_sha256, body_bytes, raw_payload, signature_verified, duplicate_of, retain_until").order("received_at", { ascending: false }).limit(limit);
    if (typeof req.query.reference === "string" && req.query.reference) q = q.eq("provider_reference", req.query.reference);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    const ok = await recordAudit({ action: "provider_webhook_evidence_viewed", outcome: "succeeded", entityType: "provider_webhook_events", metadata: { count: (data ?? []).length, reference: typeof req.query.reference === "string" ? req.query.reference : null } }).catch(() => false);
    if (ok === false) { res.status(503).json({ error: "The audit trail is unavailable, so this cannot be shown right now.", code: "AUDIT_UNAVAILABLE" }); return; }
    res.json({ success: true, events: data ?? [] });
  } catch (err) { console.error("[MONEY INTEGRITY] webhook evidence read failed:", err instanceof Error ? err.message : err); res.status(500).json({ error: "Could not read webhook evidence" }); }
});

export default router;

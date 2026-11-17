import { Router } from "express";
import { validate as isUuid } from "uuid";
import { supabase } from "../lib/supabase";
import { hasPermission } from "../lib/security";
import { recordAudit, AuditUnavailableError } from "../lib/audit";
import { ingestProviderStatement, reconcileProviderBatch, normalizeVfdAccountTransactions, PROVIDER_FINDING_KINDS, type NormalisedLine } from "../lib/providerStatements";

// Provider-to-internal reconciliation for operators. Mounted at /admin/provider-reconciliation (the admin guard covers it). Reading the queue needs view_money_integrity (or view_financial_trace);
// ingesting a statement and running a reconciliation need manage_finance_inputs (the finance template's permission) or manage_provider_reconciliation. Both writes are REQUIRED audit records: no statement
// is stored and no run starts if the audit trail cannot be written. Nothing here moves money or creates an adjustment: a finding is resolved only through the existing audited resolveMismatch path.
// Live evidence is refused while the provider is in mock mode (a mock deployment can only hold mock evidence).
const router = Router();
const canView = (r: Parameters<typeof hasPermission>[0]) => hasPermission(r, "view_money_integrity") || hasPermission(r, "view_financial_trace");
const canWrite = (r: Parameters<typeof hasPermission>[0]) => hasPermission(r, "manage_finance_inputs") || hasPermission(r, "manage_provider_reconciliation");
const down = (res: import("express").Response) => res.status(503).json({ error: "The audit trail is unavailable, so this change cannot be made right now.", code: "AUDIT_UNAVAILABLE" });

router.get("/unmatched", async (req, res) => {
  if (!canView(req.adminRole)) { res.status(403).json({ error: "Missing permission: view_money_integrity" }); return; }
  try {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const { data, error } = await supabase.from("reconciliation_mismatches").select("id, transaction_id, issue_type, severity, description, created_at").eq("resolved", false).in("issue_type", [...PROVIDER_FINDING_KINDS]).order("created_at", { ascending: true }).limit(limit);
    if (error) throw error;
    const now = Date.now();
    const items = (data ?? []).map(r => ({ ...r, ageDays: Math.floor((now - new Date(String((r as { created_at: string }).created_at)).getTime()) / 86_400_000) }));
    const byKind: Record<string, number> = {}; for (const i of items) byKind[(i as { issue_type: string }).issue_type] = (byKind[(i as { issue_type: string }).issue_type] ?? 0) + 1;
    res.json({ success: true, open: items.length, byKind, oldestAgeDays: items.length ? Math.max(...items.map(i => i.ageDays)) : 0, items });
  } catch (err) { res.status(500).json({ error: err instanceof Error ? err.message : "Failed" }); }
});

router.get("/statements", async (req, res) => {
  if (!canView(req.adminRole)) { res.status(403).json({ error: "Missing permission: view_money_integrity" }); return; }
  const { data, error } = await supabase.from("provider_statement_batches").select("id, provider, source, mode, account_ref, period_from, period_to, line_count, total_inflow, total_outflow, created_at").order("created_at", { ascending: false }).limit(100);
  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json({ success: true, statements: data ?? [] });
});

/** Ingest a statement: either provider-neutral `lines`, or `vfdRows` in VFD's documented account-transactions shape (mapped by the adapter; unreadable rows are REJECTED and reported). */
router.post("/statements", async (req, res) => {
  if (!canWrite(req.adminRole)) { res.status(403).json({ error: "Missing permission: manage_finance_inputs" }); return; }
  try {
    const b = (req.body ?? {}) as { provider?: string; source?: string; mode?: string; accountRef?: string; periodFrom?: string; periodTo?: string; lines?: NormalisedLine[]; vfdRows?: unknown[]; reconcile?: boolean };
    if (typeof b.provider !== "string" || !b.provider) { res.status(400).json({ error: "provider is required" }); return; }
    if (b.mode !== "mock" && b.mode !== "live") { res.status(400).json({ error: "mode must be mock or live" }); return; }
    if (!["vfd_account_transactions", "vfd_virtual_account_transactions", "manual_import", "test_fixture"].includes(String(b.source))) { res.status(400).json({ error: "invalid source" }); return; }
    if (!b.periodFrom || !b.periodTo || Number.isNaN(Date.parse(b.periodFrom)) || Number.isNaN(Date.parse(b.periodTo))) { res.status(400).json({ error: "periodFrom and periodTo must be valid dates" }); return; }
    let lines: NormalisedLine[] = []; let rejected: { index: number; reason: string }[] = [];
    if (Array.isArray(b.vfdRows)) ({ lines, rejected } = normalizeVfdAccountTransactions(b.vfdRows));
    else if (Array.isArray(b.lines)) lines = b.lines;
    else { res.status(400).json({ error: "send lines or vfdRows" }); return; }
    if (lines.length === 0) { res.status(422).json({ error: "no readable lines", rejected }); return; }
    await recordAudit({ action: "provider_statement_ingested", outcome: "succeeded", entityType: "provider_statement", metadata: { provider: b.provider, source: b.source, mode: b.mode, lines: lines.length, rejected: rejected.length, period_from: b.periodFrom, period_to: b.periodTo } }, { required: true });
    let result;
    try { result = await ingestProviderStatement({ provider: b.provider, source: b.source as "manual_import", mode: b.mode, accountRef: b.accountRef ?? null, periodFrom: b.periodFrom, periodTo: b.periodTo, lines, createdBy: req.userId ?? null }); }
    catch (e) { res.status(409).json({ error: e instanceof Error ? e.message : "Could not ingest" }); return; }
    const reconciliation = b.reconcile ? await reconcileProviderBatch(result.batchId) : undefined;
    res.status(result.alreadyIngested ? 200 : 201).json({ success: true, ...result, rejected, reconciliation });
  } catch (err) { if (err instanceof AuditUnavailableError) { down(res); return; } res.status(500).json({ error: err instanceof Error ? err.message : "Failed" }); }
});

router.post("/statements/:batchId/reconcile", async (req, res) => {
  if (!canWrite(req.adminRole)) { res.status(403).json({ error: "Missing permission: manage_finance_inputs" }); return; }
  try {
    const batchId = String(req.params.batchId); if (!isUuid(batchId)) { res.status(400).json({ error: "Invalid id" }); return; }
    await recordAudit({ action: "provider_reconciliation_run", outcome: "succeeded", entityType: "provider_statement", entityId: batchId }, { required: true });
    const r = await reconcileProviderBatch(batchId);
    if (r.outcome === "batch_not_found") { res.status(404).json({ error: "Statement not found" }); return; }
    res.json({ success: true, ...r });
  } catch (err) { if (err instanceof AuditUnavailableError) { down(res); return; } res.status(500).json({ error: err instanceof Error ? err.message : "Failed" }); }
});

export default router;

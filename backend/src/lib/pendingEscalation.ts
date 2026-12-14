import { supabase } from "./supabase";
import { ingestSystemEvent } from "./systemIntelligence";

// D-MF-07: MONITORING and ESCALATION of transactions that have stayed pending, nothing else.
//
// A threshold here only decides WHEN A PERSON IS TOLD. It never fails, refunds, reverses, retries or releases anything: what a stuck payment becomes is the provider's
// answer or a staff decision, never a timer. The job returns success=false while any transaction is past its threshold, which is exactly how the scheduler already pages
// the operations admins (scheduled_job_failure_alert), so no new alert path is introduced. A second, longer level (escalation) raises the severity of the recorded event.
//
// THE NUMBERS ARE PROVISIONAL (founder decision D-MF-07). They are defaults, overridable without a deploy of code by the PENDING_ALERT_THRESHOLDS_JSON environment variable, e.g.
//   {"withdrawal":{"alertMinutes":720}} . A type that is not listed has NO threshold (it is not silently given one).
//   transfers and withdrawals 24h  | bills (bill, airtime, data) 4h alert, 8h escalation | group payouts 30 min | deposits 2h.

export type PendingThreshold = { alertMinutes: number; escalateMinutes: number };

export const DEFAULT_PENDING_THRESHOLDS: Record<string, PendingThreshold> = {
  transfer:   { alertMinutes: 24 * 60, escalateMinutes: 48 * 60 },
  withdrawal: { alertMinutes: 24 * 60, escalateMinutes: 48 * 60 },
  bill:       { alertMinutes: 4 * 60,  escalateMinutes: 8 * 60 },
  airtime:    { alertMinutes: 4 * 60,  escalateMinutes: 8 * 60 },
  data:       { alertMinutes: 4 * 60,  escalateMinutes: 8 * 60 },
  payout:     { alertMinutes: 30,      escalateMinutes: 2 * 60 },
  deposit:    { alertMinutes: 2 * 60,  escalateMinutes: 6 * 60 },
};

/** Defaults overlaid with the (optional) environment override. A malformed override is ignored with a warning, never allowed to remove monitoring. */
export function loadPendingThresholds(env: string | undefined = process.env.PENDING_ALERT_THRESHOLDS_JSON): Record<string, PendingThreshold> {
  const out: Record<string, PendingThreshold> = { ...DEFAULT_PENDING_THRESHOLDS };
  if (!env) return out;
  try {
    const parsed = JSON.parse(env) as Record<string, Partial<PendingThreshold>>;
    for (const [type, v] of Object.entries(parsed)) {
      const alert = Number(v?.alertMinutes);
      if (!Number.isFinite(alert) || alert < 1) { console.warn(`[PENDING_ESCALATION] ignoring a non-positive threshold for ${type}`); continue; }
      const esc = Number(v?.escalateMinutes);
      out[type] = { alertMinutes: alert, escalateMinutes: Number.isFinite(esc) && esc > alert ? esc : alert * 2 };
    }
  } catch { console.warn("[PENDING_ESCALATION] PENDING_ALERT_THRESHOLDS_JSON is not valid JSON; the defaults are in force"); }
  return out;
}

export type PendingTypeReport = { transactionType: string; alertMinutes: number; escalateMinutes: number; overdue: number; escalated: number; oldestMinutes: number; withLedgerEntries: number; sample: string[] };
export type PendingEscalationResult = { success: boolean; errors: string[]; overdue: number; escalated: number; byType: PendingTypeReport[] };

/** Read-only scan, then one system event per type that has overdue transactions. Moves nothing and changes no transaction. */
export async function runPendingTransactionEscalation(opts: { now?: Date; thresholds?: Record<string, PendingThreshold>; sample?: number; record?: boolean } = {}): Promise<PendingEscalationResult> {
  const now = opts.now ?? new Date();
  const thresholds = opts.thresholds ?? loadPendingThresholds();
  const sampleSize = opts.sample ?? 5;
  const result: PendingEscalationResult = { success: true, errors: [], overdue: 0, escalated: 0, byType: [] };

  for (const [type, t] of Object.entries(thresholds)) {
    const alertCutoff = new Date(now.getTime() - t.alertMinutes * 60_000).toISOString();
    const { data, error } = await supabase.from("transactions").select("id, created_at, metadata").eq("transaction_type", type).in("status", ["pending", "processing"]).lt("created_at", alertCutoff).order("created_at", { ascending: true }).limit(1000);
    if (error) { result.errors.push(`${type}: could not read pending transactions: ${error.message}`); continue; }
    const rows = (data ?? []) as Array<{ id: string; created_at: string; metadata: Record<string, unknown> | null }>;
    if (rows.length === 0) continue;
    const ageMin = (r: { created_at: string }) => Math.floor((now.getTime() - new Date(r.created_at).getTime()) / 60_000);
    const escalated = rows.filter(r => ageMin(r) >= t.escalateMinutes).length;
    const { data: led } = await supabase.from("ledger_entries").select("transaction_id").in("transaction_id", rows.map(r => r.id).slice(0, 200));
    const withLedger = new Set((led ?? []).map(l => (l as { transaction_id: string }).transaction_id)).size;
    const report: PendingTypeReport = { transactionType: type, alertMinutes: t.alertMinutes, escalateMinutes: t.escalateMinutes, overdue: rows.length, escalated, oldestMinutes: ageMin(rows[0]), withLedgerEntries: withLedger, sample: rows.slice(0, sampleSize).map(r => r.id) };
    result.byType.push(report); result.overdue += rows.length; result.escalated += escalated;
    // Severity by how long it has waited, and higher again when money has already moved on at least one of them (a debited-but-unsettled payment is the costly case).
    const severity = escalated > 0 ? (withLedger > 0 ? "critical" : "high") : (withLedger > 0 ? "high" : "medium");
    if (opts.record !== false) try {
      await ingestSystemEvent({ event_type: "pending_transaction_overdue", source_layer: 19, source_table: "transactions", entity_type: "transaction_type", entity_id: undefined, severity, metadata: { ...report, note: "monitoring only: nothing was failed, refunded, reversed or retried" } });
    } catch (e) { result.errors.push(`${type}: could not record the alert: ${(e as Error).message}`); }
  }
  // Failing the job is what pages the operations admins (the scheduler's existing path). It says WHICH types, never anything about what to do with the money.
  if (result.overdue > 0) {
    result.errors.unshift(...result.byType.map(r => `${r.overdue} pending ${r.transactionType} transaction(s) past ${r.alertMinutes} min${r.escalated ? ` (${r.escalated} past ${r.escalateMinutes} min)` : ""}, oldest ${r.oldestMinutes} min${r.withLedgerEntries ? `, ${r.withLedgerEntries} already have ledger entries` : ""}`));
  }
  result.success = result.errors.length === 0;
  return result;
}

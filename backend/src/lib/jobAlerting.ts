// When should a failed scheduled job page the on-call admins?
//
// Not every job: a failed marketing-reminder job can wait for the dashboard. A
// failed money job cannot. And never repeatedly: a job that runs every minute
// and keeps failing must page once per window, not once per minute.

export const ESSENTIAL_JOBS: ReadonlySet<string> = new Set([
  "ledger_invariants", "treasury_snapshot", "recon_ledger", "recon_transactions", "recon_groups", "recon_provider", "recon_controls",
  "reconciliation_coverage_watchdog", "group_automatic_payouts",
  "stranded_transaction_recovery", "outward_payment_resolution", "scheduled_payments", "settlement_batch_processing",
  "event_processing", "group_missed_contribution_detection",
  "evidence_divergence_check", "evidence_divergence_watchdog", "decision_snapshot_gap_check", "decision_snapshot_gap_watchdog", "group_money_outcome_reconciliation",
  "bookkeeping_failure_watch", "bookkeeping_failure_escalation",
  "financial_integrity_monitor", "financial_integrity_monitor_watchdog",
  "treasury_event_recovery",
  "str_draft_reconciliation", "str_draft_reconciliation_watchdog",   // W46: inert (skipped) unless STR_RECONCILIATION_ENABLED; when on, a failure or a missed run pages
  // Stage 3 Batch 3: unreplayed audit-fallback rows are administrator actions not yet in the audit trail; a failing replay must page.
  "audit_fallback_replay",
]);

export const JOB_ALERT_WINDOW_MS = 6 * 60 * 60 * 1000;

// Returns true (and records the time) when this failure should page.
export function shouldAlertJobFailure(jobName: string, now: number, lastAlertAt: Map<string, number>): boolean {
  if (!ESSENTIAL_JOBS.has(jobName)) return false;
  const last = lastAlertAt.get(jobName);
  if (last !== undefined && now - last < JOB_ALERT_WINDOW_MS) return false;
  lastAlertAt.set(jobName, now);
  return true;
}

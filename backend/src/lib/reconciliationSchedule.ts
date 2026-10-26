import type { RunType } from "./reconciliation";

// The nightly reconciliation, split into bounded groups of checks. One 10-minute job could not hold a sweep that measured
// 21 minutes on average and 36 at worst, and a job that merely times out leaves the work running in the background. Each
// group now has its own time budget; the run stops itself at the budget and records a failure (reconciliation.ts
// checkDeadline), so an overrun is a visible failure and never a quiet success.
//
// Only one reconciliation run may be active at a time (a database index enforces it), so the groups run one after
// another, each starting after the previous group's job timeout has passed.
//
// MEASURED runtimes, development project, 2026-10 (reconciliation_runs, completed individual runs, with its test-data noise;
// seconds, maximum seen). The budgets are about 2.5 times the measured total of each group. Production data is expected to
// be smaller, but these numbers must be re-measured on a staging copy before launch (docs/RECONCILIATION_TRIAGE_AND_OPERATIONS.md).
export const MEASURED_MAX_SECONDS: Record<string, number | null> = {
  ledger_balance: 552, hash_chain_integrity: 76,
  transaction_state: 289, unbalanced_transaction: 624,
  group_pool: 55, emergency_fund_debt: 51,
  provider_settlement: 421, external_partner_balance: 9, mfb_mirror: 2,
  suspense_age: null, reserve_reconciliation: null,      // new: not yet measured, small queries
};

export type ReconciliationGroupDef = {
  name: string;
  cron: string;              // Africa/Lagos
  startMinuteOfDay: number;  // the same moment as cron, for the overlap check
  types: RunType[];
  budgetMs: number;          // the run stops itself here
  timeoutMs: number;         // the scheduler's own backstop, a little longer than the budget
};

const min = (m: number) => m * 60 * 1000;

export const RECONCILIATION_GROUPS: ReconciliationGroupDef[] = [
  { name: "recon_ledger",       cron: "0 2 * * *",  startMinuteOfDay: 2 * 60,       types: ["ledger_balance", "hash_chain_integrity"],                                 budgetMs: min(25), timeoutMs: min(27) },
  { name: "recon_transactions", cron: "30 2 * * *", startMinuteOfDay: 2 * 60 + 30,  types: ["transaction_state", "unbalanced_transaction"],                            budgetMs: min(40), timeoutMs: min(42) },
  { name: "recon_groups",       cron: "15 3 * * *", startMinuteOfDay: 3 * 60 + 15,  types: ["group_pool", "emergency_fund_debt"],                                      budgetMs: min(8),  timeoutMs: min(10) },
  { name: "recon_provider",     cron: "30 3 * * *", startMinuteOfDay: 3 * 60 + 30,  types: ["provider_settlement", "external_partner_balance", "mfb_mirror"],           budgetMs: min(20), timeoutMs: min(22) },
  { name: "recon_controls",     cron: "55 3 * * *", startMinuteOfDay: 3 * 60 + 55,  types: ["suspense_age", "reserve_reconciliation"],                                 budgetMs: min(5),  timeoutMs: min(7) },
];

/** After the last group ends (03:55 + 7 min): settlement batches need the fresh per-transaction verdicts, then the watchdog proves every check ran. */
export const SETTLEMENT_BATCH_CRON = "5 4 * * *";
export const COVERAGE_WATCHDOG_CRON = "15 4 * * *";

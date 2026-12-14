// Pure health-score maths for computeSystemMetrics (systemIntelligence.ts).
//
// Rule: a component with no usable data is UNKNOWN (null), never healthy.
// The previous version defaulted several components to 100 when there were no
// invariant rows, no reconciliation run or no scheduler runs, so a stopped job
// or a never-run check looked identical to a perfect system.
//
// No database imports here on purpose, so the rules can be unit-tested.

export const RECONCILIATION_STALE_HOURS = 36; // nightly job + slack
export const INVARIANT_WINDOW_HOURS     = 24; // checked every 6h
export const SCHEDULER_STALE_HOURS      = 6;  // jobs run at least hourly

export interface HealthInputs {
  now: Date;
  txTotal: number | null;            // transactions created in the last 24h
  txSuccess: number | null;
  invariantRows: number | null;      // ledger_invariants rows in the last 24h
  invViolated: number;
  invWarning: number;
  fraudOpen: number | null;          // null = the query failed
  amlOpen: number | null;
  latestRun: { status: string; startedAt: string; criticalCount: number | null } | null;
  schedulerTotal: number;            // last 10 scheduler runs
  schedulerCompleted: number;
  schedulerLatestAt: string | null;
  stuckEventCount: number;           // -1 = unavailable
}

export interface HealthScores {
  transaction_success_rate: number | null;   // null = no transactions in the window (no activity)
  ledger_integrity_score: number | null;     // null = no invariant check in the window
  fraud_risk_score: number | null;           // 0 = clean, 100 = max risk; null = unreadable
  reconciliation_score: number | null;       // null = no run, or the latest run is stale
  infrastructure_health_score: number | null;// null = scheduler has no recent runs
  global_health_score: number | null;        // null = a money-safety input is unknown
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const ageHours = (iso: string, now: Date) => (now.getTime() - new Date(iso).getTime()) / 3_600_000;

export function scoreSystemHealth(i: HealthInputs): HealthScores {
  const transaction_success_rate =
    i.txTotal && i.txTotal > 0 ? r1(((i.txSuccess ?? 0) / i.txTotal) * 100) : null;

  const ledger_integrity_score =
    i.invariantRows && i.invariantRows > 0
      ? Math.max(0, 100 - i.invViolated * 25 - i.invWarning * 5)
      : null;

  const fraud_risk_score =
    i.fraudOpen === null || i.amlOpen === null ? null : Math.min(100, i.fraudOpen * 5 + i.amlOpen * 10);

  let reconciliation_score: number | null = null;
  if (i.latestRun && ageHours(i.latestRun.startedAt, i.now) <= RECONCILIATION_STALE_HOURS) {
    const { criticalCount, status } = i.latestRun;
    if (criticalCount !== null || status === "failed") {
      reconciliation_score = Math.max(0, 100 - (criticalCount ?? 0) * 20);
      if (status === "failed") reconciliation_score = Math.max(0, reconciliation_score - 20);
    }
  }

  let infrastructure_health_score: number | null = null;
  if (
    i.schedulerTotal > 0 &&
    i.schedulerLatestAt &&
    ageHours(i.schedulerLatestAt, i.now) <= SCHEDULER_STALE_HOURS
  ) {
    const schedulerScore = (i.schedulerCompleted / i.schedulerTotal) * 100;
    const eventScore = i.stuckEventCount < 0 ? 50 : Math.max(0, 100 - i.stuckEventCount * 2);
    infrastructure_health_score = r1((schedulerScore + eventScore) / 2);
  }

  // Weighted blend over the components that are known. If any money-safety
  // input (ledger, reconciliation, infrastructure) is unknown, the global score
  // is unknown too: re-normalising over the rest would hide the gap.
  let global_health_score: number | null = null;
  if (ledger_integrity_score !== null && reconciliation_score !== null && infrastructure_health_score !== null) {
    const parts: [number | null, number][] = [
      [transaction_success_rate, 0.30],
      [ledger_integrity_score, 0.25],
      [fraud_risk_score === null ? null : 100 - fraud_risk_score, 0.20],
      [reconciliation_score, 0.15],
      [infrastructure_health_score, 0.10],
    ];
    const known = parts.filter((p): p is [number, number] => p[0] !== null);
    const weight = known.reduce((s, p) => s + p[1], 0);
    global_health_score = r1(known.reduce((s, p) => s + p[0] * p[1], 0) / weight);
  }

  return {
    transaction_success_rate,
    ledger_integrity_score: ledger_integrity_score === null ? null : r1(ledger_integrity_score),
    fraud_risk_score: fraud_risk_score === null ? null : r1(fraud_risk_score),
    reconciliation_score: reconciliation_score === null ? null : r1(reconciliation_score),
    infrastructure_health_score,
    global_health_score,
  };
}

// Names of the score columns that are null, for the API and the dashboard.
export function unknownComponents(row: Partial<Record<keyof HealthScores, number | null>>): string[] {
  const keys: (keyof HealthScores)[] = [
    "transaction_success_rate", "ledger_integrity_score", "fraud_risk_score",
    "reconciliation_score", "infrastructure_health_score", "global_health_score",
  ];
  return keys.filter((k) => row[k] === null || row[k] === undefined);
}

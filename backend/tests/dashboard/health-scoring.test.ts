import { describe, it, expect } from "vitest";
import { scoreSystemHealth, unknownComponents, type HealthInputs } from "../../src/lib/healthScoring";

// Pure rules behind the Command Center health score. No database.
// Core rule: missing data is UNKNOWN (null), never healthy (100).

const now = new Date("2026-10-09T12:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();

const healthy: HealthInputs = {
  now,
  txTotal: 100, txSuccess: 100,
  invariantRows: 4, invViolated: 0, invWarning: 0,
  fraudOpen: 0, amlOpen: 0,
  latestRun: { status: "completed", startedAt: hoursAgo(5), criticalCount: 0 },
  schedulerTotal: 10, schedulerCompleted: 10, schedulerLatestAt: hoursAgo(0.2),
  stuckEventCount: 0,
};

describe("scoreSystemHealth", () => {
  it("a genuinely healthy system scores 100 everywhere", () => {
    const s = scoreSystemHealth(healthy);
    expect(s.global_health_score).toBe(100);
    expect(s.ledger_integrity_score).toBe(100);
    expect(s.reconciliation_score).toBe(100);
    expect(s.infrastructure_health_score).toBe(100);
    expect(s.transaction_success_rate).toBe(100);
    expect(s.fraud_risk_score).toBe(0);
  });

  it("no invariant check in 24h is unknown, not 100, and makes global unknown", () => {
    const s = scoreSystemHealth({ ...healthy, invariantRows: 0 });
    expect(s.ledger_integrity_score).toBeNull();
    expect(s.global_health_score).toBeNull();
  });

  it("no reconciliation run is unknown, not 100", () => {
    const s = scoreSystemHealth({ ...healthy, latestRun: null });
    expect(s.reconciliation_score).toBeNull();
    expect(s.global_health_score).toBeNull();
  });

  it("a reconciliation run older than 36h is stale, so unknown", () => {
    const s = scoreSystemHealth({ ...healthy, latestRun: { status: "completed", startedAt: hoursAgo(40), criticalCount: 0 } });
    expect(s.reconciliation_score).toBeNull();
  });

  it("a run with no recorded critical_count is unknown unless it failed", () => {
    expect(scoreSystemHealth({ ...healthy, latestRun: { status: "completed", startedAt: hoursAgo(1), criticalCount: null } }).reconciliation_score).toBeNull();
    expect(scoreSystemHealth({ ...healthy, latestRun: { status: "failed", startedAt: hoursAgo(1), criticalCount: null } }).reconciliation_score).toBe(80);
  });

  it("critical mismatches and a failed run lower the score as before", () => {
    expect(scoreSystemHealth({ ...healthy, latestRun: { status: "completed", startedAt: hoursAgo(1), criticalCount: 2 } }).reconciliation_score).toBe(60);
    expect(scoreSystemHealth({ ...healthy, latestRun: { status: "failed", startedAt: hoursAgo(1), criticalCount: 2 } }).reconciliation_score).toBe(40);
  });

  it("no scheduler runs, or a stopped scheduler, is unknown infrastructure", () => {
    expect(scoreSystemHealth({ ...healthy, schedulerTotal: 0, schedulerCompleted: 0, schedulerLatestAt: null }).infrastructure_health_score).toBeNull();
    expect(scoreSystemHealth({ ...healthy, schedulerLatestAt: hoursAgo(9) }).infrastructure_health_score).toBeNull();
  });

  it("failed scheduler runs and stuck events lower infrastructure", () => {
    expect(scoreSystemHealth({ ...healthy, schedulerCompleted: 5 }).infrastructure_health_score).toBe(75);
    expect(scoreSystemHealth({ ...healthy, stuckEventCount: 10 }).infrastructure_health_score).toBe(90);
    expect(scoreSystemHealth({ ...healthy, stuckEventCount: -1 }).infrastructure_health_score).toBe(75);
  });

  it("no transactions in 24h is no-activity (null) and is left out of global", () => {
    const s = scoreSystemHealth({ ...healthy, txTotal: 0, txSuccess: 0 });
    expect(s.transaction_success_rate).toBeNull();
    expect(s.global_health_score).toBe(100);
  });

  it("a failing transaction mix lowers the rate and global", () => {
    const s = scoreSystemHealth({ ...healthy, txTotal: 10, txSuccess: 5 });
    expect(s.transaction_success_rate).toBe(50);
    expect(s.global_health_score).toBeLessThan(100);
  });

  it("ledger violations and warnings reduce integrity", () => {
    expect(scoreSystemHealth({ ...healthy, invViolated: 2, invWarning: 1 }).ledger_integrity_score).toBe(45);
  });

  it("an unreadable fraud query is unknown, not zero risk; counts of zero are real zero", () => {
    expect(scoreSystemHealth({ ...healthy, fraudOpen: null }).fraud_risk_score).toBeNull();
    expect(scoreSystemHealth({ ...healthy, fraudOpen: 0, amlOpen: 0 }).fraud_risk_score).toBe(0);
    expect(scoreSystemHealth({ ...healthy, fraudOpen: 3, amlOpen: 2 }).fraud_risk_score).toBe(35);
  });

  it("computes rates from counts with no row cap involved (5,000 transactions)", () => {
    expect(scoreSystemHealth({ ...healthy, txTotal: 5000, txSuccess: 4750 }).transaction_success_rate).toBe(95);
  });
});

describe("unknownComponents", () => {
  it("lists exactly the null or missing scores", () => {
    expect(unknownComponents({ global_health_score: null, ledger_integrity_score: 100, reconciliation_score: null })).toEqual(
      expect.arrayContaining(["global_health_score", "reconciliation_score", "transaction_success_rate", "fraud_risk_score", "infrastructure_health_score"]));
    expect(unknownComponents({ global_health_score: 90, ledger_integrity_score: 100, reconciliation_score: 100, transaction_success_rate: 100, fraud_risk_score: 0, infrastructure_health_score: 100 })).toEqual([]);
  });
});

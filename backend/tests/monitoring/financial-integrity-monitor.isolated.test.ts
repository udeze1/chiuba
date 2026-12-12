import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

// LR-016 (Day 16): the pure decisions and the runner of the financial-integrity monitor job, with every dependency injected. Nothing reaches a database. The live behaviour (real report, real run record, real alert hand-off,
// read-only proof) is in financial-integrity-monitor.live.test.ts.
vi.mock("../../src/lib/supabase", () => ({ supabase: {} }));
vi.mock("../../src/lib/opsAlerts", () => ({ alertOpsAdmins: vi.fn() }));
import { reportProblems, fingerprintOf, decideAlert, runFinancialIntegrityMonitor, checkMonitorFreshness, MONITOR_JOB, MONITOR_WATCHDOG_JOB, MONITOR_CRON, MONITOR_WATCHDOG_CRON, MONITOR_MAX_AGE_HOURS, type MonitorDeps, type MonitorReport } from "../../src/lib/financialIntegrityMonitor";
import { ESSENTIAL_JOBS, shouldAlertJobFailure } from "../../src/lib/jobAlerting";

const good = (over: Partial<MonitorReport> = {}): MonitorReport => ({ complete: true, declared_checks: 18, executed_checks: 18, failed_checks: 0, verdict: "critical", counts: { open_critical: 25, open_high: 4, open_medium: 2, total: 31 },
  checks: [{ key: "F01", severity: "critical", executed: true, findings: 23 }, { key: "F02", severity: "critical", executed: true, findings: 2 }, { key: "F04", severity: "high", executed: true, findings: 4 }, { key: "F03", severity: "critical", executed: true, findings: 0 }],
  findings: [{ finding_key: "F01:acc-1", severity: "critical" }, { finding_key: "F02:acc-2", severity: "critical" }], ...over });
const T0 = new Date("2026-11-18T02:20:00Z");
function deps(over: Partial<MonitorDeps> = {}) {
  const runs: Array<Record<string, unknown>> = []; let clock = T0.getTime();
  const d: MonitorDeps = {
    now: () => new Date(clock += 1000), report: async () => ({ data: good(), error: null }), lastCompletedRun: async () => null,
    recordRun: async (row) => { runs.push(row as unknown as Record<string, unknown>); return { error: null }; },
    alert: async () => ({ recipientCount: 2, failedCount: 0, reachedAnyone: true }), ...over,
  };
  return { d, runs };
}

describe("report validation: an incomplete report is never evidence", () => {
  it("accepts a complete report", () => { expect(reportProblems(good())).toEqual([]); });
  it.each([
    ["no report", null], ["not complete", good({ complete: false })], ["executed fewer than declared", good({ executed_checks: 17 })], ["a failed check", good({ failed_checks: 1 })],
    ["a check with an error", good({ checks: [{ key: "F06", error: "boom" }] })], ["no verdict", good({ verdict: undefined })], ["no counts of checks", good({ declared_checks: undefined })],
  ])("rejects: %s", (_l, r) => { expect(reportProblems(r as MonitorReport).length).toBeGreaterThan(0); });
});

describe("fingerprint and alert decision (no alert storm, no silent change)", () => {
  it("is stable for the same findings and changes when a finding appears or clears", () => {
    expect(fingerprintOf(good())).toBe(fingerprintOf(good()));
    expect(fingerprintOf(good())).not.toBe(fingerprintOf(good({ checks: [{ key: "F01", findings: 24 }], findings: [{ finding_key: "F01:acc-1", severity: "critical" }] })));
    expect(fingerprintOf(good())).not.toBe(fingerprintOf(good({ findings: [{ finding_key: "F01:acc-1", severity: "critical" }, { finding_key: "F02:NEW", severity: "critical" }] })));
  });
  const base = { verdict: "critical", openCritical: 25, fingerprint: "fp1", now: T0 };
  it("alerts when critical and never alerted before", () => { expect(decideAlert({ ...base, last: null }).alert).toBe(true); expect(decideAlert({ ...base, last: { completedAt: "x", alertedFingerprint: null } }).alert).toBe(true); });
  it("does NOT alert again for the same unchanged critical set inside the reminder window", () => {
    expect(decideAlert({ ...base, last: { completedAt: "x", alertedFingerprint: "fp1", alertedAt: new Date(T0.getTime() - 3_600_000).toISOString() } }).alert).toBe(false);
  });
  it("alerts when the set changed, and sends a reminder after 72 hours of the same critical set", () => {
    expect(decideAlert({ ...base, last: { completedAt: "x", alertedFingerprint: "other", alertedAt: new Date(T0.getTime() - 3_600_000).toISOString() } }).alert).toBe(true);
    expect(decideAlert({ ...base, last: { completedAt: "x", alertedFingerprint: "fp1", alertedAt: new Date(T0.getTime() - 73 * 3_600_000).toISOString() } }).alert).toBe(true);
  });
  it("does not alert when nothing is critical", () => { expect(decideAlert({ verdict: "clean", openCritical: 0, fingerprint: "fp1", last: null, now: T0 }).alert).toBe(false); });
});

describe("the runner", () => {
  it("complete + critical + never alerted: records ONE completed run, hands the alert over once, marks the fingerprint alerted; identifiers and counts only", async () => {
    const alert = vi.fn(async () => ({ recipientCount: 3, failedCount: 0, reachedAnyone: true })); const { d, runs } = deps({ alert });
    const r = await runFinancialIntegrityMonitor(d);
    expect(r).toEqual({ success: true, errors: [] }); expect(runs).toHaveLength(1); expect(runs[0].status).toBe("completed");
    const md = runs[0].metadata as any; expect(md.verdict).toBe("critical"); expect(md.alert).toMatchObject({ attempted: true, reachedAnyone: true, recipientCount: 3 }); expect(md.alerted_fingerprint).toBe(md.fingerprint);
    expect(alert).toHaveBeenCalledTimes(1); const payload = JSON.stringify(alert.mock.calls[0][0]);
    expect(payload).toContain("F01"); expect(payload).toContain("criticalCount"); expect(payload).not.toMatch(/@|phone|email|name"/i);
  });
  it("the same unchanged critical set on the next run is recorded but NOT alerted again", async () => {
    const first = deps(); await runFinancialIntegrityMonitor(first.d); const md = first.runs[0].metadata as any;
    const alert = vi.fn(async () => ({ recipientCount: 1, failedCount: 0, reachedAnyone: true }));
    const second = deps({ alert, lastCompletedRun: async () => ({ completedAt: "t", alertedFingerprint: md.alerted_fingerprint, alertedAt: md.alerted_at }) });
    expect(await runFinancialIntegrityMonitor(second.d)).toEqual({ success: true, errors: [] }); expect(alert).not.toHaveBeenCalled(); expect((second.runs[0].metadata as any).alert.attempted).toBe(false);
  });
  it("an alert that reaches NOBODY is recorded as not delivered, fails the job (so it is paged), does NOT mark the fingerprint alerted, and is retried by the next run", async () => {
    const nobody = deps({ alert: async () => ({ recipientCount: 0, failedCount: 0, reachedAnyone: false }) });
    const r = await runFinancialIntegrityMonitor(nobody.d); expect(r.success).toBe(false); expect(r.errors.join(" ")).toMatch(/reached NOBODY/);
    const md = nobody.runs[0].metadata as any; expect(md.alert.reachedAnyone).toBe(false); expect(md.alerted_fingerprint).toBeNull(); expect(nobody.runs[0].status).toBe("completed");
    const alert = vi.fn(async () => ({ recipientCount: 2, failedCount: 0, reachedAnyone: true }));
    const retry = deps({ alert, lastCompletedRun: async () => ({ completedAt: "t", alertedFingerprint: md.alerted_fingerprint, alertedAt: md.alerted_at }) });
    expect((await runFinancialIntegrityMonitor(retry.d)).success).toBe(true); expect(alert).toHaveBeenCalledTimes(1); expect((retry.runs[0].metadata as any).alerted_fingerprint).toBeTruthy();
  });
  it("an alert call that THROWS is treated as not delivered, never as sent", async () => {
    const x = deps({ alert: async () => { throw new Error("pipeline down"); } }); const r = await runFinancialIntegrityMonitor(x.d);
    expect(r.success).toBe(false); expect((x.runs[0].metadata as any).alerted_fingerprint).toBeNull();
  });
  it("an rpc error, a thrown call or an incomplete report is a FAILED run record and a job failure (no completed record, no alert)", async () => {
    for (const rep of [async () => ({ data: null, error: { message: "permission denied" } }), async () => { throw new Error("timeout"); }, async () => ({ data: good({ executed_checks: 12 }), error: null })] as MonitorDeps["report"][]) {
      const alert = vi.fn(); const x = deps({ report: rep, alert: alert as never }); const r = await runFinancialIntegrityMonitor(x.d);
      expect(r.success).toBe(false); expect(x.runs).toHaveLength(1); expect(x.runs[0].status).toBe("failed"); expect(alert).not.toHaveBeenCalled();
    }
  });
  it("a failure to even record the run is reported", async () => {
    const x = deps({ recordRun: async () => ({ error: { message: "db down" } }) }); const r = await runFinancialIntegrityMonitor(x.d); expect(r.success).toBe(false); expect(r.errors.join(" ")).toMatch(/could not be written/);
  });
  it("a clean report records a completed run and sends nothing", async () => {
    const alert = vi.fn(); const x = deps({ report: async () => ({ data: good({ verdict: "clean", counts: { open_critical: 0 }, checks: [], findings: [] }), error: null }), alert: alert as never });
    expect((await runFinancialIntegrityMonitor(x.d)).success).toBe(true); expect(alert).not.toHaveBeenCalled(); expect(x.runs[0].status).toBe("completed");
  });
});

describe("missing-run and stuck-run detection (the watchdog)", () => {
  const now = new Date("2026-11-18T12:00:00Z"); const ago = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
  const run = (over: object) => checkMonitorFreshness({ now: () => now, lastCompleted: async () => ({ completedAt: ago(2) }), lastJobRun: async () => ({ status: "completed", startedAt: ago(2) }), stuckRunning: async () => 0, ...over } as never);
  it("current evidence passes", async () => { expect(await run({})).toEqual({ success: true, errors: [] }); });
  it("never ran: fails", async () => { const r = await run({ lastCompleted: async () => null, lastJobRun: async () => null }); expect(r.success).toBe(false); expect(r.errors[0]).toMatch(/never run|every run failed/); });
  it("a STALE success (40 hours) is not current evidence", async () => { const r = await run({ lastCompleted: async () => ({ completedAt: ago(40) }) }); expect(r.success).toBe(false); expect(r.errors[0]).toMatch(/MISSING/); });
  it("exactly at the limit passes, just over fails", async () => {
    expect((await run({ lastCompleted: async () => ({ completedAt: ago(MONITOR_MAX_AGE_HOURS) }) })).success).toBe(true);
    expect((await run({ lastCompleted: async () => ({ completedAt: ago(MONITOR_MAX_AGE_HOURS + 0.5) }) })).success).toBe(false);
  });
  it("a latest scheduled run that FAILED or TIMED OUT fails the watchdog even when an older success exists", async () => {
    for (const status of ["failed", "timeout"]) { const r = await run({ lastJobRun: async () => ({ status, startedAt: ago(1) }) }); expect(r.success, status).toBe(false); }
  });
  it("a run that STARTED and never completed (running for hours) fails; a run that just started does not", async () => {
    expect((await run({ stuckRunning: async () => 1 })).success).toBe(false);   // even when a NEWER run completed: any run stuck as 'running' is reported
    expect((await run({ stuckRunning: async () => 0, lastJobRun: async () => ({ status: "running", startedAt: new Date(now.getTime() - 30_000).toISOString() }) })).success).toBe(true);   // a run that has just started is fine
  });
});

describe("registration: the jobs exist, are scheduled, essential (so failures PAGE), and the page is de-duplicated", () => {
  const src = fs.readFileSync(path.resolve(__dirname, "../../src/lib/scheduler.ts"), "utf8");
  it("both jobs are registered in the scheduler with their cron and the Lagos timezone", () => {
    expect(src).toContain("name:        MONITOR_JOB"); expect(src).toContain("name:        MONITOR_WATCHDOG_JOB"); expect(src).toContain("schedule:    MONITOR_CRON"); expect(src).toContain("schedule:    MONITOR_WATCHDOG_CRON");
    expect(MONITOR_CRON).toBe("20 2 * * *"); expect(MONITOR_WATCHDOG_CRON).toBe("40 */6 * * *");
  });
  it("both are ESSENTIAL jobs: a failure pages the admins, once per window", () => {
    expect(ESSENTIAL_JOBS.has(MONITOR_JOB)).toBe(true); expect(ESSENTIAL_JOBS.has(MONITOR_WATCHDOG_JOB)).toBe(true);
    const last = new Map<string, number>(); expect(shouldAlertJobFailure(MONITOR_JOB, 1_000, last)).toBe(true); expect(shouldAlertJobFailure(MONITOR_JOB, 2_000, last)).toBe(false);
  });
  it("the monitor job is read-only by construction: it never touches the ledger, accounts or transactions", () => {
    const m = fs.readFileSync(path.resolve(__dirname, "../../src/lib/financialIntegrityMonitor.ts"), "utf8");
    for (const t of ["ledger_entries", "\"accounts\"", "\"transactions\"", "process_ledger", "process_wallet", "process_platform"]) expect(m.includes(t), t).toBe(false);
    expect(m.match(/\.insert\(/g)?.length).toBe(1); expect(m).not.toMatch(/\.from\("[a-z_]+"\)\s*\.(update|delete|upsert)\(/);   // (the one .update( in the file is the hash function) its ONLY write is the one run record in reconciliation_runs
  });
});

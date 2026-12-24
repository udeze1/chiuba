import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 1 evidence-divergence monitoring through the REAL scheduler entry point (triggerJobNow runs the same executeJob the cron tasks run).
// In-memory database; the database function and the ops-admin alert are controlled stand-ins. Nothing touches the network or any project.
// The database function's own behaviour (what it finds) is proved on real PostgreSQL in tests/evidence/* and reported in the design document.

const alerts = vi.hoisted(() => ({ calls: [] as Array<{ type: string; payload: any }>, mode: "ok" as "ok" | "nobody" | "throw" }));
const sysEvents = vi.hoisted(() => ({ calls: [] as any[] }));
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/opsAlerts", () => ({
  alertOpsAdmins: async (type: string, payload: any) => {
    alerts.calls.push({ type, payload });
    if (alerts.mode === "throw") throw new Error("notification pipeline down");
    return { recipientCount: alerts.mode === "ok" ? 1 : 0, failedCount: 0, reachedAnyone: alerts.mode === "ok" };
  },
}));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async (e: any) => { sysEvents.calls.push(e); } }));

import { triggerJobNow, getSchedulerStatus } from "../../src/lib/scheduler";
import { ESSENTIAL_JOBS } from "../../src/lib/jobAlerting";
import { EVIDENCE_CHECK_JOB, EVIDENCE_WATCHDOG_JOB, proveCheckerExecuted } from "../../src/lib/evidenceMonitor";
import { db, fakeSupabase, resetAll, rpcHandlers } from "../helpers/fakeMoney";

const MIN = 60_000;
const START = Date.now();
let day = 0;
const T = (n: string): any[] => ((db as any)[n] ??= []);
const runsOf = (job: string) => T("scheduler_runs").filter(r => r.job_name === job);
let rpcCalls = 0;
const RUN = "11111111-1111-1111-1111-111111111111";
const rpcReturns = (data: any, error: any = null) => { rpcHandlers["run_evidence_divergence_check"] = async () => { rpcCalls++; return { data, error }; }; };
const seed = (kinds: Array<[string, string]>) => { T("evidence_divergence_findings").length = 0; for (const [kind, source_table] of kinds) T("evidence_divergence_findings").push({ run_id: RUN, kind, source_table }); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(START + (++day) * 24 * 60 * MIN);   // each test on its own day: the failure-page throttle is module state, by design
  resetAll(); for (const k of Object.keys(rpcHandlers)) delete rpcHandlers[k];
  (db as any).scheduler_runs = []; (db as any).evidence_divergence_findings = [];
  alerts.calls.length = 0; alerts.mode = "ok"; sysEvents.calls.length = 0; rpcCalls = 0;
  vi.spyOn(console, "error").mockImplementation(() => undefined); vi.spyOn(console, "log").mockImplementation(() => undefined); vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => { vi.useRealTimers(); });

describe("evidence_divergence_check", () => {
  it("clean database: the run is recorded completed with a duration and NOTHING is paged", async () => {
    rpcReturns(RUN); seed([]);
    const r = await triggerJobNow(EVIDENCE_CHECK_JOB);
    expect(r.triggered).toBe(true); expect(r.result).toEqual({ success: true, errors: [] });
    const row = runsOf(EVIDENCE_CHECK_JOB)[0];
    expect(row).toMatchObject({ status: "completed" }); expect(row.completed_at).toBeTruthy(); expect(row.duration_ms).toBeGreaterThanOrEqual(0);
    expect(alerts.calls).toHaveLength(0); expect(rpcCalls).toBe(1);
  });

  it("seeded unexplained divergence: the run FAILS with the counts, the admins are paged once, and a system event is raised", async () => {
    rpcReturns(RUN); seed([["unexplained_divergence", "group_cycle_contributions"], ["unexplained_divergence", "group_members"]]);
    const r = await triggerJobNow(EVIDENCE_CHECK_JOB);
    expect(r.result?.success).toBe(false);
    expect(r.result?.errors[0]).toMatch(/^DIVERGENCE run=1111.* unexplained=2 event_without_source=0 known_capture_failure=0 tables=group_cycle_contributions,group_members$/);
    expect(runsOf(EVIDENCE_CHECK_JOB)[0].status).toBe("failed");
    await vi.waitFor(() => expect(alerts.calls).toHaveLength(1));
    expect(alerts.calls[0]).toMatchObject({ type: "scheduled_job_failure_alert", payload: { jobName: EVIDENCE_CHECK_JOB } });
    expect(sysEvents.calls.some(e => e.event_type === "scheduled_job_failed")).toBe(true);
  });

  it("a recorded capture failure is reported APART from unexplained divergence", async () => {
    rpcReturns(RUN); seed([["known_capture_failure", "group_cycle_contributions"]]);
    const r = await triggerJobNow(EVIDENCE_CHECK_JOB);
    expect(r.result?.errors[0]).toMatch(/unexplained=0 event_without_source=0 known_capture_failure=1/);
    expect(runsOf(EVIDENCE_CHECK_JOB)[0].status).toBe("failed");      // a known evidence gap still needs a human; it is just not mislabelled
  });

  it("a persistent divergence found again by the next run does not page again inside the throttle window (no duplicate alerts)", async () => {
    rpcReturns(RUN); seed([["unexplained_divergence", "group_members"]]);
    await triggerJobNow(EVIDENCE_CHECK_JOB);
    vi.setSystemTime(Date.now() + 60 * MIN);
    await triggerJobNow(EVIDENCE_CHECK_JOB);
    await vi.waitFor(() => expect(alerts.calls).toHaveLength(1));
    expect(runsOf(EVIDENCE_CHECK_JOB)).toHaveLength(2);               // both runs are recorded; only the page is throttled
  });

  it("checker execution failure: reported as CHECKER_FAILED / not verified, never as clean, and it pages", async () => {
    rpcReturns(null, { message: "canceling statement due to statement timeout" });
    const r = await triggerJobNow(EVIDENCE_CHECK_JOB);
    expect(r.result?.success).toBe(false); expect(r.result?.errors[0]).toMatch(/^CHECKER_FAILED: .*statement timeout.*NOT been verified/);
    expect(runsOf(EVIDENCE_CHECK_JOB)[0].status).toBe("failed");
    await vi.waitFor(() => expect(alerts.calls).toHaveLength(1));
  });
  it("no run id returned is a checker failure; so is an unreadable findings table (the result is UNKNOWN)", async () => {
    rpcReturns(null);
    expect((await triggerJobNow(EVIDENCE_CHECK_JOB)).result?.errors[0]).toMatch(/^CHECKER_FAILED/);
    vi.setSystemTime(Date.now() + 24 * 60 * MIN);
    rpcReturns(RUN);
    const real = fakeSupabase.from;
    (fakeSupabase as any).from = (t: string) => { if (t === "evidence_divergence_findings") throw new Error("connection reset"); return real(t); };
    try { expect((await triggerJobNow(EVIDENCE_CHECK_JOB)).result?.errors[0]).toMatch(/^CHECKER_FAILED: connection reset/); } finally { (fakeSupabase as any).from = real; }
  });

  it("overlapping execution: a run that is already in progress is skipped and the database function is NOT called twice", async () => {
    rpcReturns(RUN);
    T("scheduler_runs").push({ id: "live", job_name: EVIDENCE_CHECK_JOB, status: "running", started_at: new Date(Date.now() - MIN).toISOString() });
    const r = await triggerJobNow(EVIDENCE_CHECK_JOB);
    expect(r).toMatchObject({ triggered: false, skipped: true }); expect(rpcCalls).toBe(0);
  });

  it("alert delivery failure: the failed run is still recorded and raised as a system event, and the next failure pages AGAIN (the throttle is not spent on an undelivered page)", async () => {
    rpcReturns(RUN); seed([["unexplained_divergence", "group_members"]]); alerts.mode = "nobody";
    await triggerJobNow(EVIDENCE_CHECK_JOB);
    await vi.waitFor(() => expect(alerts.calls).toHaveLength(1));
    expect(runsOf(EVIDENCE_CHECK_JOB)[0].status).toBe("failed"); expect(sysEvents.calls.length).toBeGreaterThan(0);
    vi.setSystemTime(Date.now() + 5 * MIN); alerts.mode = "throw";
    await triggerJobNow(EVIDENCE_CHECK_JOB);
    await vi.waitFor(() => expect(alerts.calls).toHaveLength(2));       // retried because the first page reached nobody
    vi.setSystemTime(Date.now() + 5 * MIN); alerts.mode = "ok";
    await triggerJobNow(EVIDENCE_CHECK_JOB);
    await vi.waitFor(() => expect(alerts.calls).toHaveLength(3));       // and again because the second threw
    vi.setSystemTime(Date.now() + 5 * MIN);
    await triggerJobNow(EVIDENCE_CHECK_JOB);
    await new Promise(r => setTimeout(r, 20));
    expect(alerts.calls).toHaveLength(3);                                // the third was delivered: now throttled
  });
});

describe("evidence_divergence_watchdog (missed executions)", () => {
  const hoursAgo = (h: number) => new Date(Date.now() - h * 60 * MIN).toISOString();
  it("no run at all in 3 hours: FAILS as a missed execution and pages", async () => {
    const r = await triggerJobNow(EVIDENCE_WATCHDOG_JOB);
    expect(r.result?.success).toBe(false); expect(r.result?.errors[0]).toMatch(/has not started in the last 3 hours \(missed execution\).*NOT been verified/);
    await vi.waitFor(() => expect(alerts.calls).toHaveLength(1));
  });
  it("a completed run, or a run that finished and reported a divergence, proves the checker executed", async () => {
    T("scheduler_runs").push({ id: "a", job_name: EVIDENCE_CHECK_JOB, status: "completed", started_at: hoursAgo(1), errors: null });
    expect((await triggerJobNow(EVIDENCE_WATCHDOG_JOB)).result?.success).toBe(true);
    T("scheduler_runs").length = 0; vi.setSystemTime(Date.now() + 24 * 60 * MIN);
    T("scheduler_runs").push({ id: "b", job_name: EVIDENCE_CHECK_JOB, status: "failed", started_at: hoursAgo(1), errors: ["DIVERGENCE run=x unexplained=1 event_without_source=0 known_capture_failure=0 tables=t"] });
    expect((await triggerJobNow(EVIDENCE_WATCHDOG_JOB)).result?.success).toBe(true);
  });
  it("runs that only FAILED to execute (checker failure, running forever) do not count as the check having run", async () => {
    T("scheduler_runs").push({ id: "c", job_name: EVIDENCE_CHECK_JOB, status: "failed", started_at: hoursAgo(1), errors: ["CHECKER_FAILED: boom"] });
    T("scheduler_runs").push({ id: "d", job_name: EVIDENCE_CHECK_JOB, status: "running", started_at: hoursAgo(2), errors: null });
    const r = await triggerJobNow(EVIDENCE_WATCHDOG_JOB);
    expect(r.result?.success).toBe(false); expect(r.result?.errors[0]).toMatch(/started 2 time\(s\).*none completed/);
  });
  it("a run older than the window does not count; an unreadable run log fails rather than assuming all is well", async () => {
    T("scheduler_runs").push({ id: "old", job_name: EVIDENCE_CHECK_JOB, status: "completed", started_at: hoursAgo(5), errors: null });
    expect((await triggerJobNow(EVIDENCE_WATCHDOG_JOB)).result?.success).toBe(false);
    vi.setSystemTime(Date.now() + 24 * 60 * MIN);
    const real = fakeSupabase.from;
    (fakeSupabase as any).from = (t: string) => {
      const b: any = real(t);
      if (t !== "scheduler_runs") return b;
      return new Proxy(b, { get: (target, k) => k === "select" ? (...a: any[]) => { const q: any = target.select(...a); const chain: any = { eq: () => chain, gte: () => chain, order: () => chain, then: (res: any) => res({ data: null, error: { message: "boom" } }) }; return q && chain; } : target[k] });
    };
    try {
      const r = await triggerJobNow(EVIDENCE_WATCHDOG_JOB);   // acquiring the lock uses insert/update (unaffected); only the watchdog's own read is broken
      expect(r.result?.success).toBe(false); expect(r.result?.errors[0]).toMatch(/could not read the run log/);
    } finally { (fakeSupabase as any).from = real; }
  });
  it("proveCheckerExecuted: only completed, or failed-with-DIVERGENCE", () => {
    expect(proveCheckerExecuted({ status: "completed", errors: null })).toBe(true);
    expect(proveCheckerExecuted({ status: "failed", errors: ["DIVERGENCE x"] })).toBe(true);
    expect(proveCheckerExecuted({ status: "failed", errors: ["CHECKER_FAILED x"] })).toBe(false);
    expect(proveCheckerExecuted({ status: "failed", errors: ["Reclaimed: still running"] })).toBe(false);
    expect(proveCheckerExecuted({ status: "running", errors: null })).toBe(false);
  });
});

describe("registration and read-only guarantees", () => {
  it("both jobs are registered once in the existing scheduler and are essential (paged), with no second scheduler", async () => {
    const status: any = await getSchedulerStatus();
    const jobs: Array<{ name: string; schedule?: string }> = status.jobs ?? status;
    expect(jobs.filter((j: any) => j.name === EVIDENCE_CHECK_JOB)).toHaveLength(1);
    expect(jobs.filter((j: any) => j.name === EVIDENCE_WATCHDOG_JOB)).toHaveLength(1);
    expect(ESSENTIAL_JOBS.has(EVIDENCE_CHECK_JOB)).toBe(true); expect(ESSENTIAL_JOBS.has(EVIDENCE_WATCHDOG_JOB)).toBe(true);
  });
  it("the monitor module calls one database function and touches only the findings table and the run log, with no write of its own", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../src/lib/evidenceMonitor.ts"), "utf8").split("\n").filter(l => !l.trim().startsWith("//")).join("\n");
    expect([...src.matchAll(/\.rpc\(\s*"([a-z_]+)"/g)].map(m => m[1])).toEqual(["run_evidence_divergence_check"]);
    expect([...src.matchAll(/\.from\(\s*"([a-z_]+)"/g)].map(m => m[1]).sort()).toEqual(["evidence_divergence_findings", "scheduler_runs"]);
    expect(src).not.toMatch(/\.(insert|update|upsert|delete)\(/);
  });
});

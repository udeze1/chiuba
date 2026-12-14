import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// R-052: persistent bookkeeping failures reach an accountable administrator through the EXISTING scheduler paging, with acknowledgement, a separate
// escalation page, repeat handling, and missed-run detection. ISOLATED over an in-memory database; the ops alert is a controlled stand-in
// (the real alert path, up to the events table, is exercised in tests/reconciliation/monitoring.live.test.ts on real PostgreSQL).

const alerts = vi.hoisted(() => ({ calls: [] as Array<{ type: string; payload: any }>, mode: "ok" as "ok" | "nobody" | "throw" }));
const sysEvents = vi.hoisted(() => ({ calls: [] as any[] }));
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/opsAlerts", () => ({
  alertOpsAdmins: async (type: string, payload: any) => {
    alerts.calls.push({ type, payload });
    if (alerts.mode === "throw") throw new Error("notification provider down");
    return { recipientCount: alerts.mode === "ok" ? 1 : 0, failedCount: 0, reachedAnyone: alerts.mode === "ok" };
  },
}));
vi.mock("../../src/lib/systemIntelligence", async () => {
  const fm = await import("../helpers/fakeMoney");
  return { ingestSystemEvent: async (e: any) => { sysEvents.calls.push(e); (fm.db as any).system_events_aggregated ??= []; (fm.db as any).system_events_aggregated.push({ id: `se-${sysEvents.calls.length}`, status: "open", created_at: new Date().toISOString(), ...e }); } };
});

import { triggerJobNow } from "../../src/lib/scheduler";
import { BOOKKEEPING_WATCH_JOB, BOOKKEEPING_ESCALATION_JOB, runBookkeepingFailureWatch } from "../../src/lib/bookkeepingWatch";
import { ESSENTIAL_JOBS, JOB_ALERT_WINDOW_MS } from "../../src/lib/jobAlerting";
import { db, resetAll } from "../helpers/fakeMoney";

const MIN = 60_000, HOUR = 60 * MIN;
const START = Date.now();
let day = 0;
const T = (n: string): any[] => ((db as any)[n] ??= []);
const failure = (over: Record<string, unknown> = {}, ageMs = 5 * MIN) => {
  const id = `f-${T("system_events_aggregated").length + 1}`;
  T("system_events_aggregated").push({ id, event_type: "bookkeeping_write_failed", status: "open", severity: "high", entity_id: "t-1", created_at: new Date(Date.now() - ageMs).toISOString(),
    metadata: { operation: "contribution.paid_bookkeeping", next: "needs_reconciliation", moneyMoved: true, transactionId: "t-1", detail: "SECRET-DETAIL token=abc123 +2348012345678", ...over }, ...over });
  return id;
};
const ran = (job: string, status: string, errors: string[] | null, agoMs: number) => T("scheduler_runs").push({ id: `r-${T("scheduler_runs").length + 1}`, job_name: job, status, errors, started_at: new Date(Date.now() - agoMs).toISOString() });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(START + (++day) * 24 * HOUR);   // the page throttle is module state by design: one day per test
  resetAll(); (db as any).system_events_aggregated = []; (db as any).scheduler_runs = [];
  alerts.calls.length = 0; alerts.mode = "ok"; sysEvents.calls.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => undefined); vi.spyOn(console, "log").mockImplementation(() => undefined); vi.spyOn(console, "warn").mockImplementation(() => undefined);
  ran(BOOKKEEPING_ESCALATION_JOB, "completed", null, 20 * MIN); ran(BOOKKEEPING_WATCH_JOB, "completed", null, 5 * MIN);       // healthy peers unless a test says otherwise
});
afterEach(() => { vi.useRealTimers(); });

describe("bookkeeping_failure_watch: delivery", () => {
  it("nothing open: clean, no page", async () => {
    const r = await triggerJobNow(BOOKKEEPING_WATCH_JOB);
    expect(r.result).toEqual({ success: true, errors: [] }); expect(alerts.calls).toHaveLength(0);
  });
  it("an OPEN needs-reconciliation failure fails the job and pages the admins once with a summary that carries counts, operations, age and ids -- never the error text", async () => {
    failure();
    const r = await triggerJobNow(BOOKKEEPING_WATCH_JOB);
    expect(r.result?.success).toBe(false);
    expect(r.result?.errors[0]).toMatch(/^BOOKKEEPING_FAILURES open=1 needs_reconciliation=1 oldest=\d+(\.\d)?h operations=contribution\.paid_bookkeepingx1 ids=t-1/);
    await vi.waitFor(() => expect(alerts.calls).toHaveLength(1));
    expect(alerts.calls[0]).toMatchObject({ type: "scheduled_job_failure_alert", payload: { jobName: BOOKKEEPING_WATCH_JOB } });
    const sent = JSON.stringify(alerts.calls[0].payload) + JSON.stringify(r.result);
    expect(sent).not.toMatch(/SECRET-DETAIL|token=|abc123|\+2348/);
    expect(sysEvents.calls.some(e => e.event_type === "scheduled_job_failed")).toBe(true);
  });
  it("a retry-next-run failure is given 2 hours to heal; after that it pages", async () => {
    failure({ next: "retry_next_run", severity: "medium" }, 30 * MIN);
    expect((await triggerJobNow(BOOKKEEPING_WATCH_JOB)).result?.success).toBe(true);
    T("system_events_aggregated")[0].created_at = new Date(Date.now() - 3 * HOUR).toISOString();
    vi.setSystemTime(Date.now() + 1 * MIN);
    expect((await triggerJobNow(BOOKKEEPING_WATCH_JOB)).result?.success).toBe(false);
  });
  it("the two jobs are registered as essential (paged) jobs", () => { expect(ESSENTIAL_JOBS.has(BOOKKEEPING_WATCH_JOB)).toBe(true); expect(ESSENTIAL_JOBS.has(BOOKKEEPING_ESCALATION_JOB)).toBe(true); });
});

describe("bookkeeping_failure_watch: failure of the alert path and repeats", () => {
  it("NO ACTIVE ADMINISTRATOR: the failure is still recorded as a failed run and a system event, and the next run tries to page again (the throttle is not spent on a page that reached nobody)", async () => {
    failure(); alerts.mode = "nobody";
    await triggerJobNow(BOOKKEEPING_WATCH_JOB);
    await vi.waitFor(() => expect(alerts.calls).toHaveLength(1));
    expect(T("scheduler_runs").filter(r => r.job_name === BOOKKEEPING_WATCH_JOB && r.status === "failed")).toHaveLength(1); expect(sysEvents.calls.length).toBeGreaterThan(0);
    vi.setSystemTime(Date.now() + 15 * MIN); alerts.mode = "ok";
    await triggerJobNow(BOOKKEEPING_WATCH_JOB);
    await vi.waitFor(() => expect(alerts.calls).toHaveLength(2));
  });
  it("NOTIFICATION PROVIDER FAILURE (the alert throws): the run is still recorded, nothing is lost, and the next failure pages again", async () => {
    failure(); alerts.mode = "throw";
    await triggerJobNow(BOOKKEEPING_WATCH_JOB);
    await vi.waitFor(() => expect(alerts.calls).toHaveLength(1));
    expect(T("scheduler_runs").some(r => r.job_name === BOOKKEEPING_WATCH_JOB && r.status === "failed")).toBe(true);
    vi.setSystemTime(Date.now() + 15 * MIN); alerts.mode = "ok";
    await triggerJobNow(BOOKKEEPING_WATCH_JOB);
    await vi.waitFor(() => expect(alerts.calls).toHaveLength(2));
  });
  it("REPEATED FAILURE after a delivered page: no duplicate page inside the throttle window, a reminder after it", async () => {
    failure();
    await triggerJobNow(BOOKKEEPING_WATCH_JOB); await vi.waitFor(() => expect(alerts.calls).toHaveLength(1));
    for (let i = 0; i < 3; i++) { vi.setSystemTime(Date.now() + 15 * MIN); await triggerJobNow(BOOKKEEPING_WATCH_JOB); }
    await new Promise(r => setTimeout(r, 20)); expect(alerts.calls).toHaveLength(1);
    vi.setSystemTime(Date.now() + JOB_ALERT_WINDOW_MS);
    await triggerJobNow(BOOKKEEPING_WATCH_JOB); await vi.waitFor(() => expect(alerts.calls).toHaveLength(2));
  });
});

describe("acknowledgement and recovery", () => {
  it("INVESTIGATING (acknowledged) or RESOLVED failures stop paging (the existing PATCH /system/events/:id/status sets the status); a new failure pages again", async () => {
    const id = failure();
    expect((await triggerJobNow(BOOKKEEPING_WATCH_JOB)).result?.success).toBe(false);
    T("system_events_aggregated").find(e => e.id === id).status = "investigating";
    vi.setSystemTime(Date.now() + 15 * MIN);
    expect((await triggerJobNow(BOOKKEEPING_WATCH_JOB)).result?.success).toBe(true);
    T("system_events_aggregated").find(e => e.id === id).status = "resolved";
    vi.setSystemTime(Date.now() + 15 * MIN);
    expect((await triggerJobNow(BOOKKEEPING_WATCH_JOB)).result?.success).toBe(true);
    failure({}, 1 * MIN); vi.setSystemTime(Date.now() + 15 * MIN);
    expect((await triggerJobNow(BOOKKEEPING_WATCH_JOB)).result?.success).toBe(false);
  });
});

describe("escalation and missed-run detection", () => {
  it("ESCALATION: a failure unacknowledged for 24 hours fails the escalation job and pages on ITS OWN throttle, even though the watch already paged", async () => {
    failure({}, 25 * HOUR);
    await triggerJobNow(BOOKKEEPING_WATCH_JOB); await vi.waitFor(() => expect(alerts.calls).toHaveLength(1));
    const esc = await triggerJobNow(BOOKKEEPING_ESCALATION_JOB);
    expect(esc.result?.errors[0]).toMatch(/^UNACKNOWLEDGED_OVER_24H open=1/);
    await vi.waitFor(() => expect(alerts.calls).toHaveLength(2));
    expect(alerts.calls[1].payload.jobName).toBe(BOOKKEEPING_ESCALATION_JOB);
  });
  it("a failure younger than 24 hours does not escalate", async () => {
    failure({}, 3 * HOUR);
    expect((await triggerJobNow(BOOKKEEPING_ESCALATION_JOB)).result?.success).toBe(true);
  });
  it("an UNREADABLE event log is a failed job (state unknown), never a clean one", async () => {
    const { fakeSupabase } = await import("../helpers/fakeMoney");
    const real = fakeSupabase.from;
    (fakeSupabase as any).from = (t: string) => {
      if (t !== "system_events_aggregated") return real(t);
      const c: any = { eq: () => c, order: () => c, limit: () => c, then: (res: any) => res({ data: null, error: { message: "boom" } }) };
      return { select: () => c };
    };
    try { const r = await runBookkeepingFailureWatch(); expect(r.success).toBe(false); expect(r.errors[0]).toMatch(/CHECK_FAILED.*UNKNOWN/); }
    finally { (fakeSupabase as any).from = real; }
  });
  it("MISSED RUN: if the escalation job has not run in 3 hours the watch says so; if the watch has not run in an hour the escalation says so", async () => {
    T("scheduler_runs").length = 0;
    ran(BOOKKEEPING_ESCALATION_JOB, "completed", null, 5 * HOUR); ran(BOOKKEEPING_WATCH_JOB, "completed", null, 3 * HOUR);
    ran(BOOKKEEPING_WATCH_JOB, "completed", null, 6 * HOUR);
    const w = await triggerJobNow(BOOKKEEPING_WATCH_JOB);
    expect(w.result?.success).toBe(false); expect(w.result?.errors[0]).toMatch(/MISSED_RUN: bookkeeping_failure_escalation has not run in the last 3h/);
    const e = await triggerJobNow(BOOKKEEPING_ESCALATION_JOB);
    expect(e.result?.success).toBe(false); expect(e.result?.errors[0]).toMatch(/MISSED_RUN: bookkeeping_failure_watch has not run in the last 1h/);
  });
  it("a fresh start (the peer has never run and this job has just started) is not a missed run", async () => {
    T("scheduler_runs").length = 0;
    expect((await triggerJobNow(BOOKKEEPING_WATCH_JOB)).result?.success).toBe(true);
  });
  it("the module reads system events and the run log only and writes nothing", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../src/lib/bookkeepingWatch.ts"), "utf8").split("\n").filter(l => !l.trim().startsWith("//") && !l.trim().startsWith("*") && !l.trim().startsWith("/*")).join("\n");
    expect(src).not.toMatch(/\.(insert|update|upsert|delete)\(/);
    expect([...src.matchAll(/\.from\(\s*"([a-z_]+)"/g)].map(m => m[1]).sort()).toEqual(["scheduler_runs", "scheduler_runs", "scheduler_runs", "system_events_aggregated"]);
  });
});

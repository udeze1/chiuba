import { describe, it, expect, vi, beforeEach } from "vitest";

// On a deploy or restart the process used to exit the moment the HTTP server closed, killing a scheduled job half way. The
// shutdown now waits (bounded) for running jobs. Through the scheduler's real entry point (triggerJobNow runs the same executeJob
// the cron tasks run), with an in-memory database. Nothing touches the network or any project.

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/opsAlerts", () => ({ alertOpsAdmins: async () => undefined }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async () => undefined }));

import { triggerJobNow, waitForRunningJobs } from "../../src/lib/scheduler";
import { fakeSupabase, resetAll } from "../helpers/fakeMoney";

const JOB = "reconciliation_coverage_watchdog";   // cheap: reads the run log only

/** Makes the job's one read slow, so the job is observably "running" for a while. */
function slowJob(ms: number) {
  const real = fakeSupabase.from;
  vi.spyOn(fakeSupabase, "from").mockImplementation((table: string) => {
    const b: any = real(table);
    if (table !== "reconciliation_runs") return b;
    const thenOrig = b.then;
    b.then = (res: any, rej: any) => new Promise(r => setTimeout(r, ms)).then(() => thenOrig.call(b, res, rej));
    return b;
  });
}

beforeEach(() => {
  resetAll(); vi.restoreAllMocks();
  for (const m of ["error", "log", "warn"] as const) vi.spyOn(console, m).mockImplementation(() => undefined);
});

describe("waiting for running jobs at shutdown", () => {
  it("with nothing running, it returns immediately", async () => {
    const t = Date.now();
    expect(await waitForRunningJobs(5000)).toEqual({ drained: true, pending: [] });
    expect(Date.now() - t).toBeLessThan(500);
  });

  it("a running job is waited for, and the wait ends as soon as it finishes", async () => {
    slowJob(250);
    const running = triggerJobNow(JOB);
    await new Promise(r => setTimeout(r, 40));
    const started = Date.now();
    const drain = await waitForRunningJobs(5000, 20);
    expect(drain).toEqual({ drained: true, pending: [] });
    expect(Date.now() - started).toBeGreaterThan(100);       // it really waited
    expect(Date.now() - started).toBeLessThan(2000);         // and did not sit out the whole bound
    await running;
  });

  it("the wait is bounded: a job that outlasts it is reported by name, not waited for forever", async () => {
    slowJob(600);
    const running = triggerJobNow(JOB);
    await new Promise(r => setTimeout(r, 40));
    const drain = await waitForRunningJobs(80, 20);
    expect(drain.drained).toBe(false);
    expect(drain.pending).toEqual([JOB]);
    await running;
    expect(await waitForRunningJobs(1000, 20)).toEqual({ drained: true, pending: [] });
  });

  it("a job that FAILS is still released from the running set", async () => {
    vi.spyOn(fakeSupabase, "from").mockImplementation(() => { throw new Error("database down"); });
    await triggerJobNow(JOB).catch(() => undefined);
    expect(await waitForRunningJobs(500, 20)).toEqual({ drained: true, pending: [] });
  });
});

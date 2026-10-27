import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import cron from "node-cron";

// Shutdown must not START new scheduler jobs while it drains, and the scheduler must no longer register its own signal handlers
// (the one shutdown path is lib/lifecycle.ts). In-memory database; node-cron replaced by a recorder, so no real timer fires.

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/opsAlerts", () => ({ alertOpsAdmins: async () => undefined }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async () => undefined }));

import { startScheduler, stopScheduler, isSchedulerStopped, triggerJobNow, waitForRunningJobs } from "../../src/lib/scheduler";
import { db, resetAll } from "../helpers/fakeMoney";

const runs = () => ((db as any).scheduler_runs ??= []) as any[];
const JOB = "reconciliation_coverage_watchdog";

let stops: ReturnType<typeof vi.fn>[];
let ticks: Array<() => void>;

beforeEach(() => {
  resetAll(); vi.restoreAllMocks();
  for (const m of ["error", "log", "warn"] as const) vi.spyOn(console, m).mockImplementation(() => undefined);
  stops = []; ticks = [];
  vi.spyOn(cron, "schedule").mockImplementation(((_expr: string, fn: () => void) => { const stop = vi.fn(); stops.push(stop); ticks.push(fn); return { stop } as any; }) as any);
});
afterEach(async () => { stopScheduler(); await waitForRunningJobs(2000, 20); });

describe("stopping the scheduler", () => {
  it("stops every cron task, is idempotent, and starting again re-opens it", () => {
    startScheduler();
    expect(stops.length).toBeGreaterThan(10);
    expect(isSchedulerStopped()).toBe(false);
    stopScheduler();
    expect(stops.every(s => s.mock.calls.length === 1)).toBe(true);
    stopScheduler();                                   // second call: nothing is stopped twice
    expect(stops.every(s => s.mock.calls.length === 1)).toBe(true);
    expect(isSchedulerStopped()).toBe(true);
    startScheduler();
    expect(isSchedulerStopped()).toBe(false);
  });

  it("a cron tick that fires AFTER shutdown began does not start the job (no lock taken, nothing run)", async () => {
    startScheduler();
    const before = runs().length;
    stopScheduler();
    ticks.forEach(t => t());                           // every job's timer fires during the drain
    await new Promise(r => setTimeout(r, 60));
    expect(runs().length).toBe(before);
    expect(await waitForRunningJobs(200, 10)).toEqual({ drained: true, pending: [] });
  });

  it("a manual trigger during the drain is refused with a clear message, and runs nothing", async () => {
    stopScheduler();
    const before = runs().length;
    const r = await triggerJobNow(JOB);
    expect(r).toMatchObject({ triggered: false, skipped: true });
    expect(r.message).toMatch(/shutting down/);
    expect(runs().length).toBe(before);
  });

  it("a job that was already RUNNING when the drain began is left to finish (and is what the drain waits for)", async () => {
    startScheduler();                                  // (re)opens the scheduler: an earlier test left it stopped
    const running = triggerJobNow(JOB);
    stopScheduler();
    const r = await running;
    expect(r.triggered).toBe(true);
    expect(runs().some(x => x.job_name === JOB && x.status !== "running")).toBe(true);
  });

  it("a cron task whose stop() throws or rejects does not stop the others and is not an unhandled rejection", async () => {
    const unhandled: unknown[] = []; const h = (r: unknown) => { unhandled.push(r); }; process.on("unhandledRejection", h);
    // plain functions, not vi.fn: vitest attaches its own handler to a promise a mock returns, which would hide an unhandled rejection
    const stopCalls: number[] = []; let n = 0;
    vi.spyOn(cron, "schedule").mockImplementation((() => {
      const i = n++; stopCalls[i] = 0;
      const stop = () => { stopCalls[i]++; if (i === 0) throw new Error("sync stop failure"); if (i === 1) return Promise.reject(new Error("async stop failure")); return undefined; };
      return { stop } as any;
    }) as any);
    startScheduler();
    expect(() => stopScheduler()).not.toThrow();
    await new Promise(r => setTimeout(r, 50));
    expect(stopCalls.length).toBeGreaterThan(5);
    expect(stopCalls.every(c => c === 1)).toBe(true);                   // every task was stopped exactly once, including after the two that failed
    expect(unhandled).toEqual([]);
    process.off("unhandledRejection", h);
  });

  it("the scheduler registers NO process signal handlers of its own any more", () => {
    const sigterm = process.listenerCount("SIGTERM"), sigint = process.listenerCount("SIGINT");
    startScheduler();
    expect(process.listenerCount("SIGTERM")).toBe(sigterm);
    expect(process.listenerCount("SIGINT")).toBe(sigint);
  });
});

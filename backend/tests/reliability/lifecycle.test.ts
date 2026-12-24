import { describe, it, expect, vi } from "vitest";

// The one shutdown path (src/lib/lifecycle.ts): signals, unhandled rejections and uncaught exceptions. Pure logic with fakes for the
// server, scheduler, jobs and exit; short limits stand in for the real 10 s / 15 s. No server, no database, no network.

import http from "node:http";
import type { AddressInfo } from "node:net";
import { createLifecycle, closeHttpServer, DRAIN_LIMIT_MS, HARD_EXIT_MS, type LifecycleDeps } from "../../src/lib/lifecycle";
import { runInBackground, waitForBackgroundTasks } from "../../src/lib/backgroundTask";

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

function harness(over: Partial<LifecycleDeps> = {}) {
  const calls: string[] = [];
  const logs: Array<{ level: string; message: string; ctx?: Record<string, unknown> }> = [];
  const exits: number[] = [];
  const log = (level: string) => (message: string, ctx?: Record<string, unknown>) => { logs.push({ level, message, ctx }); };
  const deps: LifecycleDeps = {
    closeServer: (done) => { calls.push("closeServer"); setTimeout(done, 5); },
    stopScheduler: () => { calls.push("stopScheduler"); },
    waitForJobs: async () => { calls.push("waitForJobs"); return { drained: true, pending: [] }; },
    waitForBackgroundTasks: async () => { calls.push("waitForBackgroundTasks"); return { drained: true, pending: [] }; },
    recordCrash: async (kind) => { calls.push(`recordCrash:${kind}`); },
    log: { info: log("info"), warn: log("warn"), error: log("error") },
    exit: (code) => { calls.push(`exit:${code}`); exits.push(code); },
    drainLimitMs: 150,
    hardExitMs: 600,
    ...over,
  };
  return { lc: createLifecycle(deps), calls, logs, exits };
}

describe("policy constants", () => {
  it("drain limit is 10 s and the hard fallback is 15 s (the existing policy)", () => {
    expect(DRAIN_LIMIT_MS).toBe(10_000);
    expect(HARD_EXIT_MS).toBe(15_000);
  });
});

describe("graceful signal (SIGTERM / SIGINT)", () => {
  it("stops the scheduler BEFORE closing the server, drains, and exits 0 exactly once", async () => {
    const h = harness();
    await h.lc.beginShutdown("SIGTERM", 0);
    expect(h.calls.indexOf("stopScheduler")).toBeLessThan(h.calls.indexOf("closeServer"));
    expect(h.calls).toContain("waitForJobs");
    expect(h.calls).toContain("waitForBackgroundTasks");
    expect(h.exits).toEqual([0]);
    expect(h.calls).not.toContain("recordCrash:unhandled_rejection");   // a signal is not a crash
    expect(h.lc.isDraining()).toBe(true);
  });

  it("a job that outlasts the limit is reported by name and the exit code becomes 1", async () => {
    const h = harness({ waitForJobs: async (ms) => { await sleep(ms + 50); return { drained: false, pending: ["reconciliation"] }; } });
    const t = Date.now();
    await h.lc.beginShutdown("SIGTERM", 0);
    expect(h.exits).toEqual([1]);
    expect(Date.now() - t).toBeLessThan(400);
    expect(h.logs.some(l => l.level === "warn" && JSON.stringify(l.ctx ?? {}).includes("reconciliation"))).toBe(true);
  });

  it("an HTTP connection that never closes does not hang the process: exit 1 at the limit", async () => {
    const h = harness({ closeServer: () => { /* never calls back */ } });
    const t = Date.now();
    await h.lc.beginShutdown("SIGINT", 0);
    expect(h.exits).toEqual([1]);
    expect(Date.now() - t).toBeGreaterThanOrEqual(140);
    expect(Date.now() - t).toBeLessThan(450);
  });

  it("a tracked background task still running at the limit is reported and the code is 1", async () => {
    const h = harness({ waitForBackgroundTasks: async (ms) => { await sleep(ms + 30); return { drained: false, pending: ["admin-action-log"] }; } });
    await h.lc.beginShutdown("SIGTERM", 0);
    expect(h.exits).toEqual([1]);
    expect(h.logs.some(l => l.level === "warn" && JSON.stringify(l.ctx ?? {}).includes("admin-action-log"))).toBe(true);
  });
});

describe("unhandled promise rejection", () => {
  it("records the crash, drains like a signal, and ALWAYS exits 1 (even when everything drained)", async () => {
    const h = harness();
    await h.lc.beginShutdown("unhandled_rejection", 1, new Error("forgot a catch"));
    expect(h.calls).toContain("recordCrash:unhandled_rejection");
    expect(h.calls).toContain("stopScheduler");
    expect(h.calls).toContain("closeServer");
    expect(h.exits).toEqual([1]);
    expect(h.logs.find(l => l.level === "error" && l.message === "Unhandled promise rejection")?.ctx?.reason).toBe("forgot a catch");
  });

  it("still exits 1 when recording the crash fails", async () => {
    const h = harness({ recordCrash: async () => { throw new Error("db down"); } });
    await h.lc.beginShutdown("unhandled_rejection", 1, new Error("x"));
    expect(h.exits).toEqual([1]);
  });

  it("waits for the crash record before exiting (it is bounded inside recordCrash itself)", async () => {
    let recorded = false;
    const h = harness({ recordCrash: async () => { await sleep(40); recorded = true; } });
    await h.lc.beginShutdown("unhandled_rejection", 1, new Error("x"));
    expect(recorded).toBe(true);
    expect(h.exits).toEqual([1]);
  });
});

describe("uncaught exception stays conservative", () => {
  it("records the crash and exits 1 immediately: it does NOT stop the scheduler, close the server or wait for anything", async () => {
    const h = harness();
    await h.lc.beginShutdown("uncaught_exception", 1, new Error("boom"));
    expect(h.calls).toEqual(["recordCrash:uncaught_exception", "exit:1"]);
  });

  it("exits 1 even if the crash record throws", async () => {
    const h = harness({ recordCrash: async () => { throw new Error("nope"); } });
    await h.lc.beginShutdown("uncaught_exception", 1, new Error("boom"));
    expect(h.exits).toEqual([1]);
  });

  it("arriving in the MIDDLE of a drain it cuts the drain short and exits 1", async () => {
    const h = harness({ closeServer: () => { /* hangs */ }, drainLimitMs: 2000, hardExitMs: 5000 });
    const draining = h.lc.beginShutdown("SIGTERM", 0);
    await sleep(30);
    await h.lc.beginShutdown("uncaught_exception", 1, new Error("boom"));
    expect(h.exits).toEqual([1]);
    await draining;
    expect(h.exits).toEqual([1]);                 // the drain finishing later does not exit a second time
  });
});

describe("no duplicate or re-entrant shutdown", () => {
  it("a second signal while draining does nothing: one stopScheduler, one closeServer, one exit", async () => {
    const h = harness({ closeServer: (done) => { h.calls.push("closeServer"); setTimeout(done, 60); } });
    const first = h.lc.beginShutdown("SIGTERM", 0);
    await h.lc.beginShutdown("SIGINT", 0);
    await first;
    expect(h.calls.filter(c => c === "stopScheduler")).toHaveLength(1);
    expect(h.calls.filter(c => c === "closeServer")).toHaveLength(1);
    expect(h.exits).toEqual([0]);
  });

  it("a rejection DURING a signal drain is logged but does not change the exit code or restart the drain", async () => {
    const h = harness({ closeServer: (done) => { h.calls.push("closeServer"); setTimeout(done, 60); } });
    const first = h.lc.beginShutdown("SIGTERM", 0);
    await h.lc.beginShutdown("unhandled_rejection", 1, new Error("late"));
    await first;
    expect(h.exits).toEqual([0]);
    expect(h.calls.filter(c => c === "closeServer")).toHaveLength(1);
    expect(h.logs.some(l => l.message === "Unhandled promise rejection during shutdown")).toBe(true);
  });

  it("a hard fallback exits 1 even if the drain steps themselves hang past it", async () => {
    const h = harness({ drainLimitMs: 2000, hardExitMs: 120, closeServer: () => undefined });
    void h.lc.beginShutdown("SIGTERM", 0);       // floating-ok: test drives it and checks the exit below
    await sleep(300);
    expect(h.exits).toEqual([1]);
  });

  it("a bug inside shutdown can only end in exit 1, never in a new unhandled rejection", async () => {
    const handlers: Record<string, (arg?: any) => void> = {};
    const h = harness({ stopScheduler: () => { throw new Error("scheduler bug"); }, log: { info: () => { throw new Error("logger bug"); }, warn: () => undefined, error: () => undefined } });
    h.lc.install({ on: ((ev: string, fn: any) => { handlers[ev] = fn; }) as any });
    handlers.SIGTERM();
    await sleep(100);
    expect(h.exits).toEqual([1]);
  });
});

describe("installation", () => {
  it("registers the four handlers once, and each routes to the right policy", async () => {
    const handlers: Record<string, (arg?: any) => void> = {};
    const proc = { on: vi.fn(((ev: string, fn: any) => { handlers[ev] = fn; }) as any) };
    const h = harness();
    h.lc.install(proc as any);
    h.lc.install(proc as any);                  // second call is a no-op
    expect(proc.on).toHaveBeenCalledTimes(4);
    expect(Object.keys(handlers).sort()).toEqual(["SIGINT", "SIGTERM", "uncaughtException", "unhandledRejection"]);

    handlers.uncaughtException(new Error("boom"));
    await sleep(40);
    expect(h.calls).toEqual(["recordCrash:uncaught_exception", "exit:1"]);
  });

  it("unhandledRejection handler drains then exits 1; SIGTERM handler drains then exits 0", async () => {
    const a = harness(); const ha: Record<string, (x?: any) => void> = {};
    a.lc.install({ on: ((e: string, f: any) => { ha[e] = f; }) as any });
    ha.unhandledRejection(new Error("r"));
    await sleep(120);
    expect(a.exits).toEqual([1]);
    expect(a.calls).toContain("closeServer");

    const b = harness(); const hb: Record<string, (x?: any) => void> = {};
    b.lc.install({ on: ((e: string, f: any) => { hb[e] = f; }) as any });
    hb.SIGTERM();
    await sleep(120);
    expect(b.exits).toEqual([0]);
  });
});

describe("races found in review", () => {
  it("a background task started by the LAST in-flight request (e.g. its after-response audit write) is still waited for", async () => {
    let auditDone = false;
    const h = harness({
      // the last request finishes at ~50 ms, and its response handler starts a tracked task, AFTER the first task wait already saw nothing running
      closeServer: (done) => { setTimeout(() => { runInBackground("audit-after-response", async () => { await sleep(80); auditDone = true; }); done(); }, 50); },
      waitForBackgroundTasks,
      drainLimitMs: 1000, hardExitMs: 3000,
    });
    await h.lc.beginShutdown("SIGTERM", 0);
    expect(auditDone).toBe(true);
    expect(h.exits).toEqual([0]);
  });
});

describe("closeHttpServer", () => {
  it("completes promptly when a request that was IN FLIGHT at shutdown leaves an idle keep-alive connection (plain server.close() waits for the 65 s keep-alive timeout)", async () => {
    const server = http.createServer((_req, res) => { setTimeout(() => res.end("done"), 250); });
    server.keepAliveTimeout = 65_000;
    await new Promise<void>(r => server.listen(0, "127.0.0.1", () => r()));
    const agent = new http.Agent({ keepAlive: true });
    const port = (server.address() as AddressInfo).port;
    const responded = new Promise<void>(resolve => { http.get({ host: "127.0.0.1", port, agent }, res => { res.resume(); res.on("end", () => resolve()); }); });
    await sleep(80);                                           // the request is in flight
    const started = Date.now();
    const closed = new Promise<void>(resolve => closeHttpServer(server, () => resolve(), 25));
    await responded;
    await Promise.race([closed, sleep(3000).then(() => { throw new Error("server never closed: held open by an idle keep-alive connection"); })]);
    expect(Date.now() - started).toBeLessThan(2000);
    agent.destroy();
  });

  it("calls back once even if the server is not running, and never throws", async () => {
    const server = http.createServer();
    const calls = await new Promise<number>(resolve => { let n = 0; closeHttpServer(server, () => { n++; setTimeout(() => resolve(n), 80); }, 20); });
    expect(calls).toBe(1);
  });
});

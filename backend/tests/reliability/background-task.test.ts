import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// runInBackground: work that is not awaited by the caller must never crash the process, never fail silently, and must be
// visible to a shutdown. It must also never retry (a financial write is never retried here). Pure logic; no network.

import { runInBackground, waitForBackgroundTasks, setCriticalFailureReporter, backgroundTaskStats } from "../../src/lib/backgroundTask";
import { logger } from "../../src/lib/logger";

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
let errorSpy: ReturnType<typeof vi.spyOn>;
const unhandled: unknown[] = [];
const onUnhandled = (r: unknown) => { unhandled.push(r); };

beforeEach(() => {
  errorSpy = vi.spyOn(logger, "error").mockImplementation(() => undefined);
  unhandled.length = 0;
  process.on("unhandledRejection", onUnhandled);
  setCriticalFailureReporter(null);
});
afterEach(async () => {
  await waitForBackgroundTasks(2000);
  process.off("unhandledRejection", onUnhandled);
  setCriticalFailureReporter(null);
  vi.restoreAllMocks();
});

describe("runInBackground", () => {
  it("runs the work once and logs nothing when it succeeds", async () => {
    const fn = vi.fn(async () => "done");
    runInBackground("ok-task", fn);
    await waitForBackgroundTasks(1000);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("a REJECTION is logged by task name, is not an unhandled rejection, and is counted", async () => {
    const before = backgroundTaskStats().failed;
    runInBackground("rejecting", async () => { throw new Error("db write failed"); }, { context: { transactionId: "t-1" } });
    await waitForBackgroundTasks(1000);
    await sleep(10);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy.mock.calls[0][0]).toBe("Background task failed: rejecting");
    expect(errorSpy.mock.calls[0][1]).toMatchObject({ task: "rejecting", message: "db write failed", transactionId: "t-1", critical: false });
    expect(unhandled).toEqual([]);
    expect(backgroundTaskStats().failed).toBe(before + 1);
  });

  it("a SYNCHRONOUS throw takes the same path (nothing escapes to the caller)", async () => {
    expect(() => runInBackground("sync-throw", () => { throw new Error("immediate"); })).not.toThrow();
    await waitForBackgroundTasks(1000);
    expect(errorSpy.mock.calls[0][1]).toMatchObject({ task: "sync-throw", message: "immediate" });
    expect(unhandled).toEqual([]);
  });

  it("accepts a thenable such as a database query builder, and runs it", async () => {
    let executed = false;
    const thenable = { then: (res: (v: unknown) => void) => { executed = true; res({ error: null }); } };
    runInBackground("thenable", () => thenable);
    await waitForBackgroundTasks(1000);
    expect(executed).toBe(true);
  });

  it("NEVER retries: a failing task is called exactly once", async () => {
    const fn = vi.fn(async () => { throw new Error("nope"); });
    runInBackground("no-retry", fn);
    await waitForBackgroundTasks(1000);
    await sleep(100);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("a secret in the failure message is redacted by the logger before it is printed", async () => {
    errorSpy.mockRestore();
    const lines: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation(((s: string) => { lines.push(String(s)); return true; }) as never);
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { lines.push(a.join(" ")); });
    runInBackground("leaky", async () => { throw new Error("call failed: Bearer " + "a".repeat(40)); });
    await waitForBackgroundTasks(1000);
    expect(lines.join("\n")).not.toContain("a".repeat(40));
  });
});

describe("critical tasks", () => {
  it("a failing critical task is ALSO reported to the system-event reporter, with a bounded message", async () => {
    const report = vi.fn(async () => undefined);
    setCriticalFailureReporter(report);
    runInBackground("audit-write", async () => { throw new Error("x".repeat(500)); }, { critical: true });
    await waitForBackgroundTasks(1000);
    await sleep(10);
    expect(report).toHaveBeenCalledTimes(1);
    expect((report.mock.calls[0] as unknown as [string, string])[0]).toBe("audit-write");
    expect((report.mock.calls[0] as unknown as [string, string])[1].length).toBeLessThanOrEqual(300);
  });

  it("a non-critical failure is logged but not sent to the reporter", async () => {
    const report = vi.fn(async () => undefined);
    setCriticalFailureReporter(report);
    runInBackground("minor", async () => { throw new Error("x"); });
    await waitForBackgroundTasks(1000);
    expect(report).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it("if the reporter itself fails (or throws) that is logged too, and still not an unhandled rejection", async () => {
    setCriticalFailureReporter(async () => { throw new Error("reporter down"); });
    runInBackground("a", async () => { throw new Error("first"); }, { critical: true });
    setCriticalFailureReporter(() => { throw new Error("reporter threw"); });
    runInBackground("b", async () => { throw new Error("second"); }, { critical: true });
    await waitForBackgroundTasks(1000);
    await sleep(30);
    expect(errorSpy.mock.calls.some(c => String(c[0]).startsWith("Could not record a critical background-task failure"))).toBe(true);
    expect(unhandled).toEqual([]);
  });
});

describe("visibility to shutdown", () => {
  it("a running task is listed by name and waited for; the wait ends as soon as it finishes", async () => {
    runInBackground("slow", () => sleep(150));
    expect(backgroundTaskStats().running).toBe(1);
    const t = Date.now();
    expect(await waitForBackgroundTasks(2000, 10)).toEqual({ drained: true, pending: [] });
    expect(Date.now() - t).toBeGreaterThan(80);
    expect(Date.now() - t).toBeLessThan(1000);
    expect(backgroundTaskStats().running).toBe(0);
  });

  it("the wait is bounded and names what is still running", async () => {
    runInBackground("very-slow", () => sleep(400));
    const r = await waitForBackgroundTasks(60, 10);
    expect(r).toEqual({ drained: false, pending: ["very-slow"] });
    await waitForBackgroundTasks(2000, 10);
  });

  it("a FAILED task is released from the tracked set", async () => {
    runInBackground("fails", async () => { throw new Error("x"); });
    expect(await waitForBackgroundTasks(1000, 10)).toEqual({ drained: true, pending: [] });
  });
});

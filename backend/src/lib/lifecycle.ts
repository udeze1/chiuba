// The ONE place that decides how this process stops. Signals (SIGTERM/SIGINT), unhandled promise rejections and uncaught
// exceptions all come through here, so there is a single drain sequence, a single "already shutting down" guard and a single
// exit path, instead of several handlers that do not know about each other.
//
//   SIGTERM / SIGINT       graceful: drain, exit 0 if everything finished, 1 if the limit was hit
//   unhandledRejection     log + crash record, drain (same limit), exit 1 always (the process restarts clean under its host)
//   uncaughtException      conservative: log + crash record (bounded), exit 1 IMMEDIATELY. State is unknown; nothing more is run
//
// Drain = stop the scheduler (no job STARTS from now on), stop accepting requests and let in-flight ones finish, wait for jobs
// already running and for tracked background tasks, all inside one DRAIN_LIMIT_MS (10 s). A hard fallback timer guarantees exit.
//
// A graceful drain is a mitigation, not a guarantee: a multi-step money flow can still be cut off at the limit. That is what the
// idempotency keys, the payment-resolution job and the stranded-transaction recovery job exist for; this module changes none of them.

export const DRAIN_LIMIT_MS = 10_000;
export const HARD_EXIT_MS = 15_000;

export type ExitReason = "SIGTERM" | "SIGINT" | "unhandled_rejection" | "uncaught_exception";

type Drained = { drained: boolean; pending: string[] };

export type LifecycleDeps = {
  /** Stop accepting new connections; the callback fires when open connections have ended. */
  closeServer: (done: () => void) => void;
  stopScheduler: () => void;
  waitForJobs: (timeoutMs: number) => Promise<Drained>;
  waitForBackgroundTasks: (timeoutMs: number) => Promise<Drained>;
  /** Writes the crash record; must be bounded and must never throw (see crashReporting.ts). */
  recordCrash: (kind: "uncaught_exception" | "unhandled_rejection", error: unknown) => Promise<void>;
  log: { info: (m: string, c?: Record<string, unknown>) => void; warn: (m: string, c?: Record<string, unknown>) => void; error: (m: string, c?: Record<string, unknown>) => void };
  exit: (code: number) => void;
  drainLimitMs?: number;
  hardExitMs?: number;
};

export type Lifecycle = {
  beginShutdown: (reason: ExitReason, exitCode: number, error?: unknown) => Promise<void>;
  isDraining: () => boolean;
  /** Register the four process handlers once. A second call does nothing. */
  install: (proc: Pick<NodeJS.Process, "on">) => void;
};

/**
 * server.close() stops new connections and closes the IDLE ones, but a connection whose request was still in flight when it was called
 * becomes idle only afterwards and then stays open for the whole keep-alive timeout (65 s here), so the close callback would not fire
 * inside the 10 s drain limit even though every request had finished. Closing idle connections repeatedly until the server is closed
 * removes that wait. Never throws; calls done exactly once.
 */
export function closeHttpServer(
  server: { close: (cb?: (err?: Error) => void) => unknown; closeIdleConnections?: () => void },
  done: () => void,
  pollMs = 100,
): void {
  let finished = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  const finish = (): void => { if (finished) return; finished = true; if (timer) clearInterval(timer); done(); };
  const sweep = (): void => { try { server.closeIdleConnections?.(); } catch { /* best effort */ } };
  try { server.close(() => finish()); } catch { finish(); return; }
  sweep();
  timer = setInterval(sweep, pollMs);
  timer.unref?.();
}

export function createLifecycle(deps: LifecycleDeps): Lifecycle {
  const drainLimit = deps.drainLimitMs ?? DRAIN_LIMIT_MS;
  const hardExit = deps.hardExitMs ?? HARD_EXIT_MS;
  let draining = false;
  let exiting = false;
  let installed = false;

  const exitOnce = (code: number): void => { if (exiting) return; exiting = true; deps.exit(code); };

  async function beginShutdown(reason: ExitReason, exitCode: number, error?: unknown): Promise<void> {
    if (reason === "uncaught_exception") {
      // Never drain after an uncaught exception, even if a drain is already under way: the state is unknown.
      deps.log.error("Uncaught exception", { message: error instanceof Error ? error.message : String(error), stack: error instanceof Error ? error.stack : undefined, alreadyDraining: draining });
      if (exiting) return;
      draining = true;
      try { await deps.recordCrash("uncaught_exception", error); } catch { /* recordCrash never throws; belt and braces */ }
      exitOnce(1);
      return;
    }

    if (draining) {
      deps.log.warn("Shutdown already in progress; ignoring", { reason });
      if (reason === "unhandled_rejection") deps.log.error("Unhandled promise rejection during shutdown", { message: error instanceof Error ? error.message : String(error) });
      return;
    }
    draining = true;

    if (reason === "unhandled_rejection") {
      deps.log.error("Unhandled promise rejection", { reason: error instanceof Error ? error.message : String(error), stack: error instanceof Error ? error.stack : undefined });
    } else {
      deps.log.info(`Received ${reason} — shutting down gracefully`);
    }

    // Guarantees the process cannot hang past the hard limit whatever the steps below do.
    const hard = setTimeout(() => { deps.log.warn("Shutdown hard limit reached — forcing exit"); exitOnce(1); }, hardExit);
    hard.unref?.();

    const crashRecorded = reason === "unhandled_rejection" ? deps.recordCrash("unhandled_rejection", error).catch(() => undefined) : Promise.resolve();

    try { deps.stopScheduler(); } catch (e) { deps.log.error("Could not stop the scheduler", { message: (e as Error).message }); }


    const deadline = Date.now() + drainLimit;
    let serverDone = false;
    const serverClosed = new Promise<void>(resolve => { try { deps.closeServer(() => { serverDone = true; resolve(); }); } catch { serverDone = true; resolve(); } });
    const jobs = deps.waitForJobs(drainLimit).catch((): Drained => ({ drained: false, pending: ["(job wait failed)"] }));
    const limit = new Promise<"limit">(resolve => { const t = setTimeout(() => resolve("limit"), drainLimit); t.unref?.(); });

    // Order matters. Background tasks are waited for LAST, after the last in-flight request has finished and no job can start: that
    // request's after-response work (an audit write) is only started then, and a wait that began earlier would already have seen "nothing running".
    const drainAll = (async () => {
      const [, j] = await Promise.all([serverClosed, jobs]);
      const t = await deps.waitForBackgroundTasks(Math.max(0, deadline - Date.now())).catch((): Drained => ({ drained: false, pending: ["(task wait failed)"] }));
      return { j, t };
    })();
    drainAll.catch(() => undefined);

    const settled = await Promise.race([drainAll, limit]);
    let pending: string[] = [];
    let limitHit = false;
    if (settled === "limit") {
      limitHit = true;
      // A zero-length wait returns at once with whatever is still running, so the log can NAME it.
      const [j, t] = await Promise.all([
        deps.waitForJobs(0).catch((): Drained => ({ drained: false, pending: ["(unknown)"] })),
        deps.waitForBackgroundTasks(0).catch((): Drained => ({ drained: false, pending: ["(unknown)"] })),
      ]);
      if (!serverDone) pending.push("http connections still open");
      pending.push(...j.pending, ...t.pending);
    } else {
      pending = [...settled.j.pending, ...settled.t.pending];
      limitHit = !settled.j.drained || !settled.t.drained;
    }

    await crashRecorded;
    if (limitHit) deps.log.warn("Drain limit reached; exiting with work still running", { pending });
    else deps.log.info("Drained. Exiting.");
    clearTimeout(hard);
    exitOnce(limitHit ? 1 : exitCode);
  }

  function install(proc: Pick<NodeJS.Process, "on">): void {
    if (installed) return;
    installed = true;
    // beginShutdown catches every step itself; the .catch is the last resort so a bug in it can only end in exit(1), never in a new unhandled rejection.
    const start = (reason: ExitReason, code: number, err?: unknown): void => { beginShutdown(reason, code, err).catch(() => exitOnce(1)); };
    proc.on("SIGTERM", () => start("SIGTERM", 0));
    proc.on("SIGINT",  () => start("SIGINT", 0));
    proc.on("unhandledRejection", (reason) => start("unhandled_rejection", 1, reason));
    proc.on("uncaughtException", (err) => start("uncaught_exception", 1, err));
  }

  return { beginShutdown, isDraining: () => draining, install };
}

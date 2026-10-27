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


    let serverDone = false;
    const serverClosed = new Promise<void>(resolve => { try { deps.closeServer(() => { serverDone = true; resolve(); }); } catch { serverDone = true; resolve(); } });
    const jobs = deps.waitForJobs(drainLimit).catch((): Drained => ({ drained: false, pending: ["(job wait failed)"] }));
    const tasks = deps.waitForBackgroundTasks(drainLimit).catch((): Drained => ({ drained: false, pending: ["(task wait failed)"] }));
    const limit = new Promise<"limit">(resolve => { const t = setTimeout(() => resolve("limit"), drainLimit); t.unref?.(); });

    const settled = await Promise.race([Promise.all([serverClosed, jobs, tasks]).then(r => ({ r })), limit]);
    let pending: string[] = [];
    let limitHit = false;
    if (settled === "limit") {
      limitHit = true;
      // The job and task waits were given the same limit, so they finish within a poll of it: a short grace lets us NAME what was still running.
      const grace = (p: Promise<Drained>): Promise<Drained> => Promise.race([p, new Promise<Drained>(r => { const t = setTimeout(() => r({ drained: false, pending: ["(still running)"] }), 300); t.unref?.(); })]);
      const [j, t] = await Promise.all([grace(jobs), grace(tasks)]);
      if (!serverDone) pending.push("http connections still open");
      pending.push(...j.pending, ...t.pending);
    } else {
      const [, j, t] = settled.r;
      pending = [...j.pending, ...t.pending];
      limitHit = !j.drained || !t.drained;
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

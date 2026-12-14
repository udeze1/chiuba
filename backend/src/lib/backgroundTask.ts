// Default way to start work that is NOT awaited by the caller (a notification, an audit-log write, an outcome record, a
// cleanup that follows a response). It exists so that such work can never (a) crash the process with an unhandled
// rejection, (b) fail silently, or (c) be abandoned half-way by a shutdown that did not know it was running.
//
//   runInBackground("admin-action-log", () => logAdminAction({ ... }), { critical: true });
//
// What it does:  runs fn; if it throws or rejects, logs the failure (structured, redacted, with the task name) and, for a
//                critical task, also records a `background_task_failed` system event; tracks the task so shutdown can wait for it.
// What it does NOT do:  retry (a financial write must never be retried here), rethrow, or make an operation safe. The code
//                inside fn must still handle its own failures at the operation boundary (check `{ error }`, make writes
//                idempotent); this is the backstop for the failure nobody expected, not a substitute for handling it.
//
// Money rule: use it only for work that may be lost without harming the books. A balance movement is never started here;
// it is awaited by its route, atomic in the database, and recovered by the recovery jobs if the process dies.

import { logger } from "./logger";

type Reporter = (task: string, message: string) => PromiseLike<unknown> | void;

const tracked = new Map<symbol, string>();
let failures = 0;
let criticalReporter: Reporter | null = null;

/** Wired once at start-up (index.ts) to record critical failures as system events. Kept injectable so this module has no database dependency. */
export function setCriticalFailureReporter(reporter: Reporter | null): void { criticalReporter = reporter; }

export type BackgroundTaskOptions = {
  /** A failure of this task must be visible beyond the log (an audit trail, a safety record). */
  critical?: boolean;
  /** Small, non-secret context to include in the failure log (ids, never bodies or tokens). */
  context?: Record<string, unknown>;
};

export function runInBackground(name: string, fn: () => unknown, options: BackgroundTaskOptions = {}): void {
  const token = Symbol(name);
  tracked.set(token, name);
  let started: Promise<unknown>;
  try { started = Promise.resolve(fn()); }                  // a sync throw and a rejection take the same path
  catch (err) { started = Promise.reject(err); }

  started
    .catch((err: unknown) => { try { report(name, err, options); } catch { /* reporting itself must never become an unhandled rejection */ } })
    .finally(() => { tracked.delete(token); });
}

function report(name: string, err: unknown, options: BackgroundTaskOptions): void {
  failures++;
  const message = err instanceof Error ? err.message : String(err);
  logger.error(`Background task failed: ${name}`, { task: name, critical: options.critical === true, message, stack: err instanceof Error ? err.stack : undefined, ...(options.context ?? {}) });
  if (!options.critical || !criticalReporter) return;
  try {
    Promise.resolve(criticalReporter(name, message.slice(0, 300)))
      .catch((e: unknown) => logger.error("Could not record a critical background-task failure", { task: name, message: e instanceof Error ? e.message : String(e) }));
  } catch (e) {
    logger.error("Could not record a critical background-task failure", { task: name, message: e instanceof Error ? e.message : String(e) });
  }
}

/** Wait (bounded) for tracked background tasks. Used by the shared shutdown. */
export async function waitForBackgroundTasks(timeoutMs: number, pollMs = 50): Promise<{ drained: boolean; pending: string[] }> {
  const deadline = Date.now() + timeoutMs;
  while (tracked.size > 0 && Date.now() < deadline) await new Promise(r => setTimeout(r, pollMs));
  return { drained: tracked.size === 0, pending: [...tracked.values()] };
}

export function backgroundTaskStats(): { running: number; failed: number } { return { running: tracked.size, failed: failures }; }

// The database half of GET /health, separated so it can be tested without a server or a database.
//
// Two properties a monitor needs and the first version lacked:
//   1. it ANSWERS within a bound: if the database hangs, /health returns 503 after `timeoutMs` instead of hanging until the
//      monitor or load balancer gives up (a hung health check looks like an outage of the app itself, and restarts a healthy
//      process);
//   2. it never hands the database's own error text to an unauthenticated caller (the route is public). The detail goes to the
//      log; the response says only that the database check failed.

export type DbProbeResult =
  | { ok: true; latencyMs: number }
  | { ok: false; latencyMs: number; reason: "timeout" | "error"; detail: string };

export const DEFAULT_HEALTH_TIMEOUT_MS = 5_000;

export async function probeDatabase(
  check: () => PromiseLike<{ error: { message: string } | null }>,
  timeoutMs: number = DEFAULT_HEALTH_TIMEOUT_MS,
  now: () => number = Date.now,
): Promise<DbProbeResult> {
  const start = now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">(resolve => { timer = setTimeout(() => resolve("timeout"), timeoutMs); });
  try {
    const outcome = await Promise.race([Promise.resolve(check()), timeout]);
    if (outcome === "timeout") return { ok: false, latencyMs: now() - start, reason: "timeout", detail: `no answer within ${timeoutMs} ms` };
    if (outcome.error) return { ok: false, latencyMs: now() - start, reason: "error", detail: outcome.error.message };
    return { ok: true, latencyMs: now() - start };
  } catch (err) {
    return { ok: false, latencyMs: now() - start, reason: "error", detail: err instanceof Error ? err.message : "database check threw" };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Reads the application-level signals the rules need. Every read is a small, read-only query on existing tables (no write, no money function, no provider
// call in mock mode). A read that fails returns null WITH a reason: the engine then treats the signal as unknown, never as healthy.

import type { SignalValue } from "./monitoringEngine";
import { ESSENTIAL_JOBS } from "../jobAlerting";

export type Db = { from: (table: string) => any };   // the Supabase client shape this file needs; a stub in tests

const ok = (value: number): SignalValue => ({ value });
const unknown = (reason: string, expectedUnknown = false): SignalValue => ({ value: null, reason, expectedUnknown });
const minutesAgo = (m: number, now: number) => new Date(now - m * 60_000).toISOString();

async function count(build: () => PromiseLike<{ count: number | null; error: { message: string } | null }>, what: string): Promise<SignalValue> {
  try { const { count: c, error } = await build(); return error ? unknown(`${what}: ${error.message.slice(0, 80)}`) : ok(c ?? 0); }
  catch (err) { return unknown(`${what}: ${(err as Error).message?.slice(0, 80) ?? "read failed"}`); }
}

export type CollectorOptions = { schedulerEnabled: boolean; providerMode: "mock" | "live"; loadProviderFailurePct?: () => Promise<number | null> };

export async function collectDbSignals(db: Db, opts: CollectorOptions, now: number = Date.now()): Promise<Record<string, SignalValue>> {
  const head = { count: "exact" as const, head: true };
  const out: Record<string, SignalValue> = {};
  const [restarts, failed, pending, reconCrit, reconHigh, integrity, jobs] = await Promise.all([
    count(() => db.from("system_events_aggregated").select("id", head).eq("event_type", "backend_started").gte("created_at", minutesAgo(60, now)), "restarts"),
    count(() => db.from("transactions").select("id", head).eq("status", "failed").gte("created_at", minutesAgo(15, now)), "failed transactions"),
    count(() => db.from("transactions").select("id", head).eq("status", "pending").in("transaction_type", ["withdrawal", "airtime", "data", "bill", "transfer"]).lt("created_at", minutesAgo(30, now)), "pending payments"),
    count(() => db.from("reconciliation_mismatches").select("id", head).eq("resolved", false).eq("severity", "critical"), "critical mismatches"),
    count(() => db.from("reconciliation_mismatches").select("id", head).eq("resolved", false).eq("severity", "high"), "high mismatches"),
    count(() => db.from("system_events_aggregated").select("id", head).eq("status", "open").eq("severity", "critical"), "critical integrity events"),
    opts.schedulerEnabled
      ? (async (): Promise<SignalValue> => {
          try {
            const { data, error } = await db.from("scheduler_runs").select("job_name").eq("status", "failed").gte("started_at", minutesAgo(30, now)).in("job_name", [...ESSENTIAL_JOBS]).limit(500);
            if (error) return unknown(`scheduler: ${error.message.slice(0, 80)}`);
            return ok(new Set((data ?? []).map((r: { job_name: string }) => r.job_name)).size);
          } catch (err) { return unknown(`scheduler: ${(err as Error).message?.slice(0, 80) ?? "read failed"}`); }
        })()
      : Promise.resolve(unknown("the scheduler is switched off in this environment (SCHEDULER_ENABLED=false): no job result exists to judge", true)),
  ]);
  out["app.restarts_last_hour"] = restarts; out["tx.failed_15m"] = failed; out["tx.pending_over_30m"] = pending;
  out["recon.open_critical"] = reconCrit; out["recon.open_high"] = reconHigh; out["integrity.open_critical"] = integrity; out["sched.essential_unhealthy"] = jobs;
  if (opts.providerMode === "mock") out["provider.failure_rate_pct"] = unknown("the payment provider is in mock mode: its calls say nothing about the real provider", true);
  else {
    try { const pct = opts.loadProviderFailurePct ? await opts.loadProviderFailurePct() : null; out["provider.failure_rate_pct"] = pct === null ? unknown("too few provider calls in the last hour to judge") : ok(pct); }
    catch (err) { out["provider.failure_rate_pct"] = unknown(`provider: ${(err as Error).message?.slice(0, 80) ?? "read failed"}`); }
  }
  return out;
}

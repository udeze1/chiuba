import { supabase } from "./supabase";

// The money-integrity report scans the whole ledger (about 0.6-3 s on Chiuba-dev). The Command Center asks for it from two places (the control tile and its drill-down), and every open dashboard asks again on
// every refresh. Measured on Chiuba-dev 2026-11-12: 1, 4 and 8 simultaneous calls answered in 2-3 s, but 12 simultaneous calls ALL failed with a statement timeout after about 20 s, because concurrent
// whole-ledger scans compete for the same small instance. The control then (correctly) showed "unknown", but nothing should be able to start an unbounded number of identical scans.
//
// This shares ONE computation between simultaneous callers (single-flight) and reuses a successful answer for a short time. It never caches a failure or a malformed answer, so an error is reported as an
// error to everyone who was waiting and the next call tries again; it cannot turn "could not be measured" into "clean". The answer carries the time it was computed so the page can show its real age.

export type IntegrityReport = { verdict?: string; needs_attention?: string[] } & Record<string, unknown>;
export type SharedIntegrityReport = { data: IntegrityReport | null; error: { message: string } | null; computedAt: Date; shared: boolean };
export type IntegrityReportArgs = { overdueMinutes?: number; sample?: number; excludeTestFixtures?: boolean };

export const INTEGRITY_REPORT_TTL_MS = 30_000;

const inflight = new Map<string, Promise<SharedIntegrityReport>>();
const cache = new Map<string, SharedIntegrityReport>();

type Rpc = (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;

export async function getSharedIntegrityReport(args: IntegrityReportArgs = {}, nowMs: number = Date.now()): Promise<SharedIntegrityReport> {
  const overdueMinutes = args.overdueMinutes ?? 60, sample = args.sample ?? 0, excludeTestFixtures = args.excludeTestFixtures ?? false;
  const key = `${overdueMinutes}|${sample}|${excludeTestFixtures}`;

  const hit = cache.get(key);
  if (hit && nowMs - hit.computedAt.getTime() < INTEGRITY_REPORT_TTL_MS) return { ...hit, shared: true };
  const running = inflight.get(key);
  if (running) return running.then((r) => ({ ...r, shared: true }));

  const run = (async (): Promise<SharedIntegrityReport> => {
    try {
      const { data, error } = await (supabase as unknown as { rpc: Rpc }).rpc("money_integrity_report", { p_overdue_minutes: overdueMinutes, p_sample: sample, p_exclude_test_fixtures: excludeTestFixtures });
      const result: SharedIntegrityReport = { data: (data as IntegrityReport | null) ?? null, error: error ?? null, computedAt: new Date(), shared: false };
      // only a complete, understood answer is reused; anything else is passed on once and never remembered
      if (!result.error && result.data && Array.isArray(result.data.needs_attention)) cache.set(key, result); else cache.delete(key);
      return result;
    } catch (err) {
      cache.delete(key);
      return { data: null, error: { message: err instanceof Error ? err.message : String(err) }, computedAt: new Date(), shared: false };
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, run);
  return run;
}

/** Test helper only: forget everything remembered. */
export function resetSharedIntegrityReportForTests(): void { inflight.clear(); cache.clear(); }

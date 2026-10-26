import { REQUIRED_CHECKS, type RunType } from "./reconciliation";
import { RECONCILIATION_GROUPS, SETTLEMENT_BATCH_CRON, COVERAGE_WATCHDOG_CRON } from "./reconciliationSchedule";

// Decides, from the scheduler's and the reconciliation engine's OWN run logs for one night, whether the nightly reconciliation
// ran unattended and completely. Pure: the rows go in, a verdict and the evidence behind it come out. It is what
// scripts/verify_scheduler_evidence.ts runs against a real project; a unit test of the scheduler cannot stand in for that.
//
// "Night" is a Nigerian (WAT, UTC+1, no daylight saving) calendar date. Every job must have run exactly once close to its
// scheduled minute, finished successfully inside its own timeout, and never overlapped another reconciliation job; every
// required check must have a completed run; and the slowest measured checks must leave real headroom inside their budget.

export type SchedulerRunRow = { job_name: string; status: string; started_at: string; completed_at: string | null; duration_ms: number | null; errors?: unknown };
export type ReconRunRow = { id: string; run_type: string; status: string; started_at: string; completed_at: string | null; metadata?: { checks_run?: string[]; error?: string } | null };
export type EvidenceItem = { id: string; ok: boolean; detail: string };
export type EvidenceReport = {
  ok: boolean;
  watDate: string;
  items: EvidenceItem[];
  /** seconds each check took on this night, from single-check runs (null = no completed run) */
  runtimeSeconds: Record<string, number | null>;
};

const WAT_OFFSET_MS = 3_600_000;
/** A job must start within this long of its scheduled minute (cron plus event-loop and lock latency). */
export const START_TOLERANCE_MS = 10 * 60_000;
/** Budgets must be at least this many times the measured runtime of the group's checks. */
export const HEADROOM_FACTOR = 2;

const cronMinuteOfDay = (cron: string) => { const [m, h] = cron.split(" "); return Number(h) * 60 + Number(m); };

/** The UTC instant of a WAT date's minute-of-day. */
export function watInstant(watDate: string, minuteOfDay: number): number {
  const [y, mo, d] = watDate.split("-").map(Number);
  return Date.UTC(y, mo - 1, d, 0, 0, 0) + minuteOfDay * 60_000 - WAT_OFFSET_MS;
}

type Expected = { name: string; minuteOfDay: number; timeoutMs: number; budgetMs?: number; checks?: RunType[] };
const EXPECTED_JOBS = (): Expected[] => [
  ...RECONCILIATION_GROUPS.map(g => ({ name: g.name, minuteOfDay: g.startMinuteOfDay, timeoutMs: g.timeoutMs, budgetMs: g.budgetMs, checks: g.types })),
  { name: "settlement_batch_processing", minuteOfDay: cronMinuteOfDay(SETTLEMENT_BATCH_CRON), timeoutMs: 5 * 60_000 },
  { name: "reconciliation_coverage_watchdog", minuteOfDay: cronMinuteOfDay(COVERAGE_WATCHDOG_CRON), timeoutMs: 2 * 60_000 },
];

export function evaluateSchedulerEvidence(input: { watDate: string; schedulerRuns: SchedulerRunRow[]; reconRuns: ReconRunRow[] }): EvidenceReport {
  const { watDate } = input;
  const items: EvidenceItem[] = [];
  const add = (id: string, ok: boolean, detail: string) => items.push({ id, ok, detail });
  const windowStart = watInstant(watDate, 1 * 60 + 30), windowEnd = watInstant(watDate, 5 * 60);
  const inWindow = (iso: string) => { const t = Date.parse(iso); return t >= windowStart && t <= windowEnd; };

  const intervals: Array<{ name: string; start: number; end: number }> = [];
  for (const job of EXPECTED_JOBS()) {
    const runs = input.schedulerRuns.filter(r => r.job_name === job.name && inWindow(r.started_at));
    const scheduled = watInstant(watDate, job.minuteOfDay);
    if (runs.length === 0) { add(`${job.name}: ran`, false, `no run between 01:30 and 05:00 WAT on ${watDate}: the job did not execute`); continue; }
    add(`${job.name}: ran exactly once`, runs.length === 1, runs.length === 1 ? "one run" : `${runs.length} runs in the window (a lock should allow one)`);
    const run = runs[0];
    const lateMs = Date.parse(run.started_at) - scheduled;
    add(`${job.name}: started on time`, Math.abs(lateMs) <= START_TOLERANCE_MS, `started ${Math.round(lateMs / 1000)}s after its scheduled minute`);
    add(`${job.name}: completed successfully`, run.status === "completed", run.status === "completed" ? "completed" : `status ${run.status}${run.errors ? `: ${JSON.stringify(run.errors).slice(0, 200)}` : ""}`);
    const durationMs = run.duration_ms ?? (run.completed_at ? Date.parse(run.completed_at) - Date.parse(run.started_at) : null);
    add(`${job.name}: finished inside its timeout`, durationMs !== null && durationMs <= job.timeoutMs, durationMs === null ? "no duration recorded" : `${Math.round(durationMs / 1000)}s of ${Math.round(job.timeoutMs / 1000)}s`);
    if (durationMs !== null) intervals.push({ name: job.name, start: Date.parse(run.started_at), end: Date.parse(run.started_at) + durationMs });
  }

  const overlapping = [];
  for (let i = 0; i < intervals.length; i++) for (let j = i + 1; j < intervals.length; j++) {
    if (intervals[i].start < intervals[j].end && intervals[j].start < intervals[i].end) overlapping.push(`${intervals[i].name} and ${intervals[j].name}`);
  }
  add("no two reconciliation jobs overlapped", overlapping.length === 0, overlapping.length === 0 ? `${intervals.length} jobs, none overlapping` : `overlap: ${overlapping.join("; ")}`);

  const runtimeSeconds: Record<string, number | null> = {};
  for (const check of REQUIRED_CHECKS) {
    const completed = input.reconRuns.filter(r => r.status === "completed" && inWindow(r.started_at)
      && (r.metadata?.checks_run?.includes(check) || r.run_type === check));
    add(`check ${check}: completed`, completed.length > 0, completed.length > 0 ? "a completed run covers it" : `no completed run in the window${input.reconRuns.some(r => r.run_type === check && r.status === "failed" && inWindow(r.started_at)) ? " (a run FAILED)" : ""}`);
    const single = completed.find(r => r.run_type === check && r.completed_at);
    runtimeSeconds[check] = single ? Math.round((Date.parse(single.completed_at as string) - Date.parse(single.started_at)) / 1000) : null;
  }

  for (const g of RECONCILIATION_GROUPS) {
    const times = g.types.map(t => runtimeSeconds[t]);
    if (times.some(t => t === null)) { add(`${g.name}: headroom`, false, "cannot be judged: at least one check has no measured runtime tonight"); continue; }
    const totalMs = (times as number[]).reduce((a, b) => a + b, 0) * 1000;
    add(`${g.name}: budget has ${HEADROOM_FACTOR}x headroom`, totalMs * HEADROOM_FACTOR <= g.budgetMs,
      `measured ${Math.round(totalMs / 1000)}s, budget ${Math.round(g.budgetMs / 1000)}s (needs at most ${Math.round(g.budgetMs / HEADROOM_FACTOR / 1000)}s)`);
  }

  return { ok: items.every(i => i.ok), watDate, items, runtimeSeconds };
}

/** Budgets suggested from measured runtimes: HEADROOM_FACTOR times the group's total, rounded up to 5 minutes, never below 5. */
export function suggestBudgetsMinutes(runtimeSeconds: Record<string, number | null>): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const g of RECONCILIATION_GROUPS) {
    const times = g.types.map(t => runtimeSeconds[t]);
    out[g.name] = times.some(t => t === null) ? null : Math.max(5, Math.ceil(((times as number[]).reduce((a, b) => a + b, 0) * HEADROOM_FACTOR) / 60 / 5) * 5);
  }
  return out;
}

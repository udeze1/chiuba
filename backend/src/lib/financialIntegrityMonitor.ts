import crypto from "crypto";
import { supabase } from "./supabase";
import { alertOpsAdmins } from "./opsAlerts";

// LR-016 (Day 16): the financial-integrity monitor as an OPERATING control, built on the existing scheduler (lib/scheduler.ts: lock, run record in scheduler_runs, timeout, abandoned-run cleanup, essential-job paging)
// and the existing ops alert path (lib/opsAlerts.ts alertOpsAdmins -> canonical event -> notification pipeline). No new infrastructure, table or service.
//
// WHAT RUNS: the database function public.financial_integrity_report(), which is STABLE (read-only by construction). This job NEVER repairs, edits or reverses anything. Its only write is ONE record per run in
// reconciliation_runs (run_type 'financial_integrity'), which is exactly what the monitor's own check F21 looks for ("a completed financial_integrity run in the last 36 hours").
//   - financial_integrity_monitor          nightly: runs the report, validates it is COMPLETE (every declared check executed, none failed), records the run, alerts on CRITICAL findings.
//   - financial_integrity_monitor_watchdog every 6 hours: proves the monitor is current. A missing run (none within 30 hours), a run that failed, or a run that started and never completed fails the watchdog job, which pages through the
//                                           same essential-job path every other money job uses. A stale success is never treated as current evidence.
// ALERTS (no customer data: finding identifiers and counts only):
//   critical findings -> one alert to the active admins when the set of critical findings CHANGES (fingerprint), and a reminder at most every 72 hours while it stays critical; never one alert per run for the same unchanged set.
//   an alert that reaches nobody is recorded as NOT delivered, is NOT counted as sent, fails the job (so it is paged and visible) and is retried on the next run because the fingerprint is not marked as alerted.
//   a monitor failure (rpc error, incomplete report, timeout) is a job failure -> the scheduler's existing essential-job page.

export const MONITOR_RUN_TYPE = "financial_integrity";
export const MONITOR_JOB = "financial_integrity_monitor";
export const MONITOR_WATCHDOG_JOB = "financial_integrity_monitor_watchdog";
export const MONITOR_CRON = "20 2 * * *";            // 02:20 Africa/Lagos nightly
export const MONITOR_WATCHDOG_CRON = "40 */6 * * *"; // 00:40, 06:40, 12:40, 18:40 Africa/Lagos
export const MONITOR_TIMEOUT_MS = 5 * 60 * 1000;
export const MONITOR_MAX_AGE_HOURS = 30;
export const MONITOR_REMINDER_HOURS = 72;
export const MONITOR_LIMIT_PER_CHECK = 20;

export type MonitorCheck = { key: string; severity?: string; executed?: boolean; findings?: number; error?: string | null };
export type MonitorFinding = { finding_key: string; severity?: string; domain?: string };
export type MonitorReport = {
  complete?: boolean; declared_checks?: number; executed_checks?: number; failed_checks?: number; verdict?: string;
  counts?: { open_critical?: number; open_high?: number; open_medium?: number; accepted_known_exceptions?: number; total?: number };
  checks?: MonitorCheck[]; findings?: MonitorFinding[];
};

/** Problems that make a report unusable as evidence. Empty array = the report is complete. */
export function reportProblems(r: MonitorReport | null | undefined): string[] {
  const p: string[] = [];
  if (!r || typeof r !== "object") return ["the monitor returned no report"];
  if (r.complete !== true) p.push("the report says it is not complete");
  if (typeof r.declared_checks !== "number" || typeof r.executed_checks !== "number" || r.declared_checks <= 0) p.push("the report does not state how many checks were declared and executed");
  else if (r.executed_checks !== r.declared_checks) p.push(`only ${r.executed_checks} of ${r.declared_checks} checks executed`);
  if ((r.failed_checks ?? 0) > 0) p.push(`${r.failed_checks} check(s) failed to run`);
  const failed = (r.checks ?? []).filter(c => c.error).map(c => c.key);
  if (failed.length) p.push(`checks with an error: ${failed.join(", ")}`);
  if (typeof r.verdict !== "string") p.push("the report has no verdict");
  return p;
}

/** Stable fingerprint of what is currently wrong: the findings per check and the identifiers of the critical findings. Changes when something new appears or something clears. */
export function fingerprintOf(r: MonitorReport): string {
  const perCheck = (r.checks ?? []).filter(c => (c.findings ?? 0) > 0).map(c => `${c.key}:${c.findings}`).sort();
  const criticalKeys = (r.findings ?? []).filter(f => f.severity === "critical").map(f => f.finding_key).sort();
  return crypto.createHash("sha256").update(JSON.stringify({ perCheck, criticalKeys })).digest("hex").slice(0, 32);
}

export type LastRun = { completedAt: string | null; alertedFingerprint?: string | null; alertedAt?: string | null } | null;

export function decideAlert(params: { verdict: string; openCritical: number; fingerprint: string; last: LastRun; now: Date; reminderHours?: number }): { alert: boolean; reason: string } {
  const { verdict, openCritical, fingerprint, last, now } = params; const reminderMs = (params.reminderHours ?? MONITOR_REMINDER_HOURS) * 3_600_000;
  if (verdict !== "critical" && openCritical <= 0) return { alert: false, reason: "no critical findings" };
  if (!last || !last.alertedFingerprint) return { alert: true, reason: "critical findings and no alert has been delivered for them yet" };
  if (last.alertedFingerprint !== fingerprint) return { alert: true, reason: "the set of findings changed since the last delivered alert" };
  const at = last.alertedAt ? Date.parse(last.alertedAt) : NaN;
  if (!Number.isFinite(at) || now.getTime() - at >= reminderMs) return { alert: true, reason: `still critical; reminder after ${params.reminderHours ?? MONITOR_REMINDER_HOURS} hours` };
  return { alert: false, reason: "unchanged critical findings already alerted within the reminder window" };
}

export type MonitorDeps = {
  now: () => Date;
  report: () => Promise<{ data: MonitorReport | null; error: { message: string } | null }>;
  lastCompletedRun: () => Promise<LastRun>;
  recordRun: (row: { status: "completed" | "failed"; startedAt: string; completedAt: string; metadata: Record<string, unknown> }) => Promise<{ error: { message: string } | null }>;
  alert: (payload: Record<string, unknown>) => Promise<{ recipientCount: number; failedCount: number; reachedAnyone: boolean }>;
};

export function defaultDeps(): MonitorDeps {
  return {
    now: () => new Date(),
    report: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc("financial_integrity_report", { p_accepted_accounts: [], p_limit_per_check: MONITOR_LIMIT_PER_CHECK, p_accepted_keys: [] });
      return { data: (data ?? null) as MonitorReport | null, error: error ? { message: String(error.message) } : null };
    },
    lastCompletedRun: async () => {
      const { data } = await supabase.from("reconciliation_runs").select("completed_at, metadata").eq("run_type", MONITOR_RUN_TYPE).eq("status", "completed").order("completed_at", { ascending: false }).limit(1).maybeSingle();
      if (!data) return null;
      const m = (data.metadata ?? {}) as Record<string, unknown>;
      return { completedAt: (data.completed_at as string | null) ?? null, alertedFingerprint: (m.alerted_fingerprint as string | undefined) ?? null, alertedAt: (m.alerted_at as string | undefined) ?? null };
    },
    recordRun: async (row) => {
      const { error } = await supabase.from("reconciliation_runs").insert({ run_type: MONITOR_RUN_TYPE, status: row.status, started_at: row.startedAt, completed_at: row.completedAt, metadata: row.metadata });
      return { error: error ? { message: error.message } : null };
    },
    alert: (payload) => alertOpsAdmins("reconciliation_critical_finding", payload),
  };
}

export type MonitorJobResult = { success: boolean; errors: string[] };

export async function runFinancialIntegrityMonitor(deps: MonitorDeps = defaultDeps()): Promise<MonitorJobResult> {
  const started = deps.now(); const errors: string[] = [];
  const fail = async (why: string, extra: Record<string, unknown> = {}): Promise<MonitorJobResult> => {
    const rec = await deps.recordRun({ status: "failed", startedAt: started.toISOString(), completedAt: deps.now().toISOString(), metadata: { source: MONITOR_JOB, failure: why, ...extra } }).catch((e) => ({ error: { message: (e as Error).message } }));
    return { success: false, errors: [why, ...(rec.error ? [`the failed run could not be recorded: ${rec.error.message}`] : [])] };
  };
  let res; try { res = await deps.report(); } catch (e) { return fail(`the monitor could not be called: ${(e as Error).message}`); }
  if (res.error) return fail(`the monitor returned an error: ${res.error.message}`);
  const report = res.data; const problems = reportProblems(report);
  if (problems.length > 0 || !report) return fail(`the monitor report is not usable: ${problems.join("; ")}`, { declared: report?.declared_checks ?? null, executed: report?.executed_checks ?? null });

  const fingerprint = fingerprintOf(report); const openCritical = report.counts?.open_critical ?? 0; const last = await deps.lastCompletedRun().catch(() => null);
  const decision = decideAlert({ verdict: report.verdict ?? "", openCritical, fingerprint, last, now: deps.now() });
  const topFindings = (report.checks ?? []).filter(c => (c.findings ?? 0) > 0).sort((a, b) => (a.severity === "critical" ? -1 : 1) - (b.severity === "critical" ? -1 : 1) || (b.findings ?? 0) - (a.findings ?? 0)).slice(0, 12).map(c => ({ check: c.key, severity: c.severity, findings: c.findings }));
  const criticalIds = (report.findings ?? []).filter(f => f.severity === "critical").slice(0, 10).map(f => f.finding_key);
  let alertInfo: Record<string, unknown> = { attempted: false, reason: decision.reason };
  let alertedFingerprint = last?.alertedFingerprint ?? null; let alertedAt = last?.alertedAt ?? null;
  if (decision.alert) {
    const sent = await deps.alert({ runId: `${MONITOR_RUN_TYPE}-${started.toISOString()}`, runType: MONITOR_RUN_TYPE, source: MONITOR_JOB, runAt: started.toISOString(), verdict: report.verdict, criticalCount: openCritical, mismatchCount: report.counts?.total ?? 0, counts: report.counts ?? {}, topFindings, criticalFindingIds: criticalIds, reason: decision.reason, note: "Identifiers and counts only; no customer data." })
      .catch((e) => ({ recipientCount: 0, failedCount: 0, reachedAnyone: false, error: (e as Error).message }));
    alertInfo = { attempted: true, reason: decision.reason, reachedAnyone: sent.reachedAnyone, recipientCount: sent.recipientCount, failedCount: sent.failedCount };
    if (sent.reachedAnyone) { alertedFingerprint = fingerprint; alertedAt = deps.now().toISOString(); }
    else errors.push(`the critical-findings alert reached NOBODY (${sent.recipientCount} admin(s), ${sent.failedCount} hand-off failure(s)); it will be retried on the next run`);
  }
  const rec = await deps.recordRun({ status: "completed", startedAt: started.toISOString(), completedAt: deps.now().toISOString(), metadata: { source: MONITOR_JOB, verdict: report.verdict, counts: report.counts ?? {}, declared_checks: report.declared_checks, executed_checks: report.executed_checks, fingerprint, topFindings, alert: alertInfo, alerted_fingerprint: alertedFingerprint, alerted_at: alertedAt } });
  if (rec.error) errors.push(`the run record could not be written: ${rec.error.message}`);
  return { success: errors.length === 0, errors };
}

// ── Missing-run and stuck-run detection ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type FreshnessDeps = {
  now: () => Date;
  lastCompleted: () => Promise<{ completedAt: string } | null>;
  lastJobRun: () => Promise<{ status: string; startedAt: string } | null>;
  /** how many monitor runs are still marked 'running' although they started more than `olderThanMs` ago (any run, not only the latest) */
  stuckRunning: (olderThanMs: number) => Promise<number>;
};
export function defaultFreshnessDeps(): FreshnessDeps {
  return {
    now: () => new Date(),
    lastCompleted: async () => { const { data } = await supabase.from("reconciliation_runs").select("completed_at").eq("run_type", MONITOR_RUN_TYPE).eq("status", "completed").order("completed_at", { ascending: false }).limit(1).maybeSingle(); return data?.completed_at ? { completedAt: data.completed_at as string } : null; },
    stuckRunning: async (olderThanMs) => { const { count } = await supabase.from("scheduler_runs").select("id", { count: "exact", head: true }).eq("job_name", MONITOR_JOB).eq("status", "running").lt("started_at", new Date(Date.now() - olderThanMs).toISOString()); return count ?? 0; },
    lastJobRun: async () => { const { data } = await supabase.from("scheduler_runs").select("status, started_at").eq("job_name", MONITOR_JOB).order("started_at", { ascending: false }).limit(1).maybeSingle(); return data ? { status: String(data.status), startedAt: data.started_at as string } : null; },
  };
}
export async function checkMonitorFreshness(deps: FreshnessDeps = defaultFreshnessDeps(), maxAgeHours = MONITOR_MAX_AGE_HOURS): Promise<MonitorJobResult> {
  const now = deps.now().getTime(); const errors: string[] = [];
  const [done, job, stuck] = await Promise.all([deps.lastCompleted(), deps.lastJobRun(), deps.stuckRunning(MONITOR_TIMEOUT_MS * 2)]);
  if (!done) errors.push("no completed financial-integrity monitor run is recorded: the monitor has never run, or every run failed");
  else { const age = (now - Date.parse(done.completedAt)) / 3_600_000; if (!(age <= maxAgeHours)) errors.push(`the last completed financial-integrity run is ${Math.round(age)} hours old (limit ${maxAgeHours}): a run is MISSING; a stale success is not current evidence`); }
  if (job?.status === "failed" || job?.status === "timeout") errors.push(`the most recent scheduled monitor run ended '${job.status}'`);
  if (stuck > 0) errors.push(`${stuck} monitor run(s) started and never completed (still marked running well past the timeout)`);
  return { success: errors.length === 0, errors };
}

import { supabase } from "./supabase";

// Stage 1 evidence-divergence monitoring (docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md §15.1).
//
// Two jobs, both run by the EXISTING scheduler (scheduler.ts: one node-cron scheduler, scheduler_runs distributed lock and run log, throttled
// paging of the ops admins for essential jobs, system-event ingestion). Nothing here is a second scheduler or alerting system.
//
//   evidence_divergence_check     hourly. Calls the database function run_evidence_divergence_check(), then reads that run's findings.
//   evidence_divergence_watchdog  every 3 hours. Fails (and so pages) if the check has not demonstrably EXECUTED in the last 3 hours.
//
// READ-ONLY by construction. The only database function called is run_evidence_divergence_check(), which appends rows to the append-only
// evidence_divergence_findings table and changes nothing else (not the evidence log, not any financial or member record); the only table read
// here is evidence_divergence_findings, and scheduler_runs (the run log). A test pins that no other table or write is used.
//
// What the run log says (scheduler_runs.errors[0] begins with one of these markers):
//   (no errors, status completed)   the checker EXECUTED and found nothing.
//   "DIVERGENCE ..."                 the checker EXECUTED and found something: unexplained and known-capture-failure counts are kept apart.
//   "CHECKER_FAILED ..."             the checker did NOT complete (database error, timeout, unreadable findings). Never reported as clean.
// A run that never started or never finished leaves no completed row; the watchdog then fails: absence of evidence is not "clean".

export const EVIDENCE_CHECK_JOB = "evidence_divergence_check";
export const EVIDENCE_WATCHDOG_JOB = "evidence_divergence_watchdog";
export const EVIDENCE_WATCHDOG_WINDOW_HOURS = 3;
export const DIVERGENCE_MARKER = "DIVERGENCE";
export const CHECKER_FAILED_MARKER = "CHECKER_FAILED";

type JobResult = { success: boolean; errors: string[] };

export async function runEvidenceDivergenceMonitor(): Promise<JobResult> {
  let runId: string | null = null;
  try {
    const rpc = await supabase.rpc("run_evidence_divergence_check");
    if (rpc.error || !rpc.data || typeof rpc.data !== "string") {
      return { success: false, errors: [`${CHECKER_FAILED_MARKER}: the check did not return a run (${rpc.error?.message ?? "no run id returned"}); the evidence has NOT been verified`] };
    }
    runId = rpc.data;
    const { data: findings, error } = await supabase
      .from("evidence_divergence_findings")
      .select("kind, source_table")
      .eq("run_id", runId);
    if (error || !findings) {
      return { success: false, errors: [`${CHECKER_FAILED_MARKER}: run ${runId} executed but its findings could not be read (${error?.message ?? "no data"}); the result is UNKNOWN`] };
    }
    if (findings.length === 0) return { success: true, errors: [] };

    const count = (kind: string) => findings.filter((f: { kind: string }) => f.kind === kind).length;
    const known = count("known_capture_failure");
    const eventWithoutSource = count("event_without_source");
    const unexplained = findings.length - known - eventWithoutSource;   // everything that is not an explained capture failure or an orphan event
    const tables = [...new Set(findings.map((f: { source_table: string }) => f.source_table))].sort().join(",");
    return {
      success: false,
      errors: [`${DIVERGENCE_MARKER} run=${runId} unexplained=${unexplained} event_without_source=${eventWithoutSource} known_capture_failure=${known} tables=${tables}`],
    };
  } catch (e) {
    return { success: false, errors: [`${CHECKER_FAILED_MARKER}: ${(e as Error).message}${runId ? ` (run ${runId})` : ""}; the evidence has NOT been verified`] };
  }
}

/** True when a scheduler_runs row proves the checker EXECUTED to the end (clean, or finished and reported a divergence). */
export function proveCheckerExecuted(row: { status: string; errors: unknown }): boolean {
  if (row.status === "completed") return true;
  if (row.status !== "failed") return false;
  const first = Array.isArray(row.errors) ? String(row.errors[0] ?? "") : "";
  return first.startsWith(DIVERGENCE_MARKER);
}

export async function verifyEvidenceMonitorCoverage(now: Date = new Date(), windowHours = EVIDENCE_WATCHDOG_WINDOW_HOURS): Promise<{ ok: boolean; reason?: string }> {
  const since = new Date(now.getTime() - windowHours * 3_600_000).toISOString();
  const { data, error } = await supabase
    .from("scheduler_runs").select("status, errors, started_at")
    .eq("job_name", EVIDENCE_CHECK_JOB).gte("started_at", since).order("started_at", { ascending: false });
  if (error) return { ok: false, reason: `could not read the run log (${error.message}); the check's execution cannot be confirmed` };
  const rows = data ?? [];
  if (rows.some(proveCheckerExecuted)) return { ok: true };
  return {
    ok: false,
    reason: rows.length === 0
      ? `the evidence divergence check has not started in the last ${windowHours} hours (missed execution); the evidence has NOT been verified`
      : `the evidence divergence check started ${rows.length} time(s) in the last ${windowHours} hours but none completed (${rows.map(r => r.status).join(", ")}); the evidence has NOT been verified`,
  };
}

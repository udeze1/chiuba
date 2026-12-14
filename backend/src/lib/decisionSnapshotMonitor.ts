import { supabase } from "./supabase";
import { decisionSnapshotsEnabled } from "./decisionSnapshots";
import { REMOVAL_GAP_ACTION, GAP_RESOLVED_ACTION } from "./decisionSnapshotGaps";

// Stage 2 decision-snapshot gap monitoring (docs/STAGE2_DECISION_SNAPSHOTS_DESIGN.md section 8; register D-S2-03 "fail-open, but visible").
// Same shape as the Stage 1 evidence monitor (lib/evidenceMonitor.ts) and run by the EXISTING scheduler (one scheduler, scheduler_runs log, throttled paging of
// the ops admins for essential jobs). Two jobs:
//   decision_snapshot_gap_check     every 3 hours. Reports EVERY unresolved gap, with no look-back window:
//                                     1. a recorded Trust-capture failure (decision_snapshot_failures) with no snapshot under its key and no explicit resolution;
//                                     2. a Trust band that differs from the last snapshotted band (report_decision_snapshot_gaps, asked from the beginning of time);
//                                     3. a leader removal that proceeded without its snapshot (audit_logs gap record) with no explicit resolution.
//                                   Gaps FAIL the job (and so page); a check that could not run FAILS as CHECKER_FAILED.
//   decision_snapshot_gap_watchdog  every 6 hours. Distinguishes three states: DISABLED (skipped), FAILED (the check did not execute) and EXECUTED (ok).
// A gap stays visible until it is explicitly resolved (a snapshot exists under its key, the Trust reconciler ran, or resolveSnapshotGap wrote an attributed
// resolution row). Time never clears a gap. History is never changed: failure and gap rows are append-only; a resolution is another row.
// READ-ONLY: this module only reads. Reconciliation (reconcile_trust_snapshot_gap) and resolution (resolveSnapshotGap) are deliberate, separate actions.
// SWITCH OFF: nothing is recorded then, so there is nothing to check. Both jobs report SKIPPED (feature disabled): a distinct "skipped" run status, never
// "completed" or clean, and never a failure (no page). Once the switch is on, a missing migration shows up as CHECKER_FAILED, never as "clean".

export const SNAPSHOT_GAP_CHECK_JOB = "decision_snapshot_gap_check";
export const SNAPSHOT_GAP_WATCHDOG_JOB = "decision_snapshot_gap_watchdog";
export const SNAPSHOT_WATCHDOG_WINDOW_HOURS = 6;
export const GAPS_MARKER = "SNAPSHOT_GAPS";
export const CHECKER_FAILED_MARKER = "CHECKER_FAILED";
export const SKIPPED_MARKER = "SKIPPED_FEATURE_DISABLED";
export const SKIPPED_MESSAGE = `${SKIPPED_MARKER}: ENABLE_DECISION_SNAPSHOTS is not "true"; no decision-snapshot gap check was performed (this is NOT a clean result)`;
const FROM_THE_BEGINNING = "1970-01-01T00:00:00.000Z";
export const PAGE_SIZE = 500;
const KEY_CHUNK = 100;

export type MonitorResult = { success: boolean; skipped?: boolean; errors: string[] };

type Page = { data: any[] | null; error: { message: string } | null };
/** Reads every row, page by page, in a stable order; a page error aborts (the caller reports CHECKER_FAILED). Never stops at a row cap. */
async function readAll(label: string, page: (from: number, to: number) => PromiseLike<Page>): Promise<any[]> {
  const out: any[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await page(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`${label}: ${error.message}`);
    const rows = data ?? [];
    out.push(...rows);
    if (rows.length < PAGE_SIZE) return out;
  }
}
const chunks = <T,>(xs: T[], n: number): T[][] => { const o: T[][] = []; for (let i = 0; i < xs.length; i += n) o.push(xs.slice(i, i + n)); return o; };

/** A Trust band failure is also cleared by the Trust reconciler, which writes its late snapshot under this key. */
const lateKeyFor = (key: string) => (key.startsWith("trust_band_change:") ? `trust_band_change_late:${key.slice("trust_band_change:".length)}` : null);

type Gap = { kind: "capture_failure" | "trust_band_without_snapshot" | "leader_removal_without_snapshot"; key: string };

async function findUnresolvedGaps(): Promise<Gap[]> {
  // Explicit resolutions (small, but read completely).
  const resolvedRows = await readAll("resolution log", (a, b) => supabase.from("audit_logs").select("metadata").eq("action", GAP_RESOLVED_ACTION).order("created_at", { ascending: true }).order("id", { ascending: true }).range(a, b) as any);
  const resolved = new Set<string>(resolvedRows.map(r => r.metadata?.gap_key).filter((k: unknown): k is string => typeof k === "string"));

  // 1. Recorded capture failures, ALL of them (no look-back), oldest first, deduplicated by decision key; cleared by a snapshot under the key or an explicit resolution.
  const failures = await readAll("decision_snapshot_failures", (a, b) => supabase.from("decision_snapshot_failures").select("id, decision_key").order("id", { ascending: true }).range(a, b) as any);
  const failureKeys = [...new Set<string>(failures.map(f => f.decision_key).filter((k: unknown): k is string => typeof k === "string"))];
  const present = new Set<string>();
  for (const part of chunks(failureKeys.filter(k => !resolved.has(k)), KEY_CHUNK)) {
    const want = [...new Set(part.flatMap(k => [k, lateKeyFor(k)].filter((x): x is string => !!x)))];
    const { data, error } = await supabase.from("decision_snapshots").select("decision_key").in("decision_key", want);
    if (error) throw new Error(`decision_snapshots lookup: ${error.message}`);
    for (const r of data ?? []) present.add((r as any).decision_key);
  }
  const gaps: Gap[] = failureKeys.filter(k => !resolved.has(k) && !present.has(k) && !(lateKeyFor(k) && present.has(lateKeyFor(k)!))).map(key => ({ kind: "capture_failure", key }));

  // 2. Trust bands that changed without a snapshot (the database function, asked about the whole history; its capture_failure rows are ignored: 1. is stricter).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: bandRows, error: bandErr } = await (supabase as any).rpc("report_decision_snapshot_gaps", { p_since: FROM_THE_BEGINNING });
  if (bandErr || !Array.isArray(bandRows)) throw new Error(`the gap report did not run (${bandErr?.message ?? "no rows array"})`);
  for (const r of bandRows) if (r.gap_type === "trust_band_without_snapshot") gaps.push({ kind: "trust_band_without_snapshot", key: `trust_band:${r.subject_user_id}` });

  // 3. Leader removals that proceeded without a snapshot.
  const removals = await readAll("removal gap records", (a, b) => supabase.from("audit_logs").select("metadata").eq("action", REMOVAL_GAP_ACTION).order("created_at", { ascending: true }).order("id", { ascending: true }).range(a, b) as any);
  const seen = new Set<string>();
  for (const r of removals) {
    const key = r.metadata?.gap_key; if (typeof key !== "string" || seen.has(key)) continue; seen.add(key);
    if (!resolved.has(key)) gaps.push({ kind: "leader_removal_without_snapshot", key });
  }
  return gaps;
}

export async function runDecisionSnapshotGapCheck(_now: Date = new Date()): Promise<MonitorResult> {
  if (!decisionSnapshotsEnabled()) return { success: true, skipped: true, errors: [SKIPPED_MESSAGE] };
  try {
    const gaps = await findUnresolvedGaps();
    if (gaps.length === 0) return { success: true, errors: [] };
    const n = (k: Gap["kind"]) => gaps.filter(g => g.kind === k).length;
    return { success: false, errors: [`${GAPS_MARKER} unresolved=${gaps.length} capture_failures=${n("capture_failure")} trust_band_without_snapshot=${n("trust_band_without_snapshot")} leader_removals_without_snapshot=${n("leader_removal_without_snapshot")}; first=${gaps[0].key}; reconcile with reconcile_trust_snapshot_gap or resolve explicitly after review (register D-S2-03)`] };
  } catch (e) {
    return { success: false, errors: [`${CHECKER_FAILED_MARKER}: ${(e as Error).message}; decision snapshots have NOT been verified`] };
  }
}

/** True when a scheduler_runs row proves the check EXECUTED to the end (clean, or finished and reported gaps). A skipped (feature disabled) run proves nothing. */
export function proveGapCheckExecuted(row: { status: string; errors: unknown }): boolean {
  if (row.status === "completed") return true;
  if (row.status !== "failed") return false;
  const first = Array.isArray(row.errors) ? String(row.errors[0] ?? "") : "";
  return first.startsWith(GAPS_MARKER);
}

export type CoverageState = "disabled" | "executed" | "failed";
export async function verifyGapCheckCoverage(now: Date = new Date(), windowHours = SNAPSHOT_WATCHDOG_WINDOW_HOURS): Promise<{ ok: boolean; state: CoverageState; reason?: string }> {
  if (!decisionSnapshotsEnabled()) return { ok: true, state: "disabled", reason: `${SKIPPED_MARKER}: ENABLE_DECISION_SNAPSHOTS is not "true"; the gap check is not expected to run, so its execution was not verified (this is NOT a clean result)` };
  const since = new Date(now.getTime() - windowHours * 3_600_000).toISOString();
  const { data, error } = await supabase.from("scheduler_runs").select("status, errors, started_at").eq("job_name", SNAPSHOT_GAP_CHECK_JOB).gte("started_at", since).order("started_at", { ascending: false });
  if (error) return { ok: false, state: "failed", reason: `could not read the run log (${error.message}); the gap check's execution cannot be confirmed` };
  const rows = data ?? [];
  if (rows.some(proveGapCheckExecuted)) return { ok: true, state: "executed" };
  const skipped = rows.filter(r => r.status === "skipped").length;
  return {
    ok: false, state: "failed",
    reason: rows.length === 0
      ? `the decision-snapshot gap check has not started in the last ${windowHours} hours (missed execution); decision snapshots have NOT been verified`
      : skipped === rows.length
        ? `the switch is on but the gap check has only produced skipped (feature disabled) runs in the last ${windowHours} hours; it has not executed since the switch was enabled, so decision snapshots have NOT been verified`
        : `the decision-snapshot gap check started ${rows.length} time(s) in the last ${windowHours} hours but none completed (${rows.map(r => r.status).join(", ")}); decision snapshots have NOT been verified`,
  };
}

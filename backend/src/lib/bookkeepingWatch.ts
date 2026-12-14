import { supabase } from "./supabase";

// Makes persistent bookkeeping failures reach a person (docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md §17, R-052), using only what already exists:
//   * reportBookkeepingFailure() (lib/bookkeeping.ts) writes a `bookkeeping_write_failed` row to system_events_aggregated, status 'open';
//   * these two jobs run in the EXISTING scheduler; a job that returns success:false is paged to the active ops admins through the existing
//     scheduled_job_failure_alert event (scheduler.ts pageIfEssential, throttled to one page per job per 6 hours, and the throttle is released when
//     a page reaches nobody), and is also raised as a system event;
//   * ACKNOWLEDGEMENT is the existing PATCH /system/events/:id/status (manage_system permission): an event set to 'investigating' (someone has it) or 'resolved' no longer pages.
// No new notification event type, so the frozen event registry is untouched.
//
//   bookkeeping_failure_watch       every 15 min. Pages while an OPEN failure needs a person: any needs_reconciliation failure (money or its
//                                   records may be inconsistent), or a retry_next_run failure that has NOT healed within 2 hours.
//   bookkeeping_failure_escalation  hourly. A separate job (so it has its own page throttle and pages again): fails while any open failure is
//                                   older than 24 hours, i.e. nobody has acknowledged it.
// The page carries only counts, operation names, ages and record ids. Never the database error text (the `detail` field), amounts, names or contacts.
// A failure to READ the events is a failed job (the state is unknown), never a clean one.

export const BOOKKEEPING_WATCH_JOB = "bookkeeping_failure_watch";
export const BOOKKEEPING_ESCALATION_JOB = "bookkeeping_failure_escalation";
export const RETRY_GRACE_MS = 2 * 60 * 60 * 1000;
export const ESCALATE_AFTER_MS = 24 * 60 * 60 * 1000;
export const WATCH_MUST_HAVE_RUN_WITHIN_MS = 60 * 60 * 1000;       // checked by the escalation job (it runs hourly; the watch runs every 15 minutes)
export const ESCALATION_MUST_HAVE_RUN_WITHIN_MS = 3 * 60 * 60 * 1000; // checked by the watch job

type JobResult = { success: boolean; errors: string[] };
type OpenFailure = { id: string; created_at: string; entity_id: string | null; metadata: { operation?: string; next?: string; transactionId?: string } | null };

async function openFailures(): Promise<{ rows: OpenFailure[] } | { error: string }> {
  const { data, error } = await supabase
    .from("system_events_aggregated")
    .select("id, created_at, entity_id, metadata")
    .eq("event_type", "bookkeeping_write_failed")
    .eq("status", "open")
    .order("created_at", { ascending: true })
    .limit(500);
  if (error || !data) return { error: error?.message ?? "no data" };
  return { rows: data as OpenFailure[] };
}

/**
 * Missed-run detection: each of the two jobs checks that the OTHER one has demonstrably run recently (a completed run, or a run that finished and reported
 * its findings), so a stopped watch cannot go unnoticed behind a healthy escalation and vice versa. A peer that has never run is only a problem once this
 * job has itself been running for longer than the window (so a fresh start does not page). If the whole scheduler stops, neither runs: that needs an
 * external heartbeat (design doc §17).
 */
async function peerMissedRun(self: string, peer: string, withinMs: number, now: number): Promise<string | null> {
  const since = new Date(now - withinMs).toISOString();
  const recent = await supabase.from("scheduler_runs").select("status, errors, started_at").eq("job_name", peer).gte("started_at", since);
  if (recent.error) return `MISSED_RUN_CHECK_FAILED: could not read the run log for ${peer} (${recent.error.message})`;
  const ran = (recent.data ?? []).some(r => r.status === "completed" || (r.status === "failed" && Array.isArray(r.errors) && /^(BOOKKEEPING_FAILURES|UNACKNOWLEDGED_OVER_24H|CHECK_FAILED)/.test(String(r.errors[0] ?? ""))));
  if (ran) return null;
  const everPeer = await supabase.from("scheduler_runs").select("id", { count: "exact", head: true }).eq("job_name", peer);
  const mine = await supabase.from("scheduler_runs").select("started_at").eq("job_name", self).order("started_at", { ascending: true }).limit(1);
  const firstOfMine = mine.data?.[0]?.started_at ? new Date(mine.data[0].started_at as string).getTime() : now;
  if ((everPeer.count ?? 0) === 0 && now - firstOfMine < withinMs) return null;
  return `MISSED_RUN: ${peer} has not run in the last ${hours(withinMs)}h; bookkeeping failures may not be reaching anyone`;
}

const hours = (ms: number) => Math.max(0, Math.round(ms / 360_000) / 10);
const ref = (r: OpenFailure) => r.metadata?.transactionId ?? r.entity_id ?? r.id;

function summarise(label: string, rows: OpenFailure[], now: number): string {
  const ops = new Map<string, number>();
  for (const r of rows) ops.set(r.metadata?.operation ?? "unknown", (ops.get(r.metadata?.operation ?? "unknown") ?? 0) + 1);
  const needs = rows.filter(r => r.metadata?.next === "needs_reconciliation").length;
  const oldest = hours(now - new Date(rows[0].created_at).getTime());
  const top = [...ops.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, n]) => `${k}x${n}`).join(",");
  const ids = rows.slice(0, 5).map(ref).join(",");
  return `${label} open=${rows.length} needs_reconciliation=${needs} oldest=${oldest}h operations=${top} ids=${ids}`;
}

export async function runBookkeepingFailureWatch(now: Date = new Date()): Promise<JobResult> {
  const found = await openFailures();
  if ("error" in found) return { success: false, errors: [`CHECK_FAILED: the open bookkeeping failures could not be read (${found.error}); the state is UNKNOWN`] };
  const t = now.getTime();
  const pageable = found.rows.filter(r => r.metadata?.next === "needs_reconciliation" || t - new Date(r.created_at).getTime() >= RETRY_GRACE_MS);
  const missed = await peerMissedRun(BOOKKEEPING_WATCH_JOB, BOOKKEEPING_ESCALATION_JOB, ESCALATION_MUST_HAVE_RUN_WITHIN_MS, t);
  const errors = [
    ...(pageable.length > 0 ? [summarise("BOOKKEEPING_FAILURES", pageable, t) + " (set the event to investigating or resolved via PATCH /system/events/:id/status once someone has it)"] : []),
    ...(missed ? [missed] : []),
  ];
  return { success: errors.length === 0, errors };
}

export async function runBookkeepingFailureEscalation(now: Date = new Date()): Promise<JobResult> {
  const found = await openFailures();
  if ("error" in found) return { success: false, errors: [`CHECK_FAILED: the open bookkeeping failures could not be read (${found.error}); the state is UNKNOWN`] };
  const t = now.getTime();
  const stale = found.rows.filter(r => t - new Date(r.created_at).getTime() >= ESCALATE_AFTER_MS);
  const missed = await peerMissedRun(BOOKKEEPING_ESCALATION_JOB, BOOKKEEPING_WATCH_JOB, WATCH_MUST_HAVE_RUN_WITHIN_MS, t);
  const errors = [
    ...(stale.length > 0 ? [summarise("UNACKNOWLEDGED_OVER_24H", stale, t)] : []),
    ...(missed ? [missed] : []),
  ];
  return { success: errors.length === 0, errors };
}

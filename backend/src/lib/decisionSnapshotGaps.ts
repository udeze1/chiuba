import { supabase } from "./supabase";
import { reportBookkeepingFailure } from "./bookkeeping";
import type { SuccessorSnapshotFailure } from "./decisionSnapshots";

// Stage 2: durable, detectable records of decisions that ran WITHOUT their snapshot (register D-S2-02 / D-S2-03: "fail-open, but visible").
//
// Why this exists: decision_snapshot_failures can only be written by the Trust trigger inside the database, and the backend role has no write access to it. The
// one other fail-open decision, the automatic removal of a defaulting leader, therefore records its gap in the append-only audit_logs table (nothing in this
// file updates or deletes an audit row), keyed by `gap_key`. The gap monitor (decisionSnapshotMonitor.ts) reports every such gap until an explicit resolution row
// with the same gap_key exists. A resolution never edits or hides the original: both rows stay.

export const REMOVAL_GAP_ACTION = "decision_snapshot_not_recorded";
export const GAP_RESOLVED_ACTION = "decision_snapshot_gap_resolved";
export const leaderRemovalGapKey = (memberId: string) => `leader_removal:${memberId}`;

/**
 * Writes the gap record BEFORE the removal runs (so a crash after the removal cannot lose it). Never throws. Returns whether the durable record exists; if it does
 * not, the failure is escalated as a high-severity bookkeeping event instead (the removal still proceeds: the removal rule is not conditional on bookkeeping).
 */
export async function recordLeaderRemovalSnapshotGap(i: { groupId: string; memberId: string; userId: string; reason: string; failure: SuccessorSnapshotFailure }): Promise<boolean> {
  const metadata = {
    gap_key: leaderRemovalGapKey(i.memberId), decision_type: "leader_succession_ranking", request_key: `removal-${i.memberId}`,
    group_id: i.groupId, member_id: i.memberId, removal_reason: i.reason,
    snapshot_error: i.failure.message, snapshot_sqlstate: i.failure.sqlstate ?? null,
    // What was decided, kept so a reviewer can reconcile deliberately without guessing: the order the unrecorded rule used and the successor it chose.
    ranked_order: i.failure.rankedOrder, chosen_successor: i.failure.chosen,
    note: "removal proceeded without its decision snapshot; no successor logic was changed; reconcile deliberately (resolveSnapshotGap) after review",
  };
  let detail = "";
  try {
    const { error } = await supabase.from("audit_logs").insert({ action: REMOVAL_GAP_ACTION, user_id: i.userId, entity_type: "group_member", entity_id: i.memberId, metadata, created_at: new Date().toISOString() });
    if (!error) return true;
    detail = error.message;
  } catch (e) { detail = (e as Error).message; }
  reportBookkeepingFailure({ operation: "decision_snapshot.leader_removal_gap", moneyMoved: false, next: "needs_reconciliation", entityType: "group_members", entityId: i.memberId, detail: `leader removal proceeded without a snapshot AND the gap record could not be written: ${detail}` });
  return false;
}

/** The deliberate act that clears a gap from the monitor: an appended, attributed row. The original gap record is never changed. */
export async function resolveSnapshotGap(i: { gapKey: string; actorId: string; note: string }): Promise<{ ok: boolean; error?: string }> {
  if (!i.gapKey.trim() || !i.note.trim()) return { ok: false, error: "a gap key and a written note are required" };
  const { error } = await supabase.from("audit_logs").insert({ action: GAP_RESOLVED_ACTION, user_id: i.actorId, entity_type: "decision_snapshot_gap", entity_id: null, metadata: { gap_key: i.gapKey, note: i.note, resolved_at: new Date().toISOString() }, created_at: new Date().toISOString() });
  return error ? { ok: false, error: error.message } : { ok: true };
}

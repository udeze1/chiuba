import { supabase } from "./supabase";
import type { RotationInfo } from "./groupRotation";
import type { CompletionEvidence } from "./rotationCompletion";

// ── The permanent record of a completed rotation ─────────────────────────────
//
// When a rotation is verified complete this is written once and never edited:
// which rotation, which cycles, the evidence (verified Chiuba payouts kept
// separate from turns only attested by a leader), and who took part. It matters
// for two reasons:
//   - Renewal reopens the same group, which resets each member's per-rotation
//     fields (their membership returns from 'completed' to active/pending).
//     Their completed circle must not disappear with it, so scoring counts these
//     records (see lib/rotationCredit.ts).
//   - It is the audit trail for "did this rotation really finish".
// credit_eligible is false for a migrated group's initial rotation, which mixes
// pre-Chiuba history that cannot be verified (lib/migrationTrustBoundary.ts).

// When a renewed rotation is activated its row (created as 'forming' by renewal)
// becomes 'active'. A first rotation has no row until it completes, so there is
// nothing to update. A failure to update only affects this label, never money or
// the schedule, so it is logged rather than failing the activation.
export async function markRotationActive(groupId: string, rotation: RotationInfo, plannedCycles: number, startedAt: string): Promise<void> {
  if (rotation.rotationNumber <= 1) return;
  const { error } = await supabase.from("group_rotations")
    .update({ status: "active", planned_cycles: plannedCycles, started_at: startedAt })
    .eq("group_id", groupId).eq("rotation_number", rotation.rotationNumber).eq("status", "forming");
  if (error) console.error("[ROTATION] could not mark the rotation active:", error.message);
}

export async function recordCompletedRotation(p: {
  groupId: string;
  rotation: RotationInfo;
  plannedCycles: number;
  startedAt: string | null;
  evidence: CompletionEvidence;
  creditEligible: boolean;
  participants: string[];
}): Promise<void> {
  const kind = p.rotation.rotationNumber > 1 ? "renewal" : p.creditEligible ? "initial" : "migrated_initial";
  // A rotation already recorded as completed is history: its completion time, evidence and member rows are never rewritten
  // (renewal re-records the finished rotation as a safety net, and found this overwriting the original timestamp). Only a
  // rotation not yet recorded as completed is written here.
  const { data: existing, error: existingError } = await supabase
    .from("group_rotations").select("id, status").eq("group_id", p.groupId).eq("rotation_number", p.rotation.rotationNumber).maybeSingle();
  if (existingError) throw new Error(existingError.message);
  const alreadyCompleted = existing?.status === "completed";
  const { error: rotationError } = alreadyCompleted ? { error: null } : await supabase.from("group_rotations").upsert({
    group_id: p.groupId,
    rotation_number: p.rotation.rotationNumber,
    start_cycle: p.rotation.startCycle,
    planned_cycles: p.plannedCycles,
    status: "completed",
    kind,
    started_at: p.startedAt,
    completed_at: new Date().toISOString(),
    evidence: p.evidence,
  }, { onConflict: "group_id,rotation_number" });
  if (rotationError) throw new Error(rotationError.message);

  const { data: row, error: readError } = await supabase
    .from("group_rotations").select("id").eq("group_id", p.groupId).eq("rotation_number", p.rotation.rotationNumber).maybeSingle();
  if (readError || !row) throw new Error(readError?.message ?? "rotation record not found after writing it");

  const turnByUser = new Map<string, number>();
  for (const t of p.evidence.verifiedTurns) turnByUser.set(t.recipientUserId, t.cycleNumber);
  for (const t of p.evidence.attestedTurns) turnByUser.set(t.recipientUserId, t.cycleNumber);

  const rows = p.participants.map(userId => ({
    rotation_id: row.id,
    group_id: p.groupId,
    user_id: userId,
    outcome: "completed",
    credit_eligible: p.creditEligible,
    turn_cycle: turnByUser.get(userId) ?? null,
    turn_verified: p.evidence.verifiedTurns.some(t => t.recipientUserId === userId),
  }));
  if (rows.length === 0) return;
  // ignoreDuplicates: a member row that already exists is kept exactly as first written.
  const { error: membersError } = await supabase.from("group_rotation_members").upsert(rows, { onConflict: "rotation_id,user_id", ignoreDuplicates: true });
  if (membersError) throw new Error(membersError.message);
}

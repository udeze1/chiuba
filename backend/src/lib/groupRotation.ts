import { supabase } from "./supabase";

// ── Rotations of one group ───────────────────────────────────────────────────
//
// A group runs one rotation at a time: every member contributes and each is paid
// once. After a rotation completes, the SAME group can run another (renewal,
// lib/groupRenewal.ts). Cycle numbers keep counting up across rotations
// (rotation 1 = cycles 1..N, rotation 2 = N+1..N+M), so group_cycles and
// group_cycle_contributions keep their existing UNIQUE keys and every query keyed
// on (group, cycle number) keeps working unchanged.
//
// Which rotation is current lives in the new group_rotations table (the groups
// table is not altered). A group with no rotation rows, which is every group that
// has never been renewed, is rotation 1 starting at cycle 1: exactly how the
// system behaved before this existed. Until the migration creating the table is
// applied the same default applies. Any OTHER read error is thrown, never
// defaulted: a wrong rotation would give the wrong ranking seed or the wrong
// completion window.

export type RotationInfo = { rotationNumber: number; startCycle: number };
export const FIRST_ROTATION: RotationInfo = { rotationNumber: 1, startCycle: 1 };

export function isMissingRelation(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const msg = (error.message ?? "").toLowerCase();
  return error.code === "42P01" || error.code === "PGRST205" || error.code === "42703"
    || msg.includes("does not exist") || msg.includes("could not find the table") || msg.includes("schema cache");
}

export async function getRotationInfo(groupId: string): Promise<RotationInfo> {
  const { data, error } = await supabase
    .from("group_rotations")
    .select("rotation_number, start_cycle")
    .eq("group_id", groupId)
    .order("rotation_number", { ascending: false })
    .limit(1);
  if (error) {
    if (isMissingRelation(error)) return FIRST_ROTATION;
    throw new Error(`Could not read the group's rotation: ${error.message}`);
  }
  const row = (data ?? [])[0];
  return row ? { rotationNumber: row.rotation_number, startCycle: row.start_cycle } : FIRST_ROTATION;
}

// Rotation numbers for several groups at once (a tolerant read for scoring, which
// must keep working whether or not the table exists yet).
export async function getRotationNumbers(groupIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (groupIds.length === 0) return out;
  const { data, error } = await supabase.from("group_rotations").select("group_id, rotation_number").in("group_id", groupIds);
  if (error) {
    if (isMissingRelation(error)) return out;
    throw new Error(`Could not read rotations: ${error.message}`);
  }
  for (const r of data ?? []) out.set(r.group_id, Math.max(out.get(r.group_id) ?? 1, r.rotation_number));
  return out;
}

// Current rotation of several groups at once, for DISPLAY (a member's "cycle 2 of 5").
// Fail-soft: if it cannot be read the screens fall back to the stored cycle number.
export async function getRotationInfos(groupIds: string[]): Promise<Map<string, RotationInfo>> {
  const out = new Map<string, RotationInfo>();
  if (groupIds.length === 0) return out;
  const { data, error } = await supabase.from("group_rotations").select("group_id, rotation_number, start_cycle").in("group_id", groupIds);
  if (error) return out;
  for (const r of data ?? []) {
    const have = out.get(r.group_id);
    if (!have || r.rotation_number > have.rotationNumber) out.set(r.group_id, { rotationNumber: r.rotation_number, startCycle: r.start_cycle });
  }
  return out;
}

// The last cycle number of a rotation.
export const rotationEndCycle = (info: RotationInfo, plannedCycles: number) => info.startCycle - 1 + plannedCycles;
// A cycle number as the members see it: 1..N within the current rotation.
export const cycleWithinRotation = (info: RotationInfo, absoluteCycle: number) => absoluteCycle - info.startCycle + 1;

// The group's stored current_cycle counts on across rotations (rotation 2 of a 5-cycle group runs cycles 6..10), but anything
// measured against total_cycles_planned (one rotation's length) must use the position WITHIN the current rotation. A group
// with no rotation info, or still in rotation 1, is unchanged: its stored cycle already is its position. A renewed group that
// has not started its first cycle yet (current_cycle still the old rotation's last) is at position 0, never negative.
export function cycleInCurrentRotation(info: RotationInfo | undefined, storedCycle: number | null | undefined): number {
  const stored = storedCycle ?? 0;
  if (!info || info.rotationNumber <= 1) return stored;
  return Math.max(0, cycleWithinRotation(info, stored));
}

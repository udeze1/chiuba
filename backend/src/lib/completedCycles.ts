import { supabase } from "./supabase";

// Stage 3 completion / Area A: LIFETIME COMPLETED-CYCLE COUNTS (read-only).
//
// Answers, from the permanent rotation record (group_rotations + group_rotation_members, written once by recordCompletedRotation after
// evaluateRotationCompletion passed), two questions:
//   - for a USER: how many group cycles (full rotations / "circles") did they complete across every membership they ever had?
//   - for a GROUP: how many cycles has the group completed over its lifetime?
// A "completed cycle" here means a completed ROTATION: every member has had their turn, backed by the existing completion evidence. It is not a
// count of individual monthly/weekly contribution periods and it is not the lifetime counter on a membership row.
//
// VERIFIED and ATTESTED are never added together:
//   verified  a Chiuba-run rotation whose stored evidence shows one successful, ledger-backed payout turn for every planned cycle, each cycle and each
//             recipient distinct, nothing attested, and (for a user) the user's own turn is one of those verified turns.
//   attested  a rotation whose evidence includes any turn that only the leader's pre-Chiuba statement supports (migrated groups' initial rotation).
//             Reported separately, with how many of its turns Chiuba could verify, so it can never look like a fully verified completion.
//   rejected  a record marked completed whose own evidence does not prove it (missing/inconsistent evidence, duplicate cycles or recipients, fewer
//             verified turns than planned cycles). Not counted; listed with the reason, so nothing is silently dropped.
// History is kept: a member who later left or was removed still has the rotation they completed, a dissolved group keeps what it completed, and
// nothing here filters on the current status of the group or the membership. Duplicate rows are collapsed by their natural key.
// OBSERVER-ONLY: no decision module reads this (tests/intelligence/decision-consumers guards it). Nothing is written.

export const COMPLETED_CYCLES_VERSION = "completed-cycles-v1";

export type RotationRecordRow = {
  id: string; group_id: string; rotation_number: number; planned_cycles: number | null; status: string; kind: string;
  started_at?: string | null; completed_at: string | null; evidence: unknown;
};
export type RotationMemberRow = { rotation_id: string; group_id: string; user_id: string; outcome: string; credit_eligible: boolean | null; turn_cycle: number | null; turn_verified: boolean | null };

type Evidence = { startCycle?: number; endCycle?: number; verifiedTurns?: { cycleNumber: number; recipientUserId: string; transactionId?: string }[]; attestedTurns?: { cycleNumber: number; recipientUserId: string }[] };

export type RotationClass = "verified" | "attested" | "rejected";
export type RotationAssessment = {
  rotationId: string; groupId: string; rotationNumber: number; cls: RotationClass; reasons: string[];
  verifiedTurns: number; attestedTurns: number; plannedCycles: number | null; completedAt: string | null;
  verifiedRecipients: string[]; attestedRecipients: string[];
};

/** Pure: re-checks one stored rotation record against its own evidence. */
export function assessRotationRecord(r: RotationRecordRow): RotationAssessment {
  const ev = (r.evidence && typeof r.evidence === "object" ? r.evidence : null) as Evidence | null;
  const base = { rotationId: r.id, groupId: r.group_id, rotationNumber: r.rotation_number, plannedCycles: r.planned_cycles, completedAt: r.completed_at };
  const reasons: string[] = [];
  const verified = Array.isArray(ev?.verifiedTurns) ? ev!.verifiedTurns! : [];
  const attested = Array.isArray(ev?.attestedTurns) ? ev!.attestedTurns! : [];
  if (r.status !== "completed") reasons.push(`the rotation is ${r.status}, not completed`);
  if (!r.completed_at) reasons.push("no completion time is recorded");
  if (!ev) reasons.push("no completion evidence is stored");
  const turns = [...verified, ...attested];
  if (ev && turns.length === 0) reasons.push("the evidence lists no turns");
  if (new Set(turns.map(t => t.cycleNumber)).size !== turns.length) reasons.push("a cycle appears more than once in the evidence");
  if (new Set(turns.map(t => t.recipientUserId)).size !== turns.length) reasons.push("a member holds more than one turn in the evidence");
  if (r.planned_cycles != null && ev && turns.length !== r.planned_cycles) reasons.push(`the evidence has ${turns.length} turn(s) but ${r.planned_cycles} cycle(s) were planned`);
  if (verified.some(t => !t.transactionId)) reasons.push("a verified turn has no payout transaction reference");
  if (new Set(verified.map(t => t.transactionId)).size !== verified.length) reasons.push("two verified turns share one payout transaction");
  const out = { ...base, verifiedTurns: verified.length, attestedTurns: attested.length, verifiedRecipients: verified.map(t => t.recipientUserId), attestedRecipients: attested.map(t => t.recipientUserId) };
  if (reasons.length) return { ...out, cls: "rejected", reasons };
  return { ...out, cls: attested.length > 0 ? "attested" : "verified", reasons: [] };
}

export type CycleCounts = {
  version: string;
  verified: number;                 // fully Chiuba-verified completions
  attested: number;                 // completions resting wholly or partly on pre-Chiuba attestation (never merged into `verified`)
  rejected: number;                 // recorded as completed but not proven by their own evidence (not counted)
  attestedPartiallyVerifiedTurns: number;
  sources: { verified: string[]; attested: string[]; rejected: { rotationId: string; reasons: string[] }[] };   // rotation ids: the audit trail
  definition: string;
  notes: string[];
};

const DEFINITION = "A completed cycle is a completed rotation (every member has had their turn). Verified = Chiuba-run with ledger-backed payouts for every cycle; attested = includes turns supported only by a leader's pre-Chiuba statement. The two are reported separately and never added.";

function emptyCounts(notes: string[] = []): CycleCounts {
  return { version: COMPLETED_CYCLES_VERSION, verified: 0, attested: 0, rejected: 0, attestedPartiallyVerifiedTurns: 0, sources: { verified: [], attested: [], rejected: [] }, definition: DEFINITION, notes };
}

/** Pure: collapse duplicate rotation rows (same group + rotation number) keeping the earliest-completed, then assess each. */
function dedupeRotations(rows: RotationRecordRow[]): { kept: RotationRecordRow[]; duplicates: number } {
  const byKey = new Map<string, RotationRecordRow>();
  let duplicates = 0;
  for (const r of rows) {
    const k = `${r.group_id}#${r.rotation_number}`; const have = byKey.get(k);
    if (!have) { byKey.set(k, r); continue; }
    duplicates++;
    if ((r.completed_at ?? "9") < (have.completed_at ?? "9")) byKey.set(k, r);
  }
  return { kept: [...byKey.values()].sort((a, b) => a.id.localeCompare(b.id)), duplicates };
}

/** Pure: lifetime count for ONE GROUP from its rotation records. */
export function countGroupCycles(rotations: RotationRecordRow[]): CycleCounts {
  const { kept, duplicates } = dedupeRotations(rotations);
  const c = emptyCounts(duplicates ? [`${duplicates} duplicate rotation row(s) for the same rotation number were collapsed`] : []);
  for (const r of kept) {
    if (r.status !== "completed") continue;    // forming/active rotations are simply not completed yet: not rejected, not counted
    const a = assessRotationRecord(r);
    if (a.cls === "verified") { c.verified++; c.sources.verified.push(r.id); }
    else if (a.cls === "attested") { c.attested++; c.attestedPartiallyVerifiedTurns += a.verifiedTurns; c.sources.attested.push(r.id); }
    else { c.rejected++; c.sources.rejected.push({ rotationId: r.id, reasons: a.reasons }); }
  }
  return c;
}

/** Pure: lifetime count for ONE USER across every group, from the rotation records and the user's member rows. */
export function countUserCycles(userId: string, rotations: RotationRecordRow[], memberRows: RotationMemberRow[]): CycleCounts {
  const { kept, duplicates } = dedupeRotations(rotations);
  const rotById = new Map(kept.map(r => [r.id, r] as const));
  const c = emptyCounts(duplicates ? [`${duplicates} duplicate rotation row(s) were collapsed`] : []);
  const seen = new Set<string>();
  for (const m of memberRows) {
    if (m.user_id !== userId || m.outcome !== "completed") continue;     // left / removed / defaulted rows are not completions (the history row itself is kept)
    const r = rotById.get(m.rotation_id); if (!r) continue;
    if (seen.has(m.rotation_id)) continue; seen.add(m.rotation_id);       // one credit per rotation however many rows exist
    const a = assessRotationRecord(r);
    if (a.cls === "rejected") { c.rejected++; c.sources.rejected.push({ rotationId: r.id, reasons: a.reasons }); continue; }
    const ownVerified = a.verifiedRecipients.includes(userId); const ownAttested = a.attestedRecipients.includes(userId);
    if (!ownVerified && !ownAttested) { c.rejected++; c.sources.rejected.push({ rotationId: r.id, reasons: ["the member has no turn in the rotation's stored evidence"] }); continue; }
    if (a.cls === "verified" && ownVerified && m.turn_verified !== false && m.credit_eligible !== false) { c.verified++; c.sources.verified.push(r.id); }
    else { c.attested++; if (ownVerified) c.attestedPartiallyVerifiedTurns++; c.sources.attested.push(r.id); }
  }
  if (c.rejected) c.notes.push("rejected rotations are not counted; see sources.rejected for each reason");
  return c;
}

const PAGE = 1000;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function pageAll<T>(build: () => any): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().order("id", { ascending: true }).range(from, from + PAGE - 1);
    if (error) throw new Error(`rotation history unreadable: ${error.message}`);
    out.push(...((data ?? []) as T[]));
    if ((data ?? []).length < PAGE) return out;
  }
}
const ROT_COLS = "id, group_id, rotation_number, planned_cycles, status, kind, started_at, completed_at, evidence";
const MEM_COLS = "rotation_id, group_id, user_id, outcome, credit_eligible, turn_cycle, turn_verified";

/** Lifetime completed cycles of a group. Throws if the history cannot be read (unknown is not zero). */
export async function loadGroupCycleCounts(groupId: string): Promise<CycleCounts> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = await pageAll<RotationRecordRow>(() => (supabase as any).from("group_rotations").select(ROT_COLS).eq("group_id", groupId));
  return countGroupCycles(rows);
}

/** Lifetime completed cycles of a user across every membership. Throws if the history cannot be read (unknown is not zero). */
export async function loadUserCycleCounts(userId: string): Promise<CycleCounts> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const members = await pageAll<RotationMemberRow>(() => (supabase as any).from("group_rotation_members").select(MEM_COLS).eq("user_id", userId));
  const ids = [...new Set(members.map(m => m.rotation_id))];
  const rotations: RotationRecordRow[] = [];
  for (let i = 0; i < ids.length; i += 150) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rotations.push(...await pageAll<RotationRecordRow>(() => (supabase as any).from("group_rotations").select(ROT_COLS).in("id", ids.slice(i, i + 150))));
  }
  return countUserCycles(userId, rotations, members);
}

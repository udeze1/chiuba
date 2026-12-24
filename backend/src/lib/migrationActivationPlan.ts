import { MIN_GROUP_MEMBERS, MAX_GROUP_MEMBERS } from "../config/groupSavingsConfig";

// ── Existing-Group Migration — activation invariants (pure) ──────────────────
//
// Decides, from facts alone, whether a migration checkpoint may activate and
// what the committed schedule is. No database access here on purpose: the
// caller (groupMigration.ts activateMigration / checkpointBlockingReason) loads
// the facts, this file judges them, so every rule can be tested with the real
// logic and no mocks.
//
// The leader-supplied order (group_migration_members.assigned_payout_position)
// is a one-time arrangement for the INITIAL migrated rotation. It is turned into
// a schedule here exactly once; it is never an input to trust, behaviour or any
// later rotation's ranking (a renewed rotation is ranked by rankPayoutOrder).
//
// Fail-safe: any inconsistency returns every problem found and NO plan, so the
// caller writes nothing. Nothing is repaired or invented.

export type MigrationClaimFact = {
  userId: string | null;
  assignedPosition: number;
  paid: boolean;
  paidCycle: number | null;
};

export type MigrationActivationFacts = {
  totalMembers: number;
  externalCyclesCompleted: number;
  plannedCycles: number | null;
  claims: MigrationClaimFact[];
  leaderUserId: string | null;
  // user_ids of the group's confirmed (status='active') members right now.
  activeMemberUserIds: string[];
};

export type MigrationActivationPlan = {
  firstLiveCycleNumber: number;
  totalCycles: number;
  // Historical turns, as the leader attested them. Not Chiuba-verified.
  historical: { cycleNumber: number; userId: string }[];
  // Remaining turns in the leader's order: position is 1-based within the live
  // cycles (the shape generateCycleSchedule's rankedOrder expects);
  // absolutePosition is the group-wide payout_position.
  live: { userId: string; position: number; absolutePosition: number }[];
};

export type MigrationActivationResult =
  | { ok: true; plan: MigrationActivationPlan }
  | { ok: false; problems: string[] };

export function planMigrationActivation(facts: MigrationActivationFacts): MigrationActivationResult {
  const problems: string[] = [];
  const { totalMembers, externalCyclesCompleted, claims } = facts;

  if (!Number.isInteger(totalMembers) || totalMembers < MIN_GROUP_MEMBERS || totalMembers > MAX_GROUP_MEMBERS) {
    problems.push(`The group size (${totalMembers}) must be between ${MIN_GROUP_MEMBERS} and ${MAX_GROUP_MEMBERS}`);
  }
  if (!Number.isInteger(externalCyclesCompleted) || externalCyclesCompleted < 0 || externalCyclesCompleted >= totalMembers) {
    problems.push(`The number of completed cycles (${externalCyclesCompleted}) must be at least 0 and fewer than the group size (${totalMembers})`);
  }
  if (facts.plannedCycles != null && facts.plannedCycles !== totalMembers) {
    problems.push(`The group plans ${facts.plannedCycles} cycles but the migration has ${totalMembers} members`);
  }
  if (claims.length !== totalMembers) {
    problems.push(`The migration has ${claims.length} member claim(s) but expects ${totalMembers}`);
  }

  // Identity: every claim linked to a distinct real user.
  const linked = claims.filter(c => c.userId);
  if (linked.length !== claims.length) problems.push(`${claims.length - linked.length} claim(s) are not linked to a Chiuba user`);
  const linkedIds = linked.map(c => c.userId as string);
  if (new Set(linkedIds).size !== linkedIds.length) problems.push("The same Chiuba user is linked to more than one claim");

  // Confirmed membership must match the claims exactly.
  const active = new Set(facts.activeMemberUserIds);
  const claimSet = new Set(linkedIds);
  const notConfirmed = linkedIds.filter(id => !active.has(id));
  if (notConfirmed.length > 0) problems.push(`${notConfirmed.length} claimed member(s) are not confirmed active members of the group`);
  const unexpected = [...active].filter(id => !claimSet.has(id));
  if (unexpected.length > 0) problems.push(`${unexpected.length} active member(s) of the group have no migration claim`);

  // Leader: must be one of the linked members.
  if (!facts.leaderUserId) problems.push("No designated leader");
  else if (!claimSet.has(facts.leaderUserId)) problems.push("The designated leader is not one of the linked members");

  // Positions: integers, in range, unique, so exactly a permutation of 1..N.
  const positions = claims.map(c => c.assignedPosition);
  if (positions.some(p => !Number.isInteger(p) || p < 1 || p > totalMembers)) {
    problems.push(`Every payout position must be a whole number from 1 to ${totalMembers}`);
  } else if (new Set(positions).size !== positions.length) {
    problems.push("Two members share the same payout position");
  }

  // History: the paid claims must be exactly the completed cycles.
  const paid = claims.filter(c => c.paid);
  const unpaid = claims.filter(c => !c.paid);
  if (paid.length !== externalCyclesCompleted) {
    problems.push(`${paid.length} member(s) are marked as already paid but ${externalCyclesCompleted} cycle(s) were completed`);
  }
  for (const c of paid) {
    const cycle = c.paidCycle ?? c.assignedPosition;
    if (cycle !== c.assignedPosition) problems.push(`A member's claimed payout cycle (${cycle}) does not match their assigned position (${c.assignedPosition})`);
    if (c.assignedPosition > externalCyclesCompleted) problems.push(`A member marked as paid has position ${c.assignedPosition}, after the ${externalCyclesCompleted} completed cycle(s)`);
  }
  for (const c of unpaid) {
    if (c.paidCycle != null) problems.push("A member not marked as paid has a payout cycle recorded");
    if (c.assignedPosition <= externalCyclesCompleted) problems.push(`A member not yet paid has position ${c.assignedPosition}, inside the ${externalCyclesCompleted} completed cycle(s)`);
  }

  if (problems.length > 0) return { ok: false, problems: [...new Set(problems)] };

  const historical = paid
    .map(c => ({ cycleNumber: c.assignedPosition, userId: c.userId as string }))
    .sort((a, b) => a.cycleNumber - b.cycleNumber);
  const live = unpaid
    .map(c => ({ userId: c.userId as string, position: c.assignedPosition - externalCyclesCompleted, absolutePosition: c.assignedPosition }))
    .sort((a, b) => a.position - b.position);

  return { ok: true, plan: { firstLiveCycleNumber: externalCyclesCompleted + 1, totalCycles: totalMembers, historical, live } };
}

// Every cycle 1..totalCycles must have exactly one valid recipient, no user may
// appear twice, and every recipient must be an expected member. Used on any
// schedule about to be written (migrated or organic).
export function validateScheduleRecipients(params: {
  totalCycles: number;
  recipients: { cycleNumber: number; userId: string | null }[];
  memberUserIds: string[];
}): string[] {
  const { totalCycles, recipients, memberUserIds } = params;
  const problems: string[] = [];
  const members = new Set(memberUserIds);
  const byCycle = new Map<number, string | null>();
  for (const r of recipients) {
    if (!Number.isInteger(r.cycleNumber) || r.cycleNumber < 1 || r.cycleNumber > totalCycles) problems.push(`Cycle ${r.cycleNumber} is outside 1..${totalCycles}`);
    else if (byCycle.has(r.cycleNumber)) problems.push(`Cycle ${r.cycleNumber} has more than one recipient`);
    else byCycle.set(r.cycleNumber, r.userId);
  }
  const seen = new Set<string>();
  for (let n = 1; n <= totalCycles; n++) {
    const u = byCycle.get(n);
    if (!u) { problems.push(`Cycle ${n} has no recipient`); continue; }
    if (!members.has(u)) problems.push(`Cycle ${n}'s recipient is not a member of the group`);
    if (seen.has(u)) problems.push(`A member is the recipient of more than one cycle`);
    seen.add(u);
  }
  if (members.size !== totalCycles) problems.push(`The group has ${members.size} member(s) for ${totalCycles} cycle(s)`);
  return [...new Set(problems)];
}

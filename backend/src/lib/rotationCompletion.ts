// ── What counts as a completed rotation ──────────────────────────────────────
//
// Previously a group was marked completed the moment the last scheduled cycle's
// payout ran and the cycle counter passed the planned number. A counter proves
// nothing about whether everyone was actually paid. A rotation is complete only
// when ALL of the following hold, each of them shown by a record rather than a
// number:
//   1. every cycle in the rotation exists, exactly once, and is marked completed;
//   2. every cycle Chiuba ran (not one imported from an earlier arrangement) has
//      a SUCCESSFUL payout transaction, no cycle has two, and the payout went to
//      the member the schedule names for that cycle;
//   3. no member was paid twice, and every payout is backed by the ledger (a balanced debit of the group's pool and
//      credit(s) of the same total), not merely marked successful;
//   4. every member still taking part (active or already marked completed) has
//      received their turn, and nobody holds two turns: either by one of those verified Chiuba payouts, or,
//      for a migrated group's initial rotation only, by the leader's attestation
//      for a cycle that happened before Chiuba.
// The result also separates VERIFIED turns (a Chiuba payout transaction) from
// ATTESTED turns (a leader's word about the past), so the record keeps them
// apart and nothing downstream mistakes one for the other.

export type CompletionCycle = {
  cycleNumber: number;
  status: string;
  // true for a turn imported from before Chiuba (group_cycles.migration_checkpoint_id set).
  attested: boolean;
  recipientUserId: string | null;
};
export type CompletionPayout = { transactionId: string; recipientUserId: string };
// A payout whose transaction says "success" but whose ledger entries are missing or do not balance. It is never evidence.
export type UnbackedPayout = { transactionId: string; reason: string };
export type CompletionMember = { userId: string; payoutCollected: boolean };

export type CompletionFacts = {
  startCycle: number;
  plannedCycles: number;
  cycles: CompletionCycle[];
  // SUCCESSFUL payout transactions of this group within this rotation only, each already shown to be backed by the ledger.
  payouts: CompletionPayout[];
  // Successful-looking payouts that the ledger does not back. They are excluded from `payouts` and block completion.
  unbackedPayouts?: UnbackedPayout[];
  // Members who took part in this rotation (active or completed).
  members: CompletionMember[];
};

export type CompletionEvidence = {
  startCycle: number;
  endCycle: number;
  verifiedTurns: { cycleNumber: number; recipientUserId: string; transactionId: string }[];
  attestedTurns: { cycleNumber: number; recipientUserId: string }[];
};

export type CompletionVerdict =
  | { complete: true; evidence: CompletionEvidence }
  | { complete: false; problems: string[] };

export function evaluateRotationCompletion(f: CompletionFacts): CompletionVerdict {
  const problems: string[] = [];
  const endCycle = f.startCycle - 1 + f.plannedCycles;

  // 1. exactly one completed row for every cycle of the rotation
  const byNumber = new Map<number, CompletionCycle>();
  for (const c of f.cycles) {
    if (c.cycleNumber < f.startCycle || c.cycleNumber > endCycle) continue;
    if (byNumber.has(c.cycleNumber)) problems.push(`Cycle ${c.cycleNumber} appears more than once in the schedule`);
    byNumber.set(c.cycleNumber, c);
  }
  for (let n = f.startCycle; n <= endCycle; n++) {
    const c = byNumber.get(n);
    if (!c) problems.push(`Cycle ${n} is missing from the schedule`);
    else if (c.status !== "completed") problems.push(`Cycle ${n} is not completed (${c.status})`);
    else if (!c.recipientUserId) problems.push(`Cycle ${n} has no recipient`);
  }

  for (const u of f.unbackedPayouts ?? []) problems.push(`Payout ${u.transactionId} is marked successful but is not backed by the ledger (${u.reason})`);

  // 2 + 3. verified payouts line up one-to-one with the Chiuba-run cycles
  const payoutsByRecipient = new Map<string, CompletionPayout[]>();
  for (const p of f.payouts) payoutsByRecipient.set(p.recipientUserId, [...(payoutsByRecipient.get(p.recipientUserId) ?? []), p]);
  for (const [user, list] of payoutsByRecipient) if (list.length > 1) problems.push(`A member was paid ${list.length} times in this rotation (${user})`);

  const chiubaCycles = [...byNumber.values()].filter(c => !c.attested && c.recipientUserId);
  if (f.payouts.length !== chiubaCycles.length) {
    problems.push(`${chiubaCycles.length} cycle(s) ran on Chiuba but ${f.payouts.length} successful payout(s) are recorded`);
  }
  const verifiedTurns: CompletionEvidence["verifiedTurns"] = [];
  for (const c of chiubaCycles) {
    const paid = payoutsByRecipient.get(c.recipientUserId as string)?.[0];
    if (!paid) problems.push(`Cycle ${c.cycleNumber}'s recipient has no successful payout recorded`);
    else verifiedTurns.push({ cycleNumber: c.cycleNumber, recipientUserId: c.recipientUserId as string, transactionId: paid.transactionId });
  }
  const attestedTurns = [...byNumber.values()].filter(c => c.attested && c.recipientUserId).map(c => ({ cycleNumber: c.cycleNumber, recipientUserId: c.recipientUserId as string }));

  // 4. every participant has had their turn
  const turnTaken = new Set([...verifiedTurns.map(t => t.recipientUserId), ...attestedTurns.map(t => t.recipientUserId)]);
  for (const m of f.members) {
    if (!turnTaken.has(m.userId)) problems.push(`A member (${m.userId}) has no recorded turn in this rotation`);
    if (!m.payoutCollected) problems.push(`A member (${m.userId}) is not marked as having received their payout`);
  }
  // One slot per member: nobody holds two turns. (A member who was removed part-way
  // keeps their recorded turn; they simply are no longer listed as taking part.)
  const recipients = [...byNumber.values()].map(c => c.recipientUserId).filter((u): u is string => !!u);
  if (new Set(recipients).size !== recipients.length) problems.push("A member holds more than one turn in this rotation");

  if (problems.length > 0) return { complete: false, problems: [...new Set(problems)] };
  return { complete: true, evidence: { startCycle: f.startCycle, endCycle, verifiedTurns, attestedTurns } };
}

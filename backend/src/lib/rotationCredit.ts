import { partitionForTrustCredit, type MigrationAwareGroup } from "./migrationTrustBoundary";

// ── Keeping a completed circle after the group renews ────────────────────────
//
// Behaviour scoring counts a "circle completed" from a member's membership
// status. Renewal reopens the SAME group for another rotation, which returns each
// member's membership from 'completed' to active/pending, so without this their
// finished circle would silently disappear from their record the moment the group
// renewed. The permanent record written when a rotation completes
// (group_rotation_members, see groupRotationHistory.ts) keeps it.
//
// Rules, designed so that nothing changes for any member without such a record:
//   - A rotation record counts as one completed circle (and one circle joined, and
//     one payout followed through) ONLY if it is credit_eligible. A migrated
//     group's initial rotation is not (lib/migrationTrustBoundary.ts), so it adds
//     nothing, exactly as its membership status already adds nothing.
//   - A 'completed' membership in a group that has a record is NOT counted again
//     from its status; the record already stands for it. (Every rotation completed
//     after this feature gets both, so without this it would be counted twice.)
//   - Everything else (current membership, leaving, removal, positions, contribution
//     counters) is read from the membership exactly as before.

export type RotationRecord = { group_id: string; outcome: string; credit_eligible: boolean };

type Membership = { group_id: string; status: string; payout_position: number | null; payout_collected: boolean | null };

export function partitionWithRotationHistory<M extends Membership>(
  memberships: M[],
  records: RotationRecord[],
  groupOf: (groupId: string) => MigrationAwareGroup,
): {
  circleCredit: M[];
  positionEligible: M[];
  payoutEligible: M[];
  // Completed, credit-eligible circles that now exist only as rotation records.
  priorCompletedCircles: number;
} {
  const base = partitionForTrustCredit(memberships, groupOf);
  const groupsWithRecords = new Set(records.map(r => r.group_id));
  const coveredByRecord = (m: M) => m.status === "completed" && groupsWithRecords.has(m.group_id);
  return {
    circleCredit: base.circleCredit.filter(m => !coveredByRecord(m)),
    positionEligible: base.positionEligible,
    payoutEligible: base.payoutEligible.filter(m => !coveredByRecord(m)),
    priorCompletedCircles: records.filter(r => r.outcome === "completed" && r.credit_eligible).length,
  };
}

// ── Existing-Group Migration — trust boundary (pure) ─────────────────────────
//
// A migrated group's INITIAL rotation mixes two kinds of information:
//   - leader/member-attested history from before Chiuba: the agreed payout
//     positions, who was "already paid", and the earlier cycles of the rotation;
//   - verified Chiuba activity: the contributions members actually make on
//     Chiuba, and any payout Chiuba actually processes.
// Chiuba cannot verify the first kind, so it must not raise or lower anyone's
// behaviour score, trust, financial identity or future payout ranking. The
// second kind keeps counting through the existing contribution counters.
//
// A group is "migrated" when groups.migration_checkpoint_id is set. Only its
// INITIAL rotation (rotation 1) is covered: that is the one that mixes pre-Chiuba
// history with Chiuba activity. A renewed rotation (2 and later) is run entirely
// on Chiuba, so it is ordinary: verified contributions, payouts and completion
// earn credit like any other group's, and its payout order is ranked by trust.
//
// For every non-migrated group each function below returns its input
// unchanged, so ordinary-group scoring is exactly what it was.

export type MigrationAwareGroup = { migration_checkpoint_id?: string | null; rotation_number?: number | null } | null | undefined;

export function isMigratedInitialRotation(group: MigrationAwareGroup): boolean {
  return !!group?.migration_checkpoint_id && (group.rotation_number ?? 1) === 1;
}

type Membership = { group_id: string; status: string; payout_position: number | null; payout_collected: boolean | null };

export function partitionForTrustCredit<M extends Membership>(
  memberships: M[],
  groupOf: (groupId: string) => MigrationAwareGroup
): {
  // Memberships that count toward circles joined / completed / abandoned / active.
  // A "completed" membership in a migrated initial rotation is left out: the
  // platform saw only part of that rotation, so it earns neither credit nor
  // penalty. Leaving or being removed is real Chiuba behaviour and stays in.
  circleCredit: M[];
  // Memberships whose payout_position may feed the position signal.
  positionEligible: M[];
  // Memberships whose payout_collected may feed post-payout continuation.
  payoutEligible: M[];
} {
  const migrated = (m: M) => isMigratedInitialRotation(groupOf(m.group_id));
  return {
    circleCredit: memberships.filter(m => !(migrated(m) && m.status === "completed")),
    positionEligible: memberships.filter(m => m.payout_position !== null && !migrated(m)),
    payoutEligible: memberships.filter(m => !migrated(m)),
  };
}

// Promotion-on-default swaps future payout slots. It must never reshuffle a
// migrated group's initial rotation, whose order is a commitment the members
// agreed before Chiuba. Ordinary groups are unaffected.
export function promotionAllowed(group: MigrationAwareGroup): boolean {
  return !isMigratedInitialRotation(group);
}

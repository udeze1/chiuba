# CHiUBA Migration — Testing Strategy

**Status: draft, pending approval.**

## 1. The single most important test class: non-regression

Before any migration-specific test is written, the test suite must prove:

> **A migrated group, and the existence of migration code at all, does not
> alter the behavior of an ordinary CHiUBA group.**

Concretely:
- Every existing test file that currently passes (notification suite,
  group-savings suite, reconciliation suite, EF-debt suite, capital
  intelligence suite, etc.) must still pass, unchanged, after migration
  code lands.
- A new regression test creates an **ordinary** group (non-migrated,
  `migration_checkpoint_id IS NULL`) end-to-end — create, activate,
  contribute, payout — and asserts every observable behavior (payout
  amount, EF split, ranking order, notification events fired) is
  byte-for-byte identical to the pre-migration baseline.
- A second regression test asserts `rankPayoutOrder()`'s output for a
  **non-migrated** group is unaffected by the new exclusion pre-filter
  (i.e., the pre-filter is a true no-op when no checkpoint exists).

## 2. Migration-specific test coverage

- **Checkpoint creation**: idempotency (duplicate submission → single row,
  no duplicate `group_admin_actions` entry either)
- **Duplicate members**: rejected at the correct layer (app validation +
  DB constraint both independently tested)
- **Duplicate payout positions**: `UNIQUE(checkpoint_id, assigned_payout_position)`
  violation produces a clean error, not a raw constraint-violation leak
- **Member registration/KYC tracking**: reads real `auth.users`/`kyc_profiles`
  state correctly, with no caching staleness
- **Member confirmation**: a member can only confirm/dispute their own
  claim — a test that attempts to confirm another member's claim via a
  crafted request must be rejected
- **Dispute**: blocks checkpoint `CONFIRMED` transition; resolving it
  (correct-and-re-ask or exclude) correctly unblocks or permanently
  excludes
- **Leader registration gate**: checkpoint cannot reach `CONFIRMED` without
  a resolvable, KYC-verified `designated_leader_user_id`
- **Activation gate**: disabled (server-side, not just UI-side) while any
  member is unconfirmed or disputed
- **Activation idempotency**: a second activation call on an
  already-`activated` checkpoint is rejected cleanly, not double-processed
- **Already-paid-member exclusion**: a live test proving a member with
  `claimed_payout_received=true` never appears in `rankPayoutOrder()`'s
  output for the remaining cycles
- **`payout_collected` backfill**: already-paid members have
  `payout_collected=true` and their claimed `payout_position` immediately
  after activation — and a direct attempt to execute a payout for them via
  `executeGroupPayout()` is rejected exactly as it would be for any
  already-paid organic member
- **Historical payout position preservation**: `group_cycles` rows for
  cycles `1..k` carry the claimed `payout_recipient_user_id` and
  `status='completed'` with `migration_checkpoint_id` set (Correction 1)
- **Cold-start ranking determinism**: a test with 10 simultaneously-created
  cold-start members proves the ranking output is stable/reproducible when
  rerun, and traces the result back to `joined_at` ordering as the
  documented tie-break (`MIGRATION_PAYOUT_SCHEDULING.md`)
- **Deterministic `joined_at` insertion**: a test asserting migration
  member-linking never produces two members with an identical `joined_at`
  under real (non-mocked) sequential execution
- **Emergency Fund behavior**: first live contribution splits correctly
  (`round(C×0.03)`/remainder); an already-paid member's contribution splits
  identically to an unpaid member's; EF shortfall-cover and debt
  attribution behave exactly as for an organic group
- **Reconciliation**: `checkGroupPools()` run against a freshly-activated
  migrated group reports **zero** mismatches; `checkEmergencyFundDebt()`
  reports **zero** rows tied to the migrated group
- **RLS/security**: a member-facing confirm/dispute call with another
  user's session token, targeting someone else's claim, must fail;
  every admin migration endpoint must reject a caller lacking
  `migrate_group`
- **Audit logging**: every privileged migration action produces exactly one
  `group_admin_actions` row with the correct `before_state`/`after_state`
- **Notification generation**: each new `GS-49+` event fires exactly once
  per real trigger, through the existing Delivery Decision Engine — no
  duplicate, no silent drop

## 3. Edge-case coverage (from `MIGRATION_PAYOUT_SCHEDULING.md` §6)

1-remaining-payout groups, 2-remaining-payout groups, halfway-complete
groups, almost-complete groups, tied Trust/behavioral scores, identical
join timestamps (the deliberately-forced-failure case, to prove the
fallback is *never* reached in the real implementation), disputed
migration history.

## 4. What "done" looks like for this phase

Every test above passing, plus a full run of the pre-existing test suites
(notification, group savings, reconciliation, EF debt, capital
intelligence) showing **zero new failures** — proving non-regression is not
just asserted but verified.

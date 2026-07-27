# Paid Early Access — Post-Launch

Status: **infrastructure built, feature disabled**. `ENABLE_PAID_EARLY_ACCESS`
in `backend/src/config/groupSavingsConfig.ts` is `false`. No route in this
codebase moves real money for this feature yet.

## What's already built (real, not a stub, but dormant)

- **Table**: `group_early_access_requests` (migration
  `20260814_paid_early_access_infrastructure.sql`) — `group_id`,
  `cycle_number`, `member_id`, `user_id`, `paid_at`, unique per
  (group, cycle, member).
- **Ranking**: `rankPaidEarlyAccessCandidates()`
  (`backend/src/lib/payoutEngine.ts`) — implements the real algorithm: when
  nobody's paid for a cycle, returns `null` (normal ranking applies
  untouched); when one or more members have paid, ranks only the payers
  against each other (Group Behaviour score, on-time streak, completed
  contribution count, Trust Band as a tie-break only, earliest `paid_at` as
  the final tie-break) and returns the top-ranked payer. This is called from
  `runAutomaticGroupPayouts()` on every cycle, ahead of the default early-
  payout-on-default logic — today it's a guaranteed no-op only because the
  table is always empty (nothing writes to it while the route below is
  gated off).
- **Route (gated, no money)**: `POST /:groupId/early-access/mark-paid`,
  guarded by `blockIfPaidEarlyAccessDisabled`
  (`backend/src/middleware/paidEarlyAccessGate.ts`). Inserts a row into
  `group_early_access_requests` — no ledger entry, no wallet debit, no fee
  amount charged anywhere.
- **Queue-fairness rule already correct**: a paid winner takes exactly one
  cycle's slot via the same swap mechanic the default early-payout path
  uses (`promoteEarlyPayoutCandidate`) — nothing "remembers" a paid member
  across cycles, so a second payer from the same batch does *not*
  automatically go next; the backend returns to normal ranking after the
  first paid payout, exactly per the approved example (paid A, B; normal
  C, D → order becomes A, C, B, D).

## What's still genuinely undecided (why this stays post-launch)

- **Fee amount**: not set. Needs a real product/pricing decision, possibly
  per-band (would a Trusted member's early-access fee differ from an
  Elder's?) or flat.
- **Fee destination**: unspecified. Candidates: the group's own pool (other
  members effectively get compensated for the reordering), the group's
  Emergency Fund (strengthens the shortfall-cover mechanism that already
  exists), or platform revenue. Each has different fairness and accounting
  implications for the other members in the group.
- **Payment mechanism**: should reuse the existing wallet/ledger system
  (`backend/src/lib/ledger.ts`'s `transferBetweenAccounts` — the same
  primitive every other real money movement in this codebase already uses)
  rather than inventing a new one. Likely shape: debit the paying member's
  wallet, credit whichever destination account is decided above, *then*
  insert the `group_early_access_requests` row — only after the debit
  actually succeeds.
- **Refund policy**: if a member pays but doesn't end up winning the
  ranking (e.g. someone else paid too and out-ranked them), do they get
  refunded? Charged only the "opportunity to compete," not the outcome?
  This needs to be decided before real money moves — it directly shapes the
  UX copy shown when someone pays and then doesn't win.
- **Multiple payers same cycle, tie-break clarity**: the ranking already
  handles this (rank by behaviour/consistency/history/band/paid_at), but
  the *product* framing of "you paid and still didn't win" needs to be
  clear to users before this goes live, or it will read as unfair.
- **Rollout plan**: whether this launches to all groups at once, or is
  piloted on a subset first; whether group leaders/members are told this
  exists before or after the first real transaction.

## Before enabling `ENABLE_PAID_EARLY_ACCESS = true`

1. Fee amount, destination, and refund policy are all explicit product
   decisions (not engineering defaults).
2. The real payment flow is wired into `POST /:groupId/early-access/mark-
   paid` (a real debit via `transferBetweenAccounts`, only inserting the
   request row after it succeeds) — the route's shape and the ranking logic
   behind it should not need to change to do this.
3. The accounting/audit trail for the fee itself (a new transaction type,
   or reuse of an existing one) is decided — this codebase's `events` table
   is the audit trail for everything else and should be the audit trail
   for this too, not a separate log.

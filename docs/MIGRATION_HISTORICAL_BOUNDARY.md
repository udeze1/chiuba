# CHiUBA Migration — Historical vs. CHiUBA-Observed Boundary

**Status: draft, pending approval.** This is the single most important
document in the migration set. Every other migration document defers to
this one when in doubt.

## The rule, stated once, absolutely

**Migration represents historical reality. It never becomes CHiUBA
transaction history.**

CHiUBA never fabricates, under any implementation, for any reason, including
convenience, ranking fairness, or UI completeness:

- a historical `contribution` transaction
- a historical `payout` transaction
- a historical `emergency_fund_disbursement` or `emergency_fund_repayment` transaction
- a historical `ledger_entries` row
- a historical `group_emergency_fund_debts` row
- a historical Trust/behavioral signal (`behavioral_metrics`, `behavioral_signals`, `group_behavior_metrics`)
- a historical fraud/AML/compliance signal

All historical information — who contributed, who was paid, how much, when
— lives **only** in `group_migration_checkpoints` and
`group_migration_members` (new, additive tables; see `MIGRATION_ARCHITECTURE.md`).
Nothing outside those two tables ever reads them as if they were real
CHiUBA-observed data, except the two narrow, explicit integration points
enumerated in §2 below.

## Why this is enforced by more than policy

This isn't just a design intention — it's independently, mechanically
enforced by existing, unmodified systems:

- **`checkGroupPools()`** (`reconciliation.ts:732-901`) computes expected
  pool/EF balances **entirely** from real `transactions` rows scoped to
  `metadata.group_id`. A freshly-migrated group with zero pre-migration
  transactions and a real `₦0` opening balance reconciles to
  `poolExpected=efExpected=0` automatically. If anyone ever violated this
  boundary and inserted a fabricated historical transaction, this exact
  check would immediately flag a critical mismatch — with zero code changes
  needed to catch it.
- **`checkEmergencyFundDebt()`** (`reconciliation.ts`, hardened
  2026-08-14) independently verifies every `group_emergency_fund_debts`
  row's `disbursement_transaction_id` resolves to a real
  `emergency_fund_disbursement` transaction and its
  `group_cycle_contribution_id` resolves to a real `missed`/`recovered`
  contribution. A fabricated historical debt would need to fabricate an
  entire supporting transaction/contribution chain to avoid detection —
  and even then would still violate every principle in this document.
- **`trust.ts`'s `ef_debt_penalty_total`** (`trust.ts:295-310`) only ever
  grows, never decrements — *"a repayment never un-counts a usage event...
  nothing anywhere decrements it."* A fabricated historical EF debt would
  be a **permanent, irreversible** Trust penalty against a real person for
  something CHiUBA never observed and CHiUBA-side money never covered. This
  is the single highest-severity consequence in this entire document.

## 2. The only two integration points where a historical claim touches real state

1. **`payout_collected=true` + `payout_position`** on `group_members`, set
   explicitly at activation for a member with `claimed_payout_received=true`.
   This is not fabricating a transaction — it's setting the same two fields
   a real CHiUBA payout would set (`payoutEngine.ts:404-405`), sourced from
   an explicitly-labeled historical claim instead. This is the one place a
   historical claim becomes an operative flag, and it exists specifically
   to *prevent* a second real payout, not to simulate one.
2. **The ranking exclusion pre-filter** in front of `rankPayoutOrder()`
   (`rules.ts:695`) — reads `claimed_payout_received` to decide who enters
   the ranking pool. This is a read of the claim, not a write into any
   CHiUBA-observed table.

Nothing else — not Trust, not Group Behaviour, not Group Health, not Group
Reputation, not Financial Identity, not Capital Intelligence, not
Obligation Intent Intelligence, not fraud/AML — ever reads
`group_migration_checkpoints`/`group_migration_members`.

## 3. Explicitly forbidden, even though each would be "convenient"

| Temptation | Why it's forbidden |
|---|---|
| Seed `group_members.total_amount_contributed`/`total_contributions_made`/`emergency_fund_contributed` from claims | Would double-count once real post-migration contributions increment the same fields, and would leak claimed data into `groupBehavior.ts`'s real computations |
| Seed `group_emergency_fund_debts` from a claimed historical default | Permanent, non-reversible Trust penalty against a real person — see §1 |
| Create a `contribution`/`payout` transaction row "just for the audit trail" | Trips `checkGroupPools()` the moment the real balance doesn't match a fabricated expectation — and is exactly the fabrication this document forbids regardless of whether it happens to be caught |
| Backdate `accounts.created_at` or `groups.cycle_started_at` to make Trust "fairer" | `trust.ts`'s `accountAgeDays` is deliberately tied to real CHiUBA registration, not group age — see `MIGRATION_PAYOUT_SCHEDULING.md` for why this is correct, not a gap |
| Give a migrated group a non-zero opening ledger balance to "represent" the informal pot | See `MIGRATION_EMERGENCY_FUND.md` — CHiUBA genuinely holds ₦0 of pre-migration money; a non-zero balance with no external liquidity event is a real financial-integrity defect, not a convenience |

## 4. What CHiUBA observes from the first real contribution onward

From the group's first real, CHiUBA-processed contribution (the migration
point), **every** downstream system behaves exactly as it does for an
organic group — no migration-aware branching anywhere in this list:

Trust, Group Behaviour, Group Health, Group Reputation, Financial Identity,
Capital Intelligence, Obligation Intent Intelligence, fraud/AML,
reconciliation, the ledger, the payout engine (for cycles beyond the initial
exclusion pre-filter), and notifications.

This is the entire point of the migration layer's design: it front-loads
every migration-specific decision into the checkpoint and activation step,
so that everything after activation is ordinary, unmodified CHiUBA.

# CHiUBA Migration — Emergency Fund Continuity

**Status: draft, pending approval.** Traced against the actual production
Emergency Fund implementation — constants and formulas below are copied
verbatim from source, not approximated.

## 1. The actual constant and formulas

`EMERGENCY_FUND_CONTRIBUTION_RATE = 0.03` (`groupAccounts.ts:49`).

**Contribution split** (`groups.ts:461-462`, exact):
```
efAmount(amount)   = round(amount × 0.03)
poolAmount(amount) = amount − efAmount(amount)
```
`poolAmount + efAmount = amount` exactly, by construction — no rounding
drift, ever, regardless of migration.

**Payout formula** (`payoutEngine.ts:142-143`, exact):
```
netPerMemberContribution = contribution_amount − round(contribution_amount × 0.03)
payoutAmount              = netPerMemberContribution × current_member_count
```
This is a **formula recomputed fresh every cycle from current group
state** — not a sum of what was actually collected that cycle. Shortfalls
are covered from the EF (`payoutEngine.ts:159-203`). This means the formula
is migration-agnostic by construction: it works identically for a
post-migration cycle as for any organic cycle, provided
`current_member_count` accurately reflects the live membership.

## 2. The Emergency Fund must open at ₦0 — not a compromise, the correct number

CHiUBA genuinely holds ₦0 of whatever informal buffer, if any, the
real-world group had before migration. The unmodified `create_group_with_pool`
RPC (and its migration sibling) already creates the EF account at balance
`0` — this requires no change. An informal WhatsApp-coordinated ROSCA
almost certainly never ran a formal 3% reserve skim at all; CHiUBA's EF
protection **begins** at the migration point, it does not "continue" one.

**Product/communications requirement (not code):** because of this, the
first CHiUBA-processed payout will be **less** than the group's real-world
payout amount — for a ₦50,000/10-member group, `485,000` vs. the
real-world `500,000` — because EF protection is being introduced for the
first time. This must be disclosed to members during confirmation
(`MIGRATION_MEMBER_WORKFLOW.md`), not discovered as a surprise shortfall.

## 3. How the first live contribution creates the EF contribution

Identical to any organic group's first contribution — no migration-aware
branch exists in `POST /groups/contribute` (`groups.ts:264-462`), traced
line by line: the only member-status checks are `status==='active'` and
"this cycle not already paid." **Nothing reads `payout_collected` or
`payout_position` when computing the 97/3 split.**

## 4. Members who already received an offline payout still contribute normally

Confirmed by the same trace: there is no code path anywhere that reduces,
waives, or alters a contribution's EF skim based on the contributor's prior
payout history. Every active member's contribution splits identically.

## 5. How EF accumulates across remaining cycles

```
per-cycle group-wide EF inflow = N × efAmount(C)
```
For the worked example (N=10, C=₦50,000): `10 × 1,500 = ₦15,000/cycle`,
before any shortfall-cover disbursements reduce it.

## 6. Shortfall coverage — unmodified

`payoutEngine.ts:159-203` — if the pool balance is insufficient for a
cycle's payout, the EF tops it up (bounded by the EF's own real balance,
`Math.min(shortfall, efBalance)`), and `reconcileEmergencyFundDebtsForCycle()`
(`emergencyFundDebt.ts:33-121`) attributes that real disbursement to
whichever member(s) actually missed a **real, CHiUBA-observed** contribution
that cycle. Nothing here changes for a migrated group.

## 7. Why historical EF claims must never become CHiUBA EF debt

Traced `trust.ts:295-310`: EF debt penalties feed `ef_debt_penalty_total`,
which *"only ever grows, nothing anywhere decrements it"* — repaying a debt
does not restore Trust. **A fabricated historical EF debt would therefore be
a permanent, non-reversible Trust penalty against a real person for
something CHiUBA never observed and CHiUBA money never covered.** This is
restated here as the single highest-severity rule in the entire migration
design (see also `MIGRATION_HISTORICAL_BOUNDARY.md` §1). `group_emergency_fund_debts`
is never, under any implementation, seeded from a migration claim.

Structurally reinforced, not just policy: `reconcileEmergencyFundDebtsForCycle()`
(`emergencyFundDebt.ts:41-60`) only ever fires from a real
`executeGroupPayout()` call for a real cycle number matching a real
`emergency_fund_disbursement` transaction. Since historical cycles never
get real `group_cycles` rows with a live scheduling status (Correction 1 —
they're `status='completed'` immediately, never `'collecting'`/`'pending'`),
this function is structurally unreachable for any pre-migration cycle.

## 8. How reconciliation remains correct — with zero code changes

`checkGroupPools()` (`reconciliation.ts:786-897`) computes expected
pool/EF balances **entirely** from real `transactions` rows scoped to
`metadata.group_id`:
```
poolExpected = poolInTotal − totalOut + efDisbursedOut
efExpected   = efInTotal − efDisbursedOut + efFromVoluntaryRepayment + efFromPayoutDeduction
```
For a freshly-migrated group with zero pre-migration transactions:
`poolInTotal = efInTotal = totalOut = efDisbursedOut = 0` →
`poolExpected = efExpected = 0`, which matches the real `₦0/₦0` opening
balances exactly. **`checkGroupPools()` requires zero modification** — and
independently catches any future violation of the "never fabricate" rule
(§7 above), since a fabricated historical transaction would immediately
produce a nonzero expected balance the real account balance wouldn't match.

## 9. Worked example (10 members, ₦50,000, 2 completed offline cycles)

| Quantity | Value |
|---|---|
| `efAmount(50,000)` | `round(50,000 × 0.03) = ₦1,500` |
| `poolAmount(50,000)` | `₦48,500` |
| `payoutAmount` (from migration onward) | `48,500 × 10 = ₦485,000` |
| Expected group-wide EF inflow per remaining cycle | `10 × 1,500 = ₦15,000` |
| Over 8 remaining cycles (full attendance, no defaults) | `₦120,000` before any shortfall-cover disbursements |

Pool and EF account balances **before and immediately after activation:
₦0/₦0**. The first real ledger entry this group will ever have is its
cycle-3 contribution.

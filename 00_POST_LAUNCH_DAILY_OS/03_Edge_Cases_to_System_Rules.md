# 03. Edge Cases to System Rules (P0)

Every failed settlement, late contribution, disputed transfer and user workaround goes here. **Second occurrence without a rule is a P0 alert.**

## Path from incident to rule
1. **Log it** the same day, even if fixed by hand.
2. **Count it.** Same cause, same row.
3. **At 2:** write a proposed rule, or a dated reason why none is possible.
4. **Approve it.** A rule touching money, scoring, eligibility or leadership needs your approval and a register entry; frozen areas need an impact note first.
5. **Build and test it**, including the failure case.
6. **Verify** it stopped recurring. Only then mark it closed.

Never fix money by editing history: use reversing or compensating entries.

## Types
`SETTLEMENT` failed or delayed settlement · `LATE` late or missed contribution · `DISPUTE` disputed transfer · `WORKAROUND` customers or you doing something the product should do · `RECOVERY` access or recovery · `FRAUD` · `OTHER`

## Log
| ID | First seen | Type | What happened (references only) | Money affected | Customers affected | Times seen | Last seen | Manual fix used | Proposed rule | Approval ref | Tested | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| | | | | | | | | | | | | |

No entries: CHiUBA has no live customers yet. Test and development findings stay in their own registers.

## Rules created from this log
| Rule | From entry | Where it is enforced | Live since | Recurrences after |
|---|---|---|---|---|
| | | | | |

## Stress tests to run before and after launch
| Scenario | What must stay true | Last run | Result |
|---|---|---|---|
| Same payment or contribution sent twice | one debit | | |
| Provider times out after debit | recorded, recoverable, customer told | | |
| Payout fails mid-run | no member skipped, no double payout | | |
| Several members miss the same cycle | shortfall rule is explicit; no assumed Emergency Fund | | |
| Phone lost or stolen mid-cycle | money protected, genuine owner can return | | |
| Unmatched incoming transfer | held in suspense, traced to resolution | | |
| Restore from backup | balances match the ledger | | |
| Founder unavailable for a day | nothing time-limited is silently missed | | |

# Group Savings: focused regression check (Day 1)

Run 2026-10-25. `backend/tests/transactions/group-savings-core.test.ts` mounts the real `/groups` router, the real
payout engine and the real cycle logic over an in-memory database and ledger (`tests/helpers/fakeMoney.ts`). Nothing
touches the network or the live project. The ledger functions' own arithmetic is covered by `ledger-rpc.isolated.test.ts`.

## Journeys verified (all pass)

| Journey | What is proven |
|---|---|
| Contribution | wallet -(contribution + fee); pool +97%; Emergency Fund +3%; fee to the operating account; one transaction with three ledger entries; cycle row, member and group counters updated; total money conserved |
| Duplicate / retry | same idempotency key twice -> one debit; a new request for an already-paid cycle -> 409, nothing taken; two simultaneous requests (different keys) -> exactly one taken; five with the same key -> one |
| Concurrent members | three members paying at once are all taken once; the pool equals their exact sum |
| Failed contribution | ledger fails mid-way -> nothing moves, transaction `failed`, claim released, no fee, event emitted; a retry then succeeds exactly once |
| Rejections | wrong amount, non-member, inactive group, insufficient funds -> no transaction, no money |
| Timing | before the due date -> early; after it -> late |
| Payout | not paid during the grace period; after it, the scheduled member gets (97% x contribution x members) once; pool emptied; `payout_collected`; cycle completed and advanced; next cycle opened |
| Payout exactly once | job run again, and three runs at the same moment -> one payout |
| Wrong recipient | a member whose turn it is not, or who already collected -> refused, nothing moves |
| Short pool | payout blocked, nothing moves, event emitted; pays once when the member catches up |
| Full rotation | 3 members x 3 cycles: each paid exactly once in rank order; group and members completed; pool 0; Emergency Fund 9 x 3%; operating 9 fees; **total money conserved** |
| Schedule | weekly / biweekly / daily / monthly due dates; 3-day grace; each ranked member gets their own cycle in rank order |
| Payout status write fails after the money moved | recipient still paid once across repeated runs |

## Defects found and fixed (no policy decision involved)

1. **A member who paid could be marked missed.** The contribution route claims the cycle row with its transaction
   before moving money and writes the paid status afterwards. If that last write fails, a PAID member's row stays
   `pending`, and the nightly detector marked it `missed`, incremented the miss counter, and after two cycles
   would remove the member (and charge the Emergency Fund). The detector now looks at the claimed transaction: a
   successful one is recorded as paid, one in flight is skipped, a failed or missing one is released and treated as
   unpaid. (`groupCycles.ts`)
2. **Monthly due dates skipped a month.** A group started on the 29th-31st got Jan 31 + 1 month = Mar 3, so
   February had no due date. Due dates now keep the same day of the month, clamped to the last day of a shorter month
   (Jan 31 -> Feb 28 -> Mar 31 -> Apr 30). Applies to groups activated from now on; stored schedules are untouched.
   (`groupCycles.ts: computeCycleDueDate`)

## Gap needing your approval (not changed)

**A payout whose ledger step throws is never retried.** The row is left `pending` under the fixed per-cycle key
`group-payout-<group>-cycle-<n>`, and every later run answers "a previous attempt is still pending, no funds were
moved" forever. The ledger step is atomic, so no money is at risk (confirmed: recipient and pool unchanged), but the
member is not paid and the cycle never advances until someone intervenes. Reconciliation will flag the stuck row
after 30 minutes. Marked `KNOWN GAP` in the test file.

Proposed fix (same pattern as the inbound-credit claim): when a run finds its own payout pending, check the ledger
for that transaction. Entries exist -> finish the unfinished bookkeeping (mark success, `payout_collected`, advance
the cycle). No entries and the attempt is older than 5 minutes -> take an atomic claim and retry the same transaction.
Otherwise leave it alone. This needs the post-ledger bookkeeping in `executeGroupPayout` moved into a reusable step,
so it changes the frozen payout engine and should be reviewed first.

Related, same family: the bookkeeping after the payout RPC (transaction status, `payout_collected`, group counters,
cycle completion) is several separate writes. A failure in one leaves the others; tests show it cannot pay twice,
but it can leave a member unmarked as paid.

## Not covered here

* Emergency Fund cover and debt attribution (covered by the existing live-database tests).
* Payout ranking (`rankPayoutOrder`) itself reads Trust/behaviour data; only the schedule built from its output is tested.
* Row-lock concurrency in the real database (the in-memory model serialises each query).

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

## Stuck-payout recovery (fixed 2026-10-25, approved)

A payout whose ledger step threw, or whose bookkeeping was cut short, used to be frozen: the fixed per-cycle key made
every later run answer "still pending, no funds moved", and the scheduler skipped a payout that had gone through but
never advanced the cycle. `executeGroupPayout` now resumes an earlier attempt for the SAME cycle, once, when it is
provably not still running: untouched for 5 minutes, an atomic compare-and-set on `updated_at` won, and the ledger
checked first (entries present -> only the bookkeeping is completed and nobody is paid again; none -> the same
transaction is retried). Who is paid and how much are unchanged. Six tests cover it; all six fail on the previous engine.

Known residual: if the payout moved the money and the cycle DID advance but the transaction row's status write failed,
the row stays `pending` (cosmetic; reconciliation flags it). The new cycle's key is different, so nothing revisits it.

## When the pool is short at payout time (actual behaviour, no policy changed)

See the section at the end of this file's companion report; code paths: `payoutEngine.ts` lines 1031 (grace),
247 (amount), 293-309 (Emergency Fund cover), 393-420 (hold + notification), 1132-1143 (delayed notice).

* **Held, never part-paid.** The amount is fixed at (contribution - 3%) x current members. If the pool holds less, even
  after cover, nothing is paid and nothing moves.
* **Emergency Fund cover** applies only to members already marked `missed`, once per missed obligation, up to the fund's
  balance. A fund too small to cover moves what it has into the pool anyway; the payout stays held; it is not taken again.
* **Notified:** the recipient and the leader (event `payout_pool_insufficient`, GS-13, critical), once per person per cycle (fixed 2026-10-25: it used to repeat on every daily run). Plus a once-only "taking longer than expected" (GS-38) to the recipient after 24 hours overdue.
  When it finally pays, `payout_completed` tells the recipient.
* **Released automatically** for the FULL amount on the first run after the pool is complete (a late payment is accepted).

Fixed 2026-10-25 (approved): the GS-13 copy no longer claims the group was told; the alert goes once per person per cycle and states the exact shortfall (after Emergency Fund cover). No payout date is given because release depends on members paying. Still open for a policy decision: removing a defaulting member shrinks the pot (net x remaining members).

## Not covered here

* Emergency Fund cover and debt attribution (covered by the existing live-database tests).
* Payout ranking (`rankPayoutOrder`) itself reads Trust/behaviour data; only the schedule built from its output is tested.
* Row-lock concurrency in the real database (the in-memory model serialises each query).

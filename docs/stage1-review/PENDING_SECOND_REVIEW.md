# Pending records: second review (2026-10-31, read-only)

Nothing was settled, released, marked, retried or changed. The first review's CSV (`pending_reconciliation_55_records.csv`) is preserved unchanged; this review is the separate file `pending_second_review_55_records.csv` (one row per record, with the group, exact reference, account ownership, amount and test-data evidence for every proposed correction).

## Result in one line
All 55 records are **test data on direct evidence (55 of 55 proven; the remaining 0 are unproven)**. The first review had flagged only 40 as test data because it looked at group names alone; 15 of the EF repayments carry no group name in their metadata. Reading the initiating accounts shows each is a `zz-test-…@chiuba.test` identity belonging only to a `ZZ_TEST_*` group, and each reference carries the race-test marker `RACEB`. No record belongs to a real customer, and none needs a customer-facing action. They are still real database rows with real (test) money, so the proposed correction is bookkeeping only.

## The three groups
| Group | Records | Total (NGN) | What the ledger shows | Proposed correction (not performed) |
|---|---|---|---|---|
| A. Emergency Fund repayments **with** a complete ledger movement | 22 | 22000 | each has exactly 2 entries (debit of the member's `user_main`, credit of the group's `group_emergency_fund`), the right owners, the right amount, and a matching repayment row; the debt's `repaid_amount` equals the sum of its repayment rows | mark the transaction **success** once (compare-and-set from pending). Money already moved; only the status was never written. |
| B. Contributions with **no** ledger entry | 17 | 452000 | no entry of any kind; the cycle row still holds the claim | mark **failed** once and release only that transaction's own claim, where one exists (2 of the 17 have a claim row; the others carry no member or group reference). Nothing moved, so nothing to reverse. |
| C. Emergency Fund repayments with **no** ledger entry | 16 | 15100 | no entry, no repayment row | mark **failed** once. Nothing moved. |

Expected-movement and found-movement text, the exact transaction reference and id, the owning user/group ids and the claim row are in the CSV for every record.

## Account ownership and amount checks
- Group A: for all 22, the debited account is the `user_main` account of the initiating user and the credited account is the `group_emergency_fund` account of the same group as the debt (checked by owner id, not by name). Amounts: 1000 NGN, equal to the repayment rows.
- Group B: 17 contributions of 1000, 30000 NGN on cycle rows owned by the same members; the expected 3-entry split (debit sender, credit pool, credit Emergency Fund) is absent in full.
- Group C: 16 repayments of 1000, 100 NGN; one of them (`ZZEFR-1785960167590`) has no surviving user row, and its `ZZEFR` prefix is the test marker.
- No record has another transaction under the same idempotency key, none has an operational-outcome row, and no active database query names any of them (the youngest is 522.4 hours old).

## What is and is not decided
Decided by evidence: the state of every movement (the ledger decides, never the error), and that every record is test data. **Not decided and not done**: the settlement itself (waiting for your approval), and any statement about real customers (there is none to make). Releasing a cycle claim in group B and marking the others are separate, small, idempotent operations that the Stage 1 reconciliation job already performs; the first run would do exactly this, once, and write the outcomes to the evidence log.

## Risk if approved
Low: 22 status flips to success (money already moved), 33 flips to failed (nothing moved), 2 claim releases on test groups. Reversible only by recording a new decision, never by editing the ledger; no balance changes.

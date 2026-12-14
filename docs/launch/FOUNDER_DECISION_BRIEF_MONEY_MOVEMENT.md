# Founder decision brief: money movement and financial integrity (2026-11-10)

This is the consolidated list of every founder decision the programme has produced, in plain English. It is also reproduced in full in the programme's final report; nothing here depends on reading any other document.

**Already decided by your instruction of 2026-11-10 (nothing for you to do):** D-MF-01, D-MF-02, D-MF-09, D-MF-10.
**Waiting for you:** D-MF-03, 04, 05, 06, 07, 08 (from the register) and four new ones, D-MF-11, 12, 13, 14.

## Decided and done

### D-MF-01: Emergency Fund debt protection: APPROVED and APPLIED to Chiuba-dev
* **What was unresolved:** nothing stopped a debt record from existing without a real, ledger-backed disbursement behind it, or stopped a debt from being deleted or "repaid" without proof.
* **What was done:** the protection is on Chiuba-dev (verified): it refuses a debt with no proven disbursement, refuses repaying an unproven debt, refuses deleting a debt. It changed no data (2,576 debts before and after). The 1,542 historical test debts that have no proof simply cannot be repaid further.
* **You asked:** is this the "database protection migration" from your notebook? I believe so (it is the only unapplied one about Emergency Fund debt integrity). If you meant a different one, tell me which.

### D-MF-02: Ledger protection: APPROVED and APPLIED to Chiuba-dev (rebuilt from the real definitions)
* **What was done:** the earlier version would have refused to run on Chiuba-dev because the hosted functions carry hardened security settings. It was regenerated from Chiuba-dev's actual definitions, keeps those settings, and a generator proof shows the only additions are the whole-naira checks. It now refuses zero, negative, fractional, forged and duplicate postings; legitimate transfers still work; rollback proven byte-identical.
* **One change to the rule you should know about:** testing the real flows showed the old rule would have broken **group dissolution refunds** (they move pool money back to members). I allowed the group pool as a source for refunds. I did **not** include the optional payment-reference uniqueness index (outside what you approved).

### D-MF-09: Provider amount and payout webhook (G-17, G-18): APPROVED and FIXED in code
* **G-17:** a deposit confirmed for a different amount is now never credited. A lower or higher confirmed amount is held in Suspense (it is real money the provider settled), the deposit is closed with the reason, the provider's first message is kept, and an alert is raised. A missing or malformed amount credits nothing and leaves the deposit pending and flagged. Duplicates and simultaneous deliveries cannot double-stage.
* **G-18:** the documented payout webhook is now understood. A failure webhook is only a claim: the customer is refunded only after the provider's own status query confirms it. A pre-settlement credit is never treated as settled.
* **A choice I made inside your approval:** a mismatched deposit is closed as "failed" (with the money in Suspense). If you would rather it stay "pending", say so.
* **Status:** code and tests only; no hosted backend exists to deploy it to.

### D-MF-10: Money-integrity report: APPROVED and APPLIED to Chiuba-dev
Two read-only functions (the integrity report and the one-transaction lifecycle). Proven read-only; no data touched.

## Waiting for you

### D-MF-03: What to do with the 121 old reconciliation findings
* **Unresolved:** all 121 are still open and none was ever closed. I re-checked every one against live data. They are test data and one development artefact: 74 relate to 29 debts that no longer exist; 7 are one mock deposit whose account was deleted; 6 are stale (those groups now have their accounts); 12 are the bank-mirror findings (the "twelve" in your notebook); 22 are mock-mode balance notes.
* **Why it matters:** nothing here is customer money, but a launch with 121 unexplained critical findings is hard to defend, and the new reports show them every night.
* **Recommended decision:** approve closing exactly three classes through the audited path, after a fresh backup, each citing its proof: the 7 orphan-deposit, the 6 stale-account and the 74 repayment-log findings. Keep the 12 bank-mirror and 22 external-balance findings open on purpose.
* **Approval required:** "yes, resolve those three classes (87 findings)".
* **If nothing:** they stay open; no harm, noise only. **Work can continue: yes.**

### D-MF-04: How the bank-mirror account should work
* **Unresolved:** the mirror is meant to shadow the provider balance but cannot: it refused debits when it was low and has no opening balance, so it drifts permanently (about ₦641,000 on dev).
* **Why it matters:** from the first large withdrawal it would raise a permanent critical finding that hides real discrepancies.
* **Options:** (1) post the provider's real balance into it as an explicit opening entry at go-live (a procedure, no code); (2) allow it to go below zero; (3) record failed mirror postings and retry them; (4) a check-only interim.
* **Recommended decision:** 1 and 3 together.
* **Approval required:** pick the option(s); this is an accounting decision.
* **If nothing:** the mirror stays unreliable. **Work can continue: yes,** but "reconciliation is clean" cannot be claimed for the pilot.

### D-MF-05: How Chiuba's own operating money is funded
* **Unresolved:** the company account pays referral rewards, chargeback refunds and admin reversals and receives fees, and is allowed to go negative (it is ₦-86,076 on dev). Nobody has decided who funds it, what the minimum buffer is, or when to alert.
* **Why it matters:** in the pilot it could pay out money it does not have, silently.
* **Recommended decision:** hold company float as a separate provider balance from customer money, set a minimum buffer, alert when it falls below it.
* **Approval required:** the funding source, buffer and alert level (business and accounting).
* **If nothing:** the operating account becomes an invisible liability. **Work can continue: yes.**

### D-MF-06: Block wrong status changes on transactions
* **Unresolved:** any code can set a transaction to "success" without a ledger movement; only reconciliation catches it.
* **Recommended decision:** not yet. The new report already detects every such case. Add a database guard after a pilot rehearsal, because it edits the frozen transaction engine.
* **Approval required:** none now (tell me if you want it earlier). **Work can continue: yes.**

### D-MF-07: How old is "overdue" for a pending payment
* **Unresolved:** the report uses 60 minutes for everything.
* **Recommended decision:** transfers and withdrawals 24 hours (VFD's own escalation window), bills 4 to 8 hours (VFD's verbal answer), group payouts 30 minutes, deposits 2 hours.
* **Approval required:** confirm or change those numbers. **Work can continue: yes** (it is a setting).

### D-MF-08: How long to keep the provider's raw messages
* **Unresolved:** each webhook currently overwrites the previous raw message; only a mismatched deposit keeps the first one. A legal retention period has not been decided.
* **Recommended decision:** keep raw provider messages with the financial records (the same provisional five years as the audit evidence, pending legal confirmation) in a table that cannot be edited.
* **Approval required:** the retention period (legal) and a go-ahead to change the frozen webhook route.
* **If nothing:** investigations lose early evidence. **Work can continue: yes.**

### D-MF-11 (new): Group payouts that get stuck
* **Unresolved:** I tested two crash windows. (a) The money moved but "success" could not be recorded: the payout stays "pending" forever. (b) The request was lost before the database saw it: the payout is held for manual review and nothing can release it. In both, no money is lost and nobody is paid twice, but the payout never completes on its own and no staff tool can fix it. Recovery for contributions and Emergency Fund exists; payouts were left out.
* **Why it matters:** a real payout whose request is lost needs someone to edit the database, and a member sees "pending".
* **Recommended decision:** approve a small change: extend the existing group-money recovery job to payouts (if the ledger shows the money moved, record success; if it proves nothing moved after the waiting period, release the hold so the engine retries the same payout). The tests are written and flip from "expected failure" to "must pass".
* **Approval required:** yes, because it changes frozen group-savings recovery code.
* **If nothing:** the pilot must accept manual database repair for lost payout requests. **Work can continue: yes.**

### D-MF-12 (new): Releasing a withdrawal held for review
* **Unresolved:** when a withdrawal is held by the risk rules and a staff member presses release, it fails. The database guard added on 2026-11-06 refuses to debit anything still flagged "held", and the release code never clears the flag first. The release then marks the withdrawal **failed**. Nothing is debited, so no money is lost, but a held withdrawal can only be rejected, never approved. Two quick clicks could also mark an already-paid withdrawal as failed.
* **Why it matters:** if the pilot uses review holds, approving them is impossible.
* **Recommended decision:** approve the fix: clear the hold atomically before the debit, and only fail a transaction that is still pending.
* **Approval required:** yes (frozen withdrawal code). Four tests are ready.
* **If nothing:** the pilot must not use "hold for review" on withdrawals, or must reject them all. **Work can continue: yes.**

### D-MF-13 (new): Install the provider-reconciliation tables on Chiuba-dev
* **Unresolved:** I built the capability that compares the provider's statements with Chiuba's books (nine kinds of mismatch, repeatable, audited). It is verified on a local database only, with fixtures in the documented VFD shape.
* **Recommended decision:** approve applying it to Chiuba-dev (two empty append-only tables and one function; no existing data touched).
* **Approval required:** yes (a new migration on the shared dev database).
* **If nothing:** it stays local. **Work can continue: yes.** It cannot be used on real data until VFD supplies the missing information (below).

### D-MF-14 (new): Third sibling migration (a "subject key" column for findings)
* **Unresolved:** the proposed migration adds a column and index for de-duplicating findings, but the application never writes that column, so it would do nothing for new findings.
* **Recommended decision:** do not apply it; the new provider findings are already de-duplicated.
* **Approval required:** none (tell me if you disagree). **Work can continue: yes.**

## Not decisions: what is blocked outside our control
* **VFD:** sandbox access, written answers (duplicate-reference behaviour for bills, the meaning of code 108, who reverses a 99, the statement format, which field equals our reference, how reversals and fees appear), and your "go" for live code (D-S1-08). Until then no real money can enter or leave, and provider reconciliation cannot run on real data.
* **Hosting:** managed backups with point-in-time recovery and a tested restore (D-S1-01).
* **Legal and regulatory:** retention periods (D-MF-08, D-AUD-06) and the Nigerian regulatory position on holding customer funds with a provider.

## Already settled earlier (do not need deciding again)
* Group contributions and Emergency Fund repayments do not need the Transaction PIN (Two-PIN design, decided and tested).
* The mock deposit endpoint cannot run in production: production refuses to start unless the provider is live.
* Counters stay unchanged (D-S1-07). Retention periods are provisional until legal confirms (D-AUD-06).

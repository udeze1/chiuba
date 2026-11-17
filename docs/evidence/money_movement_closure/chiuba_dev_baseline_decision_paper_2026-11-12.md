# Chiuba-dev financial baseline: findings and decision paper — 2026-11-12

Scope: read-only SELECT and function calls against Chiuba-dev (`pjvspgmciblnmmulkena`). **Nothing was closed, deleted, refunded, reconciled, funded or neutralised.** Raw results: `chiuba_dev_verification_2026-11-12_round2.json`, `chiuba_dev_integrity_load_probe_2026-11-12.json`. Reverified again on 2026-11-12 (afternoon): audit rows 5,282 with the same id hash, 16,217 transactions, 19,044 ledger entries, balance sum 190,237,408, 34 open findings, 255 pending, operating account −₦86,076, 13 integrity measures, time zone UTC: identical to the morning, because nothing writes to this project.

## 1. The 255 pending transactions
| Class | Count | Money moved? | Provider attempt / marker | Origin evidence | Disposition needed |
|---|---|---|---|---|---|
| Never executed (no ledger entry at all) | 202 (total requested ₦12,004,731), which **includes the orphan listed last** | none | none | 201 initiated by `ZZ_TEST` users, plus the orphan | Closing a never-executed claim is a status decision; needs an audited reason |
| Balanced internal payout legs, status still pending | 36 payouts (₦36,000 debit = ₦36,000 credit) | internal ledger only, between test accounts | none | `ZZ_TEST` users | Status/ledger mismatch to explain; no customer money |
| Balanced internal transfer legs, still pending | 1 (₦1,200) | internal ledger only | none | `ZZ_TEST` user | same |
| Debited withdrawals, no credit leg | 16 (₦104,000 debited) | debited from test wallets, nothing sent (0 provider attempts, 0 outcome markers) | none | all `ZZ_TEST` users, created 2026-08-20 to 2026-10-08 | The only class that looks like the "debited, uncertain" shape; they predate the recovery framework, so the Command Center does not call them uncertain |
| Orphan (one of the 202 above) | 1 payout ₦1,000 | none | none | reference `ZZPAY-1785960161267`, initiator has no auth user or profile, no ledger entry | Test-origin by prefix; nothing owed |
Age: all older than 30 days (34 older than 90 days, 22 between 60 and 90, 199 between 30 and 60); oldest 2026-08-01. **Origin is by name and reference prefix, not by an explicit test flag** (see OW-37). None of the 255 involves a real customer on the evidence available, and none has a provider attempt, so no real provider payment is implied.
**Recommended treatment:** do not touch them on Chiuba-dev now. They are historical evidence that the controls flag exactly what they should. If the founder wants a clean baseline, the recommended route is a **fresh disposable developer project built from the tracked baseline** (option C in §3), not a clean-up of this one.

## 2. The operating account (−₦86,076)
`chiuba_operating` is the company's own P&L account; its debit side is deliberately unchecked (it may go negative: CLAUDE.md, Platform Accounts). 180 entries from 2026-08-05 to 2026-10-09: credits ₦10,063 (104 platform-fee revenue entries) against debits ₦96,139.
| Debit source | Entries | Amount |
|---|---|---|
| Referral rewards | 47 | ₦58,165 |
| Admin reversals labelled "test", "Live verification reversal", "concurrent A/B" | 13 | ₦31,000 |
| Chargeback refund "live verification" | 3 | ₦6,666 |
| Fee reversals | 3 | ₦300 |
| Test-labelled debits (constraint and regression tests) | 8 | ₦8 |
**Classification:** 145 of the 180 entries (net −₦89,378) sit on transactions of `ZZ_TEST` users; the other 35 net +₦3,302. So the negative balance is **a historical test and verification effect plus a standing accounting fact** (rewards and refunds paid from an account with no funding entry), not a measured liquidity shortfall of customer money. The bank mirror (+₦19; no verified opening balance) and suspense (₦320,002 held) are separate. It must never be shown as healthy: the `operating_funds` control is critical and stays so.
**Production implication (not a dev fix):** before launch the operating account needs a documented funding policy and a funding entry, or rewards and refunds will drive a live account negative with no cash behind it. That is a treasury decision for the founder, not an engineering change.

## 3. Options and consequences
| Option | What happens | Financial and audit consequence | Reversible? | Needs founder approval |
|---|---|---|---|---|
| A. Leave Chiuba-dev as it is and document (recommended now) | Findings remain flagged; the record shows the controls work | None; the controls stay critical/warn, honestly | n/a | No |
| B. Close test-origin pendings through an audited admin action | 255 statuses change to a terminal state with a stated reason; the ledger is not edited | A permanent audit record per row; statuses cannot be silently restored (a new audited action would be needed); alters what dev "looks like" | Not cleanly | Yes (explicit, per class) |
| C. Create a new disposable hosted developer project from the tracked baseline and use it for verification, MFA and dev-tools tests; keep Chiuba-dev unchanged as the historical evidence archive | A clean baseline, one project serving OW-35, OW-44 and OW-45 | New project cost and credentials; no change to existing evidence | Yes (project can be dropped) | Yes (cost and credentials) |
| D. Fund or neutralise the operating account on dev with compensating entries | Balance moves toward zero | New ledger entries with a documented reason; a real accounting decision even on dev; risks looking like "making the report clean" | Entries are permanent (corrected only by further entries) | Yes, and I recommend against doing it on dev |
**Recommendation:** A now, and C when the founder approves the project (it also unblocks the two hosted tests and gives a clean launch rehearsal). Do not do B or D.

## 4. Can `money_integrity` fail or time out under load? Yes (measured)
Read-only probe through the REST API, exactly as the Command Center calls it (`chiuba_dev_integrity_load_probe_2026-11-12.json`):
| Simultaneous calls | Result |
|---|---|
| 1 | 3.2 s, ok |
| 4 | 1.3-2.0 s, all ok |
| 8 | 2.5-3.1 s, all ok |
| **12** | **all 12 failed with SQLSTATE 57014 "canceling statement due to statement timeout" after about 20-23 s** |
Earlier theory corrected: I suspected the `authenticator` role's 8-second limit. The failing calls ran for ~20 s, so that limit is not what stopped them; the working explanation is CPU contention (each call scans the whole ledger for 0.6-3 s, and twelve at once do not fit in the instance's capacity), and the exact timeout setting behind ~20 s was not identified. Four concurrent runs of the whole overview builder (31 checks) did not reproduce the failure, and three sequential control runs were stable, so the earlier single "unknown" probably came from a moment of contention, but that is likely, not proven.
**Consequence and fix:** the Command Center reports "unknown" (never green) when the report fails, which is honest, but any number of open dashboards could stack identical scans. **Fixed locally (not committed):** `lib/integrityReportShare.ts` makes simultaneous callers share one computation and reuses a successful answer for 30 s; failures and malformed answers are never remembered; the control shows the report's real computation time. Isolated-tested (6 tests) and the affected live files rerun. Not yet exercised against Chiuba-dev under load.

## 5. What requires the founder
(1) Option A/B/C/D above (recommended A now, C when approved). (2) The operating-account funding policy before launch. (3) Whether test-origin pendings should ever be closed. (4) An explicit test-account marker so "test-origin" stops depending on names (OW-37).

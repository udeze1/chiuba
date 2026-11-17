# Final closure assessment: Money Movement & Financial Integrity (updated 2026-11-12)

## Decision: **OPEN: INTERNAL GAPS REMAIN** (fewer and narrower than before)

Two things moved decisively since the last assessment: the 16 "unresolved" withdrawals are now **conclusively explained**, and four **real defects** were found and fixed (one in treasury float reporting, one in the provider-call safety design). The phase is still not closable because **20 live test files have no fresh passing result**, including files that exercise the very code changed today, and the Command Center has not been seen in a browser.

## What is now established, with its evidence level
| Claim | Evidence | Level |
|---|---|---|
| The 16 withdrawals (₦104,000) are internal test debits, not provider operations, not customer exposure | `withdrawals_16_disposition.md` + `.csv`: ledger descriptions name "TEST A/D", owners are `ZZ_TEST_FIXTURE`, the writer is `nonnegative-balance-constraint.test.ts`, none carries what a route-created withdrawal always has. Of the 316 later withdrawals lacking an attempt record, only 4 were route-created and all 4 are terminal. | Chiuba-dev (read-only) + code |
| A money-moving provider call can no longer happen without a durable attempt record ("no attempt row" now means "never sent") | `src/lib/transactionAttempts.ts` (fail closed), `attempt-fail-closed.isolated` 4/4; `money-flows-http.live` **33/33** and `scheduled-airtime-crash.live` **9/9** rerun after the change | Isolated + disposable PostgreSQL |
| Total float and three other figures were silently mis-stated by unordered paging; now fixed and guarded | `treasury.ts`, `reconciliation.ts` (2 reads), `opsOverview.ts`; `ledger-remediation-e2e` 5/5 three times (was failing with a different delta every run); `ordered-paging.test.ts` | Disposable PostgreSQL + isolated |
| Ledger, duplicates, idempotency, uncertain outcomes, fees once, recovery | `money-flows-http.live` 33/33, `withdrawal-crash.live` 10/10, `airtime-data-journey` 13/13 (success, failure and reversal, replay, invalid recipient, timeout/uncertain then recovery once, statements), `ledger-movement-key` 6/6, `function-permission-matrix` 11/11, `transaction-status-guard` 13/13 | Disposable PostgreSQL |
| Two-PIN protection respected and exercised: Login PIN (session) and Transaction PIN (one payment) kept separate; device signing; new-device cap policy; daily limit | `tests/helpers/twoPin.ts`; `request-signing` 14/14, `otp-device-e2e`, `mock-otp-gating` 52/52, `new-device-cap-atomic`, `device-binding`, `daily-limit-withdrawal` (Tier 1 ₦50,000) | Disposable PostgreSQL |
| Customer errors do not leak internals; retry policy; HTTP 500 pending | `customer-error-safety.isolated`, `vfd-sandbox-boundaries.isolated` | Isolated |
| Isolated suite | **3,162 tests passed, 0 failed** on the current code; the 7 previously carried-forward heavy files were EXECUTED (138/138) | Isolated |
| Chiuba-dev state | `chiuba_dev_verification_2026-11-11_final.json` (fresh read-only verification: migrations to `20261111170000`, success-requires-ledger trigger, first-debit guard, 3 ledger-immutability triggers, movement-key unique index, webhook evidence tables, RLS on ledger and accounts, anon cannot execute `process_ledger_debit`, integrity report verdict `attention` with 13 measures, 34 open findings) | Chiuba-dev |
| Historical measures and findings | `integrity_measures_disposition.md` (13 measures traced to rows), `historical_findings_disposition.md` (34 findings), `contamination_inventory_2026-11-11.csv` (6,415 records), OW-22 preserved | Chiuba-dev |
| Outward payments against the real provider | VFD DEV sandbox 18/18 (historical, retained) | VFD sandbox |

## Internal gaps that keep the phase OPEN
1. **20 live files without a fresh passing result** (`test_execution_status.md`): 12 could not be executed under the memory limit (`full-lifecycle-simulation`, `emergency-fund-debt`, `leader-succession`, `float-account-types`, the four transaction-auth/PIN files, `audit-evidence`, `admin-routes-http`, plus `money-outcome` and `monitoring.live` which need the S1 stack); 4 notification/event tests failed in sequence (three not yet rerun alone); 1 business-metrics test disagrees with a verified-correct SQL metric (test-side); 2 environmental; 1 skipped by design. **`admin-routes-http.live` and `audit-evidence.live` (admin money routes, audit evidence) and the transaction-authorisation files were last green BEFORE today's attempt fail-closed change.**
2. **The Command Center has not been seen in a browser.** No browser-automation tool exists in this session (only fetch and Figma tools; Chrome/desktop control are not loaded) and there is no staff login. The 14 controls were run against Chiuba-dev through a script (read-only, correct statuses, no false green); rendering and access restrictions are unverified.
3. **Chiuba-dev has not exercised the guards with new traffic** (13 seeded rows since 2026-10-10); they are exercised only in disposable databases.
4. **Expired/reused OTP** behaviour is provider-side and untestable with the mock.
5. **One production-relevant class remains in principle**: a route-created withdrawal debited without any attempt record from BEFORE the fail-closed change would still be classified UNKNOWN by recovery (conservative: never refunded on a guess). None exists on Chiuba-dev.

## Deliberately preserved / cleaned
* **Cleaned: nothing deleted or edited.** All 6,415 contamination records are inert test/legacy data or immutable financial history; each is classified with evidence and a proposed action. The 16 withdrawals are retained and classified (an immutable ledger entry references each).
* **Fixed in code:** attempt fail-closed; four unordered pagers; Trust-snapshot test time-bomb; stale fixtures and policy assertions; customer-error masking (earlier today); empty-window wording for three controls.
* **Local test tooling changed (outside the repo):** my local auth shim now answers `listUsers`, unique phones, `updateUserById` and the refresh-token grant like the real service (backup `proxy_twopin.js.bak3`).

## External dependencies (not internal gaps, not hidden)
VFD: written settlement terms, fees and tax, webhook retry guarantees, reversal and dispute procedures, per-customer sender attribution, production credentials; founder registration of the callback URL in VFD's dashboard; real inbound and production verification (`docs/launch/VFD_PRODUCTION_VERIFICATION_RUNBOOK.md`, `docs/launch/VFD_QUESTIONS_AND_EVIDENCE_REQUIRED.md`). Bills and virtual-account creation are separate integrations. Production backups/PITR, SMS sender, SCUML, device and native verification remain production gates.

## Remaining risks to customer money (honest list)
* A debited withdrawal or utility purchase whose status stays pending past the alert windows needs an operator decision; the controls to find it exist and are read-only. Withdrawals and utility purchases have NO age ceiling (corrected 2026-11-12; an earlier version of this line wrongly said 14 days). The automated resolver checks a provider-uncertain withdrawal on a bounded back-off (2 minutes doubling to 24 hours); after 30 days it becomes dormant but stays pending, debited, listed and counted by the Command Center, and is settled only by the provider's definite answer or by evidence attached by one operator and approved by a different one (a definite provider answer overrides contradicting evidence); nothing is ever re-sent automatically. The separate 14-day window in `groupMoneyReconciliation.ts` applies only to group payouts and contributions (older ones are counted as backlog, not retried).
* Pre-change rows in which "no attempt record" is ambiguous (none on dev).
* Until the 12 un-executed live files are rerun against the current code, regressions in admin money routes, audit evidence or transaction authorisation introduced by today's changes would not have been caught by a passing test (the isolated suite and the directly affected money flows are green).

## What would close it
Run the 12 un-executed live files (needs about 1.5 GB steady free memory or a larger machine) and the S1-stack pair; rerun the four failing notification/BI files alone and explain or fix; browser verification of the Command Center with a staff login (founder); then re-issue this assessment.

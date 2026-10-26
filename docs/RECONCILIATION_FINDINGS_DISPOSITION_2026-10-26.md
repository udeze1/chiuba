# Reconciliation findings: evidence, disposition and decisions needed (2026-10-26)

Project: Chiuba-dev (`pjvspgmciblnmmulkena`), `VFD_MOCK_MODE=true`. Everything below was established by **read-only** queries. No database record was changed, no migration applied, no provider called. "Verified" means a query result or a restore test; "assumption" and "recommendation" are labelled.

## 1. Recovery point (verified)

| | |
|---|---|
| File | `C:\Users\DELL\chiuba-backups\chiuba-dev-public-2026-10-26.dump` (outside the repository) |
| Size / checksum | 25,344,769 bytes; SHA-256 `5adeca2f2c2f3e40a829504ac3922aa71a1ecfd3524cb8bb47e067d438bd973a` |
| Tool | `pg_dump` 17.6 (portable copy in the scratchpad), custom format, server 17.6.1, `--role postgres --schema=public` |
| Contents | Schema, data, functions, triggers, constraints, indexes, RLS policies of all 148 `public` tables |
| Not contained | The `auth` schema (the CLI login role is denied), storage, project settings, secrets |
| Restore test | Restored into an isolated local PostgreSQL 17.6: all 148 table row counts identical to live; ledger net 189,725,753, account balances 190,237,408, 121 open findings, 49 functions, 462 constraints, 488 indexes, 363 policies identical; `UPDATE` and `DELETE` on `ledger_entries` refused in the restored copy |
| Restore recipe | `chiuba-dev-public-2026-10-26.MANIFEST.txt` beside the dump (stub `auth` schema, then pre-data, data, fill `auth.users` from the user-id columns, post-data) |
| Caveats | Auth users/passwords are not recoverable from this file. It is a single-transaction snapshot taken 20:35 WAT; the dev database was quiet. The earlier 16 MB file is a superseded incomplete dump and is not a backup |

A valid recovery point now exists for the public schema. That is condition 2 of the database-correction gate; conditions 1, 3, 4, 5 and 6 are still unmet for every correction below (see section 8).

## 2. Open findings, re-counted (121; same six types as before)

| Type | Count | Finding id prefixes |
|---|---|---|
| `emergency_fund_debt_repayment_log_mismatch` (N3) | 74 | 7e4578d1 fa415a09 e05f97c4 0248719a 2634a077 3015fd1f c83b0882 1e90a72e 3f7ae0d8 de5c03a4 b5e9216e 37ff5d71 a33d474c d988c96c 4ed98e4d f0909618 52f050d2 6b4358b0 6b90e50d 60e2679e 66ca3f58 9854a8f5 636fcaa2 6a713108 492ff85e b4097fb5 88493087 637c3317 7b3a7a17 267c0eee 6089a9d3 5afeda86 8cff7eca 1211316a d1e9770e 7d9f1aa9 a9da8118 2ad4467b df0df2de 93eb9592 32e5ae30 0e2f3774 27251e26 d9b6b66b c2bee6a6 90a1c45c 9a3a341b 889b4843 d520eb4e 8dbc8d3f 0c5e0492 edabe8a6 919117bb 43a186a9 c8d5c2a3 d4ad249e 30abbd28 dd381524 f389e9af 1b5038dc 2fe3f655 78b0df55 7a96c3a8 b8cd53d4 5e4a0f08 20b1a032 8d6da00d 441f9a26 4076972f f2957b52 164bd97f add4288f 084a6bab d3f023d7 |
| `external_partner_balance_mismatch` (N7) | 22 | 9bb814fd 04da1913 5c45ec28 1a392afc 344ad837 bb70385e 778d812f c9273537 78da93a9 64eb4041 13c6c95f 92013ee3 c97b6944 231fd14c 8b19d862 c7b0c644 c751b065 872a67e3 00d3927b 2e7b0f6f 40541ed2 1ba1198e |
| `mfb_mirror_balance_mismatch` (N6) | 12 | d8a4bab1 fdbda357 a5ef3141 29913b2f 5fed662f 47803f6b 6a3fb1f1 fc8a0b3a aeacd972 2c692a8d e429643f 36aae1e3 |
| `missing_emergency_fund_account` (N2) | 6 | b8df6ed8 ba73b368 a87e8ee3 7334c9e2 b8897ff6 484f8801 |
| `success_without_ledger` (G) | 2 | 4914d78a 12ac9b23 |
| `unbalanced_transaction` (G) | 5 | eb014cf6 ea447686 93128a85 12fd791e 289ff67f |

## 3. Per-finding disposition

### G: orphan deposit (7 findings = ONE transaction)
- **Evidence (verified):** all seven concern transaction `a895a19a-9fca-4db4-bbc2-17d0a8603a97`, a ₦5,000 deposit dated 2026-07-12, reference `DEP-1783885801933-GSAD1X`. Its provider response is "Deposit successful (mock)" with provider reference `VFD-DEP-MOCK-1783885803866`. It has no ledger entry, no attempts. Its account `b65b2c6e-…` (in `metadata.account_id`) no longer exists. The transaction's own metadata records the cause: owning account and user were hard-deleted by ad-hoc dev cleanup before the 2026-07-16 immutability trigger.
- **Wider defect? No evidence of one.** Across all data there is exactly one mock-deposit transaction without a ledger entry, exactly one transaction pointing at a missing account, zero ledger entries pointing at a missing account, and zero account-deletion audit events since the trigger era.
- **Financial impact:** none real (mock provider, ₦0 of customer money). The immutable ledger and the missing account make a compensating entry impossible.
- **Disposition (proposal):** documented historical exception, resolved through the accepted-exception workflow. Needs your approval. Verification after: finding stays resolved on the next run (de-duplicated by transaction), and no new finding of the same shape appears.

### N2: groups missing an Emergency Fund account (6)
- **Evidence (verified):** all six groups now own both a `group_pool` and a `group_emergency_fund` account, both `active`, both balance ₦0. Groups: Ajo Market Women `a8134326…` (forming), Enugu Market Ajo `532e28e2…` (forming), Enugu Market Ajo `150830db…` (dissolved), Test Ajo `ed9692e1…` (dissolved), Enugu Market Ajo `3b7b9b09…` (dissolved), Refund Money Test Group `b8a1c71d…` (forming).
- **Is it stale?** Yes. `checkGroupPools` raises this only when the account is missing, and it examines only `active` and `forming` groups, so the three dissolved groups are not checked at all and the three forming ones now pass.
- **Disposition (proposal):** resolve all six through the approved audit workflow, citing the above. Needs your approval. Verification after: a `group_pool` run raises none of them.

### N3: repayment-log mismatches (74 findings, 29 debts)
- **Evidence (verified):** none of the 29 debt rows exists now; there are no repayment rows and no ledger entries that mention them. The 2,576 debts that do exist all have `repaid_amount` equal to the sum of their logged repayments. `group_emergency_fund_debt_repayments` has a foreign key to the debt, so repayments cannot outlive a deleted debt; the debts were deleted (test scripts remove what they create) after the findings were raised.
- **Cause (established):** test-data deletion; `group_emergency_fund_debts` has no deletion guard (unlike `ledger_entries`).
- **Impact:** unverifiable; no ledger money is attributable to these debts.
- **Disposition (proposal):** documented exception "subject no longer exists". Recommendation (not done): a deletion guard on `group_emergency_fund_debts` before launch, since in production a deleted debt would silently erase a member's obligation. Needs your approval.

### N6: bank-mirror mismatch (12): design gap
See section 5.

### N7: external partner balance (22)
- **Evidence (verified):** all 22 carry the `[MOCK MODE — structural check only, not a live verification]` marker and report the provider balance as ₦0 (2026-08-20 to 2026-10-09). The code labels and downgrades them on purpose in mock mode.
- **Disposition:** expected in mock mode; **cannot be verified** until a real provider balance exists. Must be re-run in the approved sandbox/live environment. Do not resolve.

## 4. Ledger derivability (new check, commit ea4c988 and b99c22c)

`ledger_balance` previously compared only the stored balance with the last entry's `balance_after`. A recomputation found 23 `user_main` accounts whose balance differs from their ledger net (₦511,655), 2 mid-chain continuity breaks, and 15 entries with wrong arithmetic. The check now raises `ledger_opening_balance_unexplained`, `ledger_continuity_break` and `ledger_entry_arithmetic` (critical; one finding per entry for the last two).

### A1. Ten accounts with an unexplained ₦50,000 opening balance (₦500,000)
Accounts `29eec469`, `de195fc8`, `0a919286`, `2a883c71`, `20123f2f`, `8281909a`, `88bf61a2`, `566d8f1d`, `6165dcb3`, `6cc13222` (created 2026-07-04).
- **Cause (established from the transactions' own metadata):** they were funded through `creditAccount()`, then `scripts/integration-test.ts` `cleanup()` deleted their `ledger_entries` rows before the immutability trigger existed (the user delete then failed, stranding the accounts). On 2026-07-16 20:26:45 a single batch of ten `CORR-` transactions (type `reversal`, reason `data_integrity_correction`) posted compensating debits of ₦50,000 to bring each balance to the ledger-derived 0. The note says the cleanup script was fixed at source in the same pass.
- **What cannot be established:** the original funding credits are gone, so each account's history legitimately starts from ₦50,000 that no surviving entry explains. None of the ten owners exists in `users` any more. A search of `audit_logs` for `CORR-` found no matching row, so the evidence for the correction is the transaction metadata (assumption: it was run by a script that did not write to the audit log).
- **Impact:** current balance 0; no customer money; the break is historical.
- **Disposition (proposal):** documented historical exception. Do not create replacement credit entries. Needs your approval.

### A2. Thirteen synthetic fixture accounts (₦11,655), 2 continuity breaks, 15 bad entries
Accounts named `zz-test-notif-unbal-*`; entries dated 2026-09-21, each a debit of ₦777 (two accounts have a ₦1,554 pair) moving a balance from 0 up to 777, which the ledger functions cannot do.
- **Cause (established):** `backend/tests/reconciliation/unbalanced-transactions-check.test.ts` writes synthetic ledger rows directly into the project it is pointed at, and its cleanup `delete()` is refused by the immutability trigger. `scripts/resolve_2026_09_21_forged_entry_findings.sql` (approved 2026-10-26) already resolved their balance and hash-chain findings.
- **Impact:** none; stored balances are 0.
- **Why it matters going forward:** the root cause (a test writing forged rows into a shared project) is exactly what the test-target guard now blocks; this test is in the live (non-isolated) manifest and cannot run against the dev project.
- **Disposition (proposal):** the new findings the next run raises for these are accepted exceptions; resolve after approval.

### A3. Not covered by an open finding but now visible: 4,788 successful or reversed transactions without a ledger entry
- **Evidence (verified):** the last reconciliation runs on Chiuba-dev were on 2026-10-09; the old `transaction_state` check read only the newest 500 transactions. Of the 4,788 transactions with status success or reversed and no ledger entry, 3,588 have never produced a finding. By type, counting the 4,759 with status `success` (the other 29 are `reversed`): emergency_fund_disbursement 4,322 (4,321 with no initiator), bill 143, airtime 129, transfer 48, deposit 38, withdrawal 32, contribution 23, and 6 each of refund, reversal, reward, fee. Apart from the EF rows, the initiators are test users.
- **Cause for the EF rows (documented in code):** a known test-fixture leak (about 3,254 rows with null `initiated_by`); production code creates the row pending, performs the ledger transfer, then marks success.
- **Consequence:** the next full reconciliation on Chiuba-dev will raise about 3,588 critical `success_without_ledger` findings. That is correct; they must be triaged by class with approval, not suppressed or filtered in code.
- **Disposition:** triage proposal needed (separate approval); same method as the 2026-10-26 triage (derived predicates, guard, audit rows).

## 5. N6 design decision document (no code or treasury change made)

**What happens today.** `recordLiquidityEvent()` writes the liquidity event first, then makes a best-effort mirror posting on the `mfb_mirror` ledger account (`treasury.ts:175-201`). A mirror failure is only logged.

**Decomposition of the gap (verified).** Mirror balance ₦19 = credits 35,919 − debits 35,900. Float-account events: deposits 27 (₦121,221), reversal credits 7 (₦13,000), withdrawals 102 (₦671,700), utility payments 45 (₦20,100). Payout disbursements (1,125, ₦7,397,520) are neutral and correctly never mirrored.

The check expects the mirror to equal the net of float events recorded **after** the mirror account was created (2026-08-05 06:16): deposits 27,471 + reversal credits 13,000 − withdrawals 666,700 − utility payments 15,100 = −₦641,329 (reproduced exactly). The mirror holds ₦19, so the variance is ₦641,348. It decomposes as:

| Cause | Events | Amount |
|---|---|---|
| Debit refused because it exceeded the mirror's balance (the mirror never held more than ₦22,917; `process_ledger_debit` raises "Insufficient funds" for any account below the amount) | 65 withdrawals, 18 utility payments | −₦638,900 − ₦7,000 |
| Credit events skipped or failed | 3 deposits (2 without a `referenceId`, skipped by design; 1 unexplained) | +₦4,554 |
| Credits on the mirror that no event explains | 2 | +₦2 (the two ₦1 credits seen earlier; not traced further) |

Net −₦641,346 − ₦2 = −₦641,348. A second, separate gap is not in that variance because the check excludes it by date: 27 events happened **before** the mirror account existed (14 deposits ₦93,750, 10 utility payments ₦5,000, 3 withdrawals ₦5,000; net +₦83,750) and **no opening balance was ever seeded**, so even a perfectly maintained mirror would sit ₦83,750 below the float events it is supposed to reflect and below the real bank balance.

**Financial consequence in production.** The mirror cannot represent the provider balance, so `mfb_mirror_balance_mismatch` would be critical every night from the first withdrawal larger than the mirror's balance, hiding any real discrepancy behind a permanent one, and the internal mirror could never serve as an independent bank-balance cross-check.

**Options (for your decision; the frozen `treasury.ts` is untouched):**
1. **Opening balance:** at go-live, post the provider's real balance into the mirror as an explicit, documented opening entry (an operational runbook step, no code).
2. **Allow the mirror to go below zero**, as `chiuba_operating` already may. Needs a new RPC or a type-specific rule in the ledger functions (migration), because the debit function currently refuses it.
3. **Make a failed mirror posting durable**: record it (table or event) and retry, so a failure is visible and recoverable instead of only logged.
4. **Interim, check-only:** compare against `opening_balance + events since a recorded baseline` so the check stays meaningful (no treasury change).

**Recommendation (not applied):** 1 and 3 together, with 2 only if the mirror is meant to be a pure shadow of the bank; keep 4 as a fallback. Whichever is chosen needs: the exact approval of the change to frozen code, a test that a debit larger than the balance is mirrored, and a reconciliation run showing zero N6 findings on a fresh project.

## 6. Exception proposals (nothing executed)

| Class | Findings | Rule that would define the scope (derived, not typed) | Needs |
|---|---|---|---|
| G | 7 | transaction `a895a19a…`; account missing; provider reference `VFD-DEP-MOCK-*`; no ledger entry | your approval |
| N2 | 6 | account pair now exists for the group | your approval |
| N3 | 74 | debt id no longer exists in `group_emergency_fund_debts` and has no repayment rows | your approval |
| A1 | future findings for 10 accounts | first entry is a `CORR-` reversal batch of 2026-07-16 | your approval after the run raises them |
| A2 | future findings for 13 accounts | every entry is a 2026-09-21 ₦777 debit, balance 0 (the predicate of the approved 2026-10-26 script) | your approval after the run raises them |
| N7 | 22 | none: do not resolve | verification against a real provider balance |
| N6 | 12 | none: do not resolve | design decision above |

All resolutions would be one atomic statement that sets `resolved=true` and writes an `audit_logs` row with the reason, and never touches ledger, accounts, transactions or profiles; they would be run only with a fresh dump and the guard pattern used on 2026-10-26.

## 7. Test-data cleanup assessment (nothing deleted)

Populations (verified): 9,683 users: 9,653 test-email, 18 test-name, 1 test-phone; 11 unclassified. User accounts: 9,670 test (2,471 with ledger entries, 8,484 entries, 2,189 non-zero balances totalling ₦137,919,699), 12 unclassified (all ₦0, 6 entries), 11 whose owner no longer exists (10 are the A1 accounts). Group accounts: 1,807 holding ₦52,317,709 with 10,544 entries.

The 11 unclassified users (preserved): the owner's own account (1), five "Emeka Okafor" accounts, three unnamed, three anonymised "Deleted User" accounts (two transactions each). All have zero balances; none is an admin.

Dependencies (verified from foreign keys): `ledger_entries` blocks UPDATE/DELETE for every role and holds NO ACTION keys to `accounts` and `transactions`; `transactions` is referenced by 19 tables; `groups` by 8 (cascading only into `group_health_snapshots`); `users` cascades into 17 identity/session tables, while `accounts` has **no** key to users, so deleting a user would orphan its accounts and break the audit trail.

| Category | Verdict |
|---|---|
| Ledger entries, accounts and transactions of test users | **Retain** (immutable and referenced) |
| Groups, debts, repayments, contributions with ledger or transaction links | **Retain** |
| Reconciliation items/findings, audit logs | **Retain** (the record of what was found) |
| The 11 unclassified users | **Retain** until each is established and removal approved |
| One user with no account and no transaction | Removable in principle; not worth a deletion |
| Notifications, device tokens, sessions of test users | Removable in principle (no financial dependants); not recommended for a launch baseline when a clean project achieves the same without deletion |

**Conclusion:** an in-place clean slate is not achievable under the project's own rules. The clean baseline should be a new environment.

## 8. Staging proposal (nothing created; needs your approval for a new Supabase project)

1. Create a new project (separate from Chiuba-dev); add its ref to `backend/tests/guard/approved-test-targets.json` and put the production ref in the denied list.
2. Build the schema **from the verified backup's schema sections** (pre-data and post-data of the dump, with no data), not from `supabase/migrations` alone: `docs/INFRASTRUCTURE_ARCHITECTURE.md` documents that the tracked migrations (156 files plus the two proposed ones) cannot reproduce the live schema by themselves. Then add reference data only (`fee_rules`, `rule_definitions`, `referral_reward_policies`, `risk_policies`, `admin_roles`, platform accounts), not user data.
3. Apply the two proposed migrations (`supabase/proposed/`: ledger-integrity guards, reconciliation subject key) there first, which is the right place to prove them.
4. Run the backend with the scheduler and notification worker on, `VFD_MOCK_MODE` on; register a real admin device.
5. Then run, in order: `measure_reconciliation_runtimes.ts --repeat 3`, an unattended 02:00 to 04:15 WAT window, `verify_scheduler_evidence.ts <date>`, `verify_admin_alert_delivery.ts --confirm-send`.

## 9. What would count as verification for each correction

- Before: dump taken the same day and restore-tested (as in section 1); the exact record list and before/after states written down.
- During: one atomic, idempotent statement with a guard that aborts if the selected set differs from the previewed set.
- After: row counts of ledger, accounts, transactions, profiles identical; protected-table fingerprints identical; the finding counts changed by exactly the previewed numbers; a second execution changes nothing; a reconciliation run neither re-raises the resolved findings nor hides a different one.

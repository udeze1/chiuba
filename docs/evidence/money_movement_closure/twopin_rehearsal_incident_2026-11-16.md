# twopin_rehearsal incident, 2026-11-16: accidental fixture writes by a regression test

Status: **documented; no record was modified, deleted, reversed or cleaned up** (founder decision, 2026-11-16). Further test writes to this database are now blocked (section 4).

## 1. What happened
During the money-movement regression batch (a sequential run of 20 live test files against the disposable upgrade database `opfund_verify_u`), `backend/tests/transactions/withdrawal-controls.live.test.ts` ran at **13:34 on 2026-11-16**. That file hard-coded `twopin_rehearsal` for its direct SQL fixtures (`const sql = … "-d", "twopin_rehearsal" …`), while its application calls went through the disposable stack to `opfund_verify_u`. Its fixture `INSERT` statements therefore landed in `twopin_rehearsal`, and its application-side fee posting then failed against the disposable database with a foreign-key error (the transaction did not exist there). The cause was a hard-coded database name in one test; I had overridden five other files but not this one.

## 2. Exactly what was written (read-only query on `twopin_rehearsal`, same day; evidence `results/twopin_incident_readonly.txt`)
**Eight transactions** (all `status = success`, references `WC-…` / `WCF-…`, created 13:34:40–13:34:41 +01:00):
| id | type | amount (₦) | reference |
|---|---|---|---|
| ba2b4e5e-a3c0-4187-bae9-8c23f1aeea54 | withdrawal | 1000 | WC-ba2b4e5e |
| 96baf4fc-81cc-484a-8b00-00e9ad5bb099 | withdrawal | 1000 | WC-96baf4fc |
| 4caad00c-3b86-4fd9-87d2-447b2a0ba508 | fee | 25 | WCF-4caad00c |
| d9e8bda8-9b9c-45e3-8f81-6d2c5055f227 | withdrawal | 1000 | WC-d9e8bda8 |
| 785ed104-15d7-4e60-9d9d-76c9a58364df | withdrawal | 1000 | WC-785ed104 |
| de6bd2b3-8a90-48de-a463-5d8b18f4da13 | withdrawal | 1000 | WC-de6bd2b3 |
| 06bd2135-9ba0-4e92-b8ad-ab70644feaf9 | airtime | 1000 | WC-06bd2135 |
| e16f0c9b-e8d4-4e1b-9cd0-86b96566f28a | airtime | 1000 | WC-e16f0c9b |
**Five liquidity events** (all `status = recorded`, reference type `transaction`, ₦1,000 each, 13:34:41–13:34:42): `7f06bc25-5392-4779-aff3-5e057b9a1ed6` (withdrawal_processed), `817ff951-f94f-4666-9da8-00427bf75e6e` (withdrawal_processed), `6013b2b5-436f-464e-a3ca-44966dba1e80` (withdrawal_processed), `f2b0f8f2-5516-4d1b-a4a5-f13a4c8db57b` (utility_payment_processed), `c2f3db66-154f-4638-8b09-feed7680b29d` (deposit_received).
**Earlier fixture rows of the same test: 120 transactions** with the same `WC-`/`WCF-` references (60 on 2026-11-11 and 60 on 2026-11-12), written by earlier runs of this test in earlier sessions, which used `twopin_rehearsal` as its default target. In total there are 128 such transactions (95 `WC-`, 33 `WCF-`).

## 3. What did NOT change (evidence, not assumption)
* **Code inspection:** the test's own SQL only `INSERT`s into `transactions` and `liquidity_events`; it never updates or deletes.
* **Counts of writes elsewhere on 2026-11-16 (since 12:00):** ledger entries created **0**; accounts created **0**; accounts updated **0**; audit rows created **0**; transactions created or status-changed other than the eight above **0**; `treasury_accounts` rows changed **0**.
* **The ledger is unchanged:** `ledger_entries` holds **38,995** entries, the latest created 2026-11-13 02:45. That is the same count recorded in the 2026-11-13 11:10 backup of this database (`A_pre_state.txt`), so no ledger entry has been added or removed since that backup.
* **Balances:** 13 accounts have a balance that differs from their latest ledger entry; this is the same pre-existing count recorded before the incident (documented historical fixture accounts) and is not affected.
* Nothing was deleted: the rows listed above and the 120 earlier rows are all still present.

## 4. Preventing further writes
1. **Resolver:** `backend/tests/helpers/targetDb.ts`: every database a test connects to must come from `TEST_DB_NAME` and pass an allowlist (`opfund_verify_<x>`, `evid_test`, `evid_matrix`, `opctl_verify`). `twopin_rehearsal`, `postgres`, `rehearsal`, template databases and production-like names are **refused** with an error, whatever the source. A test whose old built-in default was `twopin_rehearsal` now fails loudly unless `TEST_DB_NAME` names a disposable database.
2. **Coverage:** all 24 test files that hard-coded or defaulted a database name now go through it. A durable guard test (`tests/security/test-db-target-guard.isolated.test.ts`, 8 tests after this addition) fails if any test file hard-codes a `-d` database argument, names a literal database in SQL text (for example `datname = 'evid_test'`), or contains `twopin_rehearsal` as a usable value.
3. **Stack:** the idle `twopin_rehearsal` API processes (PostgREST and the fault proxy, started in earlier sessions) were stopped on 2026-11-16, so no test can reach this database through the application either.
4. **Runner:** `~/chiuba-tools/s1live/run_live_twopin.sh` now refuses to run (the original is preserved beside it as `run_live_twopin.sh.original_2026-11-16`).
5. **Per-run identity check:** `~/chiuba-tools/s1live/run_guarded_test.sh` prints the exact target database (name, port, version, size), refuses protected names, confirms the PostgREST stack and the runner are pinned to that same database, checks disk and applies the RAM rule, and runs one file only.
6. **Not done:** no database-level setting (for example read-only mode) was placed on `twopin_rehearsal` itself, because that would alter the database and was not authorised. It remains available as a stronger option on request.

## 5. Related
After the fix, `withdrawal-controls.live.test.ts` passes **3/3** against the disposable database with the correct target (`results`/`test_logs/rr02_withdrawal_controls.log`). Two further reads of `twopin_rehearsal` (the first count and the incident enumeration) were read-only `SELECT`s made to document this incident.

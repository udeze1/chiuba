# Stage 4, Session A: restore test of BKP-2026-11-28-02 (2026-11-29)

Scope per the founder's instruction: waive independent custody for Chiuba-dev development data only; retain BKP-2026-11-28-02 as the current backup (Option 1); perform the outstanding restore test in a disposable database; no fourth backup; no backup folder deleted; no migration installed; no hosted write. All three held: only the local disposable database was written; hosted access was read-only SELECTs.

## Recorded decisions
- **Custody waiver:** independent backup custody is waived for **Chiuba-dev development data only**. It does not apply to production, customer funds or launch readiness; independent recovery access remains MANDATORY before launch (D-MF-61 stays open as a launch blocker).
- **Backup option 1:** BKP-2026-11-28-02 retained as current. The three backup folders are unchanged (still exactly three: `2026-11-27_pre-OW90`, `2026-11-28_pre-OW94`, `2026-11-28_pre-PILLAR3`). No fourth backup was taken.

## Restore procedure
Script `chiuba-tools/s4a_restore_verify.sh`: starts the local PostgreSQL cluster, creates the NEW disposable database `opfund_verify_s4a_restore` (refuses if it exists), creates stub `auth` objects and API roles, then streams `gpg -d` of `chiuba-dev-public-20261128T205526Z.dump.gpg` straight into `pg_restore --no-owner` (no plaintext on disk). The error log was written to `docs/evidence/money_movement_closure/stage4_session_a/s4a_restore.err`, not into the backup folder. Local PostgreSQL was stopped afterwards (0 postgres, gpg or pg_restore processes).

## Restore result
| Item | Result |
|---|---|
| Decryption | succeeded (exit 0), consistent with the earlier verified decrypted-stream hash `84175aec…9789` |
| pg_restore | exit 1 with "errors ignored on restore: 35", all classified: **34 foreign-key constraints to `auth.users`** (the dump contains the public schema only, so my stub `auth.users` is empty and the constraint additions cannot validate against existing user ids) and **1 "schema public already exists"** (benign). No data-load error, no missing table, function, index or trigger |
| Interpretation | expected for a public-only dump into a database without Supabase Auth; it affects only those 34 constraints in the disposable copy, not data |

## Comparison with the pre-installation hosted snapshot
Compared the restored copy against `baseline_pre_install_2026-11-29.json` (captured from Chiuba-dev immediately before, identical across two captures):
| Item | Hosted snapshot | Restored copy | Result |
|---|---|---|---|
| Row counts: ledger, transactions, outcomes, accounts, contributions, members, liquidity events, outbox, payment references | 19,063; 16,235; 1,821; 11,506; 8,303; 2,922; 1,313; 1; 200 | identical | MATCH |
| Content fingerprints (md5 over ids, balances, statuses, amounts): accounts+balances, ledger ids, transactions, contributions, members, liquidity events, payout transactions | b31e00bc…; e0f14d5e…; f4a0b088…; 1b220e91…; e9993777…; a72b5090…; 0e45f16f… | identical | MATCH |
| Balances by account type; ledger debit/credit totals (5,674 debits NGN 17,862,836; 13,389 credits NGN 207,674,089); payout status (56 pending NGN 208,720; 1,130 success NGN 7,419,160); derived float −563,079 | | identical | MATCH (after normalising numeric formatting: the hosted API returns big sums as strings, the local client as numbers) |
| Contribution status counts, member status counts, float/reserve/settlement counters (−578,579 / 0 / 0) | | identical | MATCH |
| Paid contributions: 2,362 linked, 1,287 unlinked; 413 money transactions marked success with no ledger entry | | identical | MATCH |
| Treasury objects: functions present (`apply_treasury_event`, `block_financial_truncate`, `treasury_event_gaps` only), `liquidity_events` columns, constraints and indexes, service_role privileges (still open), `group_cycle_contributions` columns, function body hashes of the four guard functions | | identical | MATCH |
| Structure of the public schema: 195 tables, 237 functions, 142 triggers, 365 policies, 195 tables with RLS | 195 / 237 / 142 (public) / 365 / 195 | identical | MATCH. The hosted database shows 154 triggers in total; the 12 extra are on non-public schemas (storage, auth, realtime) that a public-only dump does not contain |
| Intended effects of the five migrations | absent | absent | MATCH (the restored copy is also a valid pre-installation reference) |
One apparent trigger difference came from an alias collision in my comparison query; re-run directly: the same 7 triggers on the four relevant tables exist in both.

## Conclusion and limits
**Restore test: PASSED.** BKP-2026-11-28-02 restores completely in a disposable database and reproduces every financial count, fingerprint, balance, status and relevant schema object of the live Chiuba-dev database as captured immediately before. Limits: (1) it is a public-schema dump, so the auth and storage schemas, migration history table and Storage objects are not part of it (history was recorded separately: 249 versions to 20261129100000); (2) the 34 auth foreign keys are not restored in the disposable copy; (3) custody remains single-laptop and is waived only for Chiuba-dev development data.

## Disposable database
`opfund_verify_s4a_restore` (local, created by this test) still exists because the founder rule requires explicit approval for each deletion of a local rehearsal database. Local PostgreSQL is stopped. **Awaiting the founder's decision whether to drop exactly `opfund_verify_s4a_restore`.**

## Session A status
Unchanged: all five migrations OPEN, none applied, none approved. The backup gate is now satisfied for Chiuba-dev development data (custody waived, restore test passed, backup current). Still required before each installation: the founder's separate exact-file approval naming filename, SHA-256 hash, target project and purpose.

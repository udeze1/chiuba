# Migration-history anomaly: 20261120130000 (read-only, 2026-11-29)

Nothing was repaired, renamed or changed.

## 1. Exact evidence
| Item | Finding |
|---|---|
| Hosted history row | version `20261120130000`, name `fee_like_insert_guard.down`, 7 recorded statements |
| Git | up file `supabase/migrations/20261120130000_fee_like_insert_guard.sql` (30 lines, 1,733 characters without comments); rollback file `supabase/proposed/20261120130000_fee_like_insert_guard.down.sql` (17 lines, 1,006 characters). A copy of the up file also sits in `proposed/` |
| What the history row STORED | the **rollback text**: its statements are `SET LOCAL lock_timeout`, `DROP TRIGGER IF EXISTS trg_transactions_fee_like_insert`, `DROP FUNCTION IF EXISTS guard_fee_like_insert()`, `CREATE OR REPLACE guard_success_requires_ledger` (the older body), `REVOKE ...`, `COMMIT`; it contains no CREATE TRIGGER |
| What the DATABASE actually contains | the **up effect**: trigger `trg_transactions_fee_like_insert` exists and is enabled on `transactions`; `guard_success_requires_ledger` covers fee, fee_reversal, reversal, refund and reward (the up version, not the rollback's older body); the `guard_fee_like_insert` function is present |
| Other history rows affected | none: the only history name ending in `.down` is this one; a scan for rows whose recorded text begins like a rollback found no other (other matches were headers that merely mention "rollback") |
| Context | 77 of 249 history rows carry no recorded statements at all (older versions recorded by repair), so recorded text is not a reliable audit source in general |

## 2. Why it ends in `.down`
The standard apply-then-repair routine is: apply the file with `supabase db query --linked -f <up file>`, then `supabase migration repair --status applied <version> --linked`. The repair command builds the history row (name and statements) from a LOCAL file that carries that version. When this version was recorded, a rollback file for it evidently sat beside the up file in the migrations folder (the date was not established), and the tool picked it, so the up SQL was applied but the history row recorded the down file's name and text. The database state proves the up SQL did run; it does NOT prove the rollback did not also run at some point, but the end state (trigger present, broadened guard) is the up effect. (This explanation of the cause is an inference from the tool's behaviour and the evidence; the original command log was not re-examined.)

## 3. Does anything depend on the name?
- Supabase CLI migration matching (`migration list`, `db push`) compares VERSION, not name; the version `20261120130000` matches the local up file, so the CLI sees it as applied.
- `supabase db reset` and every disposable rebuild use the local files, not the recorded statements.
- **One real hazard:** a future `supabase migration fetch` or `db pull`, which would regenerate local migration files from the history's recorded statements, would write the ROLLBACK text under this version. Nothing in the documented procedures does that, but it is the only way the anomaly could do harm.

## 4. Is a correction necessary?
**No functional correction is necessary**, and it is not on the path of any of the six installations. A correction is a history edit and would be a separate approval. If wanted, the controlled way is: confirm the local migrations folder holds only the up file for that version, then `supabase migration repair --status reverted 20261120130000 --linked` followed by `--status applied 20261120130000 --linked` (this removes and re-records the row from the up file, without running any SQL); verify the row's name and statements afterwards and that no other row changed. Because it briefly removes the row, it should not run during an installation session.

## 5. Disposition
**LEAVE UNCHANGED for now; optional correction in a separately approved operation after the installation work, or never.** Recorded as a documentation hazard: do not run `migration fetch` against Chiuba-dev.

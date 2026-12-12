# Task 1: disposable database cleanup readiness (2026-11-29)

**Nothing was dropped.** Local PostgreSQL was started only to read the catalog and has been stopped again (0 postgres processes). Awaiting your explicit approval of the exact drops below.

## 1. Exact databases (read from the local catalog today)
| Database | Owner | Template? | Size | Active connections | What it is |
|---|---|---|---|---|---|
| `opfund_verify_m345_review` | postgres | no | 22 MB | 0 | Disposable review clone of the protected template `opfund_verify_ow94b1` (83 accounts, 77 liquidity events, **0 groups, 0 contributions**), with Migrations 1 to 5 applied by my test script and the rolled-back and rollback tests run on it. Created during the Migrations 3, 4 and 5 review |
| `opfund_verify_m345_full` | postgres | no | 188 MB | 0 | Disposable full-data restore of backup BKP-2026-11-28-02 (11,506 accounts, 1,313 events, 1,390 groups, 8,303 contributions: development data, not production), with Migrations 1 to 5 applied by my script, plus **2 test removals committed by the concurrency test** (so it is no longer an exact copy of anything) |
Both were created by me for the review and tests; neither is a protected template, a backup, a Chiuba-dev copy used by any process, or the source of any record. Not part of this task and NOT to be touched: `opfund_verify_ow90base`, `opfund_verify_ow90w1`, `opfund_verify_ow94b1` (the protected template that my review clones were made from), `ow94_bkp_schema_check_1`, `postgres`, `template0`, `template1`. The three backup folders are unchanged.

## 2. Evidence preserved outside the databases (checked today)
In `docs/evidence/money_movement_closure/stage4_session_a/` (outside any database): `m345_full_disposable_tests.txt` (full-data test log including the corrected T3b, T4b, T5c and T4d re-run and the concurrency result: members 5 to 3, defaults 0 to 2), `m345_review_disposable_tests.txt` (earlier empty-template run, superseded), `m2_review_disposable_tests.txt`, the restore error logs (`m345_restore.err`, `s4a_restore.err`), `baseline_pre_install_2026-11-29.json` and every `capture_*` and `m*_pre/post_structure.json` file (the before and after states of all five migrations, `capture_session_a_final.json` for the whole session). The scripts that produced them are in `C:\Users\DELL\chiuba-tools\` (`m345_restore.sh`, `m345_review.sh`, `m345_full.sh`, `m345_review_tests.sql`, `m345_fix_tests.sql`). Reports in `docs/`: the approval packet, the Migration 1 and 2 reports, the Migrations 3, 4 and 5 review packet and execution report, the restore-test evidence, the Stage 4 installation report. Findings and decisions are also in the registers (Outstanding Work Register, Launch Readiness Register, programme status register, backup register, founder decision register).

## 3. Are they needed for remaining verification?
- `opfund_verify_m345_review`: **no.** Empty of group data; its evidence is in the files above.
- `opfund_verify_m345_full`: **not required.** The only plausible future use is rehearsing Session B (`20261118110500`) against a copy of the post-Session-A schema. It can be rebuilt in about 15 minutes from BKP-2026-11-28-02 plus the five Session A files (`m345_restore.sh` and `m345_full.sh`), and a Session B rehearsal should in any case start from a clean copy of the hosted state after the backend release, not from this database (it carries two committed test removals and a data state older than hosted). Your rule is that no rehearsal databases remain after a rehearsal finishes. **My recommendation: drop both.** If you would rather keep `opfund_verify_m345_full` for an imminent Session B rehearsal, say so and only the first will be dropped.

## 4. Exact cleanup commands (prepared, NOT executed)
```bash
export PATH="$HOME/chiuba-tools/pgsql/bin:$PATH"
DATA="$HOME/chiuba-tools/rehearsal-data-2026-10-29-leadership"
pg_ctl -D "$DATA" -o "-p 5432 -c listen_addresses=127.0.0.1 -c max_connections=60" -l "$TEMP/pg_cleanup.log" start; sleep 8
P="psql -h 127.0.0.1 -U postgres -d postgres -At"
for D in opfund_verify_m345_review opfund_verify_m345_full; do
  ex=$($P -c "select count(*) from pg_database where datname='$D'")
  own=$($P -c "select pg_get_userbyid(datdba) from pg_database where datname='$D'")
  conn=$($P -c "select count(*) from pg_stat_activity where datname='$D'")
  tmpl=$($P -c "select datistemplate from pg_database where datname='$D'")
  if [ "$ex" = 1 ] && [ "$own" = postgres ] && [ "$conn" = 0 ] && [ "$tmpl" = f ]; then
    $P -c "drop database \"$D\"" && echo "DROPPED $D"
  else echo "SKIPPED $D (exists=$ex owner=$own conn=$conn template=$tmpl)"; fi
  echo "exists after: $($P -c "select count(*) from pg_database where datname='$D'")"
done
$P -c "select string_agg(datname,' ' order by datname) from pg_database"
pg_ctl -D "$DATA" stop -m fast -w
```
The loop refuses any database that does not match exactly (name, owner postgres, not a template, zero connections), drops only those two names, and verifies each is gone. It touches no other database and no backup. To drop only the first, remove `opfund_verify_m345_full` from the `for` line.

**Decision for you:** approve dropping exactly `opfund_verify_m345_review` and `opfund_verify_m345_full` (or only the first).

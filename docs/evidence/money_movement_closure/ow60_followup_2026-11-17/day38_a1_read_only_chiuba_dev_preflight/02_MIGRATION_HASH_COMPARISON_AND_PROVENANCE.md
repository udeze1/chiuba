# 02. Migration hash comparison and provenance (offline; nothing executed)

## The "discrepancy" (Day 36 versus Day 37), resolved
* Day 36 reported the **migration** `20261122090000_staff_identity_pilot.sql` as applied and tested on the disposable database `opfund_verify_d36`. That is correct and is evidenced below.
* Day 37 said "the new SQL file was **not executed even locally**". That sentence referred to a **different file**: `hosted_readonly_checks_PREPARED_NOT_RUN.sql` (the Day 37 read-only preflight query set), which indeed was never executed. It did not refer to the migration. **The wording was ambiguous; the two statements do not conflict.** (Corrected here. The Day 37 files are not edited, per the boundary.)

## The seven questions
| # | Question | Answer | Status |
|---|---|---|---|
| 1 | Exact file used in Day 36 testing | `supabase/proposed/20261122090000_staff_identity_pilot.sql`. Day 36's own scripts hard-code this path as the file applied (`day36_rollback_and_precondition.sh` line 6: `UP=supabase/proposed/20261122090000_staff_identity_pilot.sql`, re-apply at its step 3) and `migration_apply_local.txt` (14:07:26) / `migration_reapply_local.txt` (14:15:07) show the statement sequence of that file (BEGIN, DO, CREATE INDEX, 3x CREATE FUNCTION, 3x REVOKE, 2x GRANT, COMMIT) | PASS |
| 2 | Exact file currently proposed for Chiuba-dev | the same path; it is the only copy (`find` shows no other file of that name; `supabase/migrations/` has **no** `20261122*` entry; the file is untracked in git) | PASS |
| 3 | SHA256 | up: `729420ba55b4a015de226c62c132bf69a655075ff59d1e9a6c7af9780c280b27` (13,317 bytes). down: `cc36c6a52d7ab19dc9b698bc94c2fd87bf06105625eb167744b56330c6c73527` (846 bytes). Re-computed today, equal to `migration_sha256.txt`, `day36_files_sha256.txt` and Day 37's `00_state_at_preparation.txt` | PASS |
| 4 | Byte-for-byte identical (tested versus proposed) | They are one file, so identity is by path, not by a copy comparison. The hash is the same in three Day 36/37 records taken at different times | PASS (with the caveat in 6) |
| 5 | Up and down both preserved | both present, hashes equal the Day 36 records; the down script was **executed** locally in Day 36 (`rollback_down_output.txt`, 14:15:05) and restored the baseline fingerprint exactly | PASS |
| 6 | Does Day 36 evidence unambiguously identify the executed migration | **Mostly, with one caveat.** Strong evidence: the md5 of each function body **computed today from the file's text** equals the md5 recorded from the live disposable database after the final apply and after the full test run (table below). The file's last modification time (14:06:20) precedes the build/apply that the 84/0 SQL run, the 41/41 and 34/34 live runs and the mutation control used (14:07:26 onwards). **Caveat:** no hash of the whole file was written *at the moment of apply*; the whole-file hash was recorded at 14:2x, after all runs. The non-function parts (precondition block, index, grants) are proven by the apply output, the schema fingerprint delta (+index, +2 grants, +3 functions, 0 changed) and by the file not changing after 14:06:20 | PASS (caveat noted) |
| 7 | Edits after testing | **None detectable.** Last modification 14:06:20 is before the final apply (14:07:26) and before every recorded test and re-apply. Edits **before** the final apply did happen (and are the bug fix, below), and the evidence for them is preserved | PASS |

## Function-body hashes: computed from today's file versus recorded from the tested database
| Function | md5 from the file today | Day 36 first capture `functions_after_migration` (14:03, **pre-fix**) | `functions_after_tests` (14:13) | `functions_after_reapply` (14:15) |
|---|---|---|---|---|
| `staff_actor` | `de94d9aa03d614dea76a5621b8243343` | `5dd7046a…` (differs: older body) | `de94d9aa…` match | `de94d9aa…` match |
| `staff_whoami` | `6a548415c8a91b34192a5b0cb5522d44` | `6a548415…` | match | match |
| `staff_revoke_member` | `173a2b848545e184867721c1db7a2950` | `5eea8213…` (differs: the fail-open version) | `173a2b84…` match | `173a2b84…` match |

The first capture was taken **before** the fail-open bug fix (this is documented in Day 36 §10 and visible in the logs: `sql_tests_attempt2_found_fail_open_bug.log` 14:05, then the rebuild and apply of the fixed file at 14:07). So a reader who compares only that first capture with today's file would see a mismatch; it is explained, not a defect. **Every capture taken after the fix equals the file.** The mutation control (14:14) also restored the function to md5 `173a2b84…`, the file's own value.

## What this does and does not establish
* **Established:** the artifact proposed for Chiuba-dev is byte-identical to the one whose function bodies were tested (84/0 SQL, 41/41 regression, 34/34 live, mutation control, rollback and re-apply on the disposable database).
* **Not established:** that the migration behaves identically on hosted. That is what A2/A3 are for.
* **If the migration were copied into `supabase/migrations/`** for the Day 31/32 method, the copy must be a byte copy whose sha256 equals `729420ba…0b27`; any difference makes the Day 36 evidence inapplicable (A2 must then be re-blocked). Day 32 recorded such copy hashes (`m1_copy_sha256.txt`) and should be repeated.

## A2 consequence of this file
Exact tested artifact **can be established** → A2 is **not** blocked on provenance.

# 10. Commands executed and read-only confirmation

**Hosted/network commands executed: none.** Production: not accessed. Chiuba-dev: not accessed (stopped before connecting; see file 03-06). Supabase CLI: not run. No credential was read, printed or changed (only the **names** of environment variables in `backend/.env` were listed to see whether a DB connection setting exists: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`; no values were displayed).

All commands below ran on the local machine, against local files only:
| Purpose | Command (summarised) | Mutating? |
|---|---|---|
| HEAD and state | `git rev-parse --short HEAD`; `git diff --cached --name-only`; `git status --porcelain` (counts) | read-only. HEAD `2d383b8`, 0 staged, 47 tracked-modified, 101 untracked at start |
| Verify Day 36 sums | `sha256sum -c SHA256SUMS.txt` in the Day 36 folder | read-only: 70/70 OK, 0 failures |
| Verify Day 37 sums | same in the Day 37 folder | read-only: 13/13 OK |
| Read evidence/migration/legacy code | `cat`, `sed`, `head`, `grep`, `ls -l --time-style` on Day 30/32/35/36/37 evidence, the migration, down script, baseline, `adminStaff.ts`, `adminMfa.ts` | read-only |
| Compute hashes | `sha256sum` and a Node one-liner (`crypto`) over the migration and down script | read-only |
| Compute function-body md5 from the migration text | Node regex over the file, md5 of each `$fn$ … $fn$` body | read-only |
| Baseline column checks | Node script reading the baseline SQL text and testing for column names | read-only (text parsing, no database) |
| Keyword scan of the prepared SQL | `grep` for write keywords in non-comment text of the Day 37 SQL | read-only |
| Evidence scan for secrets | `grep` patterns for tokens/keys/emails over this folder | read-only |
| Write deliverables | file creation inside `day38_a1_read_only_chiuba_dev_preflight/` only | the only writes, all new files in the Day 38 folder |

**Files created:** only inside the Day 38 folder. No existing file was edited (Day 36 and Day 37 files untouched; corrections to Day 37 wording are made **here**). No database was started, no process was started, nothing was staged, committed, pushed or deployed.

**Queries that would run later (prepared, not run):** Day 37 `hosted_readonly_checks_PREPARED_NOT_RUN.sql` and Day 38 `a1_addendum_owner_defacl_PREPARED_NOT_RUN.sql`: both `BEGIN READ ONLY; SELECT …; ROLLBACK;`, no DML/DDL/GRANT/REVOKE, only non-mutating functions.

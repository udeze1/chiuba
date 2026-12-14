# Reliability gap closure: six items (2026-10-27)

Follow-on to `PRODUCTION_RELIABILITY_2026-10-27.md` (commit 7f98a42). Investigation only: no code, policy, billing, infrastructure, project or database change. Hosting is deferred. `VFD_MOCK_MODE=true`. Labels: **[verified]** observed with evidence, **[not verified]**, **[decision]**.

## 1. Managed Supabase backups

- The only project is Chiuba-dev (`pjvspgmciblnmmulkena`, eu-west-1, Postgres 17.6.1). Everything below relates to it. No production project exists.
- `supabase backups list` returned `backups: []`, `pitr_enabled: false`, `walg_enabled: true` (2026-10-26 and 2026-10-27) **[verified]**. No managed backup has been observed.
- Unknown: the organisation's plan (the CLI cannot show it), and therefore whether daily backups are included and what retention applies. PITR is a paid add-on (about $100/month per 7 days of retention when fetched 2026-10-26; re-check before buying).
- Steps for the eventual production project (all in the Supabase dashboard, by the account owner):
  1. Create the project on a plan that includes daily backups (organisation billing page: `https://supabase.com/dashboard/org/qrmtiotyjscbiebovlxc/billing`).
  2. Project, Database, Backups: confirm the scheduled-backups list is populated after 24 hours.
  3. Decide on PITR from the recovery objectives (maximum data loss; PITR gives minutes, daily backups give up to 24 hours).
  4. Restore one backup into a separate, new project and verify it using the runbook's section 3 checks.
  5. Only then add `database-backups-verified` to `PRODUCTION_READINESS_ATTESTED`.

## 2. Second encrypted backup

- Location **[verified]**: `C:\Users\DELL\chiuba-backups\chiuba-dev-public-2026-10-26.dump`, 25,344,769 bytes, `sha256sum -c` re-run today: OK. Manifest and table counts beside it. Restore-tested 2026-10-26 (148 tables identical to live). Outside the repository, not tracked. One copy, one PC.
- Other files there: a git bundle of all refs and a tarball of the uncommitted worktree (both 2026-10-07), and a `.partial` file from the failed first dump (can be deleted).
- Recommendation:
  - **Encrypt before it leaves the PC** with `age` (or `gpg --symmetric --cipher-algo AES256`). The decryption key/passphrase goes in a password manager and on paper, never beside the file, never in the repository.
  - **Store** in a private bucket or drive that is not the PC's account, with versioning, one named owner and a second person who can recover it. Object-lock or a write-once setting if the provider has it.
  - **Retention** (proposal, yours to set): the last 4 weekly and 3 monthly copies; the pre-migration backup is kept until the migration has run clean for 30 days.
  - **Verify the copy**: download it to a different folder, decrypt, `sha256sum -c` against the stored checksum, `pg_restore --list` shows 148 `TABLE DATA` entries. A quarterly full restore drill (runbook section 3).
  - **Contains customer-shaped development data and no `auth` schema**: treat as confidential.
- Automation: Claude can safely write a script that dumps, checksums and encrypts locally (no network). Claude must not upload, and the temporary database credential comes from the logged-in CLI, so a scheduled run on this PC is possible but fragile (low memory kills it). **Approval needed**: the destination service, who holds the key, and any upload.

## 3. Uptime monitoring and alerts

- Roles **[verified by 8 real-HTTP tests]**: `GET /health` is readiness (database probe, 5 s bound, 200 or 503, no database error text, includes `db.latencyMs` and `version`); `GET /health/live` is liveness (no database).
- Recommended setup for the deployed backend:

| What | Endpoint | Frequency | Alert when | Goes to |
|---|---|---|---|---|
| External uptime | `/health` | every 1 minute, from outside the host's network | 2 consecutive failures (503, timeout, no answer) | the on-call person by SMS or phone call, plus email |
| Host restart check | `/health/live` | host default (about 10 to 30 s) | host restarts the process after repeated failure | the host's own event feed |
| Slow database | `db.latencyMs` in `/health` | with the above | above 2,000 ms for 5 minutes | email |
| Crash | `backend_process_crash` rows | on arrival | any | on-call person (needs the gap below) |
| Certificate and domain expiry | the public URL | daily | under 14 days | owner |

- Who: one named primary and one backup person. At the moment that is a single person, so the backup is a decision for you.
- Gaps, none closed here:
  1. No external monitor or error tracker exists (needs an account; many have free tiers, but I have not enabled any).
  2. A crash is written to the database only. If the database is the thing that is down, nothing is recorded or sent. The monitor on `/health` covers this case; a log drain or error tracker would add the crash message.
  3. `/health` does not report scheduler health. The monitor can only see "database reachable". A "no job completed in N minutes" check would need either a new authenticated route or a query by an external tool: not built, **needs a decision**.
  4. `GIT_SHA` must be set at deploy for `version` to be meaningful (otherwise it reports unspecified).

## 4. Production Supabase project and keys

Already implemented **[verified by tests]**: the boot gate refuses production on the known dev URL, on `VFD_MOCK_MODE` not false, on the rate-limit bypass, on an unattested go-live list (9 ids, including `separate-prod-supabase-project`, `service-role-key-rotated`, `database-backups-verified`, `uptime-monitor-configured`), and on wrong-length encryption keys. Templates `backend/.env.production.example` and `.env.example` list every required variable by name.

Not implemented: the project itself; a replayable schema (`supabase/migrations/` has 156 files but the live database is known to be ahead of them: the "untracked baseline" risk in `INFRASTRUCTURE_ARCHITECTURE.md`); key rotation; secret storage (plaintext `.env`, R-021). Three reviewed migrations are written but **not applied** anywhere (`supabase/proposed/`: ledger integrity guards, reconciliation subject key, EF debt integrity).

Safe sequence (nothing here has been run):
1. Decide the plan, region and who owns the account (**you**).
2. Create the production project (**you**, billing). Record its ref privately. It must differ from `pjvspgmciblnmmulkena`.
3. Build the schema. Do **not** assume a migration replay reproduces dev. Either (a) a schema-only dump of the dev `public` schema taken with the verified procedure and applied to the new project, then diffed, or (b) a replay of migrations followed by a diff against dev. Claude can prepare and diff on a local throwaway PostgreSQL first, with no network.
4. Review and decide on the three proposed migrations; apply only approved ones, each preceded by a backup and restore check.
5. Re-verify RLS on the new project (it does not carry over: `PRODUCTION_READINESS.md` section 10); run reconciliation read-only on an empty ledger.
6. Secrets: generate new service-role and anon keys for the new project only; new 64-hex `SUPPORT_CONTENT_ENCRYPTION_KEY` and `STATEMENT_ENCRYPTION_KEY`; put them in the host's secret store, never in git. Do not reuse any dev key. Rotate the dev service-role key as well (already a recorded blocker).
7. Configure Supabase Auth (SMS provider, redirect URLs) on the new project.
8. Set `NODE_ENV=production`, `APP_ENV=production`, `VFD_MOCK_MODE=false` only when the provider is verified; `TRUST_PROXY=1`; `CORS_ALLOWED_ORIGINS`; `GIT_SHA`.
9. Boot against the new project: the gate must pass; the first `/health` shows `env` production and a different project. Confirm dev data is not reachable from it, and the dev backend cannot reach production (separate keys).
10. Only then attest the remaining ids.

Current environment stays as is: development, mock mode on, linked project unchanged.

## 5. GitHub CI run

- **Result: CI has never run, and cannot with the current setup [verified].** Via the authenticated GitHub CLI (read-only) on `udeze1/chiuba`: `actions/runs` total 0, `actions/workflows` total 0, no pull requests. `origin/master` contains no `.github` directory at all.
- Why: `ci.yml` triggers on pushes to `master` and on pull requests only. It exists only on the feature branch `expo-sdk-57-upgrade` (that branch is on GitHub at c753e9a, so the file is there), and a branch push alone does not match either trigger. This applies to the earlier jobs as well, not only the new one.
- Local results are not CI results. Local: typecheck clean and the offline suite passing in batches (see the Task 12 report). Not yet run in Linux/Node 20 with a clean `npm ci`.
- Minimal step for you: open a pull request from `expo-sdk-57-upgrade` to `master` on GitHub (or approve me doing it with `gh pr create`; opening a PR is visible to anyone with repository access, and the branch is 40+ commits ahead, so it will run both jobs on a large change). Then read the result on the PR's Checks tab or the Actions tab. The other jobs (app and dashboard typecheck, production-config check) have also never run and may fail for reasons unrelated to this work.

## 6. Unhandled promise rejection policy (recommendation, not applied)

Today (`backend/src/index.ts`): an unhandled rejection or uncaught exception is logged, a `backend_process_crash` row is written (2-second bound), and the process exits with code 1. Nothing restarts it today; a host must.

Plain English: if any piece of code starts a task and forgets to handle its failure, the whole server stops, including requests that are mid-flight.

Narrower than it sounds: Express 5 is installed (`^5.2.1`) and sends a rejected promise from a route handler to `globalErrorHandler`, so an ordinary route failure returns a 500 and does not reach the process handler. What can still reach it: fire-and-forget calls (`void fn()`), timers, event listeners, and scheduler or worker code outside the job wrapper.

| | Exit (current) | Log and keep running |
|---|---|---|
| Money safety | memory state is discarded; every money write is a single database call or RPC, so an interrupted request leaves either nothing or a committed, idempotent record that recovery jobs and replay handling already cover | a half-run operation may hold locks, leave a claim row written without its ledger entry, or leave an in-memory state that is wrong; failures become silent |
| Availability | brief outage during restart (seconds with a supervisor), requests in flight lost | no outage, but may degrade invisibly |
| Visibility | loud, one crash row, one alert | quiet unless alerting is added |
| Risk if no supervisor | server stays down | n/a |

Recommended policy for a financial backend: keep **exit**, but make it orderly:
1. Log (already redacted) and write the crash record (already).
2. Send an alert (needs the external setup in item 3; today no alert exists).
3. **Graceful**: stop accepting new connections, let in-flight requests and running jobs finish for up to 10 seconds (the machinery for jobs exists since 7f98a42), then exit 1. For an `uncaughtException` exit at once after the record (state is unknown).
4. The host restarts it, with a crash-loop limit that stops and pages after N restarts in M minutes.
5. Add a lint/audit pass for forgotten `.catch` on fire-and-forget calls (8 `void` calls in `src/` today) so rejections become handled, logged failures instead of exits.

Needs your approval before any change: steps 3 and 5 are code changes; steps 2 and 4 depend on hosting and monitoring.

**Status 2026-10-27 (later):** approved and implemented as proposed (steps 1 to 5; step 3 draining, the scheduler stop and the CI guard included). See `BACKGROUND_WORK_AND_SHUTDOWN.md`. The exit policy itself is unchanged.

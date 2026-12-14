# Production reliability review (Task 12, 2026-10-27)

Scope: inspect hosting, environment handling, logging, health and monitoring, background jobs, backups and database failure behaviour, and fix safe code-level issues. No deployment, billing, infrastructure, migration or database change was made; no database record was read for modification; `VFD_MOCK_MODE=true` throughout.

Every item is placed in exactly one of five categories. **Verified working** = observed with evidence. **Fixed and tested locally** = changed in code, covered by tests that run offline (and, where stated, checked against the real service read-only). **Configured, not independently verified** = present in code or config, not observed working in a real environment. **Blocked** = needs a login, credential or permission I do not have. **Missing, needs a decision.**

## 1. Verified working (observed)

| Item | Evidence |
|---|---|
| Process-level crash handling | `unhandledRejection` and `uncaughtException` handlers log, record a `backend_process_crash` row (2-second bound) and exit so a host can restart a clean process (`index.ts`, `crashReporting.ts`); the boot-refusal paths run in the tests that start the real entry point (`tests/devEdition`, 20 tests) |
| Graceful HTTP shutdown | `SIGTERM`/`SIGINT` close the server, with a 15-second hard limit (code read; behaviour of the drain added today is tested below) |
| Production boot refusals | Missing production variables, `VFD_MOCK_MODE` not `false`, the shared development database, the rate-limit bypass flag, an ambiguous OTP mock, unattested go-live items: all refused, with tests that boot the real entry point and in-process tests of the gate |
| Error responses | `globalErrorHandler` logs the full error internally and returns a generic message plus the request id in production (code read; no stack in the response) |
| Request logging is safe | logs method, path (not query string), status, duration, user id, IP; no body, no headers (code read; searched every log call for request bodies, headers, OTPs, tokens and keys: none found) |
| The mock OTP can only appear in development | `mockOtp` is returned only in mock mode, which `env.ts` refuses to boot in production |
| Scheduler concurrency | distributed lock per job, per-job timeouts, stale-lock reclaim, failure paging for essential jobs (`ESSENTIAL_JOBS` includes recovery, payment resolution, reconciliation, payouts, event processing); 8 scheduler tests |
| Old local log | `backend/server.log` (Jul 7, untracked, git-ignored) scanned by pattern for JWTs, bearer tokens, service-role markers, passwords, secrets: **0 matches**; it does contain the mock OTP and phone-number-shaped digits |
| Read access path to the database from this machine | live read-only check through the new client (section 2): works, but this machine's route to Supabase is **intermittent**: 3 of 4 reads needed retries after ~10 s connection failures |

## 2. Fixed and tested locally (this task)

All in `backend/src/`; none touches financial logic, transaction behaviour, limits, group-saving policy, authentication providers or payment providers.

| # | Problem found | Change | Evidence |
|---|---|---|---|
| 1 | **Rate limits would be one shared bucket behind a hosting proxy.** The limiters key on `req.ip`; `trust proxy` was never set. Behind a load balancer every customer shares one address: 200 requests a minute for the whole country, and `/auth` allows 10 attempts per 15 minutes in total | `TRUST_PROXY` (hop count, usually 1) applied to Express; `true` is refused (it lets a caller choose their own IP); invalid values refuse the boot; a production warning when unset (`lib/trustProxy.ts`, `env.ts`, `index.ts`) | Real-HTTP test with the actual rate-limit library: without it a third, new customer is locked out; with `TRUST_PROXY=1` four customers are independent, the limit still works per customer, and prepended fake addresses do not dodge it |
| 2 | **`/health` could hang and leaked database error text to the public.** No timeout; the 503 body contained the database's own message | Answers within 5 s (503 "timeout" if the database hangs); the body says only `error` or `timeout`, the detail goes to the log; new `GET /health/live` (no database) for restart decisions (`lib/healthProbe.ts`, `lib/healthRoutes.ts`) | 5 real-HTTP health tests (and 3 more for the proxy), including a hung database and a password-failure message that must not appear in the response |
| 3 | **Sporadic 502s behind a load balancer.** Node closes idle keep-alive connections after 5 s, shorter than a balancer's idle timeout | `keepAliveTimeout` 65 s, `headersTimeout` 66 s (`lib/serverTimeouts.ts`) | unit test of the values and their ordering |
| 4 | **A dropped connection to the database failed the request; a hung one hung it.** The client had no timeout and no retry | Reads (`GET`/`HEAD`) get a 60 s deadline (`SUPABASE_READ_TIMEOUT_MS`) and up to 2 retries with backoff on a network failure or a gateway 502/503/504. **Writes and every RPC (the ledger functions) pass through untouched**: no retry, no deadline (`lib/resilientFetch.ts`, `lib/supabase.ts`) | 15 unit tests (writes never retried, the init object passed unchanged, caller cancel and own timeout not retried, backoff, bounded retries); mutation check: letting writes be retried fails 5 tests. **Live read-only check** against the dev project: `HEAD`, `GET`, a 1,000-row page and the auth path all work through the wrapper, with the retries observed |
| 5 | **Secrets could reach a log by mistake.** No safety net | `redact.ts` masks JWTs, bearer tokens, Supabase keys, private keys and `key=value` secrets in text, and blanks values of sensitive keys (password, pin, otp, token, secret, authorization, signature, card, BVN...) at any depth, in every logger line | 5 redaction tests plus 3 logger tests, including false-positive guards (`running`, `company`, `shipping` are not blanked) |
| 6 | **Two log formats in production.** More than 150 call sites use `console.*`, producing plain text among the JSON lines and bypassing redaction | In production only, `console.log/info/warn/error` are routed through the logger (same text and level, redacted, one JSON line); development output is unchanged (`installProductionConsoleCapture`) | tested with a captured output stream; idempotent; no effect outside production |
| 7 | **A client could put arbitrary text into logs via `X-Request-Id`.** Used as supplied | Accepted only if 8 to 128 characters of letters, digits and `._:-`; otherwise a UUID is used | 10 cases |
| 8 | **A deploy could kill a job half way.** Shutdown exited as soon as the HTTP server closed | Shutdown waits up to 10 s for running scheduled jobs (inside the 15 s hard limit) and logs any that are still running (`waitForRunningJobs`) | 4 tests through the real scheduler entry point; mutation check |
| 9 | **A wrong-length encryption key passed the boot and failed in front of a customer.** | In production, `SUPPORT_CONTENT_ENCRYPTION_KEY` and `STATEMENT_ENCRYPTION_KEY` must be 64 hex characters if set (values never printed); a missing statement key warns (the feature is optional) | 3 gate tests |
| 10 | **Backups and monitoring were not part of the go-live gate.** | Two new required attestations: `database-backups-verified` and `uptime-monitor-configured`. The server will not boot in production without them | 3 gate tests; the existing refusals (dev database, bypass flag) still pass |
| 11 | **The production environment template would not boot.** It omitted `SUPPORT_CONTENT_ENCRYPTION_KEY` (required) and `PRODUCTION_READINESS_ATTESTED` (required) | Both templates completed, **names only**, with comments (`TRUST_PROXY`, `STATEMENT_ENCRYPTION_KEY`, `CORS_ALLOWED_ORIGINS`, `SUPABASE_READ_TIMEOUT_MS`, provider mock flags) | no values in the templates (checked) |
| 12 | **CI never ran the offline test suite.** It typechecked and ran one test file | New job `isolated-test-suite` runs `npm test` (the offline suite, which forces the database address to a dead port). **Configured; its first run on GitHub is not observed** | all 48 offline files pass locally (section 5) |
| 13 | **No backup or recovery procedure.** | `docs/BACKUP_AND_RECOVERY_RUNBOOK.md`, from the procedure actually run and restore-tested on 2026-10-26 | see that document |

## 3. Configured, not independently verified

- The new CI job (never run on GitHub).
- `GET /health` and `/health/live` over the **real server** (the logic is tested over real HTTP with a stand-in database; I did not start the real server because booting it writes a startup record to the database).
- The new `TRUST_PROXY` and keep-alive settings behind a **real** load balancer (none exists).
- Structured production logging end to end (tested with a captured stream; no log aggregator exists).
- The scheduler's behaviour across a real deploy (tested in-process).
- `EAS` build profiles (`eas.json` exists; I did not review or build it: out of scope).

## 4. Blocked (needs your login, credential or permission)

| Need | Why I cannot do it |
|---|---|
| Read the organisation's Supabase plan and whether backups / point-in-time recovery are included | the CLI does not expose the plan; the management API needs the stored login token, which I will not extract. One minute on `https://supabase.com/dashboard/org/qrmtiotyjscbiebovlxc/billing` |
| Enable and test managed backups on the production project | dashboard setting; the production project does not exist |
| Choose and sign up for an uptime monitor and an error-tracking service | accounts and billing |
| Choose and provision hosting | decision, billing, credentials |
| A real-device test of push/alerts | a physical phone and an admin |

## 5. Missing, needs a decision

1. **Hosting** (none chosen; no Dockerfile, process manager or host config anywhere in the repo). `docs/PRODUCTION_READINESS.md` §2 recommends an always-on web service (not a sleeping free tier) because the scheduler runs in-process. The host must supervise and restart the process; today nothing does.
2. **Monitoring and alerting.** Nothing outside the app watches it: no uptime monitor, no error tracking, no alert on a crash or a 5xx (crashes are written to the database only). Recommended minimum: an external monitor on `GET /health` every minute alerting a named person; the host's restart check on `GET /health/live`; and an alert if no `backend_started`/job-run rows appear. Which vendor, and who is paged, is yours to decide.
3. **Backup policy** (plan, retention, recovery objectives, an off-machine encrypted copy). Today the only backup is one file on one PC.
4. **What an unhandled promise rejection should do.** Today any one exits the process (Node's default since v15), which restarts the API and interrupts requests in flight, including money requests, if one non-critical background task forgets a `.catch`. With a supervisor this is recoverable; the alternative (log and continue) risks running on in an unknown state. Left unchanged.
5. **Secrets storage** (no vault; a plaintext `.env`, already tracked as R-021), and rotating the service-role key before go-live (already a recorded blocker).
6. **Whether the beta runs on the existing "Chiuba-dev" project.** The production gate refuses it on purpose.

## 6. Monitoring specification (for whoever sets it up)

| Check | Target | Healthy | Page when |
|---|---|---|---|
| Readiness | `GET /health` every minute | HTTP 200, `db.status: "ok"` | two consecutive failures (HTTP 503, timeout, or no answer) |
| Restart check (host) | `GET /health/live` | HTTP 200 | host restarts after repeated failure; **do not** point the restart at `/health` (a database outage would restart a healthy process in a loop) |
| Latency | `db.latencyMs` in `/health` | normally tens to hundreds of ms | sustained above 2,000 ms |
| Version | `version` in `/health` (set `GIT_SHA` at deploy) | matches the deployed commit | mismatch after a deploy |
| Jobs | `GET /scheduler/status` (admin) and `scheduler_runs` | essential jobs `completed` | any essential job failed (already pages admins through the app's own alerting, if the notification worker is running) |
| Crashes | `backend_process_crash` rows in `system_events_aggregated` | none | any |

## 7. Environment variables added or documented today (names only)

`TRUST_PROXY` (hop count, e.g. `1`), `SUPABASE_READ_TIMEOUT_MS` (reads only; default 60000; 0 = off), and in production: `SUPPORT_CONTENT_ENCRYPTION_KEY` and `STATEMENT_ENCRYPTION_KEY` (64 hex characters each), `PRODUCTION_READINESS_ATTESTED` (now nine ids), `CORS_ALLOWED_ORIGINS`, `GIT_SHA`.

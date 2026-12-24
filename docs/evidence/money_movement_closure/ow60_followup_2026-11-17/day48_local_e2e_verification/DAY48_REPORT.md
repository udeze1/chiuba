# Day 48: JWT-bound invitation redemption, local end-to-end verification

Local disposable infrastructure only. Nothing hosted, nothing staged, committed, pushed or deployed. HEAD 2d383b8 preserved; 0 staged.

## A. Environment
- Cluster: local PostgreSQL, data directory `rehearsal-data-2026-10-29-leadership`, 127.0.0.1:5432 (started for this task, stopped at the end).
- Throwaway database `opfund_verify_d48e` (baseline + pilot 729420ba… + Day 45 6b3b3b3a…), PostgREST 127.0.0.1:54368 connected to that one database only, shim 127.0.0.1:54369. All dropped/stopped afterwards (0 databases, 0 processes, 0 listeners left).
- backend env file not read: dotenv pointed at an empty file; the runner contains no reference to it. `SUPABASE_URL` = the local shim. Zero hosted markers in the environment (checked by the runner and again inside the test).
- Keys come from a local-only throwaway secret. `SUPABASE_PUBLISHABLE_KEY` was set only inside the test process environment (local key); nothing was configured in any file.

## B-D. Results (live, local)
| Suite | Result |
|---|---|
| New `staff-activation-jwt-redemption.live.test.ts` | 40/40 |
| Updated `admin-routes-http.live.test.ts`, activation group | 4/4 |
| Same file, whole | 21 pass, 5 fail (fixture rows missing in a fresh DB: no transactions, no retention policy; not touched by Day 47) |
| Day 34 constrained route suite | 41/41 |
| Day 36 live pilot | 34/34 |
| SQL: Day 45 founder protection | 75/75 |
| SQL: Day 36 pilot | 84/84 |
| SQL: Day 25 x2, Day 28 | not runnable (ghost-user fixtures), identical to Day 45 |
| Concurrency (separate sessions) K1, K2, K2b, K3, K4 | all as required |

## E. Audit failures
- Cause: the uncommitted `src/lib/audit.ts` (OW-94, Day 19) writes the failure record through `rpc("evidence_record_failure")`; the test fake had only `insert`.
- Baseline: same test with `audit.ts` served from `git show HEAD` = 29/29; working-tree audit.ts + old fixture = 2 fail. Not caused by Day 47.
- Fix: test fixture only (fake `rpc`, assert the rpc call and that no direct insert happens). 29/29. No production code changed.
- Function `evidence_record_failure(text,text,text,text,text,jsonb,boolean)` confirmed in the baseline.

## G. Other tests
- Isolated, 11 files (staff, audit, forwarded RPC, Day 47, Day 45): 285/285. `tests/guard/guard.test.ts` 24/24. `tsc --noEmit` exit 0.

## H. Not proven
- Hosted PostgREST/Auth behaviour; real authMiddleware (simulated locally); the 5 whole-file HTTP tests; Day 25/28 SQL.
- Token expired by less than about 30 s passes PostgREST's clock tolerance; the database refuses it, but the route answers 403, not 401.
- Local auth stub lacks `banned_until`/`deleted_at`; the test adds them in the disposable DB.

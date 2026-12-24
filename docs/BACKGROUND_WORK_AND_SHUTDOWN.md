# Background work, errors and shutdown: the convention (2026-10-27)

Approved policy, implemented in `backend/src/lib/lifecycle.ts`, `backend/src/lib/backgroundTask.ts` and `backend/scripts/check-floating-promises.js`. This **supersedes** the shutdown/crash description in `PRODUCTION_RELIABILITY_2026-10-27.md` (section 1, "Graceful HTTP shutdown" and the crash-handler row): the exit policy is unchanged, the mechanics are now in one place.

## What happens when the process stops

| Trigger | Behaviour | Exit code |
|---|---|---|
| `SIGTERM` / `SIGINT` | stop the scheduler (no job STARTS from now on), stop accepting requests, let in-flight requests, running jobs and tracked background tasks finish, up to **10 s** | 0 if everything finished, **1** if the limit was hit |
| `unhandledRejection` | log, write the `backend_process_crash` record (2 s bound), then the same drain | **always 1** (the host restarts a clean process) |
| `uncaughtException` | log, write the crash record, exit at once: the state is unknown, so nothing more is run | 1 |
| second signal / rejection while draining | logged and ignored: one drain, one exit | unchanged |

`/health` answers **503 `draining`** as soon as shutdown begins (so the load balancer or monitor stops routing to the instance); `/health/live` stays 200. Responses during the drain carry `Connection: close`. A hard fallback timer (15 s) guarantees exit. Requires Node 20 or later. The HTTP server is closed with `closeHttpServer()`, which keeps closing idle connections until the server is closed: plain `server.close()` leaves a connection whose request was in flight at shutdown open for the whole 65 s keep-alive timeout, which would hold every graceful shutdown to the 10 s limit. Background tasks are waited for LAST (after the last request and the running jobs), because the last request's after-response work only starts then.

Node: runtime dependencies all support Node 20.0 and later. The test tooling (vitest 4 through vite and rolldown) needs 20.19 or later, so use a current 20.x for development and CI (`setup-node` with `20` resolves to one).

**A graceful drain is a mitigation, not a guarantee.** A multi-step money flow (debit, provider call, reversal) can still be cut off at the limit. What makes that safe is not the drain: it is the atomic ledger functions, idempotency keys and replay verification, the payment-resolution job and the stranded-transaction recovery job. None of those was changed.

## Rules for new code

1. **Await it.** If the caller needs the result, or the work moves money, `await` it inside the route/job and handle the failure there. A balance movement is never started in the background.
2. **If it is deliberately not awaited, use `runInBackground(name, fn, { critical? })`.** It runs `fn` once, logs any failure (structured, redacted, with the task name), counts it, tracks the task so shutdown waits for it, and never rethrows or retries. Set `critical: true` when losing the work would damage the audit trail; a failure is then also written as a `background_task_failed` system event.
3. **`runInBackground` is a backstop, not error handling.** The code inside must still check `{ error }` results and be idempotent. It does not make a write safe to retry.
4. **Never `void somePromise()`.** `void` hides a dropped promise from the reader and not from the process. CI fails on it, on a dropped promise statement (including `cond && promise()` and `.catch(...).then(...)`), and on an async function handed to a callback nothing awaits, e.g. `forEach` (`npm run check:floating`). It does not see a promise stored in a variable and never awaited, or one returned into a typed-`void` callback it cannot infer; code review still has to. A genuinely intentional exception needs a `// floating-ok: <reason>` comment on the same or previous line.
5. **Express 5 sends a rejected promise from a route handler to the error handler.** A plain (non-async) middleware that calls an async function must pass the rejection on: `asyncFn(req, res, next).catch(next)`.
6. **Do not add process signal handlers.** Everything goes through `lifecycle.install(process)` in `index.ts`.

## Verified sites (2026-10-27)

`adminGuard.ts` (`void requireManageSystem` → `.catch(next)`), `adminOps.ts` approvals routes (`void decideApproval` → `.catch(next)`; found by the strengthened checker), `requireManageSystem.ts` (audit write after the response → critical `runInBackground`), `deviceBinding.ts` (nonce pruning), `routes/admin.ts` (outcome record after an admin reversal, unchanged timing), `rules.ts` (block log), the scheduler's own signal handlers (removed; `stopScheduler()` is called by the shared shutdown). Tests: `tests/reliability/{lifecycle,background-task,admin-guard-errors,scheduler-stop,floating-check}.test.ts`, plus draining cases in `health-and-proxy-http.test.ts`.

## Not changed (deliberately)

The 110 existing `.catch(err => console.error(...))` sites are handled and correct; moving them to the structured logger is optional clean-up. No financial boundary, ledger logic, retry, limit or recovery policy was touched.

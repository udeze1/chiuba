# Test-data isolation

Written 2026-10-26. Why: test suites and verification scripts created users, accounts, groups and transactions in the
shared development project and left them there (ledger history cannot be deleted). They are the source of about 4,400 open
reconciliation findings. This change stops it from happening again. **No existing data was deleted or cleaned up.**

## What changed

1. **`npm test` is now the ISOLATED suite** (36 files, 655 tests, no database). `tests/setup.isolated.ts` forces
   `SUPABASE_URL` to a dead local port (`http://127.0.0.1:9`) and the keys to placeholders, and does not load `.env`. A test
   that forgets to mock something fails with "connection refused" instead of writing to a real project, whatever the
   developer's `.env` says.
2. **The live suite is separate**: `npm run test:live` (`vitest.live.config.ts`, 60 files that need a real Supabase
   project). Its setup runs the **hard guard** before any test file loads.
3. **The hard guard** (`tests/guard/testTargetGuard.ts`) is an allow-list:
   * `NODE_ENV` / `APP_ENV` = production: refused.
   * A local or dead address: allowed (nothing leaves the machine).
   * A hosted project: refused unless its ref is in `tests/guard/approved-test-targets.json` **and** `ALLOW_LIVE_TESTS=1` is
     set. A ref on the denied list is refused even if it is also approved. The service-role and anon keys must have been
     issued for the same project as the URL.
   * Anything else (other hosts, look-alike addresses, a missing URL): refused.
   * The list of approved projects is **empty**; the shared development project (`pjvspgmciblnmmulkena`) is on the denied list.
     Add the production ref to the denied list before launch.
4. **31 fixture-creating scripts** (`scripts/verify_*`, `integration-test`, `phase7/8`, `smoke_test_*`) import the same guard as
   their first line, so they refuse to run against the shared project too. Operational and read-only scripts (the developer
   edition tool, the investigation and reconciliation-status scripts, the cleanup script) are deliberately not guarded.
5. **`tests/isolation-manifest.json`** sorts every test file into isolated or live. A new test file that is in neither list
   fails `tests/guard/guard.test.ts`, so nothing can silently run against a real project.

## What you need to do to run the live suite again

Create a dedicated, disposable Supabase project (or run the local stack, which the guard allows as a local address), apply
the migrations, put its ref in `approved-test-targets.json` after approval, put its URL and keys in `backend/.env` (or a
separate env file), and run `ALLOW_LIVE_TESTS=1 npm run test:live`. Until then the live suite refuses to start, which is the
intended state.

## Evidence
* `npx vitest run` with the real `.env` present: 36 files / 655 tests pass and nothing connects (the address is forced dead).
* `npx vitest run --config vitest.live.config.ts` against the `.env` project: refused before any test file loaded
  ("project pjvspgmciblnmmulkena is on the DENIED list").
* `tests/guard/guard.test.ts` (24 tests): local addresses allowed; the dev project refused even with the opt-in; denied beats
  approved; unknown project refused; opt-in required; production refused; mismatched keys refused; the isolated setup, the
  configs, the scripts and the manifest are wired as described.

## Not covered
* A separate test project does not exist yet; the live suite cannot run until one is approved.
* Scripts that were never fixture-creating (and the Developer Edition tool) can still target the shared project by design.

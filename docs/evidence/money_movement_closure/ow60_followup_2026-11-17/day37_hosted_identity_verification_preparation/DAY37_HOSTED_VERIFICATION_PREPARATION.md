# Day 37: Stage 3.2a hosted verification, PREPARATION ONLY

Date 2026-11-20. HEAD `2d383b8`, 0 staged, branch `expo-sdk-57-upgrade`, 148 uncommitted paths preserved (`00_state_at_preparation.txt`). **No hosted access of any kind was made. Nothing was run against Chiuba-dev or production. The Day 36 implementation was not modified. Nothing was committed, staged, pushed or deployed. Stage 3.2b and 3.3 were not started.** The only things executed were local: hash checks, a syntax check, and a self-test of the prepared probe script against a mock server on this machine (12/12).

## 1. What this plan would settle
Five hosted unknowns from Day 36 §11: (1) hosted PostgREST 14.5 populates `request.jwt.claims`; (2) the database role is `authenticated` for a forwarded user token; (3) the publishable key works as `apikey` with a user JWT; (4) a genuine founder session carries `aal2`; (5) `exp` behaves with hosted claims.

## 2. The finding that shapes everything
**The probe cannot run until the Day 36 migration is on Chiuba-dev.** `staff_whoami()` exists only on the local disposable database. The task's own rule (the first probe is read-only and uses `staff_whoami()`) is compatible with that only if applying the migration is treated as its own earlier, separately approved hosted **write** (approval A2). So the plan has two kinds of hosted access: one write (the additive migration, schema only), and a series of read-only steps. I did not hide this by writing a different probe: any probe function would also have to be created on hosted.

## 3. Decision needed from the founder before anything else
How hosted gets `staff_whoami()` (details in `05_...` section C):
1. **Apply the Day 36 file as it is (recommended).** It is the tested artifact (hash `729420ba…0b27`). It also installs `staff_revoke_member`; on hosted that function is callable only by a verified aal2 administrator with `manage_admins` (or strict wildcard) and only against ordinary targets, and nothing in the deployed backend calls it. The probe never calls it.
2. A reduced migration (index, helper, whoami only). Smaller footprint but a **new untested artifact**; needs its own task. Not prepared (Day 37 must not modify Day 36).
3. Apply nothing. Then no hosted identity evidence is possible.

## 4. The sequence (full detail in `02_...`)
| Step | What | Approval | Writes |
|---|---|---|---|
| S0 | local checks (done today) | none | none |
| S1 | read-only SQL section M + W-0: duplicates, baseline objects, pilot absent, TOTP counts | A1 | none |
| S2 | founder confirms TOTP and gets a fresh aal2 session; local token self-check | A5 | none by us |
| S3 | apply the migration to Chiuba-dev (Day 31/32 method, never `db push`); re-run M; W-1 | A2 | schema only |
| S4 | probe: P1 founder aal2, P2 injected headers, N1/N1b/N5\*/N6/N3/N4 (GET only) | A3 | none |
| S5 | optional N2: secret key alone | A4 | none |
| S6 | W-2 must equal W-1; scan evidence for secrets; hash | A3 | none |
Each step stops the plan on an unexpected result (`07_...`).

## 5. How each requirement of the task is met
* **Founder session authenticates; claims reach PostgreSQL; role `authenticated`; sub matches; aal2; exp present/numeric/valid; exactly one active row; real founder:** all follow from P1 returning 200, because `staff_actor()` refuses unless every one of those holds, plus a **local** (no-network) token check that prints booleans, plus `user_id` equal to the founder's id (printed only as match true/false).
* **No admin/permission/role/founder-seat/financial data modified:** GET-only (PostgREST runs GETs in a read-only transaction; `staff_whoami` is `STABLE` and has no write statement) **and** measured: W fingerprints before/after (admin_users, admin_roles, founder_positions hashes; audit_logs, admin_actions, ledger_entries counts; account-balance hash).
* **Negative controls:** `03_...` lists all eight requested cases plus extras with exact expected outcomes and what each proves. Injected headers are tested twice (with the founder token: must not change identity; without a token: must not create one).
* **No fallback to the service role:** direct calls with no token or the secret key alone are refused by the database; the backend files cannot reach the service client (Day 36 guards). A running-backend hosted route test is deliberately **not** part of this plan because it needs `SUPABASE_PUBLISHABLE_KEY` set in the backend (a credential/config change nobody has authorised).
* **No tokens or keys in evidence:** the script prints only codes, key names and booleans; the self-test proves no credential or token fragment appears in its output (S7, S8).
* **MFA:** `04_...`. Key points: TOTP may not be enabled on hosted at all (local config has it off; hosted unverified); on a development backend the founder may never have been asked for a code, so "logging in works" proves nothing; enrolling does not upgrade an existing session, `verify` returns a new aal2 session; never use the refresh token; never call global sign-out; the enrol helper deletes unverified factors, so never run it mid-enrolment. If TOTP is disabled on hosted, the plan stops (enabling it is a settings change this task forbids).
* **Migration readiness:** `05_...` (unique-index precondition, duplicates, baseline objects, version order, grants after apply, lock behaviour, rollback and its limits). Every hosted fact there is marked TO CHECK; none was queried.

## 6. Things I found while preparing (not fixed, by instruction)
1. **Error-code mapping gap.** `forwardedUserRpc.ts` handles `PGRST301/302` but not `PGRST303` (expired/invalid claims in newer PostgREST). It would return 500 instead of 401. Still fail-closed. The probe's N4 will show which code hosted emits. A one-line fix belongs to a later authorised task.
2. **A failed `aal2` check is visible to a direct API caller as a reason code** (`aal2_required` etc.). Known limitation from Day 36; the backend never returns it.
3. **Hosted `exp` refusal and malformed-claims cases are not testable on hosted** without a token signed with the project secret (which this plan must not obtain). They stay "verified locally only" and are labelled so.
4. The Day 35 prepared catalog checklist (G-1) is superseded for this purpose by `hosted_readonly_checks_PREPARED_NOT_RUN.sql`, which adds the duplicate-active check, baseline objects, pilot presence/grants, TOTP counts and the no-write fingerprint. Day 35's file is untouched and still valid for the broader U-01..U-07 questions.
5. The new SQL file was **not executed even locally** (the local database from Day 36 was dropped; I checked its column names against the baseline file by reading). It is read-only inside `BEGIN READ ONLY … ROLLBACK`, so an error on hosted would be harmless, but treat it as unexecuted. `auth.mfa_factors` is only present on a real Supabase project.

## 7. Files in this folder
`DAY37_HOSTED_VERIFICATION_PREPARATION.md` (this) · `00_state_at_preparation.txt` · `02_READ_ONLY_PROBE_PROCEDURE.md` · `03_POSITIVE_AND_NEGATIVE_TEST_MATRIX.md` · `04_MFA_READINESS_INSTRUCTIONS.md` · `05_MIGRATION_READINESS_CHECKLIST.md` · `06_APPROVALS_AND_CREDENTIALS_CHECKLIST.md` · `07_STOP_CONDITIONS_AND_ROLLBACK.md` · `08_EXPECTED_EVIDENCE_AND_SUCCESS_CRITERIA.md` · `hosted_probe_PREPARED_NOT_RUN.mjs` · `probe_selftest_LOCAL_MOCK.mjs` + `probe_selftest_output.txt` · `hosted_readonly_checks_PREPARED_NOT_RUN.sql` · `SHA256SUMS.txt`.

## 8. Status labels
* **Verified locally today:** Day 36 hashes (70/70), migration/down hashes, HEAD/staging state, probe script syntax and behaviour (12/12 against a mock).
* **Source-only:** MFA routes/helpers, the migration, forwarding code.
* **Not tested / not run:** every hosted step; the new SQL file.
* **Blocked on founder approval:** everything marked A1-A5.

**Stopped. Waiting for explicit founder approval, step by step, before any hosted access.**

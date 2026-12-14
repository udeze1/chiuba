# 02. Exact read-only probe procedure (PREPARED, NOT RUN)

Target: **Chiuba-dev only** (project `pjvspgmciblnmmulkena`). Production is never touched by this plan. Only `public.staff_whoami()` is called. `staff_revoke_member()` is never called.

## 0. Why the probe is a plain `GET`
`staff_whoami()` is `STABLE`. PostgREST lets a `STABLE` function be called with `GET`, and it runs every `GET` in a **read-only transaction**. So even if the function were wrong, the database would refuse any write made through the probe. The function itself has no `INSERT`/`UPDATE` (source: `supabase/proposed/20261122090000_staff_identity_pilot.sql`, `staff_whoami`). The probe script (`hosted_probe_PREPARED_NOT_RUN.mjs`) sends nothing but `GET` (self-test S6 proves this against a mock).

The probe goes **directly to the hosted API**, not through the backend. That keeps `backend/.env` and every deployed credential unchanged. The backend's own fail-closed behaviour (503 without a publishable key, never the service client) was proved locally on Day 36 and is not re-tested here.

## 1. The one dependency that needs a decision first
`staff_whoami()` **does not exist on Chiuba-dev yet** (Day 36 applied it to a local disposable database only). A hosted probe therefore cannot run until the migration is applied to Chiuba-dev. Applying it is a hosted **write**, so it is a separate gate with its own approval (A2). See `05_MIGRATION_READINESS_CHECKLIST.md` and the options in the main document section 3. **No probe request is sent until A2 is complete and its checks pass.**

## 2. Sequence (each step stops the whole plan on an unexpected result)
| Step | What | Hosted access | Approval | Writes |
|---|---|---|---|---|
| S0 | Local only: confirm hashes, HEAD, tool versions, probe self-test (12/12) | none | none | none |
| S1 | `hosted_readonly_checks_PREPARED_NOT_RUN.sql` section M: duplicates, baseline objects, pilot absent, TOTP counts. **Save the W fingerprint as W-0.** | Chiuba-dev SQL, read-only | **A1** | none |
| S2 | Founder confirms TOTP and obtains a fresh aal2 session (see `04_MFA_READINESS.md`). Local token self-check (no network) | Auth (the founder's normal sign-in) | **A5** | none by us (a normal sign-in) |
| S3 | Apply the Day 36 migration to Chiuba-dev (Day 31/32 method, not `db push`), run section M again (pilot present, grants as designed, old function md5s unchanged), save W-1 (must equal W-0 except the pilot objects) | Chiuba-dev, **write** | **A2** | schema only: 1 index + 3 functions |
| S4 | Run the probe with `--approval A3`: P1, P2, then N1, N1b, N5, N5b, N5c, N5d, and N6/N3/N4 if tokens were supplied | Chiuba-dev REST, GET only | **A3** | none |
| S5 | Optional, separate approval: N2 with the secret key (`--include-secret-key-control --approval-secret A4`) | Chiuba-dev REST, GET only | **A4** | none |
| S6 | Run section W again (W-2). **W-2 must equal W-1 exactly.** Compare. Hash the evidence. | Chiuba-dev SQL, read-only | A3 (covers it) | none |

The probe runs P1 (the positive case) first, then the negatives, because a failed positive (for example `aal1`) already tells us the most important fact and stops the run.

## 3. Request shape (every case)
`GET {SUPABASE_URL}/rest/v1/rpc/staff_whoami` with headers `apikey: <key>` and `Authorization: Bearer <token>` (omitted where the case says so). No body. No query string. No credential in a URL.

### P1, the positive case
* `apikey` = publishable key; `Authorization` = the founder's **aal2** access token.
* Expected: **HTTP 200**, a JSON object whose keys are exactly `admin_user_id, derived_from, is_wildcard, permission_keys, role_id, role_name, user_id`; `derived_from` = `verified_jwt_claims_and_database_rows`; `user_id` equals the founder's auth user id.
* What a 200 proves, because `staff_actor()` refuses otherwise: the claims reached PostgreSQL (`request.jwt.claims`), the real database role is `authenticated` (checked via `current_setting('role')` inside the SECURITY DEFINER function), `sub` is a canonical UUID, `aal` is exactly `aal2`, `exp` is a numeric future time, the session is not anonymous, exactly one active `admin_users` row exists and its role has usable permissions.
* The script also decodes the token **locally** (no network) and prints booleans only: `aal2`, `exp` numeric, `exp` in the future, minutes left, `sub` matches the expected id. This cross-checks the database's view against the token's own claims.

### P2, injected claim headers cannot impersonate
Same as P1 plus the headers `request.jwt.claims`, `x-jwt-claims`, `request.jwt.claim.sub`, `x-forwarded-user` naming an invented user id. Expected: 200 and `user_id` is still the **founder's**, never the invented id. (PostgREST puts request headers in `request.headers`, a different setting from `request.jwt.claims`; this proves the hosted stack does not let a header write the claims.)

### Negatives
See `03_TEST_MATRIX.md` for each case, exact expected status/code and what it proves.

## 4. Credentials the probe needs (values never displayed, written or pasted into chat)
Environment variables in the founder's own terminal: `PROBE_SUPABASE_URL`, `PROBE_PUBLISHABLE_KEY`, `PROBE_FOUNDER_TOKEN`, `PROBE_EXPECTED_USER_ID`; optional `PROBE_AAL1_TOKEN`, `PROBE_CUSTOMER_TOKEN`, `PROBE_EXPIRED_TOKEN`; `PROBE_SECRET_KEY` only if A4 is given. Set them in PowerShell with hidden input so they never enter shell history or this chat:
```
$env:PROBE_FOUNDER_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR((Read-Host -AsSecureString "paste token")))
```
(repeat per variable). They live only in that terminal's memory. Close the terminal afterwards. The founder's user id is not secret but is personal data: it is also supplied through `PROBE_EXPECTED_USER_ID` and never printed (the script prints only `matches=true/false`).

## 5. Evidence produced
`probe_log.txt` (the script's own output: case id, HTTP status, a short code, an allow-listed reason code, key names, true/false, AS_EXPECTED/UNEXPECTED). No bodies, tokens, keys, ids, emails or names. See `08_EXPECTED_EVIDENCE_AND_SUCCESS_CRITERIA.md`.

## 6. Verifying no writes occurred
1. Mechanism: GET-only, read-only transaction, STABLE function (section 0).
2. Measurement: section W of the read-only SQL, taken immediately before (W-1) and after (W-2): row counts and hashes of `admin_users`, `admin_roles`, `founder_positions`, plus counts/latest timestamps of `audit_logs`, `admin_actions` and a count of `ledger_entries` and a balance hash. Identical = no write.
3. Optional corroboration: the founder may view the project's API logs for the probe window and confirm only `GET /rest/v1/rpc/staff_whoami` requests.

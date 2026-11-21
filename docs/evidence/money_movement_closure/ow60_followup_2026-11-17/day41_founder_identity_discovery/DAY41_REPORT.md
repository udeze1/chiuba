# Day 41: Founder administrator identity discovery and MFA readiness

Date 2026-11-20. HEAD `2d383b8`, nothing staged or committed. **No hosted access, no CLI call, no query, no enrolment, no change of any kind.** Only repository files were read.

## VERDICT: **FOUNDER MUST IDENTIFY ACCOUNT**

## Verified facts (from source/evidence)
* `dev_edition_super_admin` (`75b15ca1…`) is created by `backend/scripts/dev_edition_admin.ts`: a fixed synthetic dev address, random password printed to whoever runs it, wildcard permissions, developer database only.
* `Superadmin` (`e7cdb6dd…`) is the original seeded full-access role; its creator for this record is not recorded. Holders fell from 14 (2026-11-03) to 1 active.
* Docs state no founder account exists until one is registered; founder seats are unassigned. No mapping from the founder to either record exists in the repository.
* The Expo app and the ops dashboard share one identity system (`POST /auth/login` against Supabase Auth). The dashboard takes email+password; the app takes phone or email. Logging in proves only that an auth user exists; admin authority needs an active `admin_users` row for that user.
* Registering in Expo does not create an administrator record.

## Unresolved assumptions
* Which record, if any, is the founder's: UNRESOLVED. Role names prove nothing.
* Whether the dev login is "shared": documented as a dev login, not formally as shared.
* Supabase TOTP enrolment/verification, single-session, JWT expiry: **UNVERIFIED** (no authorised dashboard session; file 04 gives manual steps).

## What the founder does next
1. Do the look-only Supabase checks in file 04 and report four answers in words.
2. Sign in to the dashboard with your normal email (file 05 step 1) and say whether it loads.
3. Say in words which email that is, and whether you approve one read-only Chiuba-dev equality check returning only the role name (file 05 step 2).
Then we decide whether a proper founder administrator record is needed.

## Boundaries respected
No TOTP enrolment, MFA reset, administrator change, migration, GRANT/REVOKE, probe, secret-key control, database write, CLI command, production access or `db push`. No personal data or secrets in this folder. Stopped; not proceeding to A2/A3.

Files: `DAY41_REPORT.md`, `02_…`, `03_…`, `04_…`, `05_…`, `SHA256SUMS.txt`.

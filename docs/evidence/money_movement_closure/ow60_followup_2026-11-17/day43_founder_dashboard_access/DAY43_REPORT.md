# Day 43: Founder ops dashboard access establishment

Date 2026-11-20. HEAD `2d383b8`, nothing staged or committed. **No hosted access, no CLI, no process started, no account created, no change.** Repository files read only; `.env` read by variable names only.

## VERDICT: **FOUNDER ACCOUNT PROVISIONING REQUIRED**

## Findings
* The dashboard has no database; it calls a backend at `localhost:3000`, which uses the **hosted Chiuba-dev** project. "Developer Edition" is a launch mode, not a separate local database; no local sign-in stack exists. Not production.
* Starting the backend writes to hosted Chiuba-dev (treasury bootstrap, scheduler unless disabled, sign-in sessions and audit), so I did **not** start it.
* No founder-specific account exists; the dev login is shared, `Superadmin` is unowned; neither is used.
* A safe route is already designed in the code: invitation-based staff activation. Obstacles: creating an invitation needs an existing admin with `manage_admins`; the invitee needs their own confirmed auth account; **a customer (Expo-registered) account is refused**, so a separate staff email is needed.
* Plan for separate approval: file 05 (auth user created by the founder, bootstrap invitation by hash only, redemption by the founder, role `founder_owner` recommended, small hosted write set, rollback noted).

## Founder login today
None. URL for later: `http://127.0.0.1:5173` (file 03).

## Boundaries respected
No production, hosted writes, admin or role change, TOTP enrolment or reset, migration, GRANT/REVOKE, secret exposure, `db push`, staging, commit or push. `dev_edition_admin.ts` not used; shared password not reset. No credentials in this folder.

Files: `DAY43_REPORT.md`, `02_…`, `03_…`, `04_…`, `05_…`, `SHA256SUMS.txt`.

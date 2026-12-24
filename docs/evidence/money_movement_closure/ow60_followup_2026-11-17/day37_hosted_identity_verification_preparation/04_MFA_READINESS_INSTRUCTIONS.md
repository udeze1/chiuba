# 04. MFA readiness instructions (PREPARED; nothing enabled, enrolled, reset or changed)

Goal: the founder ends up with a **genuine `aal2` session** for the probe without losing any existing session and without changing any setting.

## What the code already does (read from source, not run)
* Supabase Auth TOTP. CHiUBA stores no secrets. A session that passed a second factor carries the JWT claim `aal: "aal2"` (`backend/src/lib/adminMfa.ts`).
* `/admin-mfa/status` (GET), `/admin-mfa/enroll` (POST) and `/admin-mfa/verify` (POST) exist (`backend/src/routes/adminMfa.ts`), and the ops dashboard has an MFA step (`ops-dashboard/src/components/MfaStep.tsx`, `LoginPage.tsx`).
* The backend demands aal2 only when `ADMIN_REQUIRE_MFA=true`, or when `NODE_ENV=production` and the variable is unset. **The local `.env` leaves it unset**, so on a development backend the founder may never have been asked for a second factor. "I log in fine" therefore does **not** prove TOTP is enrolled.

## Unknowns I could not resolve without hosted access
1. Whether **TOTP is enabled** on the hosted Auth project. The local `supabase/config.toml` has it disabled (`enroll_enabled=false`, `verify_enabled=false`), `docs/INFRASTRUCTURE_ARCHITECTURE.md` says "MFA fully disabled" for that file, and `docs/HOSTED_SETTINGS_CHECKLIST.md` says it "must be enabled" on hosted. The hosted value is unverified. The config file also notes MFA may need a paid plan; the plan is a dashboard fact I have not seen.
2. Whether the founder has a **verified TOTP factor** (`auth.mfa_factors`). The read-only SQL (section M4) counts this without naming anyone: `m4_active_admins_with_verified_totp` and `m4_active_founder_seat_holders_with_verified_totp`.
3. Whether the hosted project limits users to **one session** (that would end the founder's other sessions on a new sign-in). Check in the dashboard (Authentication, Sessions) before S2.

## Safe ways to inspect the current assurance level (cheapest first)
1. **Zero hosted access (preferred):** the probe script decodes the token **locally** and prints `aal2=true/false`. The founder can also paste a token into any local decoder; the claim to look for is `aal`. Never paste a token into chat, a website or a document.
2. **Count only (A1):** `m4_*` figures from the read-only SQL tell whether a verified TOTP factor exists for active administrators.
3. **Through the ops dashboard (A5):** `GET /admin-mfa/status` returns `required`, `sessionVerified`, `enrolled` and the factor status. It is read-only but it does contact hosted Auth, so it needs A5.

## Decision tree
* **A verified TOTP factor exists (`enrolled=true`)** → no enrolment needed. Sign in normally to the ops dashboard, complete the six-digit code step; the session returned by `/admin-mfa/verify` is a **new** aal2 session. Use that session's access token for the probe.
* **No factor and TOTP is enabled on hosted** → the founder must enrol (this is the founder's own action in the dashboard, and **not part of this plan**; it needs its own explicit instruction because it changes the account's security settings). After enrolment, `verify` returns the aal2 session.
* **No factor and TOTP is disabled on hosted** → **STOP.** Enabling it is a hosted configuration change this task forbids. Report back; the founder decides separately. The probe cannot be run (an aal1 session is correctly refused by design).

## Obtaining the aal1 control token (case N6) from the same login
The sign-in step (`/auth/login`) yields an **aal1** token before the code is entered. That token is the N6 control. It is obtained from the same normal login, no extra account change. Both tokens belong to the same real founder, so hold them only in terminal memory (section 4 of `02_...`).

## Refreshing or re-authenticating after enrolment
* Enrolling does **not** upgrade the existing session. Only `verify` (challenge plus a correct code) returns a session with `aal2`. Use that new access token.
* Access tokens last about one hour (local config; hosted unverified). Obtain the aal2 token **shortly before** the probe; the script refuses a token with under two minutes left.
* The expired-token control (N4) is the founder's own earlier token, simply **kept in terminal memory** until it expires (about an hour), then reused. Nothing is written to disk.

## How not to invalidate the existing founder session
* **Never use the refresh token** during this plan. Refresh-token rotation is on locally (10-second reuse interval); using a refresh token twice, or from two places, can revoke the whole session family. The probe needs only the access token.
* Do not call sign-out, especially "all sessions" (global scope).
* Do not call `/admin-mfa/enroll` if a verified factor exists (it returns 409 anyway) and **never if an enrolment is half-finished**: the enrol helper deletes any *unverified* factor before starting a new one (`enrollTotp`).
* Do not delete, unenrol or reset any factor, and do not change the JWT secret or key settings: that invalidates every session (`HOSTED_SETTINGS_CHECKLIST.md`).
* A fresh sign-in creates an **additional** session; it does not end the others unless the single-session setting above is on.
* Keep a recovery path: the founder's TOTP secret/QR must be backed up at enrolment time (an authenticator that is lost with no factor backup is a lock-out, and the DBA connection is the only break-glass, per Day 35 O-04).

## Lock-out warning that belongs to Stage 3.2b, not this probe
Requiring `aal2` in the database (already true of `staff_whoami`) means a founder without TOTP cannot use any new staff function. Nothing in the current backend routes calls it, so no existing behaviour changes today. Confirm enrolment **before** any later cut-over.

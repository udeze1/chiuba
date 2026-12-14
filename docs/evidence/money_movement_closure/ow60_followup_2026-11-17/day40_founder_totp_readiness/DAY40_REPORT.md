# Day 40: Founder TOTP readiness and enrolment guidance

Date 2026-11-20. HEAD `2d383b8`, 0 staged, uncommitted work preserved. **No hosted access of any kind was made today** (no CLI call, no query, no request). Nothing was enrolled, enabled, reset, refreshed, applied, committed or deployed. No code, schema or configuration was changed. Day 39 is accepted: A2 ready for founder review, A3 blocked pending verified TOTP.

## VERDICT: **FOUNDER ACTION REQUIRED**
The enrolment path exists and is usable, but the founder must perform it (and two look-only checks), because: no active administrator has a verified TOTP factor; the founder's local backend does not currently show the enrolment screen; the hosted TOTP setting is unverified; and the founder's account is not established. It becomes **BLOCKED — CONFIGURATION** only if the look-only check shows TOTP disabled on Chiuba-dev.

## What was established
| Question | Answer | Basis |
|---|---|---|
| Exact enrolment and verification flow | dashboard sign-in → second step `MfaStep` → `GET /admin-mfa/status`, `POST /admin-mfa/enroll` (QR + secret), `POST /admin-mfa/verify {factorId, code}` | source (file 02) |
| Which screen/endpoint the founder uses | the ops dashboard's **"Set up two-step verification"** screen (no separate settings page exists) | source |
| Does the screen appear today? | **No.** It appears only when the backend answers `mfaRequired`, which needs `ADMIN_REQUIRE_MFA=true` (or production). The local `backend/.env` has `NODE_ENV=development` and the variable unset. The founder must start the backend with `ADMIN_REQUIRE_MFA=true` in that terminal (a local run setting; not done by me) | local source/file (not hosted evidence) |
| Does the local backend talk to Chiuba-dev? | yes (host of `SUPABASE_URL` equals the Chiuba-dev host; boolean check) | local file, identity from Day 39 |
| Is TOTP enrolment currently **enabled on hosted** Chiuba-dev? | **UNVERIFIED.** Local config has it disabled and says nothing about hosted. Day 39 found 6 verified factors (all owned by inactive admin rows), proving it worked **in the past**, not now | file 04 |
| How a fresh aal2 token is produced | `/admin-mfa/verify` returns the **upgraded session's new access and refresh tokens**; the dashboard stores them. No separate login or manual refresh is needed. With MFA required, any admin page loading proves aal2 | source |
| Must the session be refreshed or re-logged in? | neither after verify; for A3 sign in fresh with the code shortly before so ~1 hour of token life remains | source + plan |
| Could a single-session policy or refresh behaviour invalidate the current session? | **Possibly, hosted values unverified.** Hazards: re-loading the setup page invalidates the QR; two tabs refreshing the same refresh token can trip reuse detection (rotation on locally, 10 s interval); a hosted "single session per user" setting would end other sessions of the same account at a new sign-in. Look-only check in Authentication → Sessions | file 02 §8, file 04 |
| Does the flow support safe retention and backup of recovery material? | **Only manually.** There are **no recovery codes**. The secret is shown once; back it up before pressing Verify (second device scanned at the same time, or a password manager entry). Lost factor = privileged reset, a separate approval | source |
| Which accounts are the two active wildcard administrators | records `75b15ca1-ce1c-4b8f-a4c8-35072af134db` (role `dev_edition_super_admin`) and `e7cdb6dd-2203-4050-b240-d2ce505df559` (role `Superadmin`); from Days 30/39 evidence (record ids and role names only; no emails or user ids printed) | Day 30/39 |
| **Which of them is the founder** | **NOT ESTABLISHED.** Both founder seats are unassigned. `dev_edition_super_admin` is created by `backend/scripts/dev_edition_admin.ts` as a shared development login; `Superadmin` is the older full-access role. No evidence ties either to the founder. **The founder must say which sign-in email they use** (or which they believe it is) | file 03 step A, file 05 |
| Eligibility note | only these two can pass `staff_whoami` (the 3 other active rows have no role and are refused with `role_required`); TOTP on any other account will not make the probe pass | Day 39 |

## What the founder does (full text in file 03)
(A) Say which account they sign in with. (B) Look-only: confirm in Supabase (project **Chiuba-dev**) that TOTP is enabled and note the Sessions settings. Then: start backend with `ADMIN_REQUIRE_MFA=true`; sign in; scan the QR once (never reload); back up the secret; enter the code; land on the dashboard (success = aal2); sign out and back in to confirm the code-only prompt; report in **words**. Never share any secret, code, QR, token or password with Claude or ChatGPT.

## A2/A3 handoff (file 05)
Before A2: TOTP enabled (confirmed), founder account identity confirmed, verified factor present, fresh aal2 session, Chiuba-dev identity rechecked, exact migration hash (`729420ba…0b27`) and companion REVOKE statement rechecked, and a **separate A2 approval**. A3 stays blocked until A2 is applied and verified **and** a fresh aal2 session exists. No approval is given or assumed by this report.

## What I need from the founder next
1. Which email/account you use to sign in to the ops dashboard (or which of the two you believe it is). Say it in words in chat if you are happy to; it will be used in one read-only equality check and nothing else.
2. The result of the two look-only checks (TOTP enabled? single-session on? token lifetime), and later the result of enrolment, in words only.
3. Whether you approve **one separate read-only Chiuba-dev check** after you enrol (to confirm the verified factor and the account mapping with counts/booleans). Day 39's authorisation covered A1 only; Day 40 made no hosted call.

## Boundaries respected
No migration, no hosted REVOKE/GRANT, no probe, no secret-key control, no credential/MFA/session/administrator change by me, no production access, no `supabase db push`, no Supabase CLI command at all, no new code or schema, no secrets or tokens in this folder. Nothing committed, staged, pushed or deployed. Stopped; A2 will not proceed without a separate founder approval.

## Files
`DAY40_REPORT.md` · `02_SOURCE_REFERENCES_AND_FINDINGS.md` · `03_FOUNDER_ENROLMENT_INSTRUCTIONS.md` · `04_HOSTED_VERSUS_LOCAL_CONFIGURATION.md` · `05_A2_A3_READINESS_CHECKLIST.md` · `SHA256SUMS.txt`

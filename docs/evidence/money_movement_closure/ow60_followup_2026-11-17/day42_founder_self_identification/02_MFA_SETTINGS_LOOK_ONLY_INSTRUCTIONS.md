# 02. Supabase look-only checks (project Chiuba-dev). Same navigation as Day 41 file 04

Look only. Change nothing. Never click Save. Never share secrets.

1. Open the Supabase dashboard; select the project named **Chiuba-dev** (reference starts `pjvs`). Confirm the name top left.
2. **Authentication, then Multi-Factor** (newer layouts: under Sign In / Providers). Under **TOTP (App Authenticator)** note: is **enrolment** enabled? is **verification** enabled?
3. **Authentication, then Sessions.** Note: is **Enforce single session per user** on? Any time-box / inactivity timeout values?
4. **JWT expiry** (seconds): on the Sessions page, or Settings then JWT Keys / JWT Settings.
5. Leave without saving. Report in words, four answers: enrolment on/off; verification on/off; single session on/off; JWT expiry in seconds. If a plan message appears (for example "MFA requires a paid plan"), report its wording.

**Stop rule:** if TOTP enrolment or verification is OFF, stop. Do not switch it on. That becomes BLOCKED, MFA CONFIGURATION, and enabling it needs your own separate decision.

# 04. Supabase MFA and session settings: NOT inspected (no authorised session)

I have no authorised, existing browser session to the Supabase dashboard, and no tool that reads Auth settings read-only. Reading them from local config would break the rule against inferring hosted values. **Results: all four UNVERIFIED.**

| Setting | Result |
|---|---|
| TOTP enabled for enrolment | UNVERIFIED |
| TOTP enabled for verification | UNVERIFIED |
| Single session per user | UNVERIFIED |
| JWT expiry | UNVERIFIED |

## Manual steps for the founder (look only; change nothing; never share secrets)
1. Open the Supabase dashboard and select the project named **Chiuba-dev** (reference begins `pjvs`). Confirm the name at the top left.
2. Left menu: **Authentication**, then **Multi-Factor** (in newer layouts it may sit under Sign In / Providers). Under **TOTP (App Authenticator)** note whether **Enable enrolment** and **Enable verification** are on.
3. Authentication, then **Sessions**: note whether **Enforce single session per user** is on, and any time-box or inactivity values.
4. In the same area (or Settings, JWT Keys/JWT Settings) note the **JWT expiry** in seconds.
5. If a Save/Update button is highlighted, leave the page without saving. Report four answers in words. If TOTP is off, stop: turning it on is your separate decision.
If a plan-limit message appears (for example "MFA requires Pro"), report that wording.

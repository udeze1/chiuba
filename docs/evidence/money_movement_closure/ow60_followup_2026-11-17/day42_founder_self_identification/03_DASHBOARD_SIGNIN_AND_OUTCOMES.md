# 03. Normal dashboard sign-in: how to do it and how to read the outcome

Do not type or send any password, PIN, code, QR, recovery key or token to Claude or ChatGPT. Describe what you see in words.

## Do
1. Start the backend and dashboard as you normally do (`npm run dev:edition` from the repo root; then `cd ops-dashboard`, `npx vite --host 127.0.0.1`; open the address in ONE tab). Do NOT set ADMIN_REQUIRE_MFA yet (no enrolment today).
2. Sign in with the email and password you normally use for CHiUBA. (The dashboard asks for an email. If you only ever signed in to the app with a phone number, say so and stop: tell me, do not guess an email.)

## Outcomes (read from source: `backend/src/middleware/auth.ts` lines 60-123, `ops-dashboard/src/context/AuthContext.tsx`)
| What you see | What it means | Conclusive? |
|---|---|---|
| Dashboard loads (Command Center) | The login is a CHiUBA user AND has an active administrator record with a role. It does **not** say which record or role | Login = an administrator: yes. Which one: no, see file 04 |
| Wrong email or password message (401) | The credentials did not match a user. Nothing about administrators | No |
| Signed in, then "Admin access required" (403) | The login is a valid user but the backend found **no active administrator record** for it | Strong, not absolute: the same message appears if the lookup itself errored (the code ignores a lookup error). Report the exact wording; do not retry other accounts |
| "An administrator role is required" | Active administrator record exists but has NO role (refused fail-closed) | Conclusive that a record exists |
| Setup/"Two-step verification" screen or "Multi-factor authentication required" | Administrator record exists; backend wants the second factor | Conclusive that a record exists. Do NOT enrol today |
| Locked / "too many attempts" | Per-account lockout from wrong tries | No. Wait; do not keep trying |
| Anything else (blank page, network error) | Not an identity answer | Report exact words only |

A refusal does not prove you have no administrator record. Do not conclude anything beyond the table; report the exact wording.

## If the dashboard loads: read your own role, no email needed
The dashboard calls the existing route `GET /admin/ops/me` on load (`ops-dashboard/src/lib/usePermissions.ts:14`; `backend/src/routes/adminOps.ts:35`), which returns the signed-in user's own role name taken from your session. To read it without copying any token:
1. In the browser press **F12**, open the **Network** tab, reload the dashboard page.
2. Click the request named **me** (or type `me` in the filter).
3. Open **Response** (or Preview). Read only the **role** and **superAdmin** values.
4. Tell us in words: the role value (for example `Superadmin` or `dev_edition_super_admin`) and whether superAdmin is true.
**Do not** copy the Headers tab (it contains your token), and do not report `userId`. Close DevTools afterwards.
That single value answers Day 41's question with no query, no CLI and no email disclosed.

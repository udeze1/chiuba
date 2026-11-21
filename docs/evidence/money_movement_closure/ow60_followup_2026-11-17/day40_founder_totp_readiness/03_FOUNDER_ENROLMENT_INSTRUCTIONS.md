# 03. Founder instructions: enrol an authenticator app on your ops-dashboard admin account

**Do these yourself. Never type, paste or photograph into Claude, ChatGPT or any chat: the QR code, the "Enter this key" secret, any 6-digit code, your password or PIN, an access token or a refresh token.** If you need to tell us something, describe it in words ("the screen said X"), never the secret itself. Claude has not done, and will not do, any of these steps for you.

## Before you start (two decisions, 5 minutes)
**A. Which account?** It must be **one of the two active administrator accounts with the full-access role** (internal role names `Superadmin` and `dev_edition_super_admin`); the other three active admin records have no role and the new identity check refuses them. We could **not** tell from the evidence which one is yours: founder seats are unassigned, and `dev_edition_super_admin` is the role the Developer Edition script creates for a shared development login. **Tell us (in words) which email address you sign in with on the ops dashboard.** It will be used only in one read-only check that returns the matching record's role name and whether it has a verified authenticator, nothing else. If you do not want to share it, tell us only which of the two you believe it is, and we will ask for another way to confirm.
**B. Is two-step verification switched on in the project?** In the Supabase dashboard for the project named **Chiuba-dev** (ref beginning `pjvs…`): *Authentication → Multi-Factor (MFA)*: look whether **TOTP (App Authenticator)** shows enrolment and verification as **enabled**. **Only look; do not change anything.** Also glance at *Authentication → Sessions* and note, in words, whether "single session per user" is on and the JWT expiry. If TOTP is **not** enabled, stop here (see "If something goes wrong").

## Steps
1. **Use a second device or a password manager for backup.** Supabase gives **no recovery codes**; the only recovery material is the secret shown once on screen. Decide now: either scan the QR with **two** devices/apps (before pressing Verify), or save the "Enter this key" text in your password manager (e.g. Bitwarden). Do not save it in a note, email or chat.
2. **Start the backend with the second factor required**, in the terminal you normally use for the backend (this changes nothing on disk or on Supabase; it only lasts for that run):
   ```
   cd <CHIUBA_REPO>\backend
   $env:ADMIN_REQUIRE_MFA = "true"
   npm run dev
   ```
   (If you normally use `npm run dev:edition` from the repo root, set the same `$env:ADMIN_REQUIRE_MFA = "true"` first in that terminal.) Start the dashboard as usual (`cd ops-dashboard`, then `npm run dev`) and open it in **one** browser tab. Without this step the dashboard will sign you straight in and never show the setup screen.
3. **Sign in** with your usual email and password.
4. You should see **"Set up two-step verification"** with a QR code. **Do not refresh, go back, or open another tab.** (Each page load creates a *new* code and invalidates the one you scanned.)
5. **Scan the QR with your authenticator app** (Google Authenticator, Authy, 1Password, Microsoft Authenticator…). Do the backup from step 1 now. Check the app's clock setting is automatic.
6. **Type the current 6-digit code** into the page and press **Verify and continue**. (Codes change every 30 seconds; if it fails once, wait for the next code.)
7. **Success looks like:** the page moves on to the dashboard ("Command Center"). Because the backend is running with the second factor required, **any admin page that loads proves your session is aal2** (the backend refuses aal1 sessions with "Multi-factor authentication required"). Nothing else is needed to "refresh" the session: the verify step itself gives you a new, upgraded session.
8. **Prove it holds:** sign out, sign in again; this time the screen should say **"Two-step verification"** and ask only for the 6-digit code (no QR). Enter it; you land on the dashboard.
9. **Tell us** (words only): "Enrolled, QR not shown on re-login, dashboard loads", the account you used, and what you saw in the Supabase checks in B. That is all we need before A2.
10. **Before A3 (later, in the same sitting as A2):** you will sign in fresh with the code just before the probe, so the token has about an hour left; the probe script asks for it with hidden input. We will walk you through that then. Do not copy the token anywhere before then.

## What to avoid (these can end or break your session or lock you out)
* Do not reload the setup page; do not run enrolment twice.
* Do not click "sign out everywhere" or reset/remove an authenticator in Supabase.
* Do not use two browser tabs for the dashboard at the same time (refresh-token rotation).
* Do not re-run `scripts/dev_edition_admin.ts` (it resets that dev account's password).
* Do not change any Supabase setting while checking (B is look-only).

## If something goes wrong
| What you see | What it means | What to do |
|---|---|---|
| Dashboard signs you straight in, no setup screen | backend was not started with `ADMIN_REQUIRE_MFA=true` | stop the backend, repeat step 2 |
| "Could not start two-step verification", "MFA enrolment failed", or no QR | enrolment is probably **disabled** in the project, or the account is not an admin | **Stop.** Do not try other accounts or settings. Tell us the exact message in words. Enabling TOTP is a hosted configuration change that needs your explicit, separate approval |
| "An authenticator app is already set up for this account" | you already have a verified factor | you do not need to enrol: sign in and enter the code from the app you used before. If you no longer have it, stop and tell us (a break-glass reset is a separate, privileged action) |
| "That code was not accepted" | wrong or expired code, or phone clock off, or you scanned an old QR after a reload | wait for the next code; if it still fails, sign out, sign in (a new QR appears), **delete the old entry in the app**, scan the new QR |
| Signed out unexpectedly | refresh-token or idle timeout | sign in again; tell us if it repeats |
| Lost the authenticator before backing it up | the factor cannot be recovered | tell us; it needs a privileged reset by an administrator (separate approval) |

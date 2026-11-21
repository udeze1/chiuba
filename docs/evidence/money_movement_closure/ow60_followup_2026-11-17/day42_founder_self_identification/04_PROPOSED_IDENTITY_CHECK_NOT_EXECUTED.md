# 04. Proposed read-only identity check (NOT AUTHORISED, NOT EXECUTED)

## Preferred route first: no SQL at all
Identity is best derived from the founder's **own authenticated session**. The existing dashboard route `GET /admin/ops/me` does exactly that: the backend verifies the session token, finds the active `admin_users` row for that user, and returns the role name. File 03 shows how the founder reads the `role` value themselves in the browser. If that works, **the SQL below is not needed.** Nothing is run by Claude and no email is disclosed.

## Why SQL cannot use the session
The Supabase CLI query method runs as a database owner with no signed-in user, so no "current user" exists to compare. (The `staff_whoami()` function that would do this is the Day 36 migration, not yet applied, and A2 is not approved.) Any SQL check therefore needs the founder to supply something to compare.

## Fallback: hash comparison (only if the browser route is unavailable and the founder approves)
File: `identity_check_PROPOSED_NOT_RUN.sql` (read-only, wrapped in `BEGIN READ ONLY ... ROLLBACK`).
* The founder computes the SHA-256 of their own lower-case sign-in email **on their own machine**, and sends only that 64-character hash in chat. The hash is one-way, so Claude never sees the email. (Caveat: a hash of a guessable email is guessable; treat it as low-sensitivity, not secret. If you prefer, the founder can run the query themselves.)
  PowerShell on the founder's machine, typing the email only into the local terminal:
  `$e = Read-Host "email"; $b=[Text.Encoding]::UTF8.GetBytes($e.Trim().ToLower()); ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($b)) -replace '-','').ToLower()`
* How it compares: it hashes each `auth.users` email inside the database and keeps only users whose hash equals the supplied hash, then looks for an **active** `admin_users` row for that user and its role.
* **What it returns, exactly three values:** number of matching auth users (0 or 1), number of active administrator records for that user (0 or 1), and the role name (or `(no role)`). No email, user id, phone, or any other user.
* Phone-registered Expo users have an internal `@chiuba.local` email (Day 41 file 03); this check would match them only if the founder hashes that internal address, which the founder may not know. Another reason to prefer the browser route.
* Safety: no writes; hosted read only; needs project identity re-verified (`projects list`) first; no output stored beyond these three values; runs via the Day 39 restricted CLI method, which would need its own approval because Day 42 forbids CLI use.

## Approval boundary
The founder has **not** approved this. It will not be run, and no CLI will be used, until the founder says so explicitly in chat, naming the project and this file. Status of the SQL: syntax-reviewed by eye only, never executed anywhere.

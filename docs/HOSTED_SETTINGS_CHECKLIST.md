# Hosted settings and secrets: what must be recreated by hand (2026-10-28)

A database dump does not contain the project's hosted configuration or any secret. This is the checklist for rebuilding them in a new project. **Record values and decisions here, never secret values.** Secrets live in the password manager (Bitwarden) and are named below so none is forgotten.

Legend: **Export** = what the backup tooling captures; **Hand** = dashboard values to record or re-enter; **Verified** is left blank until a restore drill has proved it.

## 1. Secrets and credentials (names only)

| Secret | Where it lives today | If lost | Backed up? |
|---|---|---|---|
| Database password (`postgres`) | set at project creation; you hold it | needs a reset in Database Settings (a credential change) | confirm it is in Bitwarden |
| Service-role and anon API keys | Supabase dashboard, `backend/.env` | regenerated per project; every client must be updated | recreated, not backed up |
| **JWT secret** | Supabase dashboard (Settings, API) | a new project gets its own; existing sessions and tokens become invalid (users sign in again). Reusing the old secret keeps them valid, and changing it regenerates the anon and service keys | **record in Bitwarden if you want sessions to survive a restore** |
| `SUPPORT_CONTENT_ENCRYPTION_KEY` | `backend/.env` | ticket text in the database is encrypted with it: **without the key the stored tickets are unreadable for good** | **must be in Bitwarden; the database backup is useless for tickets without it** |
| `STATEMENT_ENCRYPTION_KEY` | `backend/.env` | stored statements cannot be decrypted | **must be in Bitwarden** |
| SMS provider credentials (Twilio or other) | Supabase Auth settings, when enabled | re-enter from the provider | provider account |
| SMTP password, OAuth client secrets, hook secrets | Supabase Auth settings, if used | re-enter | `run-config` records which fields held a value |
| VFD / provider credentials | `backend/.env` (mock mode today) | per provider | provider |
| Personal access token (only while using `run-config`) | created and revoked by you | n/a | do not keep |
| Backup passphrase | Bitwarden and paper | **every encrypted backup is unrecoverable** | Bitwarden + paper |

None of these values was read, printed or exported while preparing this document.

## 2. Settings the code depends on (derived from the repository)

| Area | What the code needs | Dashboard location | Value to record | Export |
|---|---|---|---|---|
| Auth: password sign-in | the PIN is the Supabase Auth password (`signInWithPassword`); minimum length must allow the PIN length (local config says 6) | Auth, Providers, Email/Phone, password policy | | `run-config` |
| Auth: phone OTP | `signInWithOtp` / `verifyOtp` in `routes/auth.ts`; production readiness §13 says the SMS provider is **disabled today** and must be enabled with a real provider before launch | Auth, Providers, Phone | provider name, OTP length and expiry | `run-config` (provider name, expiry; the provider secret is redacted) |
| Auth: admin second factor | TOTP MFA built on Supabase Auth (`lib/adminMfa.ts`); enrolment and verification must be enabled | Auth, Multi-factor | enabled flags | `run-config`; the factors themselves are in `auth.mfa_factors` (`run-admin`) |
| Auth: sign-up and confirmation | sign-up enabled, email confirmation off in local config | Auth, Sign In / Up | | `run-config` |
| Auth: sessions | JWT expiry 3600 s and refresh-token rotation in local config; hosted values unverified | Auth, Sessions | | `run-config` |
| Auth: URLs | site URL and redirect allow-list for any link-based flow | Auth, URL Configuration | | `run-config` |
| Auth: email templates and SMTP | only if email flows are used | Auth, Email | | `run-config` (templates kept, SMTP password redacted) |
| Auth: rate limits, CAPTCHA | | Auth, Rate Limits / Attack Protection | | `run-config` |
| Storage buckets | `statements`, `ticket-attachments`, `avatars` (public), `identity-documents` with size limits and MIME rules | Storage | | `buckets.json` in the Storage archive |
| Storage policies | policies on `storage.objects` | Storage, Policies | | `run-admin` (reference dump and inventory) |
| API | exposed schemas (local config: `public`, `graphql_public`), max rows | Settings, API | | **none: record by hand** |
| Database extensions | the live list is unknown until `run-admin` is run | Database, Extensions | | `run-admin` inventory |
| Database roles | custom roles, if any | Database, Roles | | `run-admin` inventory (no passwords) |
| Realtime | publications to re-enable after a restore | Database, Publications | | `run-admin` inventory |
| Database webhooks, cron jobs, Vault | re-create or confirm unused | Integrations | | `run-admin` inventory (counts and names only) |
| Network restrictions, SSL enforcement | | Settings, Database | | **none: record by hand** |
| Custom domain, log drains, advanced settings | none known | Settings | | **none** |
| Edge functions | none in the repository | Edge Functions | | none to back up |

## 3. How to complete this

1. Run `run-admin` (database password) and `run-config` (personal access token), see `BACKUP_AND_RECOVERY_RUNBOOK.md` section 6.3.
2. For every row marked "none: record by hand", open the dashboard page, write the value in the "Value to record" column, and commit this file.
3. Confirm the two encryption keys and the JWT secret are in Bitwarden (names above; do not paste values here).
4. During the restore drill, apply the recorded values to the new project and tick **Verified** per row.


## Decision Snapshots (mandatory release gate)
- [ ] Backend release environment: `ENABLE_DECISION_SNAPSHOTS=true` (set only through the approved release procedure; `NODE_ENV=production` refuses to boot otherwise).
- [ ] `PRODUCTION_READINESS_ATTESTED` includes `decision-snapshots-verified` (only after the verification in `docs/CHiUBA_REAL_DEVICE_TESTING.md`, "Decision Snapshots — Mandatory Pre-Release Verification").
- [ ] `ENABLE_DECISION_EXPLANATIONS` stays `false` until the privacy/legal review (register D-S2-06) is complete.
- [ ] Production database has migration `20261101100000` and `supabase/proposed/stage2_snapshot_verification.sql` passes.
- [ ] Backend release environment sets BOTH `NODE_ENV=production` and `APP_ENV=production` (either alone now triggers every production check, but a deployment that sets neither is indistinguishable from development).

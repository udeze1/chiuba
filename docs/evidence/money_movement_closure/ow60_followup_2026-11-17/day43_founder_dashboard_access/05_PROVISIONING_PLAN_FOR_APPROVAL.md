# 05. Founder account provisioning plan (PLAN ONLY. Nothing here is approved or done)

Goal: one identifiable staff login for the founder, created through the designed invitation workflow, with no shared credentials and no password or token ever shown to Claude.

## Founder decisions needed first
1. **A dedicated email** the founder controls, used only for staff access (not the customer app). Share it with Claude only if you choose option B below.
2. **Role:** recommended `founder_owner` (full access, assigned to seat `founder_1` or `founder_2`, your choice). Note this becomes a third full-access holder (today 2), and a deliberate owner-level decision. A least-privilege role (for example `operations`) is possible but would not carry manage_admins or permission to use staff_whoami (it requires a full-access or manage_admins role).
3. Approval to run the backend against Chiuba-dev (file 03), scheduler off.

## Steps (each needs a separate explicit approval; none is executed)
| # | Step | Where | Writes? | Who |
|---|---|---|---|---|
| P1 | Create the Supabase Auth user for the dedicated email with email confirmed, via Supabase dashboard Authentication, Users, Add user (auto-confirm). **The founder types their own new password in the Supabase form.** Never sent to Claude | hosted Chiuba-dev Auth | yes (one auth user) | founder |
| P2 | Bootstrap invitation. Because no admin of yours exists to invite you, one owner-level database action inserts ONE `staff_invitations` row: your email, role `founder_owner`, optional position, 72-hour expiry, and the **hash** of a token. You generate the token on your own machine (a PowerShell line, to be provided) and send me only its SHA-256 hash; the token never leaves you. The same step writes one audit entry noting it was a bootstrap by the database owner | hosted Chiuba-dev DB via restricted CLI | yes (1 invitation + 1 audit row) | Claude, after approval |
| P3 | Start backend + dashboard (file 03). Sign in with the new account. It is not an admin yet, so the dashboard will say "Admin access required"; that is expected | local processes, hosted writes (file 02) | yes | founder |
| P4 | Redeem the invitation while signed in as yourself, `POST /staff-activation/accept` with your token (a one-line request or small helper, provided at that time; the token is typed only locally). The database function creates the `admin_users` row, assigns the seat and writes the audit | hosted | yes | founder |
| P5 | Verify (read-only): `GET /admin/ops/me` in the browser shows your role; counts only | hosted read | no | founder / Claude |
| P6 | Then the Day 40 TOTP enrolment | | | founder |

## Alternative (not recommended): direct insert
Owner-level SQL inserting `admin_users` and `founder_positions` directly, bypassing the invitation function. It skips the designed audit and the one-time-token safeguard. Use only if P2/P4 fail.

## Risks and rollback
* A bootstrap invitation is expiring and single-use; revoke it (`DELETE /admin/staff/invitations/:id`, or set it revoked) if unused. An activated account can be revoked through `staff_revoke_member`-style existing workflow; the last owner cannot be removed.
* A founder account holding a wildcard role would pass `staff_whoami` later (A3 needs aal2 and exactly one active admin row).
* The hosted write set is small (one auth user, one invitation, audit rows, one admin_users row, one seat update), but it is a hosted change and an administrator-authority change; neither happens without approval.
* The Auth-user step could alternatively be done by Claude with the service key; **not proposed**, because it would mean Claude handling a credential.

## Approval wording (suggested)
"I approve P1 myself and P2 by Claude on Chiuba-dev (ref pjvs…), role founder_owner, seat founder_N, using my dedicated email [stated in chat], with the token hash only; and I approve running the backend against Chiuba-dev with the scheduler off for P3-P5."

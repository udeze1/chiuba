# Day 49: controlled hosted identity probe, preparation (plan only; nothing executed on the hosted project except read-only queries)

## A. Integrity
- Repo <CHIUBA_REPO>, HEAD 2d383b8, 0 staged, nothing reset/stashed/cleaned. Day 36, 45, 46, 47, 48 evidence folders: every SHA256SUMS entry verifies.
- Migration files unchanged: pilot `729420ba…0b27`, Day 45 `6b3b3b3a…67d6`; rollbacks pilot `.down` `cc36c6a5…3527`, Day 45 `.down` `4dd6a788…2dbd`. All match the Day 36/45 evidence.

## B. Hosted read-only preflight (Chiuba-dev pjvspgmciblnmmulkena, linked ref file and CLI project list agree, only project visible)
Every script: BEGIN READ ONLY; one SELECT; ROLLBACK; transaction_read_only = on; database postgres, user postgres; PostgreSQL 17.6.
- Day 46 scripts q1-q4 re-run: results IDENTICAL to Day 46 (only the random result boundary tokens differ). Schema fingerprint unchanged.
- Neither migration applied: no pilot or Day 45 object, no history row (head 20261121100000).
- admin_users 111 (5 active, 3 active rows have no role, as before), no duplicate active user ids, no active row without an Auth user.
- founder_1 and founder_2 both unassigned, no holder. Exactly one founder_owner role, exactly {"*": true}, md5 8470abb6…. 4 wildcard roles (dev_edition_super_admin, founder_owner, Superadmin, a zz_test role) all md5 8470abb6…; 2 active wildcard holders; 69 roles in 1 org.
- staff_invitations 0 rows. No Auth user for the founder address (0 matches), so no admin row, profile or account.
- auth.users 9,784 rows, latest created 2026-10-09; has banned_until, deleted_at, is_anonymous, email_confirmed_at.
- NEW: no trigger of any kind on auth.users, so creating an Auth user creates no customer profile or wallet.
- NEW: hosted API keys (names and types only, values never shown): legacy anon, legacy service_role, a `default` PUBLISHABLE key (sb_publishable_, 46 chars), a `service_key_role` secret key.
- Verdict: nothing differs from Day 46. No stop condition.

## C. Migrations (exact)
| Order | File | sha256 |
|---|---|---|
| 1 | supabase/proposed/20261122090000_staff_identity_pilot.sql | 729420ba55b4a015de226c62c132bf69a655075ff59d1e9a6c7af9780c280b27 |
| 2 | supabase/proposed/20261123090000_founder_authority_protection.sql | 6b3b3b3a9e1d30f3ce63f3f2133c9561854940199820cfef1a5fa1e392c467d6 |

### 1. Pilot (single transaction; its own DO block aborts if a precondition fails)
- Preconditions: no duplicate active admin per user (hosted: 0).
- Adds: unique partial index admin_users_one_active_per_user; functions staff_actor(), staff_whoami(), staff_revoke_member(uuid,text) (SECURITY DEFINER, owner postgres).
- Grants: staff_actor none; staff_whoami and staff_revoke_member authenticated only; anon, service_role, PUBLIC none.
- Effects: no row changes. Verify with v1_after_day36_pilot_READONLY.sql (validated on a local database: ACLs, index and absence of Day 45 objects pass; all_pass is false locally only because hosted counts 111/69/0 differ).
- Failure: any error aborts and rolls back the whole file. Rollback before Day 45: cc36c6a5 .down (drops the three functions and the index).

### 2. Day 45 founder protection (single transaction; requires the pilot)
- Preconditions (its DO block): seats consistent, no seat holder that is not an active founder_owner, exactly the founder_owner shape rules (hosted: all pass).
- Adds: staff_bootstrap_actor_id, founder_role_ok, staff_actor_state, staff_accept_core, staff_invitee, staff_accept_invitation(text), bootstrap_founder_invitation, 3 guard functions + triggers guard_founder_positions / guard_founder_admin_users / guard_founder_admin_roles; indexes founder_positions_one_seat_per_admin and admin_roles_one_founder_owner_per_org; FK founder_positions_admin_user_fk; CHECK staff_invitations_expiry_window (NOT VALID). Replaces the bodies of accept_staff_invitation, revoke_staff_access, change_staff_role, update_role_permissions (same signatures).
- Grants: staff_accept_invitation(text) authenticated only; staff_bootstrap_actor_id service_role only; all other new functions and the bootstrap: nobody (database owner only); the four legacy functions: service_role only (anon, authenticated, PUBLIC revoked).
- Effects: no row changes (0 invitations, seats stay unassigned, founder_owner role unchanged).
- Verify: v2_after_day45_founder_protection_READONLY.sql (ACL matrix, 3 triggers enabled, 2 indexes, FK validated, CHECK not validated, counts 111/69/0, founder_owner md5, seats unassigned), then q4 fingerprint (expect 5115 baseline objects plus the new ones only).
- Failure: aborts and rolls back. Rollback (pre-provisioning only): 4dd6a788 .down.

### Mechanics (same as the 2026-11-16 hosted application)
1. Founder approval. 2. Re-run q2 and q5 immediately before (stop on any difference). 3. Re-verify the file hash. 4. `supabase db query --linked -f <file> -o json`. 5. Run the v-script. 6. `supabase migration repair --status applied <version>`. 7. `supabase migration list --linked` check. Do step 4-7 for the pilot, then for Day 45.
- Protocol note: the project protocol wants the migration tracked in supabase/migrations. Copy (never move) the proposed file there with an identical hash at execution time; this is an uncommitted repo change. DECISION NEEDED: commit first or not.
- After provisioning, the Day 45 rollback must NEVER be used; fix forward.

## D. Sequence (each arrow is a separate approval)
read-only re-check -> apply pilot -> apply Day 45 -> history repair -> create founder Auth user -> identity probe -> (later, separate days) set publishable key in backend env -> bootstrap invitation -> redemption -> optional later revocation of the legacy service_role grant.
The probe needs Day 45 because staff_accept_invitation(text) is created by Day 45. The probe does NOT need the backend key (see E).

## E. Publishable key
- Variable: SUPABASE_PUBLISHABLE_KEY (read at backend/src/lib/forwardedUserRpc.ts, resolvePublishableKey). No other name is read; SUPABASE_ANON_KEY is not a fallback (asserted by isolated tests).
- Fails closed: missing -> 503 STAFF_IDENTITY_NOT_CONFIGURED; a value starting sb_secret_, equal to SUPABASE_SERVICE_ROLE_KEY, or a JWT whose role is service_role -> refused, never used or logged (log carries only the reason word).
- Current state: backend/.env has NO line for it (0 lines); .env.example and the production example do not mention it; env.ts does not validate it. Not referenced by ops-dashboard or the app (grep: none).
- Location when approved: backend/.env line SUPABASE_PUBLISHABLE_KEY=<value>; production host environment later (platform unverified). Source: hosted `default` publishable key (Dashboard > Project Settings > API Keys). Never the secret key or service_role.
- Verify without printing: line count = 1; starts with sb_publishable_; length 46; not equal to the service key; then the isolated suites; then the probe.
- Optional follow-up (code change, separate approval): add the variable to .env.example and a boot warning.
- Unverified: that the hosted gateway forwards a user JWT alongside a publishable apikey for RPC calls. Probe A tests exactly this.

## F. Founder Auth account (procedure; nothing created)
1. Create a SEPARATE Auth user for <FOUNDER_EMAIL>, by the founder, in Dashboard > Authentication > Users > Add user > Create new user: type their own password there (never in chat), leave Auto Confirm OFF so a confirmation email proves mailbox control, then click the link. Fallback only if email delivery fails: Auto Confirm ON (weaker: no mailbox proof).
2. Not through the Chiuba app or onboarding (that creates a customer profile/wallet, which redemption refuses). No trigger creates one automatically (q6).
3. Do NOT create admin_users, assign a seat, or create an invitation. The database creates the admin row only when the invitation is redeemed.
4. Check with v3 (read-only): exactly 1 Auth user, confirmed, not banned/deleted/anonymous, no admin row, no profile, no account.
Separate steps: Auth account creation; invitation creation (owner-only bootstrap, hash only, 72 h); redemption (founder, own JWT); authority activation (the redemption itself seats founder_1).
Unverified: hosted Auth settings (sign-up, confirmation email, SMTP rate limits).

## G. Probe (day49_identity_probe_NOT_RUN.mjs, syntax-checked, not run)
Run by the founder in their own terminal after approval; hidden prompts for password and publishable key; talks only to https://pjvspgmciblnmmulkena.supabase.co.
- A: founder token + fabricated hash -> expect HTTP 200 {"outcome":"invalid"}. This only happens after staff_invitee() accepted role authenticated, a uuid subject, aal1/2, a future exp and not anonymous.
- B: no user token (anonymous) -> expect 401/403, no outcome.
- C: signature tampered -> expect 401.
- Prints only statuses, outcome words and claim facts as booleans (role, aal, is_anonymous, sub is uuid, sub equals user id, minutes to expiry). No token, password, key or email is printed or stored.
- Then v3 read-only: nothing created. Any unexpected line: stop, no retry, no service-role fallback.
- Why 'invalid' writes nothing: staff_accept_core returns before any insert when the hash is unknown; the probe calls the database function directly, so the backend's refusal audit is not involved.

## H. Recovery boundaries
- Pilot fails: nothing applied (atomic). Investigate; do not run .down.
- Day 45 fails: atomic, nothing applied; pilot stays (harmless) or run the pilot .down only with approval.
- Partial execution (CLI interrupted): run q2/q5 and v1/v2 to see which transaction committed; never re-run blindly; history repair only for the version that verifiably applied.
- Unexpected grants: do not hand-patch; compare v2 mismatch list; separate approval for a corrective migration.
- Probe unexpected: stop; no retries; no alternative access path; report lines.
- Key missing/wrong: route returns 503 (safe); fix env, restart; no data effect.
- Pre-provisioning rollback (no founder Auth user needed, no seat): .down files in reverse order (Day 45 then pilot), each with its own approval.
- Post-provisioning (a seat assigned): NEVER run the Day 45 .down. Fix forward with a new reviewed migration; break-glass is the database owner disabling the triggers, audited.
- Application rollback is independent: revert only staffActivation.ts and forwardedUserRpc.ts.

## I. Unresolved risks
1. Hosted claim delivery, hosted JWT verification (signing method) and the publishable-key plus user-JWT behaviour are unproven until probe A/B/C.
2. Hosted Auth settings and email delivery unverified.
3. All Day 36-49 work is uncommitted; hosted state would run ahead of git. Migrations live in supabase/proposed.
4. Two existing active administrators hold wildcard roles, and three non-founder wildcard roles exist; Day 45 protects only seated founders and the founder_owner role.
5. 3 active admin rows have no role (pre-existing).
6. The raw invitation token must reach the founder outside chat (it is a secret); no mechanism is built yet.
7. No user interface for redemption; options: backend route (needs backend running) or a founder-run script calling the function directly.
8. Legacy accept_staff_invitation keeps its service_role grant (rollback path); revocation is a later migration.
9. Real authMiddleware not exercised end to end against hosted Auth.
10. CLI creates a temporary login role per call (known side effect).
11. PostgREST schema-cache reload after DDL assumed automatic on hosted; if probe returns PGRST202, a reload notification (a write) would need approval.
12. 5 whole-file HTTP tests and Day 25/28 SQL suites remain unrun/superseded (Day 48).

## J. Separate founder approvals needed
1. Commit or not (decision) and copying migrations into supabase/migrations.
2. Apply pilot to Chiuba-dev.
3. Apply Day 45 to Chiuba-dev.
4. Migration history repair for both versions.
5. Founder creates the Auth user (their own action) and confirms the email.
6. Founder runs the identity probe.
7. Setting SUPABASE_PUBLISHABLE_KEY in backend/.env (later, before any route use).
8. Creating the bootstrap invitation (hosted write, hash only).
9. Redemption (founder, own JWT) = founder authority activation.
10. Backend start.
11. Later: legacy grant revocation migration.

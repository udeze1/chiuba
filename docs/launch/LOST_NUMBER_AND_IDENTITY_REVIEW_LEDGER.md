# Lost-number recovery, recovery notifications, historical identity review: working ledger

Branch `expo-sdk-57-upgrade`, HEAD `1a0fba2`, uncommitted (121 entries incl. untracked `backend/duplicate`), Chiuba-dev only, no commits, no production, mock modes unchanged (`OTP_MOCK_MODE`, `VFD_MOCK_MODE`, `SMS_MOCK_MODE` all true). Started 2026-11-08. The Claude task-management tool could not be loaded in this session, so THIS FILE is the visible task list.

Statuses: NOT STARTED / INVESTIGATING / DESIGN APPROVED / IMPLEMENTING / TESTING / BLOCKED / COMPLETE. "Verified" always names the test or database check. Evidence levels: **S** = automated/simulated test, **L** = local disposable PostgreSQL, **D** = Chiuba-dev database, **X** = physical device (none performed).

## HANDOVER STATUS (2026-11-09): authoritative record for this workstream
**No tests were run for this handover.** Every test result in this file is carried over from the 2026-11-08 implementation report and is NOT a new execution. The only new activity on 2026-11-09 was read-only inspection of existing Chiuba-dev records for the seven identity cases and documentation. No code, schema or customer data was changed.

| Area | Status |
|---|---|
| Lost-number recovery implementation | **Built and development-verified** (not verified end to end, on a device, in a browser, or in production) |
| Recovery notifications | **Built and development-verified** (mock providers only; no real delivery) |
| Identity-conflict staff workflow | **Built** (typechecked and bundled; not exercised in a browser) |
| Seven historical identity cases | **OPEN: awaiting authorised review** (evidence register below; none closed) |
| Independent customer communication channel | **Policy agreed; implementation deferred** |
| End-to-end integration verification (route + PostgreSQL + Supabase Auth) | **Deferred** |
| Physical device / browser verification | **Deferred** |
| Real SMS | **Deferred** (needs the Supabase and Termii prerequisites and explicit approval) |
| Production activation | **Not authorised** |

### Founder decisions (2026-11-09)
1. Testing is paused for this area; the 2026-11-08 development evidence is accepted for handover. Do not reopen the testing programme as part of this workstream.
2. **Independent verification channel policy.** (a) Future onboarding should collect and verify the customer's email during normal account setup. (b) An independently verified email may then become an additional recovery communication channel. (c) A new email supplied DURING recovery proves access to that mailbox, NOT that it belongs to the original account owner, so it is never treated as proof of ownership and there is no email-only recovery shortcut. (d) Existing customers without such a channel need enhanced staff verification. (e) The old phone number is not an independent channel when the customer reports losing access to it. (f) A bound-device push is useful only while that device is still under the legitimate customer's control. (g) The system must never claim a customer has been notified when delivery has not been established.
3. Real SMS stays deferred until the Supabase and Termii prerequisites are ready and explicitly approved.
4. **Seven identity cases:** keep ALL seven open; do not close, reassign any BVN, merge or delete anything; do not label any account a confirmed test account without sufficient evidence; July/September dates are not proof; `4b4b3f80` (money) is preserved untouched. Only the existing Superadmin role can decide; no reviewer identities or approvals may be manufactured. The evidence below is presented so that actual authorised reviewers can decide later.
5. Deferred notification items stay deferred: expiry notifications, forgotten-PIN decision notifications, scheduled retry infrastructure, independent verified email collection and verification, and the separate 17-file live notification suite.

### Implementation summary (preserved, not rebuilt)
Migrations on Chiuba-dev: `20261108130000_account_recovery_cases`, `20261108140000_identity_claims` (earlier phase), `20261108150000_lost_number_recovery`, `20261108160000_revoke_user_sessions`, `20261108170000_recovery_notifications` (rollbacks in `supabase/proposed/`). Established development capabilities: customer lost-number entry point (Login Help) and screen; privacy-preserving request (identical answer in every case); replacement-number verification (mock code only); two-person staff approval enforced by the database; safe number change across `users`, `profiles`, `auth.users.phone`, `auth.users.email` and both `auth.identities` rows; replay and concurrency protection (claim/finish/abort); preservation of user id, wallet, ledger, groups and PIN; existing device binding and 24-hour transfer restriction unchanged. Notifications: lifecycle messages to the verified new number and to the account's current number and bound phone; one delivery record per (case, event, audience) giving idempotency; failures recorded as failed and retried (max 3) through `POST /admin/review/recovery-notifications/retry`; provider acceptance recorded as acceptance, never delivery; a notification failure never changes a decision; approval wording says the number has not changed yet.

### Known limitations (unchanged)
Not verified: route + real PostgreSQL + real Supabase Auth together; the customer screen on a device; the staff pages in a browser; any real SMS. The BVN/NIN check is a knowledge check only (BVNs leak), real liveness/image match is an external prerequisite. Case expiry is detected lazily (no sweep job, no expiry message). Forgot-PIN decisions are not messaged. The holder's old-number SMS is not an independent channel. Draft message wording is not compliance-reviewed.

### External prerequisites (not resolved)
Termii approved sender ID and DND route; public HTTPS URL for the Supabase Send-SMS hook; a controlled test number; hosted Supabase Auth settings (phone provider, SMS signups, OTP expiry, session time-box); real VFD KYC/liveness documentation and sandbox; production PIN pepper in the secret manager; production migration reconciliation before any production migration; a separately authorised environment for the 17 live notification tests.

### Next steps for the founder
1. Nominate the authorised reviewer(s) (Superadmin today) and review the seven-case register; decide outcomes case by case (the recommended first step in the register needs no ownership change).
2. Approve collecting and verifying email at onboarding (policy above) when the next onboarding change is scheduled.
3. Decide when to start the external prerequisites for real SMS.
4. Schedule the deferred end-to-end, device and browser verification when testing resumes.

## Task 1: lost-number recovery

### 1A. Investigation (verified facts)
* Customer journey before: Welcome -> GetStarted -> `request-otp` -> `verify-otp` (device proof; replacement device allowed) -> EnterPin / CreatePin / MainTabs. **No lost-number entry existed** (LoginHelp static text only).
* Staff journey before: `/admin/review/recovery-cases` API (list, decide, open `lost_number`), DB functions `open/decide/complete_account_recovery_case`; **no staff UI**; after two approvals **nothing happened**.
* Phone number dependencies: `public.users.phone_number`, `public.profiles.phone_number`, `auth.users.phone`, `auth.users.email` (synthetic `<digits>@chiuba.local`), `auth.identities` rows for provider `phone` and provider `email`. Historical copies that must not change: `phone_change_requests`, `referrals.referred_phone`, `scheduled_payments.phone`, `group_migration_members.phone`.
* **Probe on Chiuba-dev (disposable Auth user, deleted; `backend/scripts/probe_auth_phone_change.ts`):** `admin.updateUserById({phone, phone_confirm, email, email_confirm})` moved `auth.users.phone`, `auth.users.email` and BOTH identities together; the old number could then be registered by someone else. So the Auth side can be changed safely only if phone AND synthetic email move together.
* Identity evidence that really exists: the BVN/NIN claim hash of the account (knowledge check, weak because BVNs leak). Liveness/image match is mock-only and not used. 3,945 grandfathered accounts have no stored hash, so they use the staff-opened path.

### 1B/1C. Design (implemented as follows)
Customer (`/auth/lost-number/*`, unauthenticated by design, development mock mode only; real codes answer 503): `request-code` -> code to the REPLACEMENT number; `submit` (old number + BVN/NIN + replacement + code); `status`; `complete`. **`submit` answers identically** whether the account exists, has a BVN/NIN on file, or matches: no account/identity enumeration. A case is opened only when the BVN/NIN hash matches the account. Staff: page `ops-dashboard` "Account recovery" (`/risk/recovery`): list by status, who approved, whether the number change was actually applied, approve (with every verification check ticked) / reject with a reason. Staff can also open a lost-number case for a customer with no stored hash (from a verified support request).

### 1D. The final operation (migration `20261108150000`, `20261108160000`)
`begin_lost_number_completion` (claim; refuses replay, concurrent claim, fewer than two approvals, expired approval, other account, other replacement number, stale case, number now owned by someone else) -> backend updates Supabase Auth (phone + synthetic email + identities; deletes only an EMPTY stray identity left by an abandoned sign-up with the new number; never one that has an account) -> `finish_lost_number_completion` (ONE transaction: `users` + `profiles` phone, sessions' PIN/code proofs reset, pending phone changes cancelled, case completed, audit) -> `revoke_user_sessions`. If Auth fails: `abort_lost_number_completion` releases the claim so the same approval can be retried. The user id, wallet, ledger, groups and PIN are never touched.

### 1E. After recovery
The customer signs in with the new number through the normal flow: replacement device rules, existing PIN (EnterPin), 24-hour transfer restriction, group contributions unaffected. No PIN reset.

### Evidence (carried over from the 2026-11-08 implementation report; NOT re-executed for this handover)
| Check | Level | Result |
|---|---|---|
| Functions rehearsed, rolled back and re-applied | L | `20261108130000` to `170000`: each applied, rolled back with its down script, and re-applied cleanly on the local rehearsal database |
| Applied to Chiuba-dev, history recorded, RLS on, 0 API-role privileges, service role only | D | migrations `150000`, `160000`, `170000` recorded; `fn_api_exec=0` |
| Behaviour of request/begin/finish/abort (invalid, same number, number owned by another, no account, request again, begin before approval, after ONE approval, other account, different number, finish without begin, begin, begin again, abort, begin after abort, finish, finish again, begin after completed, decision replay, stale, replacement taken meanwhile, expired approval) | L and D (self-rolling-back block) | every outcome as designed; financial + group counts and balance identical before/after (D: user with 21 ledger entries, 23 transactions, balance 19,400); PIN version unchanged; sessions' proofs reset; pending phone change cancelled; 7 audit actions written |
| Concurrency | L | 6 parallel `begin` -> 1 `ready`, 5 `in_progress`; 4 parallel `finish` -> 1 `completed`, 3 `already_completed` |
| `revoke_user_sessions` | D (rolled back) | user with 13 sessions: 13 removed, other users untouched |
| Customer route `lost-number.isolated.test.ts` | S | 32 tests: neutral answers (4 scenarios identical), format errors, wrong code reaches nothing, limits, ambiguous number, status only to the verified number, expired/approved wording, completion order, real email untouched, stray identity handling (never one with an account), every database refusal stops all Auth calls, Auth failure releases the claim, one DB retry, not-ready cases, source guards (no money/PIN/device/group table, no sign-in) |
| Mutation checks | S | removing the abort call -> 4 tests failed; skipping the identity match -> 1 failed |
| Staff routes `admin-recovery-review.isolated.test.ts` | S | 30 tests incl. permission gating, required checks, no money code |
| Earlier phone-change flow now moves phone + synthetic email together | S | `phone-change.isolated.test.ts` 21 |
| Typecheck / builds | S | backend tsc 0 errors; floating-promise guard clean; app tsc 149 (baseline, 0 new); ops-dashboard `tsc -b` 0 and `vite build` OK; iOS export OK; Android export OK |

### Limits (not verified, not claimed)
* No end-to-end run of route + real PostgreSQL + real Supabase Auth together (components verified separately; a disposable full stack is not available).
* App screen (`LostNumberScreen`, entry from Login Help) and staff pages: typechecked/bundled only; not run on a device or in a browser.
* Real SMS codes for this journey are not wired (needs the Supabase/Termii prerequisites): the journey exists only in development mock mode.
* The BVN/NIN check is a knowledge check. Real liveness/image match is an external prerequisite.
* Case expiry is detected lazily (no sweep job), so there is no "expired" message.

## Task 2: recovery notifications (migration `20261108170000`, `lib/recoveryNotifications.ts`)

### Investigation (verified)
Existing: provider abstraction (`notificationProviders.sendSMS/sendPush/sendEmail`, Termii, mock modes), notification queue and Decision Engine (targets = the ACCOUNT's own attached channels: device token, `profiles.phone_number`, `users.email`), 131 templates, preferences. SMS real delivery: no approved Termii sender (external prerequisite). `users.email` has no verified flag and includes synthetic addresses. **The standard engine can only reach the account's attached channels, whose SMS target is the old (lost) number**, and cannot reach the not-yet-attached replacement number, so a thin dispatcher with its own delivery record was added on top of the same provider functions (no second provider, no new notification system).

### Who is told
| Event | Requester (verified replacement number, SMS) | Account holder (current number SMS + bound phone push) |
|---|---|---|
| Request sent | generic acknowledgement, EVERY time (reveals nothing) | warning, only when a real case was opened |
| Approved (final approval) | "approved, not changed yet, finish within 24 hours" | warning |
| Rejected | "we could not approve; account unchanged" | not sent |
| Number changed | "your account now uses this number" | to the OLD number and bound phone: "was changed; if not you, call support" |
| Expired / cancelled | **not built** (no expiry sweep) | **not built** |
Forgot-PIN decisions are not messaged (the customer learns by trying again).

### Channel reality (the gap)
* Requester number: proves control of that number only, not who the person is.
* Holder SMS: **not independent**; if that SIM is lost or swapped, the other person reads it. Copy therefore contains nothing usable by an attacker and nothing relies on it for safety.
* Holder push (the bound phone's device token): the only channel independent of the phone number, and only if that phone is still with the owner.
* **No verified independent channel (for example a verified real email address) exists.** Not invented. See decisions.

### Evidence (carried over from the 2026-11-08 implementation report; NOT re-executed for this handover)
| Check | Level | Result |
|---|---|---|
| claim/record functions: first claim, duplicate while pending, retry too soon, retry after a minute (attempt 2), accepted not overwritten by a late failure, duplicate after accepted, stop after 3 attempts, bad event refused | L and D (rolled back) | as designed; parallel claims: 1 claimed, 5 duplicate |
| `recovery-notifications.isolated.test.ts` | S | 15 tests: who is told per event; ack once per number per hour; duplicate event sends once; failure recorded as failed and retried, cap of 3; retry function; provider throw recorded, no throw to caller; missing device -> skipped; mock reference flagged mock; copy has no digits/amounts/PIN/links and is short; only a masked destination stored; module cannot write cases |
| Hooks in routes | S | `lost-number` (matched -> received + ack; unmatched -> ack only; completion notifies old number via `holderPhone`; refusals/failures send nothing; a messaging failure changes no result) and `admin-recovery-review` (final approval -> approved, rejection -> rejected, partial or forgot-PIN -> nothing; failure does not change the 200) |
| Retry/list endpoints | S | `GET /admin/review/recovery-notifications`, `POST .../retry`, permission-gated |

### Limits
Provider acceptance only, never "delivered"; copy is draft and not compliance-reviewed; no scheduled retry job (would add an entry to the scheduler registry and its pinned tests; retry is by the admin endpoint and on later events); live notification suite (17 files) still deferred.

## Task 3: the seven historical identity cases

### Evidence (Chiuba-dev, read-only; hashes and identities not exposed)
| Case | Group | Created | Facts |
|---|---|---|---|
| 8e0db171 | 9eddeb | 2026-09-25 | name "MOCK VERIFIED USER", mock check (no match score), never signed in, no devices/groups/money |
| ec5694eb | 9eddeb | 2026-09-25 | same pattern |
| 2bd29c97 | a4de47 | 2026-07-14 | mock name, PIN set, last sign-in same day, no money/groups/devices |
| f41a91e3 | a4de47 | 2026-07-15 | mock name, never signed in, nothing else |
| dd79bbd1 | a4de47 | 2026-07-15 | same |
| f230bd9e | a4de47 | 2026-07-15 | same |
| 4b4b3f80 | a4de47 | 2026-07-19 | mock name; **balance 39,950, 6 transactions, 6 ledger entries**; no groups/devices |
All seven: provider `vfd` in mock mode (the literal output `MOCK VERIFIED USER` of `vfdProvider` mock), no real identity check, identifier held with no owner, no other account holds either identifier. **Provenance assessment (engineering, evidence-based, not a decision):** created through the mock identity provider, so the shared hash means the same typed digits, not the same person. The July/September dates were NOT used as evidence. One account carries financial history that must be preserved.

### What was built
`GET /admin/review/identity-conflicts/:id` (minimum evidence, masked, with a hint and a caution when money or groups exist, never the identifier/hash/other holder) and the staff page "Identity conflicts" (`/risk/identity`); existing `review_identity_conflicts` permission and `resolve_identity_conflict` function reused (no new permission system). Tests: 6 added to `admin-recovery-review.isolated.test.ts` (30 total).

### Resolutions made: NONE (all seven remain OPEN: AWAITING AUTHORISED REVIEW)
No case was closed, no BVN reassigned, no account merged, deleted, frozen or altered, and no financial record touched. Resolving needs a named, authorised reviewer (the database records who, when and why, and refuses self-review). Only the Superadmin role can decide today; no role holds `review_identity_conflicts`. No reviewer identity or approval was manufactured.

### Seven-case evidence register (read-only inspection of Chiuba-dev on 2026-11-09; references are masked; no BVN, NIN, hash, name or full phone number appears)
Identifier groups: **A** = cases 1-2 (one shared BVN), **B** = cases 3-7 (another shared BVN). Both identifiers are currently held with NO owner, and no active account holds either. All seven profiles are `active`, `vfd` verification provider.

| # | Case ref | Profile ref | Group | Account / verification | Provenance evidence | Financial exposure | Known | Unknown | Recommended next action | Status |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 8e0db171 | c2b979bf | A | created 2026-09-25 18:41; KYC tier 1; onboarding not finished, no PIN; BVN check by mock provider, no match score | verified name is the mock provider's placeholder; account, KYC, consent and sanctions events all within one minute; one session; never signed in again; no devices | none (wallet 0, no transactions) | created through the mock identity provider; the shared hash shows the same digits were typed | whether a real person ever used it; who created it | reviewer to confirm provenance with the engineering log; if confirmed, record `keep_existing` with reason (leaves the BVN unassigned, changes no ownership) | OPEN: AWAITING AUTHORISED REVIEW |
| 2 | ec5694eb | 00bc6fcb | A | created 2026-09-25 18:42 (one minute after #1); same pattern | same as #1; created in the same two-minute window as #1 | none | same as #1; two accounts in two minutes with the same digits points to repeated manual or scripted sign-ups | same as #1 | same as #1; decide #1 and #2 together | OPEN: AWAITING AUTHORISED REVIEW |
| 3 | 2bd29c97 | 01454440 | B | created 2026-07-14 21:58; KYC pending, tier 0; PIN set; selfie step done; mock BVN check | placeholder name; one login on creation day; the legacy derived password was rotated during the 2026-11-07 PIN work (audit row), which is routine housekeeping, not usage; no devices | none | mock provenance; the only account of group B that ever set a PIN | whether anyone used it after 2026-07-14 | as #1; keep open until the group is decided together | OPEN: AWAITING AUTHORISED REVIEW |
| 4 | f41a91e3 | 634c2ed9 | B | created 2026-07-15 10:09; KYC pending; no PIN; mock BVN check | placeholder name; one session; never signed in again; created 4 and 6 minutes before #5 and #6 | none | mock provenance; burst creation pattern (three accounts in six minutes) | who created them | as #1 | OPEN: AWAITING AUTHORISED REVIEW |
| 5 | dd79bbd1 | 77799149 | B | created 2026-07-15 10:13; same | same as #4 | none | same as #4 | same | as #1 | OPEN: AWAITING AUTHORISED REVIEW |
| 6 | f230bd9e | 245a67d2 | B | created 2026-07-15 10:15; same | same as #4 | none | same as #4 | same | as #1 | OPEN: AWAITING AUTHORISED REVIEW |
| 7 | 4b4b3f80 | b9951bcc | B | created 2026-07-19 14:34; KYC tier 1 verified; no PIN; mock BVN check; sanctions screening cleared | placeholder name; ALL activity inside 15 minutes of creation (14:38-14:49): a 50,000 deposit whose source is the internal API (not a provider webhook), a 5,000 transfer to another account created the same day (that account is not in any identity case), three withdrawals to bank code 058 whose beneficiary name is the mock name-enquiry placeholder (two carry mock markers); one withdrawal is flagged for manual review; last activity 2026-07-19; the phone number is repetitive/sequential; one session | **balance 39,950; 6 transactions; 6 ledger entries (first 14:38, last 16:37 on 2026-07-19)**: PRESERVED, untouched | strong indication of mock/development exercising of the money flows; the shared hash is the same typed digits | whether any money was ever real (deposit source is "api", not a bank provider); why a withdrawal marked successful carries a manual-review flag | do NOT touch its identifier or money. Reviewer decides last, after #1-#6, with the money history in view; if the money is confirmed simulated, `keep_existing` (still no ownership change) | OPEN: AWAITING AUTHORISED REVIEW |

What the evidence does NOT establish: that any of the seven is "a confirmed test account". The mock records show the identity check was a placeholder, so the digits prove nothing about who typed them, and the dates were not used as proof. The inspection also did not find a creation log or script name tying them to a specific test run. **Observation only (not investigated further, no action taken):** the 1,000 withdrawal on #7 is recorded as completed while its metadata carries a manual-review hold flag; a reviewer or the withdrawal-release owner may want to understand why.

### Evidence limits
Read-only SQL on the development database only; no customer data changed; no tests run; the register uses masked references and facts, never identifiers.

## Change log (files / database objects)
Migrations (all applied to Chiuba-dev, history recorded; rollbacks in `supabase/proposed/`): `20261108150000_lost_number_recovery`, `20261108160000_revoke_user_sessions`, `20261108170000_recovery_notifications`. Backend: `routes/lostNumber.ts` (new), `lib/recoveryNotifications.ts` (new), `routes/adminRecovery.ts` (evidence, notifications, retry), `routes/phoneChange.ts` (phone + email together), `index.ts` (mount), `scripts/probe_auth_phone_change.ts` (probe). App: `screens/onboarding/LostNumberScreen.tsx`, navigation types and `AppNavigator`, `LoginHelpScreen` (entry). Staff: `ops-dashboard/src/pages/RecoveryReviewPage.tsx`, `IdentityReviewPage.tsx`, `App.tsx`, `components/Layout.tsx`. Tests: `auth/lost-number`, `auth/recovery-notifications`, extended `security/admin-recovery-review`, `auth/phone-change`, `helpers/memDb`.

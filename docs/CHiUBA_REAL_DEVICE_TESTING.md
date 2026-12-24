# CHiUBA — Real-Device Testing (Required Final Gate)

**Status:** Required final gate before production release. CHiUBA does not ship until this checklist has been completed by the founder, personally, on physical devices.

## Decision Snapshots — Mandatory Pre-Release Verification

**Status: MANDATORY PRODUCTION RELEASE GATE. NOT YET MET.** Production must not be built, bundled or released until every box below is ticked with its evidence. **Decision Snapshots must not be forgotten or silently left disabled when the production app is prepared.** Activation is an explicit release-gate action performed through this procedure and an explicit release approval; it is NOT enabled now merely because this section exists (the switch `ENABLE_DECISION_SNAPSHOTS` is OFF everywhere today). Register: `docs/FOUNDER_DECISION_REGISTER.md` D-S2-12 (and D-S2-01, D-S2-06, D-S2-07, D-S2-09). Design: `docs/STAGE2_DECISION_SNAPSHOTS_DESIGN.md`.

**What it is:** every important intelligence decision (payout order at activation, leadership hand-over and succession, group join/create eligibility, Trust band and maturity changes) is preserved as an immutable, explainable snapshot. Without the switch on, none of it is recorded.

### The 8 requirements (tick each only with its evidence)
- [ ] **1. Migration.** `20261101100000_decision_snapshots.sql` is applied and verified on the database the release uses. Chiuba-dev: DONE 2026-10-31 (`docs/stage2-review/HOSTED_APPLICATION_REPORT_2026-10-31.md`). **Production database: NOT DONE** (no production database exists yet). Evidence: `supabase db query --linked -f supabase/proposed/stage2_snapshot_verification.sql` all PASS, `stage1_protection_verification.sql` all PASS, migration history lists the version.
- [ ] **2. Application decision paths, switch ON, in a controlled test environment (every path in Procedure B2, not only Procedure B).** Local disposable environment: DONE (8 of 8, `backend/tests/decisionSnapshots/decision-paths.live.test.ts`, real route handlers against the real table definitions). **Release-candidate environment (the backend build and database that will ship): NOT DONE.** Run the scenarios in "Procedure B" below against it.
- [ ] **3. Expected snapshots.** Payout ranking at activation, leadership hand-over, join/create eligibility (route and admission) and succession each produce the expected snapshot with candidates, inputs, reason codes and versions (Procedure B table).
- [ ] **4. Failure visibility and recovery.** A snapshot failure must (a) refuse activation and approvals with 503 and change nothing, (b) never block a Trust write or unrelated money movement, (c) be recorded in `decision_snapshot_failures` and shown by `report_decision_snapshot_gaps`, (d) be recoverable with `reconcile_trust_snapshot_gap` (labelled late snapshot, no history rewritten). Local: DONE. Release candidate: NOT DONE (Procedure C).
- [ ] **5. Append-only, permissions, auditability, traceability.** Snapshots cannot be updated, deleted or truncated by any role; API roles hold no access; explanation access is audit-logged; a payout traces to its activation ranking (`ranking_decision_id` in the payout metadata). Hosted Chiuba-dev: protections DONE; payout trace: local only. Release candidate: NOT DONE (Procedure D).
- [ ] **6. Trust gap detector scheduled, monitored, operational.** Jobs `decision_snapshot_gap_check` (every 3 hours) and `decision_snapshot_gap_watchdog` (every 6 hours) exist in the scheduler and page the ops admins; they are inert until the switch is on. Verify in the release environment that both have recent `scheduler_runs` rows and the watchdog passes (Procedure E). Code: DONE; operation in a running release environment: NOT DONE.
- [ ] **7. Retention and explanation access resolved.** The legal/privacy review of retention (D-S2-06) is complete and recorded, and the explanation-access design (D-S2-07: `view_decisions`, super-admin only, audit-logged, members never see others' records) is confirmed, BEFORE any decision explanation is exposed. The explanation route exists but is OFF by its own switch `ENABLE_DECISION_EXPLANATIONS`; leave it off unless this item is ticked. Status: **OPEN (legal/privacy review pending)**.
- [ ] **8. Release configuration.** The release configuration deliberately sets `ENABLE_DECISION_SNAPSHOTS=true` (backend). The production boot gate enforces this: `NODE_ENV=production` refuses to start unless the switch is exactly `true` AND the attestation id `decision-snapshots-verified` is present in `PRODUCTION_READINESS_ATTESTED` (code: `backend/src/lib/productionReadinessGate.ts`, tested in `tests/reliability/boot-config.test.ts`).

### Bundling and launch rule
When the production release is prepared, in this order:
1. Verify requirements 1–7 above are ticked with evidence.
2. Confirm the **production** database has migration `20261101100000` (history row + the verification script all PASS).
3. Confirm the application build and the backend configuration agree: the backend release environment sets `ENABLE_DECISION_SNAPSHOTS=true` and `PRODUCTION_READINESS_ATTESTED` includes `decision-snapshots-verified`; the mobile build points at that backend. (The switch is read by the backend only; the mobile app never sees it, so the check is on the backend environment and the boot log.)
4. Enable `ENABLE_DECISION_SNAPSHOTS` through the approved release procedure and an explicit release approval (never earlier, never implicitly).
5. **Verify decision recording after activation** (Procedure F): perform one controlled decision and confirm its snapshot exists, then confirm the gap-check job ran.
6. **If any prerequisite fails, BLOCK the release.** Do not ship without Decision Snapshots, and do not ship with the switch silently off. The production boot gate refuses to start in either case.

### Procedures (run in the environment being verified; record the evidence beside each box)
- **A. Migration:** the commands in requirement 1.
- **B. Decision paths with the switch ON (controlled test environment, test groups only):** (i) create a group with a user whose Trust score is at least the create minimum, then with one below it: expect `group_create_eligibility` snapshots, one eligible, one ineligible (reason `TRUST_BELOW_CREATE_MINIMUM`); (ii) activate a forming group with the required members: expect one `payout_order_activation` snapshot whose candidates equal the members and whose ranks equal each member's stored payout position; (iii) hand over leadership: one `leader_transfer_eligibility` snapshot (eligible) and the leader changed; (iv) leader leaves: one `leader_succession_ranking` plus `leader_succession_eligibility` for each candidate considered, and the chosen successor leads; (v) admit a member: one `group_join_eligibility`; (vi) a first payout carries `ranking_decision_id` in its transaction metadata. Local reference run: `~/chiuba-tools/s1live/run_live_s1.sh tests/decisionSnapshots/decision-paths.live.test.ts`.
- **B2. Coverage of EVERY decision path (Stage 2 final remediation).** Procedure B covers the five routes that can be exercised today. The table below is the complete list of paths that record a snapshot; each must be exercised end to end in the release-candidate environment and its evidence recorded. **Static wiring tests (they only prove the code calls the recorder) are NOT end-to-end verification and never tick a row.** For a path behind a disabled feature switch, end-to-end verification is REQUIRED WHEN THAT SWITCH IS ENABLED (the switch must not be enabled for release until its row is verified); if the feature stays off in the release, the row is recorded as "not applicable: feature disabled" with the switch value as evidence.

| # | Path | Snapshot expected | Feature switch | Verified so far | Required at release |
|---|---|---|---|---|---|
| 1 | Automatic removal of a defaulting leader (missed-contribution job) | `leader_succession_ranking` + `leader_succession_eligibility` per candidate; with a snapshot failure the removal still proceeds and a `decision_snapshot_not_recorded` gap row exists until resolved | none (always on) | isolated tests only (failure path); success path via the shared succession recorder (local live) | exercise both the success path and the forced-failure path end to end |
| 2 | Voluntary succession (leader leaves) | as above, but a recording failure refuses the leave (503), nothing changed | none | local live (8 of 8) | release-candidate run |
| 3 | `POST /groups/join` | `group_join_eligibility` | `ENABLE_PUBLIC_GROUP_JOINING` (off) | not exercised end to end (route unreachable while off) | required when the switch is enabled |
| 4 | `POST /groups/join-request` | `group_join_eligibility` | `ENABLE_PUBLIC_GROUP_JOINING` (off) | not exercised end to end | required when the switch is enabled |
| 5 | Invitation-link redemption | `group_join_eligibility` | `ENABLE_GROUP_INVITATIONS` (off) | static wiring test only | required when the switch is enabled |
| 6 | Admission (shared library) | `group_join_eligibility` | none | local live | release-candidate run |
| 7 | Renewal | `leader_transfer_eligibility` / `group_join_eligibility` as wired in `groupRenewal.ts` | `ENABLE_GROUP_RENEWAL` (off) | static wiring test only | required when the switch is enabled |
| 8 | Migration, both checks (`resolveLeader`, `addMemberClaim`) | leadership / join eligibility | migration feature flag(s) as wired in `groupMigration.ts` | static wiring test only | required when the migration feature is enabled |
| 9 | Payout metadata traceability | `ranking_decision_id`, `ranking_decision_scope`, `ranking_decision_recorded_position`, `ranking_decision_slot_matches` in the payout transaction metadata | none | isolated tests only | trace one real first payout back to its activation snapshot in the release-candidate environment |
| 10 | Create group, activation payout order, leadership hand-over | as Procedure B | none | local live (8 of 8) | release-candidate run |
- **C. Failure behaviour:** in the test environment only, make snapshot writes fail (the test adds a failing CHECK constraint and removes it), then confirm activation and hand-over answer 503 with nothing changed, an unrelated Trust update still succeeds, a failure row exists, the gap report lists it, and after the constraint is removed the same requests succeed.
- **C2. Automatic leader removal when the snapshot cannot be recorded (the one fail-open actioned decision).** In the test environment make snapshot writes fail, then run the missed-contribution removal for a defaulting leader: the removal PROCEEDS (it is the existing removal rule), the succession rule is unchanged, one `decision_snapshot_not_recorded` row exists in `audit_logs` (written before the removal; it names the group, member, error, the order the rule used and the successor chosen), and `decision_snapshot_gap_check` fails and pages until the gap is resolved with `resolveSnapshotGap` (an appended, attributed, noted row; the original is never changed). Nothing retries the removal itself; do not rely on a retry.
- **D. Protections:** attempt UPDATE, DELETE and TRUNCATE on a snapshot (each refused); confirm `anon`/`authenticated` cannot read or call anything; confirm one explanation access (only if requirement 7 is met) writes an `admin_actions` row.
- **E. Detector:** in the release environment, confirm `decision_snapshot_gap_check` and `decision_snapshot_gap_watchdog` appear in the scheduler status with recent completed runs and no `SNAPSHOT_GAPS`/`CHECKER_FAILED` result.
- **F. After activation:** run one controlled decision (for example a leadership hand-over in a staff test group) and confirm exactly one new snapshot; confirm the next gap-check run is clean.

### Verified so far (do not read this as the gate being met)
| Item | State |
|---|---|
| Migration on Chiuba-dev, protections, Trust trigger behaviour (rolled-back tests) | Hosted-verified 2026-10-31 |
| Application decision paths with the switch on (8 of 8), including fail-closed and switch-off baseline | Verified on the LOCAL disposable environment only |
| Gap detector job code, scheduling, paging, no look-back window (unresolved gaps stay visible until explicitly resolved), skipped-when-off (status `skipped`, never completed or clean), three-state watchdog | Verified in isolated tests; not yet running in a live release environment |
| Automatic leader removal proceeds when the snapshot cannot be recorded; gap recorded durably and reported until resolved | Verified in isolated tests; not exercised end to end (Procedure C2) |
| Paths behind disabled feature switches (join, join-request, invitation, renewal, migration) | Wired; static wiring tests ONLY; end-to-end verification REQUIRED when the switch is enabled (Procedure B2) |
| Explanation route, permission, audit-first behaviour | Verified in isolated tests; OFF by default; not exposed |
| Retention (D-S2-06), explanation exposure (D-S2-07) | OPEN, legal/privacy review pending |
| Production database, release-candidate verification, switch value in the release configuration | NOT DONE; this gate |

## 1. Why we are moving to real-device testing

Until now CHiUBA has been exercised through Expo Go and through testing performed by Claude Code (typechecks, automated tests, live backend verification scripts). That is valuable but it has hard limits:

- Expo Go cannot reproduce the real native app: no custom native modules, no real Face ID / Android biometric prompt behaviour, no real permission dialogs as shipped.
- Claude Code cannot hold a phone. It cannot feel a laggy screen, misread tap targets, a keyboard covering a button, a confusing message, or a notification that arrives at the wrong moment.
- CHiUBA is a trust product. The experience on a real phone, on a real network, in a real person's hand is the product.

Development builds (EAS `development` profile + `expo-dev-client`) give us the real native app, with live JS reload against our code.

## 2. Guiding principle

> Claude Code can verify code and automated tests. The founder must personally validate the real user experience on physical devices before production launch.

Passing automated tests is necessary, not sufficient. Nothing is "launch-ready" until it has been used by a human on a real Android phone and a real iPhone.

## 3. Android — development APK

1. Build: `npx eas-cli build --profile development --platform android`
2. When the build finishes, open the build link/QR from the EAS output on the Android phone (or download the `.apk`).
3. Allow "install from this source" when Android asks, then install.
4. Open the installed **chiuba** app (the dev client).

Notes: the first build generates an Android keystore (EAS prompts). Biometric permissions (`USE_BIOMETRIC`, `USE_FINGERPRINT`) are included automatically.

## 4. iOS — development build (physical iPhone)

Prerequisites: Apple Developer Program membership, and the iPhone registered with EAS.

1. Run in your own terminal (it asks for Apple login and device registration): `npx eas-cli build --profile development --platform ios`
2. Register the iPhone when prompted (or beforehand with `eas device:create`).
3. When the build finishes, open the install link on the iPhone and install the profile/app.
4. On iOS 16+, enable **Developer Mode** (Settings → Privacy & Security → Developer Mode) and restart if prompted.
5. Open the installed **chiuba** app.

Notes: the Face ID prompt text comes from `NSFaceIDUsageDescription` in `app.json`.

## 5. Running CHiUBA through the dev client

1. On the computer: `npx expo start --dev-client`
2. Phone and computer on the same network (or use a tunnel if needed).
3. Open the installed CHiUBA dev build and connect to the dev server (scan the QR or pick the server from the list).
4. Backend must be running and reachable from the phone (use the computer's LAN address / tunnel, not `localhost`).

A new native build is only needed when native dependencies or native config change. JS/UI changes reload live.

## 6. Final testing checklist

Run every item on **both** Android and iPhone. Record device, OS version, and result. Note anything that felt confusing, slow, or untrustworthy — not just crashes.

**Onboarding**
- [ ] Splash → Get Started → sign-up flow completes with no dead ends
- [ ] Back navigation behaves correctly at every step
- [ ] Keyboard never hides inputs or primary buttons

**OTP**
- [ ] OTP is received and accepted
- [ ] Wrong / expired OTP shows a clear message
- [ ] Resend works and respects its cooldown

**KYC / identity**
- [ ] BVN/NIN submission flow completes
- [ ] Liveness check works with real camera and lighting
- [ ] Rejected / failed verification shows a clear recovery path

**PIN**
- [ ] Create PIN, confirm PIN, mismatch handling
- [ ] Change PIN
- [ ] Wrong-PIN attempts and lockout behave as designed

**Face ID / biometrics**
- [ ] Face ID (iPhone) permission prompt shows the correct text
- [ ] Face ID / fingerprint (Android) unlock works
- [ ] Biometric cancel / failure falls back to PIN cleanly
- [ ] Behaviour after biometric enrollment changes and after app background/foreground

**Wallet**
- [ ] Balance is correct and matches history
- [ ] Add Money (bank transfer) flow is clear
- [ ] Transaction history and statements load and are accurate

**Transfers**
- [ ] CHiUBA-to-CHiUBA transfer, with correct recipient resolution
- [ ] Other-bank transfer, fees shown before confirming
- [ ] Insufficient balance, wrong PIN, and failed-transfer states

**Group savings**
- [ ] Create, invite, join, leave a group
- [ ] Contribution (fee and amount clearly shown)
- [ ] Payout / rotation visibility and Emergency Fund display
- [ ] Group leader screens (follow-ups, reputation)

**Payments**
- [ ] Airtime, data, and bill payments
- [ ] Success, pending, and failure states are unambiguous
- [ ] Receipts / references are correct

**Notifications**
- [ ] Push notifications arrive when the app is closed, backgrounded, open
- [ ] Tapping a notification deep-links to the right screen
- [ ] Notification inbox and preferences work

**Errors / retries**
- [ ] Airplane mode / dropped connection mid-action → clear message, no duplicate money movement
- [ ] Double-tap on money buttons does not duplicate a transaction
- [ ] Retry after failure works; app recovers after being killed mid-flow

**Other critical flows**
- [ ] Login, logout, session expiry, re-login
- [ ] Profile, avatar, change email/phone
- [ ] Support tickets and Feedback Centre
- [ ] Small screens, large screens, dark-mode device setting, large system font
- [ ] Performance: cold start, screen transitions, scrolling feel

## 7. Support & push notifications — verification classification

The Customer Support P0/P1 work is built, but three different kinds of "done" apply. **Do not mix them up, and do not tick a REAL DEVICE or LAUNCH OPERATIONS item from code review, a simulator, or mock mode.**

| Class | Meaning | Who |
|---|---|---|
| **IMPLEMENTED + CODE VERIFIED** | Built and tested technically against the backend / dev database. | Claude (already done; listed below for reference) |
| **REAL DEVICE / HUMAN VERIFICATION** | Must be tested on physical Android and iPhone hardware, with real providers. | You, personally |
| **LAUNCH OPERATIONS VERIFICATION** | People/process/access checks: who owns what, mailbox and phone access, alert monitoring. | You / the team |

### 7.1 IMPLEMENTED + CODE VERIFIED (reference only — not a real-device result)
Backend and dev-database checks that passed (`backend/scripts/verify_support_p0.ts`, `verify_support_p1.ts`, `backend/tests/support/ticket-idempotency.test.ts`, and the existing `verify_layer17_support.ts`):
- Push-token registration route behaviour (validation, upsert, token moves between users, deactivation).
- Duplicate-ticket protection enforced by a database unique index, proven with two real backend processes (Server A / Server B) receiving simultaneous identical requests: exactly one ticket and one set of side effects.
- Ticket text encrypted at rest; agent customer-context block, its permission gate and audit row; assign validation; CORS allowlist.
- Support-delivery health alerts raised (once) for a *synthetic* undelivered notification.
- Tapped-push destination: the push payload carries `notificationId`, and `GET /notifications/:id/deep-link` resolves it to the exact ticket for its owner only.
- **Support P2** (`backend/tests/support/sla-batching.test.ts`, `backend/scripts/verify_support_p2.ts`): the SLA dashboard and breach job fetch first agent replies in batches (identical results to the old per-ticket lookups, and O(tickets/100) queries instead of one per ticket); the chargebacks list is paginated (boundaries, last/empty page, clamping, filter totals, response backward-compatible); a page past the end of any paginated support list returns an empty page instead of HTTP 500 (a bug found by the P2 tests); stable ordering across pages. - **Support gap fixes** (`backend/scripts/verify_support_gaps.ts`, `backend/tests/support/customer-app-logic.test.ts`): the customer upload path for adding an attachment to an *existing* ticket (upload-url → PUT → record) works end to end, enforces ownership (404/403 for other users, 401 unauthenticated), refuses unsupported types, and the storage bucket enforces the real 5,000,000-byte limit (the app now uses that number); My Tickets paging returns 20/20/5 then an empty page for 45 tickets in order with no repeats, filters page correctly, and the app's merge logic ends cleanly. The two screens that use these (`TicketDetailScreen`, `MyTicketsScreen`) **typecheck only**.
- The static FAQ screen and the ops-dashboard pager **typecheck only** — they have not been looked at on a device/browser, see 7.2.

**Not covered by any of the above:** the app-side tap handling (`src/lib/pushNavigation.ts`), real push delivery, real SMS/email, the support phone and mailbox. Those are below.

### 7.2 REAL DEVICE / HUMAN VERIFICATION

**Configuration prerequisites (needed before the real tests can run)**
- [ ] **Android Firebase/FCM:** *you* create the Firebase project and provide/configure the credentials — `google-services.json` referenced from `app.json` (`android.googleServicesFile`) and the FCM V1 service-account key uploaded to EAS (`eas credentials`). Without this an Android build cannot obtain a push token. *Not configured; not to be set up automatically.*
- [ ] **iOS APNs:** an APNs key managed through EAS (`eas credentials`) and a provisioning profile with push enabled for the iPhone.
- [ ] **Rebuild both development apps** after the native notification configuration is in place (`expo-notifications` is a new native dependency, so existing dev builds cannot be reused): `npx eas-cli build --profile development --platform android` / `--platform ios`.
- [ ] **Turn off the relevant mock modes** on the backend used for the test: `PUSH_MOCK_MODE=false` (always), plus `SMS_MOCK_MODE=false` and `EMAIL_MOCK_MODE=false` for those channels. Confirm in the backend log that real sends happen. Mock mode never reaches a device.
- [ ] Backend has `SUPPORT_CONTENT_ENCRYPTION_KEY` set, and `CORS_ALLOWED_ORIGINS` set to the ops-dashboard URL if it is served from a real origin.
- [ ] The tests below run against the **actual deployed development environment** (deployed backend + ops dashboard + dev database), not only a laptop on localhost.

**Push registration and delivery**
- [ ] **Android — registration:** sign in, unlock, reach Home; the notification-permission prompt appears; allow it. A row for this user appears in `device_tokens` (active, platform `android`).
- [ ] **iPhone — registration:** same; row with platform `ios`.
- [ ] **Android — delivery:** a support reply arrives as a real push with the app closed, in the background, and open.
- [ ] **iPhone — delivery:** same, all three states.
- [ ] Deny the permission prompt: the app works normally, nothing crashes.
- [ ] Log out: the token row for that user becomes inactive; later replies are **not** pushed to that phone.
- [ ] Sign in as a *different* user on the same phone: the token moves to the new user; the previous user stops receiving pushes there.
- [ ] Uninstall/reinstall and sign in: a fresh token registers; the stale one is deactivated after a failed send.

**Tapping a push opens the exact ticket (REAL DEVICE — Android AND iPhone, each)**
- [ ] Customer has a ticket; support replies. **App open** (foreground): tap the banner → opens that ticket's detail screen, with the reply visible.
- [ ] **App in the background:** tap the push → the app comes forward on that exact ticket (not Home).
- [ ] **App fully closed** (swiped away): tap the push → app launches, and after unlock lands on that exact ticket.
- [ ] **Locked-out / app-locked cold start:** with the app closed and PIN/Face ID required, tap the push → the PIN/Face ID screen appears first; after a successful unlock the app goes **directly to that ticket**, not Home. Wrong-PIN attempts do not lose the destination.
- [ ] Two tickets with two pushes: tapping each opens its own ticket, not the other.
- [ ] Back from the ticket returns to Home (not a blank screen).
- [ ] Tapping a push for a non-ticket notification opens the notification inbox and does not crash.
- [ ] Tapping the same push twice does not stack duplicate screens.

**Support loop, end to end**
- [ ] Customer creates a ticket in the app (with an attachment).
- [ ] The ticket appears in the ops dashboard with the **Customer** card (name, phone, email, KYC tier, recent transactions) correct for the **real customer account** — and only support agents (not read-only admins) see that card.
- [ ] Support assigns it and replies from the ops dashboard.
- [ ] The customer receives the notification on the phone (push and in-app inbox), opens it, reads the reply.
- [ ] The customer replies; support sees it. Support resolves; the customer is notified and sees "Resolved".
- [ ] **Duplicate-ticket protection on the real app:** double-tap Submit → one ticket. Submit with the network dropped, then retry → one ticket, and the customer is told clearly what happened. Submit the same ticket twice in quick succession against the deployed backend → one ticket.
- [ ] The support/security changes behave correctly through the deployed development environment: ticket text readable in the app and ops dashboard (encrypted at rest), unlisted browser origins blocked, assigning a ticket to a non-admin rejected.

**SMS and email**
- [ ] **Real SMS delivery** once Termii/SMS configuration is ready (Sender ID approved, `SMS_MOCK_MODE=false`): a support notification arrives as a real SMS on a real phone.
- [ ] **Real email sending and receiving using `chiuba369@gmail.com`:** send a test message *to* the address and confirm it arrives; send one *from* it and confirm it reaches a customer-like inbox (check spam). Only after this works add a `mailto:` row in the app (`SUPPORT_EMAIL` in `src/lib/supportContact.ts`). The email provider's real configuration (`EMAIL_MOCK_MODE=false`, Termii email IDs) is a separate step and must also be tested.

**Support phone**
- [ ] **Call 08062293037 from the CHiUBA support flow** — Help & Support → Call Us — on a physical Android and a physical iPhone; the number dialled is `+2348062293037`, shown as `0806 229 3037`, and it is answered. (This is currently the founder's own number; a dedicated support SIM will replace it before production launch, and the number is only to be changed on explicit instruction.)
- [ ] The same call works from the **logged-out** Login Help screen.
- [ ] A **logged-out / locked-out customer** (forgotten PIN, new phone, ended session) can reach support: by phone, and by email once verified.

**FAQ and ops-dashboard paging (Support P2) — REAL DEVICE / HUMAN**
- [ ] **Android and iPhone:** Help & Support → FAQs opens the FAQ screen; every section and question is readable (light and dark mode, large system font); tapping a question expands/collapses its answer; "Message Support" opens the ticket form; Back returns to Help & Support.
- [ ] **Read every FAQ answer yourself** (`src/content/faq.ts`) and confirm it matches how CHiUBA really behaves and how you want to sound. Claude wrote it from what the app already states and deliberately quoted no fees or limits — check nothing promises more than the product does.
- [ ] **Sign-in help text:** the FAQ says the sign-in screen has a help option and that support can be called while signed out — confirm on a real logged-out device.
- [ ] **Ops dashboard in a real browser** (deployed dev environment): with more tickets than one page (50) the Support Tickets page shows the pager, Next/Previous work, changing the status filter returns to page 1, and a ticket on page 2 can be opened. Same for Chargebacks (needs >50 cases, or temporarily lower `PAGE_SIZE`).
- [ ] The SLA tiles on the Support Tickets page still load, and breach alerts still arrive after the batching change.

**Attachments and My Tickets paging (Support gap fixes) — REAL DEVICE, Android AND iPhone, each**
- [ ] **Attach while creating a ticket:** pick a photo and a PDF from the real file picker; the ticket is created and the attachment shows on the ticket.
- [ ] **Attach later from Ticket Detail:** open an existing ticket, tap the paperclip next to the reply box, choose a photo → a spinner shows, then the new attachment appears under ATTACHMENTS. Repeat with a PDF. Tapping an attachment opens it.
- [ ] **Failed first upload, then add later:** create a ticket with the network dropped during the attachment upload; the ticket still exists and the message says you can add it later — then add it from Ticket Detail and confirm it works. (This is the exact promise Contact Support makes.)
- [ ] **File rules on the real picker:** a file over 5MB, and a non-PNG/JPG/PDF file (e.g. a Word file, a GIF), are refused with a clear message and nothing is uploaded. A file just under 5MB uploads successfully.
- [ ] Paperclip is **absent on a closed ticket**, and a failed upload (airplane mode) shows "Attachment not added" without crashing or leaving a half-added attachment.
- [ ] The support agent can open the customer's new attachment from the ops dashboard.
- [ ] **My Tickets beyond 20:** with a customer account that has more than 20 tickets, scroll to the bottom of My Tickets — a spinner appears and older tickets load, newest first, with no repeated or missing tickets, and it stops cleanly at the last one (no endless spinner).
- [ ] The same with a status filter (e.g. Open) and with a customer who has fewer than 20 tickets (no spinner, no extra requests).
- [ ] With the network off at the bottom of the list, "Couldn't load older tickets — tap to retry" appears, and tapping it works once the network is back.
- [ ] **Known behaviour to decide on:** returning from a ticket to My Tickets reloads the list from the first page, so a customer who had scrolled deep loses their place. It was already like this before the paging change; decide whether that is acceptable for launch.
- [ ] Server note to be aware of: the backend would still accept an attachment on a *closed* ticket if the API were called directly (the app hides the button). Decide whether that matters.

**Failure and retry behaviour**
- [ ] Customer with no push token or push disabled: the reply still appears in the in-app inbox; nothing crashes or duplicates.
- [ ] Stop the notification worker briefly, send a reply, restart: the notification is delivered once.
- [ ] Notification failure/retry: force a real push failure (e.g. revoke the token provider-side, or use an uninstalled device) and watch the retry ladder and next-channel escalation behave as designed, with no phantom channels.
- [ ] **Support-delivery alerts with an actual failure:** after the real failure above, an open alert (`support_notification_undelivered`, `support_notification_stuck_queued` or `support_event_unprocessed`) appears on the ops dashboard's **System Health** page (it lists the `system_events_aggregated` rows) within ~30–60 minutes, only once, and can be resolved. Also check that a failed event emit shows `support_event_emit_failed`.

### 7.3 LAUNCH OPERATIONS VERIFICATION (people and process, not software)
- [ ] **Who monitors support-health alerts** (the open `support_*` rows in System Events) during launch, how often, and who covers when they are away. The alerts exist; nobody is yet assigned to watch them.
- [ ] **What counts as an escalation**: define it (e.g. unanswered reply past SLA, any notification undelivered after 1 h, any alert marked high) and who is told, and how.
- [ ] **Who handles urgent customer issues** involving **money** (failed/duplicate debits, missing credits), **KYC**, **account access** (lockouts, new-device) and **chargebacks** — a named owner for each, with a backup, and expected response times.
- [ ] Support mailbox access: more than one trusted person can read and answer `chiuba369@gmail.com`, and it is checked on a schedule.
- [ ] Support phone access: whoever answers 08062293037 knows the support runbook; a plan exists for when it goes unanswered; the dedicated support SIM/number is obtained and swapped in **before production launch** (only on your explicit instruction).
- [ ] The FAQ content has been reviewed and approved by whoever owns support tone and accuracy, and there is a named person who updates `src/content/faq.ts` (a new app build is needed to change it) when policy changes.
- [ ] **Who watches the ticket queue.** No one is notified automatically when a customer opens a ticket or replies: the staff-facing support events (SC-03, SC-06, SC-07, SC-08) are internal-only and never delivered, and the only staff alert path (`alertOpsAdmins`) is wired to reconciliation, treasury and AI findings — not support. A named person must check the ops dashboard's Support Tickets page on a schedule (and who covers nights/weekends), or a product decision must be made to add a staff alert. Agreed response times (the app promises 2–24 hours) must be staffed.
- [ ] **Production deployment of the support changes** (none of this exists on production yet):
  - apply `supabase/migrations/20261006120000_support_ticket_idempotency.sql` (adds `support_tickets.idempotency_key` and its unique index — this is the multi-instance duplicate-ticket guarantee) to the production database, noting the project's known "untracked baseline" migration caveat, and confirm the index exists;
  - set `SUPPORT_CONTENT_ENCRYPTION_KEY` (production will not boot without it) — generate it, store it safely and back it up, because losing it makes every stored ticket unreadable;
  - set `CORS_ALLOWED_ORIGINS` to the deployed ops-dashboard URL;
  - set `PUSH_MOCK_MODE=false` (and the SMS/email modes when those providers are ready) so replies really reach customers.
- [ ] **Record the change in project docs:** the Layer 17 (Customer Support) and Notification Inbox entries in `CLAUDE.md` still describe the pre-P0 system; add the support P0–P2 and gap-fix work (push registration/deep link, DB-backed ticket idempotency, encrypted ticket text, agent customer context, delivery-health alerts, pagination/batching, FAQ, attachment-later) to the frozen-baseline record, and commit the work (everything is currently uncommitted).
- [ ] A written support runbook exists (hours, SLAs, tone, what agents may and may not do or promise).

## 7A. Notifications — full product verification (added by the Notifications audit)

Section 7 covers the support flow. This section covers **every notification journey the product actually has** and the push mechanics under them. Record each result as **PASS / FAIL / NOT TESTED / BLOCKED** in the Result column. Nothing here has been run on a device yet — every row starts **NOT TESTED**.

**What was code-verified (not a device result):** the in-app inbox, read/unread, preferences, push-token registration/deactivation routes, ownership of tapped-push resolution, malformed-id handling, retry/escalation/dead-letter, multi-device send fan-out, deep-link mapping (`backend/tests/notification/push-tap-and-delivery-hardening.test.ts` plus the existing notification suite). Mock mode never reaches a phone, so none of it proves delivery.

**Preconditions** (same as 7.2): Firebase/FCM credentials and `google-services.json` (Android), APNs key via EAS (iPhone), rebuilt dev clients, `PUSH_MOCK_MODE=false` (and the SMS/email modes for those rows). *Android push is BLOCKED until Firebase is configured; iPhone until APNs is.*

### 7A.1 Permission and registration (Android and iPhone, each)
| # | Check | Result |
|---|---|---|
| 1 | Fresh install, sign in, unlock, reach Home: the OS permission prompt appears once. Allow → a row for this user appears in `device_tokens` (active, correct platform). | NOT TESTED |
| 2 | Deny permission: app keeps working, no crash, no token row. Notifications still appear in the in-app inbox. Re-enable in OS settings, reopen the app → token registers. | NOT TESTED |
| 3 | Two accounts, one phone: log in as A, log out, log in as B. The token row moves to B and A's is inactive; A's later notifications are **not** pushed to this phone. | NOT TESTED |
| 4 | One account, two phones (or a phone and a tablet): **both** receive the same push. | NOT TESTED |
| 5 | Reinstall the app and sign in: a new/refreshed token is registered; the old token is no longer used (or fails harmlessly). | NOT TESTED |
| 6 | Log out while the phone is **offline**, then reconnect and use a different account: confirm what the first account can still see on the lock screen — fixed in code (R-4): the app releases the token with no session at its next start. Full procedure in 7A.7. | NOT TESTED |

### 7A.2 Delivery states (Android and iPhone, each; send one real notification, e.g. MM-04 "Transfer received" from a second account)
| # | State | Expected | Result |
|---|---|---|---|
| 7 | App open (foreground) | Banner shows; no crash; inbox count updates on refresh. Sound behaviour noted. | NOT TESTED |
| 8 | App in background | System notification with title "CHiUBA" and the message; Android shows a heads-up banner (channel importance HIGH) and plays a sound; iPhone plays a sound. | NOT TESTED |
| 9 | App swiped away (killed) | Notification still arrives. (Android Doze: also test after the phone has been idle ~30 min.) | NOT TESTED |
| 10 | Quiet hours (9pm–7am WAT) | A Normal/High notification is held until 7am; a Critical one (e.g. PIN changed) arrives immediately. | NOT TESTED |
| 11 | Notification text | Check what an amount/name looks like on the **lock screen**. Amounts are now removed from everything that leaves the app (R-1); the name/context stays. Full procedure in 7A.7. | NOT TESTED |
| 12 | Badge count (iPhone) | Currently **not set** by the app — note the behaviour; not a pass/fail. | NOT TESTED |

### 7A.3 Tap behaviour — destination must be exact (Android and iPhone, each; background, killed, and locked)
For each journey: trigger it, tap the push in each of the three launch states, and confirm where you land. After a locked/cold start the PIN/Face ID screen must appear **first**; after unlocking you go **directly** to the destination (not Home). Wrong-PIN attempts do not lose the destination.

| # | Journey (event) | Destination | Background | Killed | Locked cold start |
|---|---|---|---|---|---|
| 13 | Support reply / status change (SC-*) | Exact Ticket Detail | NOT TESTED | NOT TESTED | NOT TESTED |
| 14 | Group event — contribution, payout, member joined, due reminder (GS-*) | That group's dashboard | NOT TESTED | NOT TESTED | NOT TESTED |
| 15 | Emergency Fund event (GS-19…24, RL-05/06) | That group's Emergency Fund screen | NOT TESTED | NOT TESTED | NOT TESTED |
| 16 | Money event — deposit, transfer received/sent/failed, withdrawal, airtime/data/bill (MM-*) | Activity tab | NOT TESTED | NOT TESTED | NOT TESTED |
| 17 | Security event — new device, device removed, PIN changed, account restricted (SR-*) | Security screen | NOT TESTED | NOT TESTED | NOT TESTED |
| 18 | KYC/verification event (IG-*) | BVN / NIN screen | NOT TESTED | NOT TESTED | NOT TESTED |
| 19 | Any notification with no specific target (e.g. milestone, RL-04) | Notification inbox, no crash | NOT TESTED | NOT TESTED | NOT TESTED |
| 20 | Group event for a group that was since **dissolved/left** | Lands somewhere sensible, no crash, no endless spinner | NOT TESTED | NOT TESTED | NOT TESTED |

Also:
| # | Check | Result |
|---|---|---|
| 21 | Two different pushes, tapped one after the other: each opens its own destination. | NOT TESTED |
| 22 | Tap the same push twice: no duplicate screens stacked. | NOT TESTED |
| 23 | Kill the app after following a tap, reopen from the icon: you are **not** sent to the old destination again (the app clears the last-tap record). | NOT TESTED |
| 24 | Tap a push while the phone has no signal: after you unlock, the app retries a few times; if it still can't resolve it, you land on the app normally and the item is in the inbox. | NOT TESTED |
| 25 | **Wrong user:** account A receives a push; log out and log in as B on the same phone; tap A's push. B must **not** see A's destination (the server answers "not found"). | NOT TESTED |
| 26 | Tapping a push never bypasses login, PIN or Face ID, in any state, including after a session-ended sign-out. | NOT TESTED |

### 7A.4 Inbox, read state, preferences
| # | Check | Result |
|---|---|---|
| 27 | Notification arrives → inbox shows it unread; opening it (from the inbox or from the push tap) marks it read and the unread count drops. | NOT TESTED |
| 28 | "Mark all read" clears the count; the count survives an app restart. | NOT TESTED |
| 29 | Pagination: with 20+ notifications, scrolling loads more with no repeats. | NOT TESTED |
| 30 | Preferences: turn **Receipts** off → such a notification no longer pushes but still appears in the inbox; turn it on again. | NOT TESTED |
| 31 | **Security Alerts** switch is locked on and cannot be turned off (it appears disabled, labelled "Always on"). | NOT TESTED |
| 32 | **Promotions** are off by default and only arrive after the user turns them on (marketing consent). | NOT TESTED |

### 7A.5 Failure, retry and escalation (needs a real provider and a person watching)
| # | Check | Result |
|---|---|---|
| 33 | Uninstall the app on one phone, send a notification: the other registered phone still receives it; the dead token fails without affecting the send. | NOT TESTED |
| 34 | No token / permission denied, high-priority event: the notification escalates to SMS (needs `SMS_MOCK_MODE=false` and an approved Termii Sender ID — **BLOCKED** until then) and still appears in the inbox. | BLOCKED |
| 35 | Stop the backend scheduler for a few minutes, trigger a notification, restart it: it is delivered **once**, not duplicated. | NOT TESTED |
| 36 | Trigger the same event twice quickly (e.g. repeat a transfer request with the same idempotency key): only one notification. | NOT TESTED |
| 37 | A Critical notification that cannot be delivered on any channel ends up in `notification_dead_letter` and raises a high-severity system event visible on the ops dashboard. | NOT TESTED |

### 7A.6 Wrong-user and privacy spot checks
- [ ] Notification text contains no full account numbers, PINs, OTPs or card/BVN data (spot-check every notification type you receive).
- [ ] Nothing you tap on one account ever shows another account's data.

### 7A.7 Remaining-gap pass (R-1 … R-5) — what only a person with phones can verify

The backend behaviour for each item below is covered by automated tests against the dev database (`lock-screen-privacy`, `push-receipts-and-money-health`, `push-token-release`, `support/staff-attention`). Those tests mock the provider and never touch a phone, so every row here is **NOT TESTED** until you do it on hardware. Real push needs the 7A preconditions (FCM / APNs credentials, `PUSH_MOCK_MODE=false`).

**R-1 — lock-screen privacy (Android and iPhone, each; lock the phone, then send each notification)**
| # | Check | Result |
|---|---|---|
| 38 | Receive money from a second account (MM-04). The lock screen reads like "*Name* just sent you a transfer…" — the sender's name is visible, **no ₦ amount anywhere**. The authenticated inbox entry still shows the amount. | NOT TESTED |
| 39 | Repeat for: deposit (MM-01), withdrawal (MM-06), a group contribution (GS-05), a group payout (GS-11), a failed payment (MM-27). No amount on the lock screen for any. | NOT TESTED |
| 40 | Expand / long-press the notification and open the notification shade on Android; on iPhone check Notification Centre (and a paired Watch if you have one). No amount in any view. | NOT TESTED |
| 41 | iPhone: Settings → Notifications → CHiUBA → Show Previews. With "Never" the lock screen shows no text at all (OS behaviour) — note it; with "When Unlocked" the text stays hidden until Face ID. | NOT TESTED |
| 42 | SMS (once Termii is live): a money notification delivered by SMS also shows no amount on the lock screen. | BLOCKED |
| 43 | No notification shows the generic line "You have a new update on CHiUBA — open the app for the details." for an event that should have friendly wording. (That line is the safety net; seeing it means an event is missing its lock-screen copy — report which one.) | NOT TESTED |

**R-2 — delivery truth (needs a real Expo push and ~15–20 minutes of patience)**

What CHiUBA can now know: "accepted by Expo" → later **receipt ok** (Expo handed it to Apple/Google) or **receipt error** (e.g. the app was uninstalled → the token is switched off and the next channel is tried). What it cannot know: whether the phone showed it. **A receipt is not proof of display.**

| # | Check | Result |
|---|---|---|
| 44 | Send a real notification; ~15–20 min later the row in `notification_push_receipts` is `ok` and the delivery shows `delivered`. Separately confirm the phone received it **at the time you sent it** (the receipt is only the backend's view). | NOT TESTED |
| 45 | Phone in aeroplane mode when sent, then turned back on later: record whether the push still arrives (APNs/FCM hold it); the receipt is `ok` either way. | NOT TESTED |
| 46 | Notifications switched off for CHiUBA in OS settings: the receipt may still say `ok` — confirm nothing displays and the inbox still has the item. This is the boundary between provider truth and device truth. | NOT TESTED |
| 47 | Uninstall the app, send a notification, wait ~20 min: receipt `error` / `DeviceNotRegistered`, that token becomes inactive, and (High/Critical tier) an SMS follow-up is queued. | NOT TESTED |
| 48 | The `notification_push_receipts` scheduled job (every 5 min) is running in the real environment (check the scheduler runs table). | NOT TESTED |

**R-3 — failed money notifications reach ops**

| # | Check | Result |
|---|---|---|
| 49 | Make a High-tier money notification undeliverable for one test user (no device token, no phone). Within a few minutes an open `money_notification_undelivered` alert appears on the ops dashboard's **System Health** page, once. A momentary push failure that later succeeds raises nothing. | NOT TESTED |
| 50 | Cause 5+ such failures within an hour (e.g. real push credentials deliberately broken): one high-severity `money_notification_failure_spike` alert appears. Decide who is told and how fast — today it is the dashboard only (no page or SMS to a person). | NOT TESTED |
| 51 | Jobs `money_notification_health` (15 min) and `support_staff_attention` (10 min) are running in the real environment. | NOT TESTED |

**R-4 — offline logout and the old push token (two accounts, one phone; do it on Android AND iPhone)**

| # | Check | Result |
|---|---|---|
| 52 | Account A signed in with push working. Turn on aeroplane mode and **log out**. Turn connectivity back on and open the app *without signing in*. In `device_tokens`, A's token for this phone becomes inactive within a few seconds (the app releases it with its stored secret — no session needed). | NOT TESTED |
| 53 | Same as 52 but **do not reopen the app**; sign in as account B instead. B's registration takes the token over; a notification sent to A from another account does **not** appear on this phone, and B's do. | NOT TESTED |
| 54 | While offline-logged-out, and before reopening the app, trigger a notification for A. Record whether it appears on the lock screen — this is the residual window (between an offline logout and the next app start with internet). The text carries no amount (R-1). | NOT TESTED |
| 55 | "Switch account" on the Login screen (online): the token is released immediately; nothing for the previous account reaches the phone afterwards. | NOT TESTED |
| 56 | Force the session to end (revoke it server-side or let it expire) while the app is open: the app signs out and the previous account stops receiving pushes on this phone. | NOT TESTED |
| 57 | Reinstall the app and sign in again: it registers a fresh token; pushes arrive on the new install only. | NOT TESTED |
| 58 | One account, phone + tablet: log out of the phone only — the tablet keeps receiving. | NOT TESTED |
| 59 | Clear the app's storage, then sign in: registration works (no leftover state breaks it). | NOT TESTED |

**R-5 — staff awareness of new support work (ops dashboard in a real browser; a customer phone creates the tickets)**

| # | Check | Result |
|---|---|---|
| 60 | Customer creates a ticket from the phone. Within ~1 minute the ops dashboard shows a red count on **Tickets**, the browser tab title shows "(1) CHiUBA Ops", and the ticket list shows a **Waiting · new** tag and the yellow banner — from any dashboard page and in a background tab. | NOT TESTED |
| 61 | Staff replies: the count and tag disappear. The customer replies again from the phone: the ticket returns with **Waiting · customer replied**. | NOT TESTED |
| 62 | Leave a ticket unanswered 30+ minutes: an open `support_ticket_awaiting_staff` alert appears on System Health (once). With 10+ waiting tickets: one `support_queue_backlog` alert. | NOT TESTED |
| 63 | Decide the real-world owner: who watches the dashboard, in what hours, and what happens overnight. The software now shows the work; it cannot make someone look. (Staff push/email is recorded as R-041 in `docs/RECOMMENDATIONS.md`.) | NOT TESTED |

**Before any of the above can be run in a real environment**
- [ ] Apply `supabase/migrations/20261007120000_push_receipts_and_token_release.sql` (creates `notification_push_receipts` with RLS on; adds `device_tokens.release_secret_hash`) to that environment — it has been applied to the dev project only. Mind the project's "untracked baseline" migration caveat.
- [ ] Rebuild both dev clients (the app code for the token release changed).
- [ ] Deploy the backend with the new scheduler jobs.

## 7B. Airtime, Data, history, receipts and statements — what only a person with phones can verify

**What is already verified by automated tests (not a device result):** against the dev database and the real routes, with the **mock** provider, the purchase → transaction record → history → statement chain; phone-number rules (app and server agree); the contact-picker permission/number branches (with a faked contacts module); that a held, still-processing, failed or reversed purchase is never shown as a success; statement and download are scoped to the owner (another user gets 404); CSV/PDF carry status and reference. **Not verified by anything yet:** how any of it looks or behaves on a physical phone, the real Android/iOS contact picker and permission dialogs, a real provider delivering airtime or data, a real PDF opening and sharing from a phone.

**Cashback was removed** from Airtime and Data (it was a hardcoded display with no engine behind it). On device, confirm no screen anywhere still says "Cashback", "6%" or shows "+₦…" on amount/bundle cards.

**Before running:** rebuild both dev clients — `expo-contacts` is a new native module and `app.json` changed (contacts permission text; `WRITE_CONTACTS` blocked on Android). Expo Go cannot run this.

### 7B.1 Airtime (Android and iPhone, each)

| # | Check | Result |
|---|---|---|
| 64 | Open Airtime. Screen is clean: network selector, number field with a contacts button, amount cards (₦100 … ₦2,000), custom amount, Pay, Wallet Balance. **No cashback banner, no "+₦" on cards.** Spacing and type are consistent with the rest of the app on a small and a large phone. | NOT TESTED |
| 65 | The registered number is pre-filled. Wallet Balance matches the Home balance exactly; the eye icon hides/shows it and the choice matches Profile "Hide stats". While the balance loads it says "Loading…". | NOT TESTED |
| 66 | Type a number by hand in each spelling: `08031234567`, `0803 123 4567`, `+2348031234567`. Each is accepted and tidies to `08031234567` when you leave the field. A green tick appears for a complete number. | NOT TESTED |
| 67 | Enter an invalid number (`0803123`, `08812345678`) and tap an amount or Pay: a red message appears under the field and the payment sheet does **not** open. | NOT TESTED |
| 68 | Custom amount below ₦50 or above ₦50,000: a clear message, no payment sheet. | NOT TESTED |
| 69 | Switch network (MTN/Airtel/Glo/9mobile): the selection sticks and appears on the payment sheet. | NOT TESTED |
| 70 | Tap a recent number: it fills the field (and network). | NOT TESTED |

**Contacts — Android**

| # | Check | Result |
|---|---|---|
| 71 | First tap on the contacts button: the system permission dialog appears. Allow → the system contact picker opens → choose a contact with one number → it fills the field in `080…` form. | NOT TESTED |
| 72 | Choose a contact with **several numbers**: a "Which number should we top up?" sheet lists them; picking one fills the field. Cancel leaves the field unchanged. | NOT TESTED |
| 73 | Choose a contact with **no mobile number** (landline only / empty): a calm message appears; the field is unchanged; typing still works. | NOT TESTED |
| 74 | Back out of the picker: nothing changes, no error. | NOT TESTED |
| 75 | Deny the permission once: message "Contacts access was declined. You can still type the number." Tap again: the dialog appears again. | NOT TESTED |
| 76 | Deny with "Don't ask again" (or deny twice): the message offers **Open Settings**; it opens CHiUBA's settings page. Turn Contacts on there, come back, tap the button: it now works with no restart. | NOT TESTED |
| 77 | Turn Contacts permission **off** in Android Settings after having allowed it, return to the app, tap the button: handled as denied (no crash, no blank screen). | NOT TESTED |
| 78 | A contact number saved as `+234 803 …` or `0803-…` or with spaces is normalised correctly. | NOT TESTED |
| 79 | Confirm in Settings → Apps → CHiUBA → Permissions that CHiUBA asks for **Contacts (read) only** — no write-contacts permission. | NOT TESTED |

**Contacts — iPhone**

| # | Check | Result |
|---|---|---|
| 80 | Tap the contacts button: the system contact picker opens directly (iOS needs no permission for the system picker). Choose a contact: the number fills the field. | NOT TESTED |
| 81 | Multi-number contact, no-number contact, and back-out behave as in 72–74. | NOT TESTED |
| 82 | Settings → CHiUBA: confirm there is no unexpected contacts permission requirement and that the app never lists your whole address book. | NOT TESTED |

**Payment, result, retry**

| # | Check | Result |
|---|---|---|
| 83 | Tap an amount with a valid number: the payment sheet shows amount, product ("MTN Airtime"), recipient, **no cashback section**, and Payment Method = Available Balance with the real balance. | NOT TESTED |
| 84 | Amount greater than the balance: sheet shows "Insufficient Balance", Pay is disabled, with a top-up hint. | NOT TESTED |
| 85 | Pay with a valid amount (mock provider): spinner, then the success screen. It shows Service, Mobile Number, Amount, New Balance — and no cashback line. Balance on Home is lower by exactly the amount. | NOT TESTED |
| 86 | **Failure inside the sheet:** with the backend stopped, tap Pay. The sheet stays open and shows a clear red message *inside the sheet* ("Couldn't reach Chiuba…") and the button reads "Try Again · Pay ₦…". Start the backend, tap it: exactly **one** purchase is created (check History). | NOT TESTED |
| 87 | Provider failure (backend with the mock provider forced to fail, or a real failure later): message says funds were reversed; balance unchanged; History shows the debit **and** the credit both as **Reversed**; Try Again creates a fresh purchase. | NOT TESTED |
| 88 | A purchase held for security review (needs a rule that triggers it): the sheet closes and a yellow banner says it is held and no money left the wallet. The success screen does **not** appear. | NOT TESTED |
| 89 | Double-tap Pay quickly: only one purchase and one debit. | NOT TESTED |
| 90 | Kill the app right after tapping Pay, reopen: History shows the true state (success, pending or reversed) — never a missing or duplicate purchase. | NOT TESTED |

**History and receipt (Airtime)**

| # | Check | Result |
|---|---|---|
| 91 | After the purchase, History (Activity → Airtime & Data, and Home Recent) shows it with the right title, amount, status and time. | NOT TESTED |
| 92 | Tap it: Transaction Details shows Successful status, amount, Recipient = the phone number, Narration with network, Reference ID, Date & Time, Fees "None", Channel. Values match the success screen and the backend record. | NOT TESTED |
| 93 | From the success screen tap **View Receipt**: it shows Service, Mobile Number, Amount, Payment method, New balance, reference and time. Share and Download work (PDF opens in a viewer). | NOT TESTED |
| 94 | A **pending** and a **failed** purchase (create via backend) read as "Pending" / "Failed" with a clear description like "Airtime ₦250 → 0803… (MTN)", never "Successful" and never just "Transaction". | NOT TESTED |
| 95 | Back navigation from Details/Receipt returns to where you came from; the app never gets stuck. | NOT TESTED |

### 7B.2 Data (Android and iPhone, each)

| # | Check | Result |
|---|---|---|
| 96 | Open Data. The network/number card, contacts button and Wallet Balance row look and behave **identically** to Airtime (same card, same balance format, same hide/show). **No cashback banner, no "+₦" on bundles.** | NOT TESTED |
| 97 | Contacts (every case in 71–82) works the same on the Data screen. | NOT TESTED |
| 98 | Tap a bundle with an empty or invalid number: red message under the field, sheet does not open. With a valid number: sheet opens showing "MTN Data (1GB)", recipient, amount. | NOT TESTED |
| 99 | Pay (mock provider): success screen shows Service "MTN Data (1GB)", number, amount, new balance. | NOT TESTED |
| 100 | Failure, retry, reversed, held-for-review and double-tap: same behaviour as 84–90. | NOT TESTED |
| 101 | History and Details for the data purchase: Narration shows the plan ("Data 1GB (1 Day) → 0803… (MTN)"), Recipient = number, correct status and reference. | NOT TESTED |
| 102 | **Blocked — provider:** bundle list and prices are a fixed list in the app (the real provider catalog is not connected, VFD bills are on hold). On a real provider, confirm each bundle price matches what the provider charges. | BLOCKED |

### 7B.3 Statement of Account (Android and iPhone, each; needs the backend scheduler running)

| # | Check | Result |
|---|---|---|
| 103 | Open Download Statement; choose a date range and format (PDF, then CSV); request it. A "preparing" state appears; no spinner that never ends. | NOT TESTED |
| 104 | The status poll reaches "ready" within about a minute (the scheduler runs the job). A failure shows a clear message and a way to retry. | NOT TESTED |
| 105 | Download and **open** the PDF in a phone viewer: header shows the right name and account number and the period; the Airtime/Data purchase appears with description, amount and balance; a failed/pending/reversed one is labelled with its status; every row shows its reference; long descriptions do not overlap. | NOT TESTED |
| 106 | Open the CSV (spreadsheet app): columns Date, Description, Category, Status, Reference, Debit, Credit, Fee, Balance After; amounts and statuses match History. | NOT TESTED |
| 107 | **Share** the file through the system share sheet (WhatsApp/Email/Files) and open it from there. Filename reads `Chiuba-Statement-<start>-to-<end>`. | NOT TESTED |
| 108 | Totals: Money In / Money Out in the PDF match the sum of the rows; the closing balance (if included) matches the app. | NOT TESTED |
| 109 | An empty range gives a valid statement saying there are no transactions (does not crash or hang). | NOT TESTED |
| 110 | A large range (a month with many transactions): generation finishes, the PDF has multiple readable pages. | NOT TESTED |
| 111 | Request twice quickly: only one is generated (the second says it is already in progress). Wait 48 hours (or set the expiry): the old link says it has expired and offers a new request. | NOT TESTED |
| 112 | **Wrong-user protection (two phones, two accounts):** note the request id of account A's statement. As account B, try to open that statement (by replaying the link/id against the API). B must get "not found" and never a file. B's own statement never contains A's transactions. | NOT TESTED |
| 113 | Download with airplane mode on, and with a dropped connection mid-download: a clear error and a working retry, not a corrupted or empty file. | NOT TESTED |

**Limits worth knowing before you test:** a scheduled-airtime purchase uses the same record path but has not been separately exercised in this pass.

## 7C. Group invitation link — journey verification (DEFERRED: pending a signed build and devices)

**Status: every row in this section is NOT TESTED — PENDING SIGNED BUILD / DEVICE.** Physical-device testing of the invitation journey is deliberately deferred because the feature switches are off and neither the signed production build nor the store listings exist. The automated tests behind the journey (`invite-app-journey`, `invite-home-card`, `invite-link-routing`, `invite-link-config`, `invitation-link-one-open`, `admission-limits`, `activation-routes`) replace the phone libraries or run in-process; they show the logic is right, **not** that an operating system opens the app, that a store listing exists, or that Google Play returns an install referrer. **A row may be marked passed only by a person who did it on a real phone and holds the evidence listed for it.** Do not mark anything passed from a test run.

**The link:** `https://chiuba.com/invite/<token>`. One reusable link per group, valid 24 hours, replaced whenever the leader generates a new one. Opening it never admits anyone; each person accepts for themselves on the Home card. **No website invitation page is ever shown.**

**Agreed iPhone behaviour (this version):** no third-party deferred-link provider and no landing page. If Chiuba is not installed the person goes straight to the App Store; after installing and creating an account they **tap the original link again**. Chiuba then authenticates them and re-checks the invitation with the server before showing it. Automatic recovery after an iPhone install is **not supported** in this version (see row 120).

### Prerequisites for the whole section (none is in place today; track them here)
- [ ] **Production or Developer Edition identifiers in the association files.** Testers use the Developer Edition (`app.chiuba.dev`, iOS and Android) because no production app exists; the production bundle identifier and package name have not been chosen.
- [ ] **A new signed native build** declaring `chiuba.com` (config is in `app.json`; a native build is required, an over-the-air update is not enough). iPhone: Associated Domains capability on the Apple developer account, signed with a profile that includes it. Android: signed with the key whose SHA-256 fingerprint is published.
- [ ] **`chiuba.com` routing live (Netlify):** `_redirects` rendered with `node scripts/render-hosting-rules.js --host netlify --backend <backend address> --out website/public` and the site redeployed. The backend must be publicly reachable over HTTPS.
- [ ] **Backend environment set:** `APPLE_TEAM_ID`, `IOS_BUNDLE_IDS`, `ANDROID_PACKAGE_NAMES`, `ANDROID_SHA256_FINGERPRINTS`, `IOS_APP_STORE_URL`, `ANDROID_PLAY_STORE_URL`.
- [ ] **`node scripts/verify-invite-routing.js https://chiuba.com` reports every check PASS** (attach its output to row 114). Today it reports 12 of 12 FAIL.
- [ ] **App Store and Google Play listings exist** (an internal-testing track is enough for Android; TestFlight is enough for iPhone only if the App Store address in the redirect is a TestFlight/App Store address that opens the install).
- [ ] **A test backend with `ENABLE_GROUP_INVITATIONS=true` for the test only.** The switch is `false` in the repository and must stay false until you decide to launch. The invitation migrations are applied to Chiuba-dev (`group_invitation_links`, `admit_member_atomic`, `20261030120000_group_invitation_one_open_link`).
- [ ] **Test accounts:** one leader with a forming group; several recipients (some with Chiuba, some without); one recipient already at the membership limit; one test group with exactly one free place.

### 7C.0 Routing and association files (any computer; needs the prerequisites above)
| # | Steps | Expected result | Evidence to mark passed | Actual result |
|---|---|---|---|---|
| 114 | Run `node scripts/verify-invite-routing.js https://chiuba.com`. | All 12 checks PASS: both association files served directly as JSON with the right shape; iPhone → App Store address; Android → Google Play with `referrer=chiuba_invite=<token>`; desktop → website home; every redirect is bare (302, no body). | The full command output, saved with the date and the build under test. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |
| 115 | On an iPhone and an Android phone, open `https://chiuba.com/invite/<a made-up token>` in the browser with the app NOT installed. | The phone goes straight to the store listing. No website page appears at any moment. | Screen recording from the tap to the store listing. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |

### 7C.1 iPhone
**Platform and prerequisites:** a physical iPhone (note model and iOS version); the signed build installed for installed-app rows, removed for the others; the whole prerequisites list above.
| # | Steps | Expected result | Evidence to mark passed | Actual result |
|---|---|---|---|---|
| 116 | **Installed-app Universal Link.** With Chiuba installed and signed in, the leader sends the group link by Messages and by WhatsApp; tap it on the iPhone (also once from Notes). | **Chiuba opens directly** with no browser page and no website invitation page. (Typing the link into Safari's address bar is a platform exception and may go to the store; note it, it is not a failure.) | Screen recording of the tap through to Chiuba opening; the iOS version. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |
| 117 | **App not installed → App Store.** Remove Chiuba. Tap the link from Messages. | The phone goes **straight to the Chiuba App Store listing**. No intermediate page. | Screen recording; screenshot of the listing reached. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |
| 118 | **Reopen the original link after installation and account creation.** Install from the listing, open the app, create an account, finish sign-up and unlock. Then tap the SAME original link again from the chat. | Chiuba opens; the invitation appears in the Home card (row 128 for placement); the leader did **not** have to send another link. | Screen recording from install to the card; the leader confirming no second link was sent. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |
| 119 | **Authentication before the invitation.** Tap the link while the app is installed but **signed out / locked**. Sign in with the PIN or Face ID. | Nothing about the invitation is shown before authentication. After unlock the invitation appears on Home. A locked app stays locked until unlocked. | Screen recording showing the lock screen first, then Home with the card. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |
| 120 | **Expected limitation (record, do not fix):** after installing from the App Store and creating an account but **without** tapping the link again, open Home. | No invitation appears by itself. This is the agreed behaviour; automatic iPhone recovery is not supported in this version. | Screenshot of Home with no invitation; a note of exactly what the person saw. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |
| 121 | **Accept and Decline from the Home card.** With two pending invitations: Accept one, Decline the other. | Accept: you become a member, the card disappears, the group appears in your groups, the leader's member count rises by one. Decline: the card disappears and you are not a member. | Recording of both actions; the groups screen; the leader's count before and after. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |

### 7C.2 Android
**Platform and prerequisites:** a physical Android phone (note make and Android version) with Google Play; the signed build; the whole prerequisites list above, including a published `assetlinks.json` whose fingerprint matches the signing key of the build under test.
| # | Steps | Expected result | Evidence to mark passed | Actual result |
|---|---|---|---|---|
| 122 | **Installed-app App Link.** With Chiuba installed, signed in, tap the group link from Messages and from WhatsApp. Then check `adb shell pm get-app-links <package>`. | **Chiuba opens directly**, no browser page, no chooser dialog. The package shows the domain as `verified`. | Screen recording; the `pm get-app-links` output. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |
| 123 | **App not installed → Play Store.** Remove Chiuba. Tap the link. | The phone goes **straight to the Chiuba Google Play listing** with no website page. | Screen recording; screenshot of the listing. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |
| 124 | **Install Referrer recovery.** From that listing install, open the app, create an account, finish sign-up. Do **not** tap the link again. | The invitation appears on the Home card by itself, naming the right group, and the leader sent no second link. | Screen recording from the listing through install and sign-up to the card. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |
| 125 | **Referrer is used once.** After row 124, sign out, uninstall and reinstall **from a normal Play search** (not the link), create an account. | No old invitation is re-applied. | Screen recording of the second install ending on an empty Home. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |
| 126 | **Expired, revoked and replaced.** (a) Use a link older than 24 hours. (b) The leader stops the link, then someone opens it. (c) The leader replaces the link; a person who opened the OLD link tries to accept. | (a) says the link has expired; (b) says it is no longer valid; (c) the old invitation shows as closed with a reason and a Dismiss button, and opening the **new** link makes it acceptable. No case admits anyone. | One short recording per case; the leader's screen for each. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |
| 127 | **Accept and Decline from the Home card** (same as row 121). | Same result as row 121. | Same evidence. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |

### 7C.3 Both platforms (run each on iPhone and on Android)
| # | Steps | Expected result | Evidence to mark passed | Actual result |
|---|---|---|---|---|
| 128 | **Placement.** Sign in with a pending invitation. | The invitation card is **directly below the wallet/balance card** on Home, above Quick Actions. No modal appears and you are not moved to another screen. | Screenshot of Home showing balance card then invitation card. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |
| 129 | **Multiple pending invitations.** Have two or three groups invite the same account. | One card per group, each with the right group and leader; accepting one leaves the others. | Screenshot of Home with the cards; the group names. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |
| 130 | **Details expand and collapse.** Tap "View details", then "Hide details". | Details (cycles and start date, payout order, places left) appear and disappear; the group, leader and contribution always show. Terms match the group as the leader set it. | Recording of expand and collapse beside the group's settings screen. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |
| 131 | **Refresh after returning to the app.** With Home showing one card, have the leader (or an admin) cause a change (a second group invites you, or the leader stops the link), then return to the app from the background. | The card list updates by itself without a manual reload. Killing and reopening the app also shows the correct list. | Recording of the change then the return. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |
| 132 | **No duplicate cards.** Tap the link several times quickly; open it on two phones with the same account; return to Home repeatedly. | Exactly one card per invitation; one membership row on acceptance. | Screenshots; the leader's pending list showing one entry for the account. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |
| 133 | **No intermediate website page.** At every step of rows 116–127. | No Chiuba invitation web page is ever displayed. The only things shown are the app, the store listing, or (desktop/unknown device) the normal website home. | The recordings of rows 116–127 reviewed for this. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |
| 134 | **No token leakage.** Cause every refusal in row 126; open the app's error messages and share sheets; read the backend's request log for those requests; look in the phone's visible logs (Android logcat during the test). | No error message, alert, share text, screenshot or log line shows the invitation token or its hash. Backend log lines for invite paths read `/invite/[REDACTED]`. | The backend log excerpt; the logcat excerpt; screenshots of the messages. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |

### 7C.4 Leader, limits and capacity (Android and iPhone, each)
| # | Steps | Expected result | Evidence to mark passed | Actual result |
|---|---|---|---|---|
| 135 | **Generate, copy, share, replace, stop** (Group Settings > Invite Members). | One link; expiry (24 hours) and places used shown. Copy and Share carry the real link. Replacing asks for confirmation and the old link stops at once. Stopping ends it for everyone, including people who already opened it. | Recordings; the old link failing from a second phone. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |
| 136 | **Same leader, second phone.** Open Settings on another phone as the same leader. | The link shows as active with its expiry, but only the phone that generated it can copy or share; the other offers to generate a new one. | Screenshots of both phones. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |
| 137 | **Loss of leadership.** Hand leadership to another member. | The old leader's link stops working immediately and the old leader can no longer generate one. | Recording; the old link failing. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |
| 138 | **Several recipients, one link.** Three phones open the same link and each accepts. | All three join independently; nobody is admitted by merely opening it; the member count is exact. | Recordings; the leader's member list. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |
| 139 | **Full group.** One place left; two phones accept at the same moment. | Exactly one joins; the other is told the group is full and stays pending; the group never exceeds its size. | Recording of both phones; the member count. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |
| 140 | **Membership limit.** An account already in the maximum number of groups opens the link and tries to accept. | Refused with a clear reason; the invitation stays pending; nothing is changed. | Recording; the account's groups unchanged. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |
| 141 | **Preview privacy.** Read everything the invitation shows. | Only the group's terms, the leader's name and picture, and places left: no phone numbers, member list, balances or account details. | Screenshots of every invitation view. | NOT TESTED — PENDING SIGNED BUILD / DEVICE |

## 7D. Two-PIN security: native build and device verification (DEFERRED: needs a native development build and phones)

**Status: every row in this section is NOT TESTED / DEFERRED. These checks are deferred BY FOUNDER DECISION (2026-11-09: no Android or iOS build, no EAS build, no physical-device testing in the Two-PIN phase); they have neither passed nor failed. Nothing here has been compiled into a native build or run on a physical iPhone or Android phone.** Deferred together: Android and iOS native compilation; physical Android and iPhone verification; biometric enrolment, signing, invalidation and fallback; first-time Transaction PIN creation and payment resumption; Transaction PIN change and reset; the Login PIN upgrade screen; the scheduled-airtime screen and its execution; real-phone notification delivery; anything else that needs a device or a native binary. The backend, database and integration evidence lives in `docs/launch/TWO_PIN_TRANSACTION_AUTH_LEDGER.md` (real PostgreSQL tests, Chiuba-dev catalog verification); that ledger deliberately does **not** claim any device result. This section holds everything only a person with phones can verify. Mark a row passed only with the evidence it lists; record the exact device, OS version and build number beside each result.

**What the customer experiences (final founder decisions):** a 6-digit Login PIN (existing 4-digit PINs keep working and are offered a skippable upgrade); a separate 4-digit Transaction PIN created ONCE at the first eligible payment with **no extra Login PIN prompt**; every transfer, withdrawal, airtime, data and bill payment and every new scheduled airtime asks for the Transaction PIN, or Face ID / fingerprint once that is switched on (PIN is always the fallback); changing the Transaction PIN and resetting a forgotten one DO ask for the Login PIN; automated group contributions, Emergency Fund repayments, deposits and scheduled-airtime runs never prompt.

### Prerequisites for the whole section (track them here)
- [ ] **Native module compiles on Expo SDK 58.** The project is on SDK 58 on purpose (commit `efde0d6`; the branch name `expo-sdk-57-upgrade` is historical). `expo-secure-enclave` 0.2.0 (exact pin) has never been compiled here: this computer has no JDK, Android SDK or Xcode, and an EAS cloud build uploads the source and uses the founder's Expo account, so it was **not started** without approval. Source review against the installed `expo-modules-core` 58.0.30 found the APIs it uses (`CodedException(code, message, cause)`, `Coroutine`, `appContext.currentActivity`, Swift `Exception` overrides) present.
- [ ] **Android development build** (approve first; it uploads the source): `npx eas-cli login`, then `npx eas-cli build --profile development-device --platform android` (the profile sets `APP_VARIANT=development` so the package is `app.chiuba.dev`; the plain `development` profile has no package name and cannot build). Record the build id, result and any compile error.
- [ ] **iOS development build** (needs an Apple Developer account and the iPhone registered): `npx eas-cli device:create`, then `npx eas-cli build --profile development-device --platform ios`; enable Developer Mode on iOS 16+. Record the build id and any compile error. The Simulator has no Secure Enclave: `isAvailable()` is false there, so the biometric offer is correctly hidden; test on a real iPhone.
- [ ] **Backend for the test:** a backend pointed at a test database that has migrations `20261109100000` … `20261109140000` (applied to Chiuba-dev; `OTP_MOCK_MODE` and `VFD_MOCK_MODE` stay `true`; no real money). `TRANSACTION_AUTH_ENFORCED` must be **unset**.
- [ ] **Devices:** one iPhone with Face ID (and ideally one with Touch ID), one Android phone with a fingerprint sensor and one with face unlock only if available. Record model, OS version, build version.
- [ ] **Test accounts:** a customer with a 4-digit Login PIN (legacy) and one with a 6-digit Login PIN; a second account to receive transfers.

### 7D.1 Login PIN and Transaction PIN (iPhone and Android, each)
| # | Steps | Expected result | Evidence to mark passed | Actual result |
|---|---|---|---|---|
| 142 | Sign in as the **legacy 4-digit** customer. | Signs in with the 4 digits; the "Make your login PIN stronger" screen appears; **Remind me later** goes straight to the home screen. | Recording. | NOT TESTED |
| 143 | Run the upgrade: current PIN, new 6-digit PIN twice. Try a weak one (123456, 111111). | Weak PINs are refused with a clear message; the real one is saved; the old 4 digits stop working; the new 6 digits sign in. | Recording; sign-in with old and new PIN. | NOT TESTED |
| 144 | As a 6-digit customer with **no Transaction PIN**, start a transfer to the second account and press Send. | The payment pauses. A screen explains a separate Transaction PIN is needed. **No Login PIN is asked.** | Recording of the whole flow. | NOT TESTED |
| 145 | Enter a weak Transaction PIN (1111, 1234), the Login PIN's first four, last four and **middle four** digits, then two different PINs for "enter it again". | Each is refused with a clear message (weak / must differ from your Login PIN / the two don't match); nothing is created. | Recording; the account has no Transaction PIN yet. | NOT TESTED |
| 146 | Create a good Transaction PIN (twice). | If the phone supports it, the Face ID / fingerprint offer appears. After it (accepted or not) the **original transfer** continues to the normal approval, is sent once, and the balances and history show **one** transfer. | Recording; history shows exactly one transfer; the account's Transaction PIN exists. | NOT TESTED |
| 147 | Repeat 144–146 starting from **airtime** (a fresh account), then data, an electricity bill and a bank (external) transfer. | Same behaviour on every route: setup once, original payment resumes once. | One recording per route. | NOT TESTED |
| 148 | Kill the app in the middle of setup (after the first PIN entry), reopen, and try the payment again. | No Transaction PIN exists yet; setup starts again; no payment was sent. | Recording; no transaction in history. | NOT TESTED |
| 149 | Make a payment as a customer who already has a Transaction PIN. | No setup screen; the approval screen asks for the Transaction PIN (or biometric). | Recording. | NOT TESTED |
| 150 | Enter the wrong Transaction PIN five times. | The fifth locks it with a clear message and wait time; the **correct** PIN is refused during the lock; the Login PIN still works; a "Transaction PIN locked" notification arrives. | Recording; notification screenshot. | NOT TESTED |

### 7D.2 Face ID / fingerprint approval (iPhone and Android, each)
| # | Steps | Expected result | Evidence to mark passed | Actual result |
|---|---|---|---|---|
| 151 | Accept the biometric offer at first setup (or switch it on in **Security**). | The OS biometric prompt appears for setup; on success the preference shows as on. | Recording. | NOT TESTED |
| 152 | Make a payment. | The Chiuba approval sheet shows the amount and recipient **and** the OS Face ID / fingerprint prompt works over it (no frozen or hidden sheet, no double prompt). On success the payment is sent once. | Recording of the whole payment; history shows one payment. | NOT TESTED |
| 153 | Cancel the biometric prompt. | Falls back to the 4-digit Transaction PIN; nothing is sent until it is entered; Cancel on the PIN screen sends nothing. | Recording. | NOT TESTED |
| 154 | Fail the biometric on purpose (wrong finger / covered face) until the OS gives up. | Falls back to the Transaction PIN; the payment can still be completed with the PIN. | Recording. | NOT TESTED |
| 155 | Change the payment amount or recipient on the review screen after the sheet closed, then confirm again. | A **new** approval is required (the old one cannot cover changed details). | Recording. | NOT TESTED |
| 156 | **Add a new fingerprint (or re-enrol Face ID)** in the phone's settings, then pay. | The old key no longer works (iOS and Android invalidate it): the app falls back to the Transaction PIN; the biometric option can be set up again afterwards. | Recording and the settings change. | NOT TESTED |
| 157 | Turn the preference **off** in Security, then pay. | Only the Transaction PIN is asked. | Recording. | NOT TESTED |
| 158 | Remove all fingerprints/Face ID from the phone (leave a device passcode), then pay. | Transaction PIN only. The **phone passcode is never accepted** instead of the Transaction PIN. | Recording. | NOT TESTED |
| 159 | Install on a **second phone** and sign in as the same customer (replacement device). | The first phone's biometric approval stops working (PIN only there); the second phone can set biometrics up again. | Recording of both phones. | NOT TESTED |
| 160 | Tap Send twice quickly / lose connection right after approving. | One payment only; no duplicate; the result is reported honestly. | Recording; history. | NOT TESTED |
| 161 | Use Expo Go (not the dev build) on a phone. | No biometric option is shown; payments use the Transaction PIN. | Screenshot. | NOT TESTED |

### 7D.3 Change, reset, settings (iPhone and Android, each)
| # | Steps | Expected result | Evidence to mark passed | Actual result |
|---|---|---|---|---|
| 162 | **Security → Change Transaction PIN**: enter the current PIN, a new PIN twice, then the **Login PIN**. | The Login PIN IS asked here. Wrong current PIN / wrong Login PIN / weak / contained-in-Login-PIN are refused clearly. On success the new PIN works, the old one does not, a "changed" notification arrives, and any open approval is void. | Recording; notification. | NOT TESTED |
| 163 | **Security → Forgot Transaction PIN** on the customer's own (older) phone, after a fresh phone code. | Asks for the Login PIN and a new PIN twice; success replaces the PIN; biometrics must be set up again; a "reset" notification arrives. | Recording; notification. | NOT TESTED |
| 164 | Do 163 on a phone that was set up with this same phone code (new phone). | Not granted on the spot: "we're checking it's you" (recovery review); the old PIN keeps working; after a reviewer approves, one reset works, once. | Recording; ops dashboard case. | NOT TESTED |
| 165 | Create the first Transaction PIN. | A "Transaction PIN created" notification arrives with the fixed wording and no digits. | Screenshot (lock screen and inbox). | NOT TESTED |
| 166 | Open **Security**. | Change PIN, Change Transaction PIN, Forgot Transaction PIN and (on a supported phone) the Face ID / fingerprint approval switch are present and work; the biometric switch is absent in Expo Go / on a phone with no biometric. | Screenshots. | NOT TESTED |

### 7D.4 Scheduled airtime and what must NOT prompt (iPhone and Android, each)
| # | Steps | Expected result | Evidence to mark passed | Actual result |
|---|---|---|---|---|
| 167 | Airtime → **Schedule for later**: pick network, number, amount, a time a few minutes ahead; Schedule. | The Transaction PIN / biometric is asked once; the schedule appears under "Your schedules" as Scheduled. | Recording. | NOT TESTED |
| 168 | Wait for the time (backend scheduler running). | The airtime is bought **without any PIN or biometric prompt**; the schedule shows Done; a normal airtime receipt appears in history. | Recording; history. | NOT TESTED |
| 169 | Cancel a pending schedule; then create a changed one. | Cancel works without a prompt (it only stops a payment); the new schedule asks for a fresh approval. | Recording. | NOT TESTED |
| 170 | Tap **Schedule** twice quickly / retry after a dropped connection. | One schedule, not two. | Recording; the list. | NOT TESTED |
| 171 | Make a **group contribution**, repay an Emergency Fund debt, and add money (deposit). | **None** of these asks for the Transaction PIN or biometric. | Recording of each. | NOT TESTED |


## 7E. OW-84 controlled end-to-end refund test on Chiuba-dev (DEFERRED: needs a dedicated physical phone number)

Added 2026-11-22. Register row: OW-84 in `docs/launch/MONEY_MOVEMENT_OUTSTANDING_WORK_REGISTER.md` (NOT CLOSED). Full plan: `docs/evidence/money_movement_closure/ow60_followup_2026-11-17/day63_ow84_e2e_preparation/OW84_E2E_REFUND_TEST_PLAN.md` (sections 13 to 19). Preparation and requirements: `.../day68_ow84_identity_prep/OW84_SYNTHETIC_CUSTOMER_PREPARATION.md`. Gate C evidence: `.../day67_ow84_gate_c/GATE_C_EVIDENCE.md`.

State: migration `20261124100000` applied and verified on Chiuba-dev (Day 63; sha256 `f34cd3af…`, function hash `8b56308e…`). Route and event-recovery code is local and uncommitted, tested in isolated and disposable environments, not deployed. The hosted end-to-end refund has NOT run. Gate A (customer creation) and every later gate are NOT approved and NOT performed. The isolated process (`backend/scripts/ow84-isolated-e2e-server.ts`, 14/14 isolated tests) is stopped.

Prerequisites, tick each only with its evidence:
- [ ] A dedicated phone number, controlled by the founder or Chiuba, that is NOT the founder's main number and NOT the number reserved for the production account. Mock OTP sends no SMS, but the number is permanently registered to the Chiuba-dev test identity. It must be a valid assigned Nigerian mobile (0700, 0800, 0900 and most of 0819 are rejected).
- [ ] Read-only proof the number is unregistered (`phone_availability_TEMPLATE_READONLY_NOT_RUN.sql`, every count 0). Mock sign-in would otherwise reuse the existing identity and reset its password.
- [ ] Gate A: create the unmarked synthetic customer through normal onboarding (mock OTP and KYC, device binding, PINs). Founder approval.
- [ ] Gate A-fund (mock deposit 500) and A-buy (airtime 100). Founder approval each.
- [ ] Gate B: dedicated administrator with MFA; role decision (`support_admin`, or `finance_reconciliation` to prove the live 409 reversal guard).
- [ ] Gates D, E, F, G: ticket, case, 100 refund, duplicate, recovery, reversal and second-case refusal probes.
Closure standard: one credit exactly once, operating debit and customer credit reconcile, audit, reversal claim, ticket and events correct, duplicate and recovery cannot refund again, reversal and second case refused.
Not on a device: the test is run through the API on the developer machine; the phone number is only an identity prerequisite.

## 7F. KYC verification: physical-phone tests and the future VFD API test plan (DOCUMENTED — NOT PERFORMED; added 2026-12-01)
**This is the single authoritative reference for the outstanding KYC device tests and for future VFD integration testing.** It replaces nothing and creates no second plan: `CHIUBA_KYC_DEVICE_TEST_CHECKLIST.md` (Stage 4 onboarding-order checks A to D) stays valid and points here for the liveness-screen tests; `CHIUBA_KYC_STAGE5_PRODUCTION_TEST_PREPARATION.md` holds the approval gates G1 to G7 this section operates under.
**Execution status. No test in 7F.1 or 7F.2 has been run. No VFD API call, sandbox call or production call has been made. A documented test is not a passed test.** Provider access and specifications: **DEFERRED — EXTERNAL PROVIDER**. Production execution: **BLOCKED — PRODUCTION DEPENDENCY**. Every scenario in 7F.2: **DOCUMENTED — NOT PERFORMED**.

### 7F.1 Physical-phone tests: liveness screen and the selfie photo (synthetic customer, Chiuba-dev backend, mock providers)
Status of the code under test: **IMPLEMENTED — NOT DEVICE-VERIFIED** (type-checked; `src/screens/onboarding/LivenessCheckScreen.tsx` discards the prepared photo on unmount). Use a new synthetic customer, never a real person's identity, on a physical iPhone and, where possible, a physical Android phone. For each test record: device model, OS version, build, date, operator, result (pass/fail), and a note. **Evidence is a file-system or developer-tool observation of the app's cache and temporary directories, not a belief.** Before starting, note the cache directory contents (baseline).
| ID | Test | Expected result | Failure condition (any of these = FAIL) |
|---|---|---|---|
| D-L1 | Enter the liveness screen for the first time; deny the camera permission | a clear message with a way to open settings; no crash; no photo file created | blank screen, crash, raw error text, a photo file exists |
| D-L2 | Enter again; allow the camera | camera opens; the customer can capture | camera never opens, app hangs |
| D-L3 | Capture a photo, then go **Back** without pressing Continue | the prepared photo file is **gone** from the app cache | file remains |
| D-L4 | Capture, then navigate away by another route (tab, deep link, notification) | file gone | file remains |
| D-L5 | Capture, press Continue, complete normally (mock provider) | step completes; **no photo file remains** | any photo file remains |
| D-L6 | Capture, enable airplane mode, press Continue | a clear, calm failure message; the photo is **kept so the customer can retry** (by design); the customer can retry when online; after leaving the screen the file is **gone** | silent failure; no message; file remains after leaving |
| D-L7 | Failed capture (cover the lens, cancel the camera, low light) | friendly guidance; no stored partial file | crash; partial file remains |
| D-L8 | Re-enter the flow after a failure or after leaving | a fresh start; no old photo shown or reused | a stale photo appears or is submitted |
| D-L9 | Interrupt: capture, then take a phone call or background the app for 2 minutes, return | the screen recovers or restarts cleanly | crash, frozen screen, a second capture submitted automatically |
| D-L10 | Capture, **force-quit** the app | **expected limitation:** a force-quit cannot run cleanup so the file may remain until the operating system or app clears the cache. Record exactly what is observed and when it disappears. This is a recorded finding, not a pass or a fail | none (record only) |
| D-L11 | Submit the selfie twice quickly (double tap) | one verification request (check the backend call count) | two provider requests |
| D-L12 | After all of the above, inspect app storage and cache | no selfie image remains except the D-L10 case; nothing in screenshots, clipboard or gallery that the app created | any retained image |
| D-L13 | Backend check at the same time | no image is stored by the backend or database (inspected in code; confirm no new storage objects and no support-attachment containing a selfie) | any stored image |
Sign-off per row: operator, date, result, device/OS, defect reference, retest evidence. **Until D-L3 to D-L6 and D-L12 are recorded as run on a real phone, the cleanup stays IMPLEMENTED — NOT DEVICE-VERIFIED.**

### 7F.2 Future VFD API test plan (DOCUMENTED — NOT PERFORMED)
**Principle:** nothing here assumes VFD supports an operation. Where a scenario depends on a capability, parameter or response VFD has not confirmed, it is labelled **AWAITING PROVIDER SPECIFICATION** and is **skipped and recorded, never simulated as a pass**. No numeric timeout, retry count, backoff or paid-call cap below is approved: each is **PENDING (D-K9 and the provider contract)**.

**Preconditions (all must be true and recorded before any case runs; none is true today)**
1. Written VFD production or approved test access (DEFERRED — EXTERNAL PROVIDER).
2. The actual VFD API specifications: endpoints, authentication contract, request and response schemas, status and error codes, score scales and direction, duplicate and replay behaviour, rate limits, timeout and retry guidance, webhook signature scheme (if any).
3. Credentials approved by the founder, held only in the secret store per `CHIUBA_KYC_STAGE5_CREDENTIAL_DESIGN.md`; never in source, chat, tickets or logs. No credential exists.
4. Environment separation: sandbox and production use separate credentials; a sandbox result never satisfies a production clearance (enforced in code and tested); production boot checks pass.
5. Signed data-processing agreement covering test and production data, location, retention and breach notice (counsel).
6. Confirmed pricing and the cost model (the **₦230 onboarding target**), and the founder-written call budget.
7. Approved test identities and written consent per volunteer (counsel on the biometric basis, Q19). **No customer, scraped, purchased or invented identity and no other person's BVN/NIN.**
8. **Durable provider history enabled and verified in the test environment** (configuration in 7F.3) so that Chiuba's call count can be reconciled with the provider's usage report.
9. Alert recipients and channel set, and a delivery test passed (not done).
10. Founder authorisation for this specific test window, named operator, named rollback owner (gates G1 to G6).

**Scenarios.** Columns: Expected Chiuba behaviour and customer outcome | Retry / provider attempt recorded / alert | Must never happen | Evidence to pass. All rows: **DOCUMENTED — NOT PERFORMED**.
| ID | Scenario (provider support) | Expected Chiuba behaviour; customer outcome | Retry? / attempt recorded? / alert? | Must never happen | Evidence to pass |
|---|---|---|---|---|---|
| V-01 | BVN verification, valid, name consistent (BVN lookup support: AWAITING SPEC) | `completed`/positive; verified name stored; customer proceeds | no retry; started+finished recorded; no alert | clearing without the operation-specific result; storing the BVN | one started+finished pair; provider reference; redacted response; audit row |
| V-02 | NIN verification, valid (NIN lookup: AWAITING SPEC) | as V-01 | as V-01 | as V-01 | as V-01 |
| V-03 | Name and date-of-birth consistency (comparison done by Chiuba or by provider: AWAITING SPEC) | consistent pass; mismatch goes to documented human review, not a silent overwrite | none; recorded | silent overwrite of a verified attribute; free-text name in logs | mismatch case routed to review; no overwrite |
| V-04 | Liveness (supported and the scale and direction: AWAITING SPEC) | liveness completed on its own; customer proceeds only when liveness passes with a founder-approved threshold | **never auto-retried** (billed, customer-initiated); recorded; alert only on repeated failure | passing on `success:true` alone; clearing on a score with an unknown scale | liveness outcome recorded separately |
| V-05 | Image matching (supported at all: AWAITING SPEC; no source requires selfie-to-ID matching) | only if confirmed supported and required: separate operation and outcome; a missing half never clears | never auto-retried; recorded | combining it with liveness into one cleared result; an extra paid call | two separate outcomes; one call per operation |
| V-06 | Sanctions screening: no match (provider and registry: AWAITING SPEC) | `clear` from a registered live provider only; customer proceeds | none; recorded | clearing from the mock or a `mode:"mock"` result in production | live-mode result; registered provider id |
| V-07 | Sanctions screening: potential match (provider test data only) | hold, AML case and STR path, neutral customer wording; no tipping-off | none | a real person used as a test match; wording that mentions sanctions or screening | hold row, case, audit, neutral message |
| V-08 | Rejected input (malformed BVN/NIN/image) | refused **by Chiuba before any call**; customer asked to correct | no retry; **no provider call, no cost, not recorded as a provider interaction** | any provider call for invalid input | zero provider calls on the provider usage report |
| V-09 | Provider rejection (definitive "not found" or "invalid") | `completed`/negative; clear customer message; customer may resubmit as a **new** logical submission | system never retries | retrying a definitive negative | outcome; message class |
| V-10 | Pending response (async or "processing": AWAITING SPEC) | `pending`; customer remains pending with a calm message; one logical submission; later completion honoured | no new paid call while pending; recorded | a second paid call while the first is pending; clearance while pending | pending then completed under one key |
| V-11 | Ambiguous response (unrecognised or contradictory) | `ambiguous`; unresolved; escalation; customer asked to try again later (a new submission) | **never retried by the system**; recorded | clearing; treating it as success or as a match | escalation audit entry |
| V-12 | Provider unavailable (connection refused, DNS failure, outage) | `unavailable`; customer sees a retryable message; **no sanctions hold, no clearance, no row** (S56-08) | retry only after a **definite pre-completion failure** and only if the approved attempt limit allows (default one attempt); recorded; throttled alert | a sanctions match or hold caused by an outage; clearance | 503 and no hold; alert raised |
| V-13 | Timeout (induced only if the provider supports it, otherwise observed) | `ambiguous/timeout`; completion uncertain (may be billed) | **never retried**; recorded; alert | a blind retry of an uncertain paid call | one call on the provider report |
| V-14 | Lost connection mid-call | `ambiguous` (uncertain) unless the failure is provably before completion | not retried unless definite; recorded | assuming the call did not happen | classification in history |
| V-15 | Duplicate submission (double tap) | one provider call; both taps get the same result | second call suppressed; suppression audited | two paid calls | call count 1 on both sides |
| V-16 | Repeated request after a completed result (same logical request) | stored result returned; **provider never called again** | no call; audit entry | a second call after a completed result | call count unchanged |
| V-17 | Late response after a timeout or after a newer result | audited with its classified outcome and **ignored**; never overwrites a newer result | no retry; audit | overwriting a newer valid outcome; clearing from a late answer | `kyc_provider_late_response` audit; recorded outcome unchanged |
| V-18 | Malformed or incomplete response | not completed; no clearance; recorded as ambiguous or unavailable per classification | not retried unless definite | clearance; raw payload stored | no positive decision |
| V-19 | Invalid credentials | `unavailable` with failure class auth/config; ops alert; customers get the retryable message | not retried; alert | continuing to call with a bad credential; the credential in any log | alert; redacted log |
| V-20 | Rate limiting (limits: AWAITING SPEC) | `unavailable` (rate-limited); back off per the approved policy | retry only per the approved policy and only before completion | hammering the provider | call timing evidence |
| V-21 | Provider-side failure (5xx or a reported error answer) | `unavailable/provider_error`; retryable message; not auto-retried | not retried; recorded; alert | clearance; a hold | recorded class |
| V-22 | Safe retry and reconciliation | customer retry is a new submission; **reconcile Chiuba's durable history against the provider's usage report** after every session | per approved policy | an unexplained difference ignored | reconciliation sheet: calls, references, cost, differences investigated |
| V-23 | Webhook delivery and signature, if VFD sends any (AWAITING SPEC) | verified signature; idempotent processing | none | processing an unsigned event | delivery log |

**Safety and cost controls (apply to every case)**
- The **₦230 onboarding target is preserved**; provider pricing per operation (project notes mention separate liveness and matching items) is **unconfirmed** and listed for founder review. A combined provider call must not become two paid calls.
- **Maximum paid calls:** a number is set by the founder in writing per session once formally approved (**PENDING**; none exists). No scripted loops; one operator at a time; `KYC_PROVIDER_MAX_ATTEMPTS=1` during tests.
- No unnecessary duplicate lookups: single flight and the completed-result guard (V-15, V-16).
- No blind retry after uncertain completion (V-11, V-13, V-14). No clearance from malformed or incomplete responses (V-18) or from an outage (V-12). No false sanctions match from unavailability (V-12).
- No raw identity data in logs: logs and evidence hold references, codes and counts only; evidence screenshots are redacted.
- No uncontrolled customer or production testing. **Stop immediately** on any unexpected clearance, duplicate charge, unexplained response, exposed secret, real-customer impact or budget reached: unset the sanctions provider, return live mode to the restricted state, revoke the test credential, and follow the breach runbook if data was exposed. Rollback is configuration, never deletion of history.

**Evidence record and sign-off (one per case; keep references and counts, not images or numbers)**
Test case id | environment | provider contract and version | synthetic or approved test identity reference | date and operator | request and response evidence (redacted) | expected result | actual result | pass/fail | defect reference | retest evidence | approving person and gate (G4 sandbox, G5 production window, G6 results review). A case is passed only when every field is filled and the founder approves the gate.

### 7F.3 Durable provider-history configuration required before any real-provider integration (verified from code and tests, 2026-12-01)
- **Switch:** `KYC_PROVIDER_HISTORY=durable` (exact value, case-insensitive). Anything else, or unset, selects the **in-memory** store, which protects against duplicates **inside one process only**.
- **ENFORCED (founder decision 2026-12-01; was a recorded gap):** when `VFD_MOCK_MODE=false` the server **refuses to boot** unless `KYC_PROVIDER_HISTORY=durable` (any environment); at startup it probes the table read-only and exits if the table is missing, unreachable or unreadable; and every live provider operation re-checks readiness (cached 60 seconds, failures never cached) **before any history read or provider call**, so a failed check makes zero provider calls and there is **no fallback to memory**. INSERT permission cannot be proven without a write; it is enforced by the write-ahead record before each call. Mock mode is unchanged. **Status (2026-12-02): IMPLEMENTED — INTERNAL VERIFICATION PASSED; HOSTED WRITE NOT VERIFIED.** Focused regression 32 files / 813 tests passed, 0 failed, 0 skipped; backend typecheck clean; the whole-repository suite and the hosted live suites were not run. **HOSTED END-TO-END DURABLE WRITE: NOT VERIFIED — FOUNDER APPROVAL REQUIRED** (INSERT permission cannot be shown by the read-only probe, and a controlled hosted write would create permanent Chiuba-dev rows the founder has not authorised); it stays an outstanding verification and launch-readiness dependency. Not a production-readiness claim.
- **Table:** `kyc_provider_interactions` exists on Chiuba-dev (history 267). It must exist, with the audited privileges, in any environment before enabling.
- **Behaviour (test-verified with synthetic data):** with durable enabled, a started record is written before the provider is called; an unreadable or unwritable history means **no provider call** (unavailable/internal); a second completed result for one logical request is refused by the table; an unfinished old attempt is closed as interrupted, never repeated; uncertain failures are never retried; a completed submission is never called again.
- **Hosted end-to-end write is not verified**, deliberately: the table is append-only and its rollback refuses while rows exist, so a hosted write would leave permanent rows before the founder confirms the table. Before the first real-provider test, the founder must approve one controlled hosted write on Chiuba-dev, with the rows treated as permanent test evidence.
- Required checklist before a real provider is considered: durable switch set and verified in that environment; one approved hosted write test passed; retry and timeout numbers approved (D-K9) and set through their environment variables; alert recipients tested; sanctions provider registered; production mock-mode guards confirmed; credentials in the secret store.


## 7G. Supabase Send SMS hook: real signed request and Termii delivery (DEFERRED: needs the bundled iOS and Android builds, an approved Sender ID and explicit live-delivery approval)

Added 16 December 2026 (founder decision recorded in `docs/CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md`, section "FOUNDER DECISION RECORDED (16 December 2026): Supabase Send SMS hook"). Status: **DOCUMENTED, NOT PERFORMED.**

**What is already proven locally (synthetic payloads, a dummy secret, no network, no database, no SMS):** the Standard Webhooks signature rule (HMAC-SHA256 over `id.timestamp.body`, constant-time compare), refusal of a wrong key, a garbage signature, missing headers, a missing body, a tampered phone number or code, a timestamp 301 seconds old or 301 seconds ahead (299 seconds is accepted), a missing secret (500, nothing sent), an invalid phone (400), mock mode in production (503), and mock mode on the real provider path making zero network calls. Evidence: `backend/tests/launch/termii-sms.isolated.test.ts`, `termii-local-server.isolated.test.ts`, `sms-hook-duplicate.isolated.test.ts`.

**What is deliberately NOT yet verified (founder decision):** no real hosted Supabase Auth request has been made to the hook. Until it is, these remain UNVERIFIED: that Supabase's own signature verifies against our secret; the real payload field names (`user.phone`, `user.new_phone` for a phone change, `sms.otp`); the response contract Supabase accepts (an empty 200, and how it treats 4xx/5xx and the 5-second limit); that the hook works end to end with the real OTP the app then verifies.

**Rules for this stage:**
- No real hosted Supabase Auth request is authorised before the physical-device programme. Do not make one "just to test".
- `SMS_MOCK_MODE` stays `true` until BOTH the Termii Sender ID is approved AND the founder gives explicit written live-delivery approval. Do not switch real SMS on merely to run a preliminary test.
- The Send Email hook stays disabled and `AUTH_EMAIL_MOCK_MODE` stays `true`.
- Run this section TOGETHER with the controlled live SMS test, using the bundled iOS and Android builds, one real phone number belonging to the founder, and the approved Sender ID.

**Prerequisites (all must be true before row G1):** Sender ID approved by Termii in writing; DND route confirmed on the account; Termii wallet funded by the founder's decision; the Send SMS hook created in Supabase (HTTPS, `https://<staging host>/hooks/supabase/send-sms`) with its secret entered ONLY in the host's variables (`SUPABASE_SEND_SMS_HOOK_SECRET`); Supabase phone OTP expiry 600 seconds and `SMS_OTP_EXPIRY_MINUTES=10`; Secure Email Change OFF; the staging service awake and on a plan that does not sleep (a sleeping Free service cannot answer inside Supabase's 5 seconds); the migration `20261107110000` (`rate_limit_hit`) answering on the target project; the founder's written approval of exactly one real SMS and the number it goes to.

| Row | Step | Expected result | Evidence | Status |
|---|---|---|---|---|
| G1 | With mock mode still ON, request one code from the app on Android | The hook log shows one "payload shape (mock mode, nothing sent)" line; nothing is sent | Log lines (field names only), no code or number in them | NOT PERFORMED |
| G2 | Same on iOS | Same | Same | NOT PERFORMED |
| G3 | Compare the logged payload shape with the code's expectations | `user.phone` present; `sms.otp` six digits; note whether `user.new_phone` is present for a phone-number change | Written comparison | NOT PERFORMED |
| G4 | Confirm Supabase's signature verified | The hook answered 200, not 401 | Supabase Auth log and our log | NOT PERFORMED |
| G5 | After written approval, set `SMS_MOCK_MODE=false` for ONE test and request one code to the founder's own number | One SMS arrives, from the approved Sender ID, containing the code and "10 minutes" | The phone, the Termii message log, our hook log | NOT PERFORMED |
| G6 | Enter that code in the app | Supabase verifies it and the session is issued | The app | NOT PERFORMED |
| G7 | Request a code on a number on Do-Not-Disturb (founder's own second number, if available) | Delivered through the DND route, or a documented failure | Termii log | NOT PERFORMED |
| G8 | Switch `SMS_MOCK_MODE` back to `true` and confirm | Hook answers 200 and nothing is sent | Our log | NOT PERFORMED |
| G9 | Phone-number change on both platforms | The code goes to the NEW number only | The two phones | NOT PERFORMED |
| G10 | Observe retry behaviour: request a code, then tap Resend; note whether the hook log shows the SAME or a DIFFERENT webhook id, and the time between them | The log shows each webhook id once as a first attempt; a second id means a new send. Record whether any id repeats (Supabase does not document it). Never force a timeout | Hook log lines (ids hashed or truncated, no code, no number) | NOT PERFORMED |
| G11 | Capture per-step ledger timings (claim, mark, outcome) and the total hook time during the first controlled device test, on an always-on or freshly woken instance | Real Render-to-Supabase ledger latency distribution; total under 5 seconds with margin | Log-only `[SMS_HOOK_TIMING]` lines (implemented locally 16 Dec 2026, uncommitted, NOT deployed; summarise with `backend/scripts/summarise-sms-hook-timing.js`; protocol in this section) | NOT PERFORMED |

**Duplicate-delivery and recovery engineering, 16 December 2026 (local code and local tests only; NOT deployed, NOT committed, NO database change applied):**

*Defects found, in order.* (1) Two simultaneous requests with one signed webhook id both passed the duplicate check and both sent (reproduced: 2 sends). (2) The first correction added a durable claim over the rate-limit counter functions; review of those functions (`20261107110000`) showed they cannot be an idempotency store: they are counters with no state, owner, lease or compare-and-set, `rate_limit_release` is an unconditional "minus one" with no owner check, and every duplicate that touched the counter raised it, so one cross-instance duplicate followed by a release by a failed first sender left the count at 1 and the retry was answered 200 with NO SMS. That claim code was REMOVED. (3) The first correction released the claim on any failure, including a lost or timed-out answer, so a retry could send the same SMS twice.

*Provider facts (public documentation read 16 December 2026; no call made).* Termii `POST /api/sms/send`: parameters are `api_key`, `to`, `from`, `sms`, `type`, `channel` (and media); NO idempotency key, client reference or duplicate handling is documented. The only status lookup is `GET /api/sms/inbox?message_id=`, and `message_id` appears ONLY in a success answer, so after a lost answer there is nothing to look up; without `message_id` the call returns every report on the account (unfiltered, not documented as paged), which is not used. Error codes documented: 400, 401, 403, 404, 405, 422, 429, 5xx. Supabase Send SMS hook: 5-second total budget; retries only on 429 or 503 WITH a non-empty `retry-after` header (up to three, two-second back-off); 400 and 403 are treated as 500; whether `webhook-id` is the same across retries is NOT STATED; `new_phone` is NOT in the documented payload; success is an empty 200; errors are `{"error":{"http_code","message"}}`.

*State model (`backend/src/lib/smsHookLedger.ts`, per webhook id).* CLAIMED (owned, provider call not started; 10 s lease) -> SENDING (written BEFORE the provider call; 15 s lease) -> ACCEPTED (terminal) | FAILED_DEFINITIVELY (a retry may claim again) | UNKNOWN (terminal) | RECONCILIATION_REQUIRED (a SENDING entry whose owner vanished; terminal). Takeover is allowed ONLY from CLAIMED with an expired lease (the provider was never called). Entries last 360 seconds, longer than the 300-second signature tolerance.

*Request lifecycle (`backend/src/lib/supabaseSmsHook.ts`; the signature, 300-second tolerance, payload, mock-in-production and expiry checks are unchanged and run first).* (1) Same-process single flight: a request whose id is being sent right now sends nothing and shares that request's answer (bounded 4.5 s, then 504). (2) `begin`: ACCEPTED -> 200 without sending; in progress elsewhere -> 409; UNKNOWN or RECONCILIATION_REQUIRED -> 504 without sending; ledger unreachable -> 503, FAIL CLOSED, nothing sent. (3) `markSending` before the call; if it cannot be recorded, nothing is sent (503) or, if ownership was lost, 409. (4) The provider call (3.5 s cap). (5) `finish` records the outcome, best effort. Budget: 0.6 + 0.4 + 3.5 + 0.3 = 4.8 s, and every ledger call is also cut off by the hook itself.

*Outcome classification (`notificationProviders.ts`, new `outcome` field on SMS results).* ACCEPTED: HTTP success with `code: ok`. REJECTED (safe to retry): HTTP 400, 401, 403, 404, 405, 422 and any other 4xx except 408 and 429; no sender ID; an invalid number; and errors that prove the request never left (DNS failure, refused connection, unreachable network, TLS handshake refusal, connect timeout). UNKNOWN (never re-sent): a timeout, a reset or closed connection, 408, 429, every 5xx, a 2xx without `code: ok`, an unreadable answer, a thrown error, and ANY failure the adapter did not classify. Answers to Supabase: ACCEPTED 200; REJECTED 502; UNKNOWN 504 ("could not be confirmed and was NOT sent again; request a new code"); never a false success, and no response carries `retry-after`, so Supabase does not re-call the hook. 200 means Termii ACCEPTED, not delivered.

*Consequence for the customer of an ambiguous outcome.* They see a sending error. The SMS may still arrive. They ask for a new code (a new webhook id, so a new send), which is a legitimate new request, not an automatic duplicate. At worst one extra SMS, chosen by the customer.

*Where the guarantees stop.* The default ledger is PER PROCESS (memory). It protects simultaneous and sequential duplicates, ambiguous outcomes, and lease and crash rules while the process lives; it does NOT survive a restart and is NOT shared between instances. Staging runs ONE instance, so that is the current protection. The shared ledger needs a new table and three functions: the exact proposal is `supabase/proposed/20261216100000_sms_hook_deliveries_PROPOSED.sql` (NOT approved, NOT applied, NOT rehearsed). It is switched on only by `HOOK_LEDGER=postgres` for live delivery (never in mock mode, never under tests). Once approved and applied, a ledger outage FAILS CLOSED (503, nothing sent): duplicate protection was chosen over availability because a duplicate SMS costs money and confuses a customer, while a refused request costs the customer one more tap; a database outage that blocks the hook is also one that blocks the rest of sign-in. The trade-off: an outage of the ledger blocks every OTP SMS for its duration. Remaining scenarios even then: a provider that accepted a message and also answered a definitive-looking refusal (not seen in the documentation); a real crash between the provider call and the outcome write leaves SENDING, which is read as "may have been sent" (a missed SMS, not a duplicate); a stuck UNKNOWN id stays blocked for 360 seconds, and Termii's own account of it (dashboard, inbox) is the only reconciliation, done by a person.

*Evidence (all local, synthetic, dummy secret).* `backend/tests/launch/sms-hook-duplicate.isolated.test.ts`, 44 tests, passing: two and ten simultaneous requests, sequential duplicates, different ids, two simulated instances sharing a ledger, accepted-but-timed-out, a thrown provider, an unclassified failure, a definitive refusal then retry, simultaneous retries, no blocked id, a crash after the claim (inside and after the lease), a crash after the call started, a stale owner, expiry, a delayed answer, ledger outages before the claim, before the send mark and during the outcome write, the database wrapper's answer mapping (hashed id, errors, timeouts), 21 classification cases through the real adapter with `fetch` stubbed, two end-to-end cases, the signature, tamper, timestamp, missing-secret and mock-mode controls. Launch, reliability, migration and device-edition suites: 27 files, 566 tests, passing; `tsc` clean; no floating promises. Mutation checks: treating ambiguity as a refusal fails 4 tests; removing the same-process single flight fails 8. Nothing was run against Termii, Supabase or any database.

**Disposable-database rehearsal of the proposed ledger, and hosted latency readiness (16 December 2026): CONDITIONAL PASS. The migration remains PROPOSED and UNAPPLIED. Nothing here is hosted-verified, device-tested, deployed or production-ready.**

*What was run.* The unmodified proposal `supabase/proposed/20261216100000_sms_hook_deliveries_PROPOSED.sql` (SHA-256 prefix `82d7a63633cb75b7`, identical before and after, installed twice cleanly) on a DISPOSABLE local PostgreSQL 17.6 for Windows (127.0.0.1:55440, read committed, deadlock timeout 200 ms, no CHiUBA data, marker table saying so). No CHiUBA database, Supabase project, Supabase Auth, Termii or message was touched. Evidence is OUTSIDE the repository, kept and not deleted: `C:\Users\DELL\chiuba-tools\runs\sms_ledger_rehearsal_20261216\` (`results_db.json`, `results_app.json`, `results_followup.json`, `results_latency.json`, `app_run.log`, `pg.log`, and the scripts). The disposable cluster is stopped and still on disk; deleting it needs the founder's approval.

*Supabase substitutes (limits).* Synthetic roles `anon`, `authenticated`, `service_role`, `authenticator`; a second database emulated Supabase's documented DEFAULT privileges (an approximation); the application path used the real compiled hook, the real database wrapper, supabase-js and a real PostgREST binary on loopback with a rehearsal-only JWT secret, and the real Termii adapter against a LOCAL provider stub. NOT verified: hosted Supabase privilege defaults and PostgREST version/limits, Supavisor or pooling, TLS, network distance, Linux PostgreSQL, real Termii answers.

*Results.* Database level (separate connections), 32 of 32: 2 to 100 simultaneous claims on one id give exactly one owner (five repeats each); 300 ids x 8 concurrent: one owner each; one winner among 20 simultaneous start-sending marks and among 20 simultaneous completions; all legal transitions behave; invalid transitions, wrong owners, double completion and bad inputs are refused without side effects; constraints reject a bogus state and a wrong-length id hash; no phone number, code or message is stored (a 64-hex hash only); lease expiry, concurrent takeover (one new owner), a SENDING entry whose lease ended (never taken over; RECONCILIATION_REQUIRED); 400 runs of the critical race (owner starts sending exactly as another caller takes over an expiring claim): never both (owner won 56, taker won 344); a statement timeout rolls back; 400 mixed workers: no error and no deadlock; housekeeping removes long-expired rows. Application level (separate OS processes, SIGKILL crashes), 43 of 47 on the first run, with the four failures kept in `results_app.json`: 2, 4 and 8 instances with one id at once: exactly ONE provider request each time; a fresh process afterwards: no new request; six different ids on six instances: each sent once; database unreachable before the claim, two instances at once: both 503, provider received nothing, no in-memory fallback; crash after the claim and before marking SENDING: safe takeover after the lease, sent exactly once; crash after SENDING and before the provider request, during the request, after provider acceptance and before the outcome write: NEVER re-sent, restart inside the lease 409, after it 504 RECONCILIATION_REQUIRED (the first case is a missed SMS with no duplicate); crash after the outcome: 200, no new request; connection lost at each ledger step: nothing sent when sending was not recorded, and a truthful 200 when only the outcome write failed. Provider outcomes (stub), same-id retry: HTTP 400 and 422: 502 then retry allowed; closed port: 502 then retry allowed; request timeout, reset, HTTP 408, 429, 500, 503, malformed 200, 200 without `code: ok`, and "provider accepts but the answer is lost": 504 and the retry is NOT sent (provider requests stay at 1); a NEW webhook id is a new request. Follow-up, 12 of 12: immediate restarts within the lease are 409 for the three fault scenarios; a really refused connection is 502 and the retry sends once; through PostgREST, anon got 401 and authenticated 403 on all three functions and on table read, insert and delete, service_role got 200, a token signed with a wrong secret got 401, and the denied insert created no row; a rolled-back claim leaves no row; an uncommitted claim blocks a competitor which then becomes owner; ledger states survived a stop of PostgreSQL issued with `-m immediate`.

*The four original application failures were rehearsal errors, not defects.* Three "restart inside the lease" checks (F2, F3, F4) ran after the lease had already ended because earlier crash tests took longer than 10 to 15 seconds; their outcomes were still safe (a takeover that sent once, and 504 with no re-send). One check used port 1, which fetch itself blocks as a "bad port" (no error code), so the hook treated it as ambiguous (504, nothing sent, the safe direction). All four were re-run correctly in the follow-up; the follow-up used NEW ids, so it re-tests the behaviour, not the original instances. Limit on one proof: the PostgreSQL log level hid the crash-recovery lines and the restarted server wrote no log, so the hard stop is evidenced by the `-m immediate` command and the surviving state, not by recovery messages.

*Findings.* No defect in the proposed SQL or the hook was found. Orphan CLAIMED (availability, not safety): if the application gives up waiting for the claim and answers 503, the database call can still complete later, leaving the id CLAIMED by an owner that never sends; a retry inside the 10-second lease is 409, after it a takeover is safe, no duplicate can result. Minor: there is no index on `expires_at` (opportunistic cleanup scans a small table); an unrecognised outcome string is stored as UNKNOWN (safe); a late owner may still record its outcome if nobody has looked at the id yet (safe); under Supabase-style defaults the backend's service role can edit ledger rows directly (the same trust as the rest of the backend).

*Latency, measured LOCALLY and in-process (not hosted evidence).* The full request (signature, claim, mark, stub provider, outcome record, response), with artificial delay added to each ledger call: no added delay median 92 ms, p95 111, p99 114, max 126; 20 concurrent median 210, p95 291, p99 402, max 405; +50 ms median 241, max 327; +100 ms median 385, max 404; +200 ms median 675, max 709; +300 ms median 972, max 1,005 (1 of 60 answered 503); +380 ms median 1,129, max 1,146 (7 of 40 answered 503); +450 ms all 30 answered 503 at about 0.9 s; +700 ms all 20 answered 503 at about 0.6 s; a provider taking 3 seconds: median 3,100, max 3,132, all 200; a provider that never answers: 504 with median 4,181 (+200 ms), 4,453 (+300 ms) and 4,642 (+390 ms, max 4,654, with 2 of 6 answering 503). The slowest request seen was 4.65 seconds, leaving about 0.35 seconds of Supabase's 5 and including NO Supabase-to-Render network time, TLS or Render CPU limits. The ledger caps (claim 0.6 s, mark 0.4 s, outcome 0.3 s, plus the 3.5 s provider cap) sum to 4.8 s by design; they are a ceiling on what the hook adds, not a guarantee that the whole request meets 5 seconds.

*Hosted latency readiness (read-only checks of the staging service on 16 December 2026; no database function that writes was called).* Cold start: the first request after idle took 15.2 seconds (the process reported 8 seconds of uptime), three times Supabase's 5-second deadline; earlier documentation says "about a minute". Warm: 25 sequential `GET /health` calls, each making ONE read of `profiles` through supabase-js from Render to Supabase, self-reported 44 to 430 ms (median 67, p95 303): the first ten of the series were 430, 303, 241, 242, 171, 182, 67, 139, 122, 61 ms and the last fifteen were 44 to 114 ms (the cause of the early elevation is NOT established; connection set-up after a pause is plausible but unproven; an earlier identical series run moments before is not recorded here). This is a plain read, not a ledger call with a write and commit, and `/health/live` (which touches no database) proves nothing about the hook deadline. Assessment: Render Free CANNOT reliably meet the 5-second hook deadline, because the first OTP after any idle period of 15 minutes or more will miss it by a wide margin; for a warm instance the ledger calls look compatible with their caps in steady state (tens of milliseconds) but readings like the early ones (240 to 430 ms) would trip the 0.4 s mark and 0.3 s outcome caps whenever they recur, which fails CLOSED (no send) or leaves a SENDING entry (a blocked id, never a duplicate). The real ledger RPC latency from Render to Supabase is UNMEASURED. Timeout values were NOT changed: lengthening a ledger cap must shorten the 3.5 s provider cap (the budget is already 4.8 s), which turns slow-but-accepted Termii answers into more ambiguous 504s and more blocked ids; shortening a cap produces more 503s with nothing sent. Neither reduces duplicate protection; both reduce availability, so the values should be decided only from a measured distribution on an always-on instance.

*New row, not performed.* G11: during the first controlled device test, capture the per-step ledger timings (claim, mark, outcome) and the total hook time; this needs log-only timing lines in the hook (a code change that has NOT been authorised) and an always-on instance. Prerequisite added to this section: staging must not be on a sleeping plan for any hook test; wake it first, or use an always-on plan (a purchase decision for the founder).

**Hook timing instrumentation and hosted measurement protocol (16 December 2026): IMPLEMENTED LOCALLY AND TESTED WITH SYNTHETIC REQUESTS; NOT COMMITTED, NOT DEPLOYED. Hosted ledger timings remain UNVERIFIED: the migration is still proposed and unapplied, and no hosted measurement has been made.**

*What was added (`backend/src/lib/supabaseSmsHook.ts`; offline reader `backend/scripts/summarise-sms-hook-timing.js`; tests `backend/tests/launch/sms-hook-timing.isolated.test.ts`, 23 tests).* For every request that PASSED signature verification the hook writes one line, `[SMS_HOOK_TIMING] {json}`, to the ordinary application log. Durations use a monotonic clock (`performance.now`), in milliseconds at 0.1 ms resolution, each step measured independently: `signatureMs`; `claim` (ledger begin); `mark` (ledger mark-sending); `provider` (the Termii call, result accepted, rejected, unknown or threw); `finish` (ledger outcome write); and `totalMs` (the whole handler, entry to answer). Each step has `result` and `atCap`: `atCap` is true when the step took at least 95% of its own cap (claim 600 ms, mark 400 ms, outcome 300 ms, provider 3,500 ms), which is how a database timeout is told from a fast failure. Other fields: `v` (format version), `at` (ISO time), `n` (requests seen by this process), `up` (process uptime in seconds, to separate a freshly started process from a warm one), `status` (the HTTP answer), `path` (a fixed word: accepted_sent, already_accepted, in_progress, provider_rejected, provider_ambiguous, blocked_unknown_outcome, follower_wait_ended, ledger_unavailable, ledger_unavailable_before_send, not_active, invalid_payload, misconfigured), `mock`, `ledger` (memory, postgres or injected), `role` (leader, follower or cache) and `followerWaitMs`. A step that did not run has no field: an early failure shows only `signatureMs` and `totalMs`. Requests that fail signature verification, or arrive with no secret configured, write NO line, so nothing an unauthenticated caller sends can fill the log.

*What is never logged.* No OTP, phone number, email address, payload, signature, secret, API key, raw webhook id, hash of the id or provider reference: the line holds only numbers, fixed words and an ISO time. The test proves this across success, refusal, ambiguity, ledger failure and follower paths (searching all console output for the phone, code, id, signature, secret and provider reference, and allow-listing every field name), and a mutation that adds a phone number to the line makes it fail. No new analytics system or dependency was added.

*What did NOT change.* Timeout values (600, 400, 300 and 3,500 ms, the +100 ms hook slack, the 4,500 ms follower wait), leases (10 s and 15 s), the 360 s ledger window, the 300-second signature tolerance, state transitions, duplicate prevention, provider classification, HTTP answers and the retry policy. The test pins the constants, the 45-plus earlier hook tests still pass, the same request sequence gives the same statuses with the console silenced (200, 200, 502, 200, 504, 504), the hook answers identically when the logger itself throws, and the added cost is well under a millisecond per request. Launch, reliability, migration, device-edition and guard suites: 28 files, 586 tests passing before the summariser; `tsc` and the floating-promise check are clean. A broken `atCap` threshold also fails a test.

*Three different latencies. None proves another.* (1) `/health` read latency: `db.latencyMs` is ONE read of `profiles` from the Render process through supabase-js and PostgREST; it has no write, no commit and no ledger function. (2) Ledger RPC latency: `claim.ms`, `mark.ms` and `finish.ms`, each one call to a ledger function, measured inside the Render process; the claim includes an insert or locked read and a commit. (3) Full Auth Hook execution: `totalMs` is the HANDLER only. The deadline Supabase enforces runs from Supabase's side and also includes Supabase-to-Render network time, TLS, Render's own queueing and any cold start before the handler runs, none of which the handler can see. Only Supabase's own Auth log or an external stopwatch measures that.

*Constraint found while planning.* With `SMS_MOCK_MODE` on, the hook deliberately uses the per-process ledger and touches no database, so the timing lines then show `mock: true` and `ledger: memory`. The shared ledger runs only with `SMS_MOCK_MODE=false` and `HOOK_LEDGER=postgres`, which is live delivery. Measuring real ledger latency therefore needs either a real send per sample, or a small separate change (NOT made, needs approval) that lets `HOOK_LEDGER=postgres` run the ledger in mock mode without sending anything. The summariser warns when a sample set contains mock or memory-ledger rows.

*Hosted measurement protocol. Not authorised and not started. It begins only after SEPARATE approvals: the ledger migration (backup-first gate, tracked migration, applied to Chiuba-dev under the protocol), deployment of this instrumentation, hook creation, and, for real sends, the Sender ID and written live-delivery approval.*
1. Preconditions: service awake or always-on; `ledger: postgres` in the first lines; the migration verified present; the controlled-test plan above agreed; mock/live state recorded.
2. Collect: export the Render log for the test window; run `node backend/scripts/summarise-sms-hook-timing.js <file>`; it prints, for all, cold and warm requests, n, P50, P95, P99 and maximum for `totalMs`, `signatureMs`, claim, mark, provider and finish, the answers and paths, and how many steps hit their cap. Cold means the first request of a process or `up` under 120 seconds.
3. Cold versus warm: record separately (a) the wait before the handler runs, measured outside with a stopwatch on the first request after idle (15.2 seconds was observed on 16 December 2026 for `/health/live`), and (b) the handler's own `totalMs` for that first request and for the following requests.
4. Samples: warm sequential requests spaced a few seconds apart (enough for stable P95 and P99; a few hundred per condition, not the handful a device test gives), plus a short burst of different ids in parallel to observe contention, plus same-id duplicates. Real Supabase calls are limited by the per-number OTP limits and by cost, so a larger synthetic run (signed requests sent by a founder-run script that prompts for the secret privately) is a separate decision.
5. Degraded conditions: cannot be injected on the hosted service; instead record the time of day, the `up` value, any `atCap` steps and any 503 or 504, and repeat at different times. Local degraded-network figures from the disposable rehearsal are not hosted evidence.
6. Proposed acceptance criteria (a PROPOSAL for the founder, not a decision): no step `atCap` in at least 300 warm samples; claim, mark and finish P99 under half their caps; warm `totalMs` maximum below 4.0 seconds; every cold case recorded and, for any plan that sleeps, treated as a failure of the deadline.
7. Report: tables of the above, labelled hosted or local, with the sample size, the dates, whether the shared ledger was used, and the limits listed here. Do not use `/health` figures as ledger figures.

*Hosting assessment (a framework; nothing was purchased, upgraded or changed).* Finding: Render Free's observed 15.2-second cold start exceeds Supabase's 5-second Auth Hook deadline, so the first OTP after any idle period of 15 minutes or more fails regardless of any ledger setting. Options: (A) Always-on staging (a paid, non-sleeping instance): no cold start, so the measured distribution is the one customers would see, and it is the only option that can produce evidence about reliability; cost is a founder decision (prices not checked in this task). (B) Manually woken staging for controlled tests: the tester wakes the service first (open `/health/live` and wait), then runs the test inside the warm window. It supports a controlled device test and a warm-path measurement, but it does NOT show what happens to a customer after idle, what a restart, deploy or platform event does, how a 512 MB, 0.1 CPU instance behaves under real load, or whether warm-up effects such as the early 240 to 430 ms readings recur; it has no service guarantee, and a service that sleeps again mid-test invalidates the sample. (C) Production requirements: no sleeping, at least one instance always warm (two once the shared ledger is approved, so a deploy or restart does not stop sign-in), the region as close to Supabase as Render allows (Frankfurt; no Ireland region), alerting on `atCap` steps and on 503 and 504 answers, a measured P99 with margin under the 5-second deadline and a decision on the ledger caps from that data, and a tested wake or restart procedure. Manual waking is acceptable only for the controlled test; it must never be read as production reliability.

*Row G11* now has its instrumentation locally. It stays NOT PERFORMED: it still needs the approvals above and an always-on or freshly woken instance.

**Review findings 1 to 3 resolved locally (16 December 2026; uncommitted, not deployed, no migration applied, no provider or hosted call).** This supersedes the earlier statements in this section that the shared ledger is "selected only by `HOOK_LEDGER=postgres`" and that the per-process ledger is the default for live delivery.
- **Finding 1, CI:** `.github/workflows/ci.yml` now uses Node 22 in both `setup-node` steps (it was 20, which crashes supabase-js at import). Nothing else in the workflow changed (a test compares it with the committed version).
- **Finding 2, ledger configuration:** with `SMS_MOCK_MODE=false` the hook ledger must be chosen explicitly: `HOOK_LEDGER=postgres` (shared; needs the proposed migration) or `HOOK_LEDGER=memory` (one instance only; in production it additionally needs `HOOK_LEDGER_SINGLE_INSTANCE=true`). Unset, empty or mistyped (`Postgres`, `pg`) now REFUSES TO BOOT (`validateEnv`, exit 1, message names the variable, the migration and the choices, never a value), and if it ever reached the hook anyway the hook FAILS CLOSED (503, nothing claimed, nothing sent, log `reason=not_configured`) instead of silently using memory. With `HOOK_LEDGER=postgres` and live SMS the service runs one no-effect check at start-up (`sms_hook_mark_sending` for a sentinel id: an UPDATE that matches no row): a missing function or refused permission is fatal with a hint naming migration `20261216100000`; a timeout or other failure is only logged, because requests then fail closed anyway. Per-request failures now log a fixed reason (`missing_function`, `permission`, `timeout`, `error`, `not_configured`) and the timing line's claim step carries the same word. A thrown database call is now labelled `error`, not `timeout`. MOCK mode is unchanged: `HOOK_LEDGER` is ignored (a typo or `postgres` only produces a start-up warning), no database is touched, every existing test and local setup behaves as before. The cost: live local development must now set `HOOK_LEDGER=memory` deliberately; this is the point of the change.
- **Finding 3, summariser:** `scripts/summarise-sms-hook-timing.js` now reports per group (ledger type x mock flag) and never pools. Only `postgres` groups print claim, mark and finish percentiles (the only records that measure shared-ledger RPC time); `memory`, `injected`, `unconfigured`, `none` and unrecognised groups show handler-level figures labelled as NOT database timings; mock groups show no provider percentiles; a record with no mock flag is never treated as live; input with no PostgreSQL records says so. Malformed, incomplete and mixed input is skipped and counted, negative and non-finite durations are ignored, nothing is echoed back.
- **Tests:** `sms-hook-ledger-config.isolated.test.ts` and `sms-hook-timing-summary.isolated.test.ts` (new), plus updated duplicate and timing tests; mutation checks (memory fallback restored, pooling restored, boot refusal removed) each fail tests. Hosted ledger behaviour, the start-up check against a real database, and CI on GitHub remain UNVERIFIED.

**Final SMS hook policy, repository state and staging migration status (16 December 2026).** This SUPERSEDES the "HOOK_LEDGER=memory ... in production needs HOOK_LEDGER_SINGLE_INSTANCE=true" wording in the addendum above.
- **Policy implemented and tested locally.** Mock mode and safe local development may use the per-process ledger. LIVE SMS in PRODUCTION (`NODE_ENV` or `APP_ENV` says production) REQUIRES the shared PostgreSQL ledger: `HOOK_LEDGER=memory` is fatal at boot and fails closed at the hook even if everything else is set, `HOOK_LEDGER_SINGLE_INSTANCE` was removed and authorises nothing (it only produces a warning), unset or mistyped is fatal, and there is no fallback from the shared ledger to memory on any failure path (an unreachable, refused or incomplete shared ledger answers 503 and sends nothing). The provider is only called after the claim and the SENDING mark succeed in the shared ledger (a test records the call order: claim, mark, provider, outcome; and a refused mark stops before the provider). Timeouts, leases, SQL state transitions and provider outcome policy are unchanged. 29 tests in `sms-hook-ledger-config.isolated.test.ts`; mutation checks (production memory allowed at runtime; boot allows production memory) each fail tests.
- **Staging migration: NOT APPLIED. BLOCKED by the standing backup gate (runbook section 0.1 and 0.2).** Facts established read-only on 16 December 2026: the only project visible to the logged-in CLI account is `Chiuba-dev` (ref `pjvspgmciblnmmulkena`, region eu-west-1, ACTIVE_HEALTHY, PostgreSQL 17.6), the project the Render staging service uses; no other project exists in that account, so it cannot be confused with a production project. `public.sms_hook_deliveries` does not exist and there are 0 `sms_hook_*` functions; the four `rate_limit_*` functions and the four Supabase roles exist; 277 migrations are recorded as applied (latest `20261214130000`); `20261216100000` is not in the history. The repository file list and the hosted history do NOT match (1 repository file not recorded as applied: `20261104110000_financial_identity_dual_runs.sql`; 170 hosted versions with no file in this working tree), so a blanket `supabase db push` MUST NOT be used; only a targeted application of the single rehearsed file (SHA-256 prefix `82d7a63633cb75b7`, unchanged) followed by its history row is acceptable. Supabase-managed recovery points do not exist (backup list empty, point-in-time recovery disabled). The newest verified recovery point is `BKP-2026-11-29-01` (17 days old, not fresh). A fresh verified encrypted backup needs the founder's GnuPG passphrase, which the engineer must not touch. The migration therefore waits for ONE of: (a) the founder runs the backup ceremony and records it in `docs/BACKUP_REGISTER.md`, or (b) the founder records in this register an explicit written waiver of the fresh-backup gate for this additive-only migration (one new table and three functions, with a one-statement rollback).
- **Repository, CI and deployment.** Committed on `staging/render-free-20261215` in the commit that contains this entry. NOT pushed; GitHub CI (Node 22) NOT observed; NOT deployed (the deployment was ordered after the staging migration). The Render staging service therefore still runs the earlier commit `93c1ad8`, which has the original simultaneous-duplicate race, with all mocks ON and no live delivery.
- **State by level.** Implemented, locally tested and committed: the policy, the ledger, the timing, the summariser, the CI change. Disposable-database rehearsed: the SQL (earlier entry). Staging migration applied and verified: NO. Pushed: NO. Deployed: NO. Hosted verified: only the read-only facts above. Provider unverified. Physical-device unverified.

**CLOSURE EVIDENCE (16 December 2026): pushed, CI observed, staging migration applied and verified, deployed commit observed. NOT hosted-verified end to end, NOT provider-verified, NOT device-verified, NOT production-ready.**
- **Commits on `staging/render-free-20261215`.** `8a26e04` (the reviewed SMS hook work), `f4c00e4` (the narrow backup waiver, docs only), `b089a4b` (a CI test-infrastructure fix, below), and the closure commit that contains this entry. The remote head was `b089a4b` when CI and the deployment below were observed; the runtime code is identical in all of them (the later commits change docs, tests and one comment).
- **GitHub CI.** The workflow runs only on pull requests and on pushes to `master`, so pushing the branch started nothing. A draft pull request (#3, "DRAFT, DO NOT MERGE", base `master`) was opened solely to run it. Both workflow steps ran Node v22.23.5 (confirmed in the logs of both `setup-node` steps). Run 1 (`8a26e04`): failed. Run 2 (`b089a4b`, run 49848926942): `Backend typecheck`, `No floating promises` and `Environment-isolation tests` PASSED on Node 22; the offline suite: 320 files passed, 28 failed, 1 skipped; 5,663 tests passed, 32 failed. **All 11 SMS-workstream test files passed on GitHub (Linux, Node 22):** real-sms-env 5, referral-invite 8, sms-hook-duplicate 44, sms-hook-ledger-config 29, sms-hook-timing-summary 13, sms-hook-timing 20, staging-config 27, supabase-config 5, termii-email-hook 72, termii-local-server 37, termii-sms 12. **The workflow as a whole is still RED, for reasons that pre-date this work and are unrelated to it:** (a) 27 offline test files import app source from the repository root, whose `tsconfig.json` extends `expo/tsconfig.base`, a package the backend-only CI job does not install (`TSCONFIG_ERROR`, identical on 14 December before any SMS work; 349 files failed then, 25 now after `backend/tests/tsconfig.json` was added); (b) `str-submission-reference-migration` (1 test) fails locally and in CI because `admin.ts` already writes `submission_reference` while the test says it must not (a merge-state mismatch); (c) the `App typecheck` step fails on type errors in `backend/scripts/verify_group2_reliability_suite.ts` (`'account' is possibly 'null'`). These are recorded, not fixed, here. The repository has no branch protection, so no check is formally "required"; the founder's instruction to stop on a failing required check was applied to the checks that cover this commit (all green) and the unrelated red checks were disclosed.
- **Staging migration `20261216100000_sms_hook_deliveries`: APPLIED to Chiuba-dev (`pjvspgmciblnmmulkena`, eu-west-1, PostgreSQL 17.6) on 16 December 2026 at about 17:09 UTC under the narrow waiver `WAIVER-2026-12-16-01`.** Checks made immediately before: the linked project and the only project in the account are `Chiuba-dev`; the SQL file hash prefix `82d7a63633cb75b7` matched; the table and functions were absent and the version was not in the history. Method: ONE targeted request containing `BEGIN`, the rehearsed SQL byte for byte, one history row and `COMMIT` (no `supabase db push`; the 170 hosted-only versions and the one unrecorded repository file were not touched). The tracked file is now `supabase/migrations/20261216100000_sms_hook_deliveries.sql` (moved from `supabase/proposed`, byte-identical, so its header still says "PROPOSED ONLY": that text is historical and was deliberately not edited, so the hash proves what ran); the rollback is `supabase/proposed/20261216100000_sms_hook_deliveries.down.sql` (not run).
- **Hosted verification (read-only plus synthetic, rolled-back or cleaned).** Structure matches the rehearsal: 8 columns, primary key on `id_hash`, the two check constraints, 1 index, row-level security on with 0 policies, `anon` and `authenticated` hold no table privilege, `service_role` holds the Supabase default table privileges; three functions with the expected signatures, SECURITY DEFINER, `search_path` pinned, owner postgres, EXECUTE for `service_role` only. History: one row (version, name, 1 statement), 278 applied in total (277 before), no other row touched. Behaviour as `service_role` in one rolled-back transaction: 19 of 21 checks passed (claim, in-progress, wrong-owner refusals, start sending, second mark refused, outcome accepted, second finish refused, later claim reports accepted, invalid input raises `P0001`, and `anon` and `authenticated` each denied execute on all three functions and denied reading the table with `42501`); the 2 that failed were an artefact of the test (the lease-expiry checks ran inside one transaction, where `now()` does not advance), so lease expiry was re-tested across separate transactions: the old owner was refused after expiry, a new caller took over, the stale owner's later start and finish were refused; a synthetic row was deleted afterwards and the ledger holds 0 rows. The start-up check's database call (`sms_hook_mark_sending` for a sentinel id as `service_role`) answered `false` and created no row. NOT verified on hosted: the path through hosted PostgREST (schema cache, the anon key), the SENDING-lease branch (rehearsal-verified only), and the start-up check itself (it runs only for live SMS with `HOOK_LEDGER=postgres`).
- **Render staging deployment.** The deployment was not triggered by this engineer (no Render access from here). Observed afterwards: `GET /health` reports `version` `b089a4bc7efd0cca144e1fe9034b56c7f2f53f29`, i.e. the service runs that commit, `edition` staging, payment provider mock, database reachable; `/health/live` 200; the staging smoke script passed 8 of 8 (including an unsigned call to the SMS hook refused with 401). That the SMS mock switches are `true` and the Send SMS hook secret is set is inferred from earlier checks and the 401; the Render variables were not displayed or re-read. In mock mode the hook uses the per-process ledger, never calls the shared ledger or Termii, and `HOOK_LEDGER` is not required; the shared-ledger start-up check does not run there. Mock-mode safety was demonstrated locally (78 combinations, zero network attempts), not by a signed request to the hosted service (that needs the hook secret and a real Supabase request, both deferred to the device programme).
- **Still outstanding.** Render Free's measured 15.2-second cold start exceeds Supabase's 5-second hook deadline; no hosting plan was changed or purchased. The real Supabase-signed request, the real payload fields, the Sender ID, DND route and wallet, the email hook, hosted PostgREST access to the ledger, ledger latency from Render (use the timing lines), the pre-existing CI failures above, physical devices, and every standing-alert item.

## 8. Release gate

Production release is blocked until:

- [ ] **Founder End-to-End Acceptance Environment** (DEFERRED, mandatory before release approval): the founder has completed the 12-point hands-on test on their own phone. Scope, known blockers and conditions are in `CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md` under that name; they are not repeated here.
- [ ] Section 7A (Notifications — full product verification) is completed on Android **and** iPhone

- [ ] Section 7B (Airtime, Data, history, receipts and statements) is completed on Android **and** iPhone
- [ ] Section 7D (Two-PIN security: native build and device verification) is completed on Android **and** iPhone (rows 142–171), each row marked passed only with the evidence it lists, and the native build compiled on SDK 58; the backend/database half is in docs/launch/TWO_PIN_TRANSACTION_AUTH_LEDGER.md
- [ ] Section 7G (Supabase Send SMS hook: real signed request and Termii delivery) is completed on Android **and** iPhone, rows G1 to G11, after the Sender ID is approved and the founder has approved live delivery in writing
- [ ] Section 7C (Group invitation link) is completed on Android **and** iPhone (rows 114–141), each row marked passed only with the evidence it lists; the prerequisites at the top of 7C (association files and routing verified by `scripts/verify-invite-routing.js`, signed builds, store listings, production identifiers) are in place; and the agreed iPhone behaviour (tap the original link again after installing; no automatic recovery) is accepted or replaced by a decision
- [ ] Section 7.2 (support & push, REAL DEVICE / HUMAN VERIFICATION) is completed in full
- [ ] Section 7.3 (LAUNCH OPERATIONS VERIFICATION) is completed in full
- [ ] **Decision Snapshots — Mandatory Pre-Release Verification** (top of this document) is completed in full, the production database has migration `20261101100000`, and `ENABLE_DECISION_SNAPSHOTS=true` is set through the approved release procedure (the production boot gate refuses to start otherwise)

- [ ] Every checklist item above is passed (or consciously accepted) on a physical Android device
- [ ] Every checklist item above is passed (or consciously accepted) on a physical iPhone
- [ ] All issues found are fixed, re-tested on device, and logged
- [ ] The founder signs off personally

Sign-off: ____________________  Date: ____________

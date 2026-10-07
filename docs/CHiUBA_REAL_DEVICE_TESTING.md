# CHiUBA — Real-Device Testing (Required Final Gate)

**Status:** Required final gate before production release. CHiUBA does not ship until this checklist has been completed by the founder, personally, on physical devices.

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

## 8. Release gate

Production release is blocked until:

- [ ] Section 7A (Notifications — full product verification) is completed on Android **and** iPhone

- [ ] Section 7B (Airtime, Data, history, receipts and statements) is completed on Android **and** iPhone
- [ ] Section 7.2 (support & push, REAL DEVICE / HUMAN VERIFICATION) is completed in full
- [ ] Section 7.3 (LAUNCH OPERATIONS VERIFICATION) is completed in full

- [ ] Every checklist item above is passed (or consciously accepted) on a physical Android device
- [ ] Every checklist item above is passed (or consciously accepted) on a physical iPhone
- [ ] All issues found are fixed, re-tested on device, and logged
- [ ] The founder signs off personally

Sign-off: ____________________  Date: ____________

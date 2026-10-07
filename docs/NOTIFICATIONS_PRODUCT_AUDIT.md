# CHiUBA — Notifications: product audit (2026-10-07)

Scope: backend event → notification → queue → delivery → device → tap → destination, plus the in-app inbox. Methodology: P0 → P1 → P2 → real-device gate → final gap audit. Device checks live in `docs/CHiUBA_REAL_DEVICE_TESTING.md` §7A. Nothing here claims a physical-device result.

## 1. System map (what exists)

| Layer | Where | Notes |
|---|---|---|
| Source events | `events` table, `emitEvent()` (~164 call sites) | `eventProcessor.ts` (scheduled every minute) turns pending events into notifications |
| Event → canonical ID | `notificationEventMapping.ts` | ~95 raw event types mapped; unmapped types produce no notification (by design) |
| Decision | `notificationDecisionEngine.ts` | should-we-generate gate, preference gate, dedup (`dedup_key` unique), quiet hours, frequency cap (low tier), channel plan |
| Storage | `notifications`, `notification_deliveries`, `notification_suppressions`, `notification_dead_letter`, `notification_preferences`, `device_tokens` | `read_at` on `notifications` is the single read-state source |
| Dispatch | `notificationQueue.ts` (job `notification_dispatch`, every minute) | retry ladder per tier, escalation push→SMS→WhatsApp, expiry, dead-letter for Critical |
| Providers | `notificationProviders.ts` | Push = Expo; SMS/Email = Termii; WhatsApp mock-only; all mock until `*_MOCK_MODE=false` |
| Inbox API | `routes/notifications.ts` | list, unread-count, read, read-all, preferences, deep-link, push-token register/deactivate |
| App | `pushRegistration.ts`, `pushNavigation.ts`, `pushDeepLink.ts` (new), `NotificationInboxScreen`, `NotificationsScreen`, `App.tsx` | token registered from Home; tap handling resolved server-side |
| Ops visibility | `supportDeliveryHealth.ts` (support events), dead-letter → `system_events_aggregated` (Critical) | |

Channels in use per tier: Critical/High = push → SMS (→ WhatsApp for Critical); Normal/Low = in-app + push. Email only for RL-01 and SR-13.

## 2. Notification matrix (journeys that actually exist)

Status vocabulary: Implemented / Partial / Missing; verification: CODE = code-verified against the real dev database, DEVICE = real device required, EXT = external provider.

| Journey | Trigger (raw event → ID) | Channel | Recipient | Tap destination | Status |
|---|---|---|---|---|---|
| Support ticket created/replied/status/resolved/taking-longer | `support_ticket_*` → SC-* | push + in-app | customer | Ticket Detail | Implemented · CODE · DEVICE |
| Support: staff-facing (SC-03/06/07/08) | — | none (internal-only) | staff | — | Missing by design — staff watch the ops dashboard (launch-ops item) |
| Deposit / transfer sent / received / failed | `transfer_completed`, `transfer_failed` → MM-01…05 | push + in-app | account holder | Activity | Implemented · CODE · DEVICE |
| Withdrawal completed / reversed / manual review | → MM-06/07/08 | push (+SMS escalation) | user | Activity | Implemented · CODE · DEVICE |
| Airtime / data / bill confirmed, failed, reversed, review | → MM-09…13, 27 | push + in-app | user | Activity | Implemented · CODE · DEVICE |
| Chargeback opened / resolved | → MM-23/24 | push + in-app | user | Activity | Implemented · CODE · DEVICE |
| Low balance, large deposit, stuck pending, summaries | MM-14/16/17/18/22 | push/in-app | user | Activity (MM) | Implemented · CODE · DEVICE |
| Scheduled airtime executed / failed | MM-25/26 | push/in-app | user | Activity | Implemented · CODE · DEVICE |
| Group contribution paid / missed / due / recovered | GS-* | push + in-app | member / leader | Group Dashboard | Implemented · CODE · DEVICE |
| Group payout (requested/completed/failed/delayed/turn approaching) | GS-* | push + in-app | member | Group Dashboard | Implemented · CODE · DEVICE |
| Group lifecycle (created/joined/left/removed/invited/dissolved/leader change) | GS-* | push + in-app | members | Group Dashboard | Implemented · CODE · DEVICE |
| Emergency Fund (credited, disbursed, debt, covered default, reserve low) | GS-19…24, 44…48, RL-05/06 | push + in-app | members | Emergency Fund | Implemented · CODE · DEVICE |
| KYC submitted / approved / rejected, tier changes | IG-* | push + in-app | user | BVN/NIN | Implemented · CODE · DEVICE |
| Security: new device, device registered/removed, PIN/biometric changed, new location, reauth, restricted | SR-* | push → SMS (Critical bypasses quiet hours); email for PIN change | user | **Security screen (added)** | Implemented · CODE · DEVICE |
| Account frozen / unfrozen, fraud flag resolved | SR-05/06/07 | push → SMS | user | Security screen (added) | Implemented · CODE · DEVICE |
| Referral / reward / milestones / birthdays / anniversaries / re-engagement | RL-*, ref events | in-app + push (low) | user | Inbox (no target) | Implemented · CODE · DEVICE |
| Broadcasts / incident notices | `broadcasts.ts` | per recipient | users | Inbox | Implemented · CODE |
| Ops alerts (reconciliation, treasury, AI) | `alertOpsAdmins` | admin channels | staff | — | Implemented · CODE |
| Real SMS | Termii | sms | user | — | EXT — Sender ID approval pending |
| Real push | Expo + FCM/APNs | push | user | — | EXT — Firebase / APNs credentials not configured |
| WhatsApp | none | — | — | — | EXT — no provider decision |

## 3. P0 — must work for the product to be safe

| P0 item | Finding | Status |
|---|---|---|
| Event creates a stored notification, never silently lost | Dedup by DB constraint, failed sends retried, expiry recorded, Critical dead-lettered | already implemented · CODE |
| Correct ownership of inbox rows | all list/read/unread routes filter by `user_id` | already implemented · CODE |
| Tapped push resolves only the caller's own notification | `GET /:id/deep-link` scoped by `user_id` → 404 for others | already implemented; now covered by a test · CODE |
| **Malformed notification id fails safely** | non-UUID ids caused a Postgres error → **HTTP 500** | **GAP → FIXED** (404) · CODE |
| Push token registered to the right user; moves between users; deactivated on logout | upsert on unique token; DELETE deactivates | already implemented · CODE · DEVICE |
| **Tap opens the right destination** | only support tickets deep-linked; group, Emergency Fund, KYC, money notifications all dumped the user on the inbox | **GAP → FIXED** (shared mapper `pushDeepLink.ts`) · CODE · DEVICE |
| **Security notifications have a destination** | SR-* had no deep link | **GAP → FIXED** (Security screen) · CODE · DEVICE |
| **User can switch off Critical security alerts** | the "Security Alerts" toggle wrote a disabling preference, which suppresses SR-* notifications entirely (not even stored) | **GAP → FIXED** (always-on: PATCH rejected with 400, GET reports true, toggle locked in UI) · CODE · DEVICE |
| Locked / logged-out user cannot bypass auth via a tap | tap held pending until the route is outside the auth-flow set; session-ended resets to `GetStarted` (in the set) | already implemented · CODE · DEVICE |
| Cold-start tap preserved | `getLastNotificationResponseAsync` + pending target | already implemented · DEVICE |
| **Transient failure when following a tap lost the tap** | any error (including offline) dropped it | **GAP → FIXED** (kept pending, ≤3 retries on later navigation; 4xx still dropped) · CODE · DEVICE |
| Read/unread behaves correctly | idempotent `read_at` update; tap marks read | already implemented · CODE |
| Payload carries no sensitive data beyond the message | payload = `{notificationId}` only; the *body text* is the rendered message | partly — see §6 gap R-1 |

## 4. P1 — reliability and edge cases

| Item | Finding | Status |
|---|---|---|
| **Multiple devices** | push went to only the single most-recently-seen token; one stale/dead newest token blocked every other device | **GAP → FIXED** — push now goes to up to 5 active tokens; sent if any accepts · CODE |
| **Replay of the last tap on later launches** | last-response record never cleared | **FIXED** (`clearLastNotificationResponse`) · DEVICE |
| **Android delivery priority / sound / channel** | payload had none: Doze delay, silent iPhone banner, no heads-up | **FIXED** (priority high for Critical/High, `sound`, `channelId`, channel importance HIGH) · DEVICE |
| Duplicate prevention / concurrency | `dedup_key` unique constraint + idempotent read | already implemented · CODE |
| Retries, retry exhaustion, escalation, expiry, quiet hours | existing suites (retry-and-escalation, expiry, quiet-hours, worker-crash-recovery, dedup-and-replay) | already implemented · CODE |
| Stuck notifications / queue backlog visibility | support events monitored; other categories only via Critical dead-letter | partly — see §6 gap R-3 |
| Stale tokens | provider "DeviceNotRegistered" in the send response deactivates the token; Expo normally reports it in *receipts*, which are not polled | partly — see §6 gap R-2 |
| Deleted/closed resource on tap | server link is computed from the source event; destination screens handle their own load errors | DEVICE (§7A row 20) |
| Notification ordering | inbox ordered by `created_at` desc | already implemented · CODE |

## 5. P2 — polish (only genuine items at this stage)

| Item | Decision |
|---|---|
| Security Alerts toggle copy + lock state | **Done** with the P0 fix ("Always on") |
| App-icon badge count | Not set (no unread-count badge). Future (P2) |
| Notification title is always "CHiUBA" | Registry name exists as the inbox title; showing it on the push too is a wording/product choice. Future (P2) |
| Re-prompt / "turn on notifications" shortcut after the user denied permission | Future (P2) |
| Other mandatory-alert categories (e.g. transaction alerts) | Product/compliance decision — left user-controllable. Future |
| Per-user quiet-hours window | Already documented as a future gap in the notification architecture |

## 6. Final gap audit

**1. IMPLEMENTED + VERIFIED (against the real dev database, automated):** user-scoped inbox/read state; ownership + malformed-id handling of tapped-push resolution; always-on security alerts; push fan-out to all active devices and priority; deep-link mapping (server resolver + app mapper); retry / escalation / dead-letter / expiry / dedup / quiet hours (existing suite).

**2. IMPLEMENTED + CODE-VERIFIED (typecheck / reading only):** app tap-handling flow in `pushNavigation.ts` (pending-until-unlocked, transient retry, last-response clearing), Android channel importance, locked toggle UI, Security case in the inbox screen.

**3. REAL DEVICE / HUMAN VERIFICATION REQUIRED:** everything in `CHiUBA_REAL_DEVICE_TESTING.md` §7A (permission prompt, registration, foreground/background/killed delivery, heads-up/sound, tap destinations in all three launch states, lock/PIN gate, logout/token moves, reinstall, multi-device, quiet hours, lock-screen content).

**4. EXTERNAL PROVIDER BLOCKER:** real push needs Firebase/FCM (Android) and APNs (iPhone) credentials; real SMS needs the Termii Sender ID; WhatsApp has no provider; real email needs the Termii template configuration.

**5. KNOWN P2 / FUTURE:** badge count; push title wording; permission re-prompt; per-user quiet hours; other mandatory categories.

**6. ACTUAL IMPLEMENTATION GAPS (as found on 2026-10-07 — all five were addressed in the follow-up pass recorded in section 7 below):**
- **R-1 Lock-screen content.** The push body is the full rendered message (amounts, names). Whether to redact it on the lock screen is a product/privacy decision. Not changed.
- **R-2 Expo push receipts are never checked.** "Sent" means Expo accepted the message, not that a device got it, and dead tokens usually surface only in receipts, so they stay active until a later send reports them. Mitigated (not solved) by the multi-device fan-out. Fixing it needs somewhere to store the Expo ticket id plus a receipt-polling job — a schema + scheduler addition, so left for approval.
- **R-3 Delivery-health alerts only cover support notifications** (plus Critical dead-letters). A High-tier money notification that never delivers raises no ops alert. Extending `supportDeliveryHealth` to money/security categories is an additive change to a frozen observer — left for approval.
- **R-4 Offline logout.** If logout cannot reach the server, the old account's token stays active on that phone until the next account registers it or a send to it fails; until then pushes for the old account may display on the lock screen. (Tapping them still cannot reveal data: the server returns "not found" for another user.)
- **R-5 Staff are not notified** of new support tickets/replies (SC-03/06/07/08 are internal-only). Already recorded as a launch-operations item in the real-device doc.

## 7. Remaining-gap pass (R-1 … R-5) — outcome

| Gap | Decision | What now exists | Verified by |
|---|---|---|---|
| R-1 lock-screen privacy | Fix now | Everything that leaves the app (push, SMS, WhatsApp, email) carries amount-free copy: 48 hand-written lock-screen versions (`lockScreenPrivacy.ts`) that keep the name/context, plus a hard safety net that replaces any text still containing an amount with a generic line. The in-app inbox keeps the full message. The push `data` payload is only the notification id. | automated (7 tests); lock-screen appearance = real device |
| R-2 delivery truth | Fix now (schema justified) | Expo's ticket id is stored per device (`notification_push_receipts`); a 5-minute job reads Expo receipts, marks a delivery provider-confirmed (`delivered`) on a receipt `ok`, switches off `DeviceNotRegistered` tokens, and escalates a push every device rejected (push → SMS → dead-letter as before). Boundary: a receipt proves Expo/APNs/FCM accepted it, **not** that a screen showed it. | automated with the provider seam mocked (5 tests); real Expo receipts + display = real device |
| R-3 money-notification visibility | Fix now | A High/Critical money notification that runs out of channels raises one open `money_notification_undelivered` alert at the moment it happens; a 15-minute job catches ones stuck unsent for 30+ min; 5+ in an hour raises one high-severity `money_notification_failure_spike`. Transient failures (retries) raise nothing. Surfaced on the ops System Health page (same observer path as support alerts). | automated (3 tests) |
| R-4 offline logout / stale token | Fix now (security) | Registration issues a random release secret (only its SHA-256 is stored). Signing out by any route (`clearSession()`: logout, switch account, session ended, wrong device, delete account) and every app start with no one signed in releases the token via a public, rate-limited endpoint that needs only token + secret — no session. Wrong/stale/missing secrets do nothing and answer identically to success. Every registration rotates the secret, so an old pending release can never switch off a newer registration (the next person to sign in on the phone). Other devices are untouched. | automated (8 tests); on-device sequence = real device |
| R-5 staff awareness | Fix now (approach refined) | `GET /support/admin/attention` (tickets that are new, or whose last message is the customer's), an ops-dashboard badge on Tickets + tab-title count + "Waiting" tags + banner, and a 10-minute job raising `support_ticket_awaiting_staff` (30+ min) and `support_queue_backlog` (10+). Staff push was not chosen (R-041 in RECOMMENDATIONS.md). | automated for the logic (6 tests); dashboard UI typechecks only — look at it in a browser |

Residual risks (honest): between an offline logout and the app's next start with internet, the old account's pushes can still reach that phone's lock screen — now with no amounts (R-1) and no way to open another account's data (the server resolves taps per user). Money-notification alerts reach the ops dashboard, not a person's phone. A receipt `ok` is not proof of display.

# CHiUBA LAUNCH TRIGGER REGISTER

**Highest-priority launch-control document.** Every mechanism that can activate, enable, disable, change or automatically roll out functionality is listed here. Referenced from `docs/PRODUCTION_READINESS.md` and the final launch checklist. Last verified: **2026-11-06** (code at the commit that contains this file; Chiuba-dev database read-only).

> ## LAUNCH-DAY INSTRUCTION
> **Before opening Chiuba to real customers, review every entry in this document and explicitly approve each permitted activation. No automatic activation is assumed to be authorised.**
> An entry that is not explicitly approved stays OFF. Approval is recorded by naming the switch in `LAUNCH_ACTIVATIONS_APPROVED` (section 9); in production the system **refuses to boot** if an activation switch is on without that named approval. Naming a switch approves it but never turns it on: approval and activation are separate acts.

## 0. The founder rule this register enforces
1. **User activity may create evidence and data. It must never grant permission to activate downstream functionality.** Nothing turns itself on because people register, log in, join a group, contribute or are paid.
2. **Audit records are not activation.** An append-only record (a decision snapshot, an obligation event, a history row, an evaluation record) is *evidence*. No decision consumer reads those tables to decide anything (section 6; proven by a source-guard test).
3. **Unapproved mechanisms stay OFF.** The default of every switch below is OFF/unset, and nothing in the repository sets one.
4. **Do not enable anything merely to satisfy a checklist.**

## 1. Current state at a glance (2026-11-06)
| Group | State | Evidence |
|---|---|---|
| Six Financial Intelligence consumers | **OFF** | `OBLIGATION_RESOLVER_*` unset in `backend/.env` and the shell; code default false |
| `INTELLIGENCE_AUTO_ACTIVATION` | **OFF** | unset; `intelligence_activation_log` has 0 rows |
| `TRUST_THREE_STATE_ENFORCEMENT` | **OFF** | unset |
| `ENABLE_DECISION_SNAPSHOTS` (application recorders) | **OFF on Chiuba-dev** — but **required ON by the production boot gate** (**requirement approved by the founder 2026-11-06; runtime activation deferred to the pre-launch step**, section 2.5) | unset; `productionReadinessGate.ts` |
| `INTELLIGENCE_EVALUATION_LOG` | **OFF** | unset; table exists on Chiuba-dev with 0 rows |
| Group admission: `ENABLE_GROUP_INVITATIONS`, `ENABLE_PUBLIC_GROUP_JOINING` | **OFF (code constants)** — **as shipped nobody can join a group** (decision needed, section 2.9) | `groupSavingsConfig.ts` |
| `VFD_MOCK_MODE` | **true** (mock) | `backend/.env` |
| Scheduler | **ON whenever the backend process runs** | `SCHEDULER_ENABLED` unset = on |
| Customer notification providers | **mock** on Chiuba-dev (`SMS/EMAIL/PUSH/GEO/OTP_MOCK_MODE=true`) | `backend/.env` |
| Production Supabase project | **does not exist yet** | `supabase projects list` shows Chiuba-dev only |

## 2. Feature flags and activation switches
Each entry: **(1)** name and location · **(2)** what it activates · **(3)** current state · **(4)** default · **(5)** mode · **(6)** exact condition · **(7)** prerequisites · **(8)** effects · **(9)** how to verify · **(10)** how to disable/roll back · **(11)** who approves · **(12)** permitted at launch.

### 2.1 The six obligation-intelligence consumers (one entry per switch; shared fields below)
| Switch (all in `lib/obligationAssessment.ts`, `RESOLVER_SWITCH_ENV`) | (2) What it changes when ON | (8) Effect on customers / funds / decisions |
|---|---|---|
| `OBLIGATION_RESOLVER_REMOVAL` | member removal after missed contributions reads dated evidence instead of the legacy counter | **a member can be removed or kept differently**; affects a customer's membership and access to a group's pool |
| `OBLIGATION_RESOLVER_RANKING` | payout-order ranking reads corrected group-behaviour inputs | **changes who is paid first**; money timing for every member |
| `OBLIGATION_RESOLVER_GROUP_BEHAVIOR` | Group Behaviour score reads dated evidence | changes a stored behaviour score used downstream |
| `OBLIGATION_RESOLVER_GROUP_HEALTH` | Group Health reads dated evidence | changes `group_health_score`, which gates early payout (>= 60) |
| `OBLIGATION_RESOLVER_PROMOTION` | promotion-on-default swap reads dated evidence | **can move a scheduled recipient later in the order** |
| `OBLIGATION_RESOLVER_EARLY_PAYOUT` | early-payout eligibility reads dated evidence | **grants or blocks an early payout**; customer funds timing |
- **(3) Current state:** OFF, all six. **(4) Default:** OFF (only the exact string `"true"` turns one on; `"false"` is an explicit kill switch). **(5) Mode:** manual only — *or* automatic if `INTELLIGENCE_AUTO_ACTIVATION=true` (section 2.2).
- **(6) Condition:** the env value is `"true"`; or the value is unset AND `INTELLIGENCE_AUTO_ACTIVATION=true` AND the latest `intelligence_activation_log` row for that consumer says `activated`. A unset/false value with auto-activation unset → never active; any failure reading → inactive (fail closed).
- **(7) Prerequisites (all must be true before anyone approves):** reliable dated obligations (>= 3 decided per member, not baseline snapshots); no unexplained counter drift; **an appointed recorder and a different appointed confirmer holding explicit attribution keys** (currently nobody is appointed); the per-consumer readiness report shows ready; a founder decision for that consumer.
- **(9) Verify:** `env | grep OBLIGATION_RESOLVER`; `GET /admin/intelligence/readiness` (read-only, counts only); SQL `select consumer, decision, decided_at from intelligence_activation_log order by id desc;` (0 rows today).
- **(10) Disable:** set the switch to `"false"` (explicit kill) or unset it and restart; if it was activated automatically, also unset `INTELLIGENCE_AUTO_ACTIVATION`. Rollback is immediate: each consumer falls back to its legacy logic.
- **(11) Approver:** the founder, per consumer, individually. **(12) At launch: NO** — none is permitted; each needs real customer evidence first.

### 2.2 `INTELLIGENCE_AUTO_ACTIVATION` (`lib/intelligenceActivation.ts`)
(2) Lets the readiness mechanism record "activated" decisions in `intelligence_activation_log` and lets a consumer follow that log. (3) **OFF.** (4) OFF. (5) **Automatic** — event-driven (after missed-contribution detection, `onEvidenceEvent`) and on demand (`POST /admin/intelligence/readiness/evaluate`, which only *reports* while this is off). (6) switch `"true"` AND all four readiness conditions hold for that consumer. (7) as 2.1. (8) would let consumers switch themselves on as evidence accumulates — **this is exactly what the founder rule forbids**. (9) `env | grep INTELLIGENCE_AUTO`; `select count(*) from intelligence_activation_log;`. (10) unset and restart; consumers revert to their own switches. (11) Founder. **(12) At launch: NO. Never as an unattended automatic mechanism.** Production boot refuses it unless named in `LAUNCH_ACTIVATIONS_APPROVED`.

### 2.3 `OBLIGATION_RESOLVER_OBSERVE` (`lib/obligationAssessment.ts`)
(2) Shadow comparison: computes what the resolver *would* decide next to the legacy decision and returns the comparison for logging; it is a pure function (no database write) and **changes no decision**. (3) OFF. (4) OFF. (5) manual. (6) `"true"`. (7) none. (8) extra reads/log lines; no customer effect. (9) `env | grep OBSERVE`. (10) unset. (11) Founder. **(12) Optional; not required at launch; default OFF.**

### 2.4 `TRUST_THREE_STATE_ENFORCEMENT` (`lib/trustThreeState.ts`; read by `rules.ts`, `payoutEngine.ts`, `decisionSnapshots.ts`)
(2) Withholds a Trust band (T1–T5) when any Trust input is not measured; consumers skip the Trust criterion instead of reading "lowest band". (3) **OFF.** (4) OFF. (5) manual. (6) `"true"`. (7) **Real customer evidence**: on Chiuba-dev 3,029 of 3,033 Trust rows are insufficient, so enabling it now would remove the band from nearly everyone. (8) changes who holds a Trust band, the group-creation check and the payout tie-break. (9) `env | grep TRUST_THREE`; `backend/scripts/stage3b_trust_three_state_readiness.sql`. (10) unset. (11) Founder. **(12) At launch: NO.** (Independent of this: the Trust write path already stores early payout / emergency access / loan limit as *not granted* when evidence is insufficient.)

### 2.5 `ENABLE_DECISION_SNAPSHOTS` (`lib/decisionSnapshots.ts`; required by `productionReadinessGate.ts`) — investigated 2026-11-06
(2) Turns on the **application-level recorders** of decision snapshots. Exactly what changes when it is `"true"`: **(a)** group activation (`POST /groups/:id/activate`) decides the payout order through `decidePayoutOrderRecorded` (one consistent database read, the SAME ranking arithmetic as `rankPayoutOrder`) and stores it; **(b)** `enforceRulesRecorded` records the eligibility/leadership decision at group create, join (incl. admission, invitation, renewal, migration paths) and leadership transfer, with `enforceRules` still the sole authority; **(c)** leader succession records its ranking and candidate decisions; **(d)** the scheduled Trust gap check (`decisionSnapshotMonitor`) runs; **(e)** `findOriginatingRankingDecision` links a payout to its recorded ranking (read-only, never gates a payout). (3) OFF on Chiuba-dev. (4) OFF. (5) manual. (6) `"true"`. (7) migrations `20261101100000` and `20261105110000` on the database. (8) **It records; it decides nothing.** It reads no consumer switch (`OBLIGATION_RESOLVER_*`, `INTELLIGENCE_AUTO_ACTIVATION`, `TRUST_THREE_STATE_ENFORCEMENT`), changes no score, weight, threshold, band or rule, and cannot turn ranking, early payout, promotion, lending or eligibility policy on (guard tests: `backend/tests/launch`). **The one real behavioural risk is availability, not policy:** it is fail-closed. If the snapshot cannot be saved, group activation answers 503 `DECISION_SNAPSHOT_UNAVAILABLE` (nothing written) and an *approving* eligibility/leadership decision throws instead of being granted; a *refusal* and the automatic removal of a defaulting leader are not blocked by a recording failure. (9) `env | grep ENABLE_DECISION_SNAPSHOTS`. (10) unset. (11) Founder.
**Founder approval 2026-11-06 (audit-recording requirement; NOT runtime activation):** approved, with the conditions recorded in register D-S2-09 (consumers stay OFF, no rule/Trust/threshold change, fail-closed preserved, no silent activation). **Current runtime state: OFF on Chiuba-dev (evidence: `ENABLE_DECISION_SNAPSHOTS` is unset in `backend/.env`; the scheduled gap check reports `disabled`).** Activation authorised now: **no**. Future activation condition: production only, in a separate explicit launch-readiness step after the Stage 2 verification (`docs/CHiUBA_REAL_DEVICE_TESTING.md`), named in `LAUNCH_ACTIVATIONS_APPROVED`. Remaining limitation: retention of stored records (D-S2-06, counsel) is undecided.
**Why the production gate requires it ON:** founder instruction of 2026-11-01 (register D-S2-12): a production release must not silently ship without decision records, so `NODE_ENV=production` refuses to boot unless it is exactly `"true"` and the `decision-snapshots-verified` attestation is present; the approval backstop (section 9) additionally requires it to be named in `LAUNCH_ACTIVATIONS_APPROVED`. The gate does not turn it on: it only refuses to start without it. **Nothing is enabled to pass a boot check.** (12) Founder decision made 2026-11-06 (above): requirement approved, runtime activation deferred to the pre-launch step; the earlier D-S2-09/D-S2-12 conflict is reconciled in the register.
**Database trigger (independent of this switch):** `trg_trust_engine_decision_snapshot` → `capture_trust_change_snapshot` is enabled on `trust_engine` regardless of the environment switch (the function does not read it). It inserts only into `decision_snapshots` / `decision_snapshot_failures`, and on any error records a failure row and lets the Trust write continue (fail-open), so it cannot block or alter a Trust update. Verified live on Chiuba-dev 2026-11-06: 234 snapshots (122 `trust_band_change`, 112 `trust_maturity_change`, all 2026-11-05; category label "promotion" is a record label, not a promotion decision), 0 failures, append-only guard triggers enabled (`A`) on all four snapshot tables.

### 2.6 `ENABLE_DECISION_EXPLANATIONS` (`lib/decisionExplanations.ts`)
(2) Exposes the admin "explain this decision" route (answers 404 as if absent while off). (3) OFF. (4) OFF. (5) manual. (6) `"true"` and a super-admin holding `view_decisions`. (7) explanation-access and retention decisions (D-S2-06/07). (8) staff can read stored decision explanations. (9) `env | grep ENABLE_DECISION_EXPLANATIONS`. (10) unset. (11) Founder. **(12) At launch: NO.**

### 2.7 `INTELLIGENCE_EVALUATION_LOG` (`lib/intelligenceActivation.ts` `recordEvaluation`)
(2) Records every readiness *evaluation* (counts only, one row per consumer/result/day) in `intelligence_activation_evaluations`. (3) OFF. (4) OFF. (5) manual. (6) `"true"`. (7) migration `20261105100000` (applied to Chiuba-dev). (8) none on customers; fail-soft; cannot activate anything (verified). (9) env; `select count(*) from intelligence_activation_evaluations;`. (10) unset. (11) Founder. **(12) Optional; may be approved for observability; not required.**

### 2.8 AI operational layer: `AI_EXTERNAL_ESCALATION_ENABLED`, `AI_MOCK_MODE` (`lib/ai/*`)
(2) `AI_EXTERNAL_ESCALATION_ENABLED=true` lets AI findings escalate outside the dashboard; `AI_MOCK_MODE=false` + `ANTHROPIC_API_KEY` selects the real AI provider (otherwise a mock). (3) OFF / mock. (4) OFF / mock. (5) manual. (6) exact strings above. (7) the recorded high-priority gate before a real provider (F9). (8) observer-only layer; escalation could notify staff externally. (9) env. (10) unset. (11) Founder. **(12) At launch: NO.** (The `ai_event_consumer` job still runs, in observer/mock mode.)

### 2.9 Code-level customer feature flags (`config/groupSavingsConfig.ts`; changing one needs a code change and deploy)
| Flag | Now | What it switches | Condition to enable | Permitted at launch |
|---|---|---|---|---|
| `ENABLE_GROUP_INVITATIONS` | **false** | leader-invitation subsystem: invite a person, they accept in the app; also the invitation-link routes | link configuration (store addresses, bundle ids, signing fingerprints — the production gate refuses to boot if this is on and they are missing); real-device tests of the invitation journey (pending) | **Founder decision required — without it no one can be admitted to a group** |
| `ENABLE_PUBLIC_GROUP_JOINING` | **false** | self-service join by code and join requests | founder policy (launch policy admits only by invitation or approved migration) | NO (policy) |
| `ENABLE_GROUP_RENEWAL` | **false** | a completed group can run another rotation | migration applied and tested; scoring change approved | NO |
| `ENABLE_PAID_EARLY_ACCESS` | **false** | charging for early access | fee, destination and refund policy all open | NO |
Verify: read the file at the deployed commit. Roll back: set to `false` and deploy. Approver: founder.

### 2.10 Provider mock modes (they decide whether real money moves and whether real customers are messaged)
| Switch | Chiuba-dev now | Production rule in code | Effect when real | Permitted at launch |
|---|---|---|---|---|
| `VFD_MOCK_MODE` | `true` | **must be explicitly `"false"`** (`validateEnv`) | real transfers, withdrawals, bills, airtime | only after D-S1-08 (VFD answers + sandbox proof) and a separate go |
| `SMS_MOCK_MODE`, `EMAIL_MOCK_MODE`, `PUSH_MOCK_MODE`, `WHATSAPP_MOCK_MODE` | `true` | may stay mock unless set `"false"` (then keys are required) | real customer notifications | founder approval of the notification wording (GS-51) and templates |
| `SMS_MOCK_MODE=false` + `TERMII_API_KEY` + `TERMII_SENDER_ID` | `true` / key set / **sender ID empty** | `"false"` requires key and sender ID (`validateEnv`) | real customer SMS through Termii. Sending is **provider acceptance only**; delivery is checked separately (`getSMSDeliveryStatus`) | interim sender ID decision below; GS-51 wording approval |
| `SUPABASE_SEND_SMS_HOOK_SECRET`, `SMS_OTP_EXPIRY_MINUTES`, hosted Supabase Auth → Hooks → **Send SMS** | not configured | hook refuses (500, sends nothing) without the secret; refuses without the expiry | OTP codes delivered through Termii (`POST /hooks/supabase/send-sms`, signature-verified). Supabase still generates, expires, rate-limits and verifies the code | **Hosted setting: not applied anywhere.** Needs a publicly reachable HTTPS URL for the backend, the generated hook secret, and the Supabase OTP expiry copied into `SMS_OTP_EXPIRY_MINUTES`. Enabling it is a deliberate Chiuba-dev (later production) change |
| `OTP_MOCK_MODE` | `true` | **refused outside development** | real OTP login | required real at launch |
| `GEO_MOCK_MODE`, `SANCTIONS_MOCK_MODE` (default mock unless `"false"`) | mock | mock unless set | real geolocation / sanctions screening | compliance decision for sanctions |
Verify: `env | grep MOCK_MODE`. Disable: set `"true"` (only possible outside production for OTP). Approver: founder (+ provider readiness).

### 2.11 Operational controls that change availability
| Switch | Default | Effect | Note |
|---|---|---|---|
| `SCHEDULER_ENABLED` | on (only `"false"` turns it off) | runs **all** scheduled jobs (section 3) in this process | the only global kill switch for jobs; there is no per-job switch |
| `RATE_LIMIT_DEV_BYPASS` | off | relaxes rate limits for development | **production refuses to boot if `"true"`** |
| `DEV_TOOLS_ENABLED` | off | developer simulation tools | allowed only in the isolated developer environment (environmentIsolation) |
| `CORS_ALLOWED_ORIGINS` | none (production allows ONLY the listed origins; development also allows localhost) | which browser origins may call the API (the native app and webhooks send no Origin and are unaffected) | set to the deployed ops-dashboard URL for launch |
| Maintenance mode (database `system_state`, admin route) | off | blocks the 8 money-movement routes | operator control; verify with `select * from system_state;` |

### 2.x Termii SMS and the interim sender ID (added 2026-11-06)
- **State:** Termii account verified (key valid, balance ₦30, **no registered sender ID on the account**; `TERMII_SENDER_ID` is empty). `SMS_MOCK_MODE=true` everywhere; nothing real is sent. No hosted setting was changed.
- **Interim decision (founder, 2026-11-06):** use the sender ID Termii makes available on the account for now; do not wait for Chiuba's own. The code reads it only from `TERMII_SENDER_ID` (never hard-coded) and fails closed when empty. **Required after launch:** register and approve Chiuba's own sender ID with Termii and replace `TERMII_SENDER_ID` — configuration only, no code change; until then recipients see the interim sender and DND-route delivery may differ.
- **What triggers an SMS:** (a) OTP codes only through the Send-SMS hook above; (b) notifications only through the delivery queue (`notificationQueue.ts`) after the canonical event was emitted on confirmed success — a failed transaction emits no success event, so no success SMS; the queue strips money amounts from SMS and dedupes per notification; (c) referral invitations (`referrals.ts`, user-initiated). No user activity enables SMS.
- **Sender-ID research (official sources, 2026-11-06):** CONFIRMED from Termii's developer docs (developer.termii.com/sender-id and /messaging-api): alphanumeric sender IDs are 3-11 characters; a new one is requested with `POST /api/sender-id/request` (fields `api_key`, `sender_id`, `use_case`, `company`) and goes to Termii's admin team, who contact you through your account manager; `GET /api/sender-id` lists IDs as active / pending / blocked. Channels: `generic` = "promotional messages and numbers not on DND", does not deliver to DND numbers, MTN delivers nothing on it 8PM-8AM WAT; `dnd` = delivers to all numbers but "needs to be activated on your account". **NOT stated by Termii's docs (so unknown, not assumed):** any default or shared sender ID; whether a registered sender ID is mandatory for Nigeria; approval time; fees. Third-party sources say Nigerian networks require registered sender IDs and that DND/transactional approval takes longer (weeks), but that is not Termii's own statement. **Account fact (live read-only call):** this account has **0** sender IDs. **Therefore no sender-ID value can be named today: an interim ID that Termii makes "available" does not exist on this account, and I did not invent one.** `TERMII_SENDER_ID` stays empty (sending fails closed). To proceed, request one now (`POST /api/sender-id/request` or the Termii dashboard) and ask the account manager in the same message to (a) approve it and (b) activate the DND route; set `TERMII_SENDER_ID` to the approved value exactly as listed by `GET /api/sender-id` (status `active`). Chiuba's own name can be the first request; there is then nothing to migrate later. If a different interim ID is used first, replacing it later is: request the new ID, wait for `active`, change `TERMII_SENDER_ID`, send one controlled test, retire the old one. Pricing/restrictions: not published in the docs reviewed; ask the account manager.
- **Channel default corrected 2026-11-06:** the code defaulted to `generic`, which Termii documents as promotional-only, so OTPs would have missed DND numbers and MTN users between 8PM and 8AM. The default is now `dnd` (overridable with `TERMII_SMS_CHANNEL`); the DND route still has to be activated by Termii (unverified).
- **Supabase hook on Chiuba-dev: NOT configured (blocked).** Missing prerequisites: (1) no public HTTPS URL for the backend exists (the dev backend is `localhost:3000` / LAN only; no hosting; a tunnel would be a new service and was not introduced); (2) the hook secret is generated by Supabase when the hook is created, so `SUPABASE_SEND_SMS_HOOK_SECRET` is empty; (3) the hosted OTP expiry was not read, so `SMS_OTP_EXPIRY_MINUTES` is unset. Verified: the endpoint answers 500 and sends nothing while unconfigured. Real delivery test: **deferred** (no authorised test number).
- **Acceptance versus delivery:** `sendSMS` success = Termii accepted the request (`providerReference` = Termii message id, now kept by the queue). Delivery is only known from `getSMSDeliveryStatus`; "unknown" is never treated as delivered.

### 2.y Verification status carried by this register (2026-11-06)
- **Database security (B-SEC-01 and first-debit guard): ACCEPTED by the founder** on Chiuba-dev. Evidence: catalog check (0 of 166 tables with any API-role privilege; backend role full access; RLS on all 166; money functions backend-only), isolated suites (security/recovery/middleware/guard/reliability/launch 333 passed; group savings/obligations/rules 505 passed).
- **Full live onboarding verification: DEFERRED TO DEVICE TESTING.** The live suites (`otp-device-e2e`, `mock-otp-gating`, `session-revocation`) were not run: the test-target guard denies Chiuba-dev by design and was not bypassed. The complete customer onboarding journey has **not** been proven end to end.
- A regression introduced by the activation approval gate was found and fixed this phase: `invite-link-config` boot tests expected a production boot with the snapshot switch on and no named approval (8 failures, now green); production behaviour was correct, only the test environment lacked the approval name.

## 3. Scheduled jobs (`lib/scheduler.ts`): 50 named jobs and one looped reconciliation group
All start when the backend starts (unless `SCHEDULER_ENABLED=false`); **none is switchable individually**; each is gated only by the guards of the library it calls. Mode for all: **scheduled**. Disable all: `SCHEDULER_ENABLED=false` and restart. Approver: founder. A job's *customer effect* is what matters at launch; none activates a consumer (see 2.1–2.2).
| Class | Jobs (schedule) | Customer / funds / notification effect |
|---|---|---|
| **Moves money** | `scheduled_payments` (15 min), `group_automatic_payouts` (05:15), `outward_payment_resolution` (2 min), `stranded_transaction_recovery` (30 min), `settlement_batch_processing` (04:05) | executes customers' scheduled payments, **pays group members**, resolves/credits provider outcomes |
| **Group lifecycle, customer-visible** | `group_missed_contribution_detection` (05:00), `group_free_rider_check` (01:58), `emergency_fund_reliance_check` (01:59), `emergency_fund_debt_reminders` (Sun 08:00), `group_reminders` (08:00), `migration_checkpoint_expiry` (09:00) | flags and **removes members under the legacy rules**, notifies; the consumer switches stay OFF so legacy logic applies |
| **Records only: intelligence** | `metrics_recompute`, `capacity_recompute`, `group_behavior_recompute`, **`trust_recompute` (01:55)**, `signal_enrichment`, `signal_decay`, `financial_identity_pipeline`, `capital_intelligence_reconciliation`, `capital_retention_rollup`, `recurring_obligation_detection`, `cross_account_intelligence`, `daily_analytics`, `product_analytics`, `experiment_analytics`, `system_intelligence` | write scores and history; the nightly Trust run can emit band-change notifications (existing approved behaviour) |
| **Integrity / reconciliation** | `ledger_invariants` (6 h), `treasury_snapshot` (hourly), `group_money_outcome_reconciliation` (10 min), `reconciliation_coverage_watchdog`, the looped reconciliation group | read and report; raise alerts |
| **Customer communications** | `event_processing` (1 min), `notification_dispatch` (1 min), `notification_push_receipts`, `money_notification_health`, `security_setup_reminders`, `dormant_account_reengagement`, `anniversary_tracking`, `birthday_tracking`, `monthly_money_summary`, `usage_prediction`, `kyc_incomplete_reminders`, `statement_generation` (1 min), `statement_cleanup` | **send customer messages** (real only if the provider mock modes are off) and generate statements |
| **Compliance / AI / support** | `sanctions_rescreening` (04:00), `ai_event_consumer`, `ai_fraud_aml_sweep`, `ai_security_correlation_sweep`, `support_sla_breach_detection`, `support_delivery_health`, `support_staff_attention` | screening, observer-only AI findings, staff alerts |
Verify: the boot log lists registered jobs; `select job_name, status, started_at from scheduler_runs order by started_at desc limit 20;`. **Permitted at launch:** the money, lifecycle, integrity and communication jobs are core product operations already approved; they depend on the same approvals as the features they serve (live VFD, real providers). Review the communication and AI rows explicitly on launch day.

## 4. Event-driven and background hooks
| Hook | Location | Trigger | Effect | Can activate a consumer? |
|---|---|---|---|---|
| `intelligence_activation.on_evidence_event` | `lib/groupCycles.ts` (via `runInBackground`) | after the missed-contribution run | calls `onEvidenceEvent`, which **does nothing at all unless `INTELLIGENCE_AUTO_ACTIVATION=true`** | only if the auto switch is on |
| `POST /admin/intelligence/readiness/evaluate` | `routes/admin.ts` (needs `manage_system`) | an operator | evaluates; records transitions only if the auto switch is on, otherwise reports | no (report only) |
| `rule-execution-log`, `admin-action-log`, `admin-reversal-outcome`, `device-nonce-prune` | `rules.ts`, `requireManageSystem.ts`, `routes/admin.ts`, `deviceBinding.ts` | each request/operation | audit/log writes | no |
| `emitEvent(...)` → `events` → `event_processing` → `notifications` | `lib/events.ts`, `notificationEventMapping.ts` | business events (payment, contribution, trust band change ...) | customer notifications (mock or real per section 2.10) | no |
| Registration / login / first use | `routes/auth.ts` | a user enters | creates the user's own records and events; **changes no flag, no switch, no consumer** (traced: no code path from sign-up or login to any switch in section 2) | no |

## 5. Database triggers (29 functions, 72 triggers; read live 2026-11-06)
| Kind | Triggers | What they do | Creates records? | Activates anything? |
|---|---|---|---|---|
| Immutability guards | `evidence_block_mutation` (32 triggers), `decision_snapshot_immutable` (8), `prevent_ledger_mutation`, `prevent_state_history_mutation`, `block_group_member_history_change`, `failure_attribution_guard`, `failure_attribution_correction_guard`, `intelligence_activation_guard` | refuse update/delete/truncate of audit tables; enforce single-successor activation log | no | no |
| Integrity enforcers | `enforce_leadership_cap`(+on revival), `enforce_membership_limit`(+on revival), `enforce_new_device_outflow_cap`, `enforce_security_alerts_not_fully_disabled`, `set_updated_at` | refuse invalid states (membership/leadership limits, new-device outflow cap) | no | no (they only *refuse*) |
| **Audit-record writers** | `goe_capture` (3), `goe_ef_capture_debt` (2), `goe_ef_capture_repayment`, `gse_capture_cycle` (3), `gse_capture_member`, **`capture_trust_change_snapshot`**, `record_group_member_status`, `fn_*_history` (6: behavioural metrics/signals, capacity, group behaviour, rule definitions, Trust), `notify_event` | append obligation events, schedule events, status history, metric histories, and a **decision snapshot on any Trust band/maturity change** | **yes (append-only)** | **no** |
Exact function names behind the abbreviations above (kept literal so a test can verify them): `enforce_leadership_cap_on_group_revival`, `enforce_membership_limit_on_group_revival`; history writers `fn_behavioral_metrics_history`, `fn_behavioral_signals_history`, `fn_capacity_metrics_history`, `fn_group_behavior_metrics_history`, `fn_rule_definitions_history`, `fn_trust_engine_history`.

**The 234 decision snapshots created during the Trust recomputation (2026-11-05)** were written by `capture_trust_change_snapshot` (122 band changes, 112 maturity changes; 224 for fixture users; 0 capture failures). They are *audit records*, not decisions: nothing reads `decision_snapshots` to decide anything (section 6). Verify: `select decision_type, count(*) from decision_snapshots group by 1;`. They cannot be deleted (append-only by design); retention is the open counsel question D-S2-06.

## 6. Audit records versus activation — enforced by a test
`tests/launch/trigger-register.isolated.test.ts` fails if any decision path reads an audit table. Readers allowed: the explanation/monitor code only. `decision_snapshots*`, `intelligence_activation_evaluations`, `trust_engine_history`, `financial_identity_dual_runs`, `group_obligation_events` (as evidence for the resolver, gated by the consumer switches) and the other history tables **do not switch anything on**. The only table that can influence activation is `intelligence_activation_log`, and only when `INTELLIGENCE_AUTO_ACTIVATION=true`.

## 7. Automatic-activation analysis (the question "can anything turn itself on when users arrive?")
* A consumer is active only if its switch is `"true"`, or auto-activation is `"true"` and the log says activated. With the auto switch unset, the log is not even read.
* Registration, login, group joining, contributing and being paid create **evidence** (obligation events, histories, snapshots). They do not set a switch, write the log, or approve anything.
* Therefore **no automatic activation path exists in the shipped configuration.** The one mechanism capable of it (`INTELLIGENCE_AUTO_ACTIVATION`) is OFF, not permitted at launch, and in production the boot gate refuses to start if it, or any other activation switch, is on without a named approval.

## 8. Production environment (does not exist yet — build procedure, nothing assumed)
1. Create the production Supabase project (separate from Chiuba-dev; `PRODUCTION_READINESS.md` §7).
2. Build it from `supabase/baseline` (the **fixed** schema: API roles hold no table privileges) plus later migrations — never replay legacy migration files.
3. Verify before any customer: `select count(*) from information_schema.role_table_grants where table_schema='public' and grantee in ('anon','authenticated');` returns 0; run `supabase/baseline/schema_fingerprint.sql` and compare with `chiuba_schema_fingerprint_*.json`; RLS on all tables; the money RPCs executable by `service_role` only.
4. Load curated reference data (founder decides which rows).
5. Enable backups + PITR and perform a restoration rehearsal (D-S1-01).
6. Set `LAUNCH_ACTIVATIONS_APPROVED` to exactly the switches the founder has approved in section 10 — and set those switches. Nothing else.

## 9. How approval works in production
`LAUNCH_ACTIVATIONS_APPROVED` is a comma-separated list of switch names. At boot, `runProductionReadinessGate()` refuses to start if any of these switches is `"true"` and not named: `INTELLIGENCE_AUTO_ACTIVATION`, the six `OBLIGATION_RESOLVER_*`, `OBLIGATION_RESOLVER_OBSERVE`, `TRUST_THREE_STATE_ENFORCEMENT`, `ENABLE_DECISION_SNAPSHOTS`, `ENABLE_DECISION_EXPLANATIONS`, `INTELLIGENCE_EVALUATION_LOG`, `AI_EXTERNAL_ESCALATION_ENABLED`. The list in code is tied to the real switch definitions by a test, so a new switch cannot be added without being added here.

Related boot control: `PRODUCTION_READINESS_ATTESTED` is the comma-separated list of readiness items a named person has attested; the same gate refuses to boot in production if any required item is not attested. Like the approval list it is a deliberate, visible act and is never assumed.

## 10. Launch-day approval table — complete before admitting customers
| # | Mechanism | Permitted at launch? | Founder approves (initial/date) |
|---|---|---|---|
| 1 | six consumer switches (each) | NO | — |
| 2 | `INTELLIGENCE_AUTO_ACTIVATION` | NO (never unattended) | — |
| 3 | `OBLIGATION_RESOLVER_OBSERVE` | optional | ☐ |
| 4 | `TRUST_THREE_STATE_ENFORCEMENT` | NO | — |
| 5 | `ENABLE_DECISION_SNAPSHOTS` | **required by the gate: decide (recommend approve)** | ☐ |
| 6 | `ENABLE_DECISION_EXPLANATIONS` | NO | — |
| 7 | `INTELLIGENCE_EVALUATION_LOG` | optional | ☐ |
| 8 | AI external escalation / real AI provider | NO | — |
| 9 | `ENABLE_GROUP_INVITATIONS` | **decide (needed for anyone to join a group)** | ☐ |
| 10 | `ENABLE_PUBLIC_GROUP_JOINING`, `ENABLE_GROUP_RENEWAL`, `ENABLE_PAID_EARLY_ACCESS` | NO | — |
| 11 | `VFD_MOCK_MODE=false` (live provider) | only after D-S1-08 | ☐ |
| 12 | real SMS / e-mail / push / WhatsApp | after GS-51 wording approval | ☐ |
| 13 | scheduled jobs: review the money, lifecycle and communication classes (section 3) | core operations; confirm | ☐ |
| 14 | `CORS_ALLOWED_ORIGINS` restricted; `RATE_LIMIT_DEV_BYPASS` unset; `DEV_TOOLS_ENABLED` unset | required | ☐ |

## 11. Two-PIN security (Login PIN 6 digits, Transaction PIN, per-payment authorisation): production dependencies, all DEFERRED (recorded 2026-11-09)
Implementation, local verification and Chiuba-dev verification are recorded in `docs/launch/TWO_PIN_TRANSACTION_AUTH_LEDGER.md`. **None of the following has been done; the founder decided on 2026-11-09 not to build, not to test on devices and not to touch production in this phase.**
| # | Item | State | Where recorded |
|---|---|---|---|
| 1 | **Production reconciliation R-045** must precede deploying any Two-PIN migration to production | NOT STARTED | `docs/RECOMMENDATIONS.md` R-045 |
| 2 | Production application of migrations `20261109100000`, `110000`, `120000`, `130000`, `140000` (and the earlier PIN/recovery migrations `20261108*` they build on) | NOT APPLIED to production (applied to Chiuba-dev only) | Two-PIN ledger section 4 |
| 3 | `TRANSACTION_AUTH_ENFORCED` must stay **unset** in production (a production boot refuses `false`) | enforced by `productionReadinessGate.ts`; test in `boot-config.test.ts` | Two-PIN ledger section 3.3 |
| 4 | `RATE_LIMIT_DEV_BYPASS` must be unset in production (row 14 above); the Two-PIN real-handler tests set it for most cases and ONE test runs the real transfer limiter with it off | open | Two-PIN ledger section 3.3 |
| 5 | `PIN_PEPPER_V<n>` / `PIN_PEPPER_CURRENT` set in the production secret manager (also protects the per-session Login PIN portion fingerprints; must never be in the database) | production environment does not exist | `backend/.env.example`; Two-PIN ledger section 11 item 6 |
| 6 | Native build (Android and iOS) containing `expo-secure-enclave` 0.2.0, then device verification | **DEFERRED by founder decision; NOT TESTED** | `docs/CHiUBA_REAL_DEVICE_TESTING.md` section 7D |
| 7 | Real-phone notification delivery of SR-25 to SR-28; real SMS / push providers | DEFERRED; mock providers only | Two-PIN ledger section 3.6; real-device doc 7D rows 150, 162-165 |
| 8 | Stage 1 launch blockers D-S1-01 (hosted backup and restore), D-S1-02 / D-S1-08 (provider-backed protection, VFD): unchanged and OPEN | OPEN, untouched by this phase | `docs/FOUNDER_DECISION_REGISTER.md` section A |
| 9 | Retirement of the legacy 4-digit Login PIN format | needs its own approved plan | Two-PIN ledger section 8 |

## 12. Audit and evidence foundation: production dependencies (refreshed 2026-11-09)
Decisions D-AUD-01..07 are **approved**; the work is implemented and tested locally and applied to **Chiuba-dev only**. Record: `docs/launch/AUDIT_AND_EVIDENCE_FOUNDATION.md`; operator procedure: `docs/launch/AUDIT_OUTAGE_RUNBOOK.md`. **No production system exists and none was touched.**
| # | Item | State |
|---|---|---|
| 1 | Migrations `20261110100000` to `20261110130000` (audit columns, append-only triggers, `events` protection, trace, detector, provider evidence, staff administration, retention / erasure): production only after **R-045** reconciliation and the Stage 1 blockers | applied to local and Chiuba-dev (history recorded, function hashes identical, counts unchanged); **NOT applied to production** |
| 2 | Founder decisions D-AUD-01..07 | APPROVED and implemented (D-AUD-05 = no second hash chain) |
| 3 | Role assignment: which people hold `view_financial_trace`, `view_sensitive_identity`, `approve_erasure`, `manage_legal_holds` | role templates exist (no accounts); assigning real people is open |
| 4 | Founder seating: Founder 1 redeems an invitation with their own account; Founder 2 stays an unassigned seat until a real person is invited and verified | open (real people, real email) |
| 5 | Legal / CBN confirmation of retention periods (5 years provisional) and the BVN / NIN hash retention decision | OPEN: every period is `provisional`, `legal_review_status = unconfirmed` |
| 6 | Live VFD request / response capture (redaction, timeouts, real webhook shapes) | DEFERRED: structure built and tested with the mock provider only; every row says `mode='mock'` |
| 7 | Monitoring of the audit-health report and `[AUDIT FAILURE]` lines: who watches, how alerts reach a person | report, detector job `audit_outcome_check` (every 5 min; observes and records findings, **moves no money**, can be stopped with the scheduler switch) and runbook built; real alert delivery depends on hosting / on-call |
| 8 | Hosted backup and a tested restore, including re-applying erasures after a restore (D-S1-01) | OPEN, untouched (procedure documented, local restore tested) |
| 9 | Restricted production database access (a database owner can disable triggers) and an optional external digest of `audit_logs` | production operations item; not built |
| 10 | Real-HTTP tests of the staff, retention, trace and audit-ops routes | DONE against the local disposable stack (18 / 18); real invitation delivery and real Supabase Auth login still NOT tested |
| 11 | Stage 1 blockers D-S1-01, D-S1-02 (provider half), D-S1-08 | OPEN, re-checked 2026-11-09 (register section A) |

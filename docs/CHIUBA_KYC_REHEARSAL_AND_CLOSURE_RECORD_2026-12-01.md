# CHIUBA KYC — controlled Chiuba-dev rehearsal, legacy cohort, rules 0014-0016, Stage 3/4 matrices and Stage 5A plan (2026-12-01)

Chiuba-dev only; mock providers; synthetic accounts; no `db push`; nothing staged, committed, pushed or deployed; production untouched. This file records evidence. It does not approve anything.

## 1. D-K5 inbound-credit exception — what was built and what was already true
Your revised wording asks for: record, reconcile, credit the customer ledger, keep the funds restricted, separate recorded from spendable balance, block all spending, preserve reason and audit. Inspection of the existing inbound path (`routes/webhooks.ts`) showed steps 1-3 and 7 were **already implemented and idempotent** (deterministic key `inbound-credit-<provider>-<reference>`; credit posted through the ledger function; compliance check afterwards, never refusing the credit; audit row; mirror-account liquidity event). Missing: an explicit restricted marker and the recorded-versus-spendable distinction. Added, **without touching the frozen ledger**:
- `lib/spendability.ts`: the spendable state is **derived on read** from the same facts the Rule Engine gate uses (risk restriction, verified selfie, recorded verified-identity decision); fail closed (unreadable = not spendable). Nothing is written or journalled, so there is no second balance, no new liability, no duplicate credit and no journal to unbalance.
- `GET /wallet/balance` keeps `balance` (the recorded ledger balance, unchanged) and adds `spendableBalance`, `restricted`, `restrictedReason`.
- Inbound-credit audit row now carries `restricted: true, credited: true, spendable: false`.
- App: `useWalletBalance` exposes `restricted`; `BalanceCard` shows "Your money is safe. It will be available to spend once your identity verification is complete." (typechecks; **not device-tested**).
- Spending stays refused by `enforceRules` on every route (unchanged); a test asserts spendability and the Rule Engine agree.
Tests: 5 new spendability tests (agreement with the Rule Engine over 5 states) plus the existing 55-test inbound/webhook suites; 784 tests in auth, dashboard, reliability and the webhook suite pass; typecheck clean.

## 2. Rehearsal (Chiuba-dev)
**Configuration.** The gate was enabled **only** by `KYC_TIER_GATE_ENFORCED=true` in the environment of the temporary local backend process and of the probe processes. No `.env` file, project setting or production setting was changed; both processes are stopped; the intended default (off on Chiuba-dev) is therefore unchanged. Before: hosted history 265, 49 rows at tier 1 or higher. After: 265 and 49 (no customer tier changed).
| Check | Result | Evidence |
|---|---|---|
| Gate matrix, 9 money actions (deposit, transfer, withdraw, contribution, payout, early payout, airtime, bill, data) for a tier-0 customer with identity done and no selfie | all 9 BLOCKED | `s4_rehearsal_gate_matrix.txt` |
| Same matrix for tier-1 BVN customer and tier-1 NIN customer (both verified through the real routes) | all allowed except early payout, blocked by the existing trust rule (new account), unrelated to KYC | same |
| Earlier probe: seeded tier-0 customer **with** a verified selfie | blocked by the identity gate; tier-1 allowed | `s4_hosted_gate_probe.txt` |
| Legacy cohort: all 30 rows x 2 actions | 60 checks, **0 allowed** (8 by sanctions hold, the rest by the selfie rule) | matrix file |
| Inbound credit to a restricted (tier 0, no selfie) customer, synthetic provider reference | credited exactly once: balance 0 to 1000, one ledger row, transaction `deposit/success`, provider reference stored | `s4_rehearsal_inbound_credit.json` |
| Duplicate delivery of the same provider reference | `alreadyProcessed`, no second credit | same |
| Five concurrent deliveries of one reference | one credit; the other four answered 409 "in progress" (provider retries); one transaction row | same |
| Restricted marker | audit row with `restricted:true, credited:true, spendable:false` and the reason text | same |
| Recorded versus spendable | restricted customer: recorded 1,500, **spendable 0**, reason `liveness_required`; verified customer: recorded 700, spendable 700; every spend action refused for the first, allowed for the second | `s4_rehearsal_spendability.txt` |
| Accounting reconciliation | customer balance delta equals ledger net delta (1,500 and 700); `mfb_mirror` rose by exactly the 2,200 credited; `chiuba_operating` and `suspense` unchanged; no operating-funds movement; 3 inbound deposit transactions in total | same |
| Verified customer's credit | no restriction flag written | same |
**Not verified (stated):** route-level spend attempts as the restricted customer and the balance route over HTTP: logging in as these synthetic customers now needs a device credential the harness does not hold, and the spend routes stop earlier at device/PIN checks for a customer with no PIN, so spend refusal was proved at the Rule Engine (the one decision layer) and the balance fields through the in-process function, not over HTTP. Scheduled airtime and automatic payouts are covered by the source guard, not executed. Failed liveness through a real provider (live mode) not possible (no provider). Administrative movers were reviewed in source only. A mobile device was not available.
**Side effects (permanent, synthetic):** 3 deposit transactions and 3 ledger rows on two synthetic customers, 3 `mfb_mirror` liquidity postings (+2,200), 1 audit flag, about 70 rule-execution log rows from blocked probes. Nothing real was moved.

## 3. Legacy synthetic test cohort (30 records)
Policy as you proposed it; nothing deleted, revoked, elevated or modified.
1. **Documented:** this section and `CHIUBA_KYC_FOUNDER_DECISIONS_PROPOSAL_AND_ACTION_LIST.md` section 2 list the cohort: 14 `tier1_verified`, 8 `sanctions_review`, 5 `rejected`, 3 `approved` (incl. the Tier 3 test record `ZZ_TEST_KYC_A9_02`, user `c2dd6442…`, 6 `kyc_actions`, synthetic, tier 3 set by a Batch 2 test before Tier 2/3 were disabled).
2. **State preserved:** unchanged; their evidence is the existing `kyc_actions` rows and the cohort query (`s4b_cohort.js`).
3. **None can move money:** rehearsal above, 60/60 refused.
4. **Cannot reach production by migration, seed or deployment:** no migration, baseline, proposed file, seed script or backend source inserts these records (search for `ZZ_TEST_KYC`, `A9_` and the mock name found only the mock provider's name constant and test-fixture text); production is built from the fixed schema baseline with no data (register: "production is built fresh"); the mock provider cannot run in production (boot guard). Residual risk: a future `pg_restore` of a Chiuba-dev backup into production would bring them; the backup procedure must never target production.
5. **Recorded as a test-data exception** in the findings register (Stage 4 section) and the register addendum.

## 4. Rules 0014-0016 (not seeded; evidence and recommendation)
| Rule | Definition in code | Active? | What depends on it | Effect of absence | Recommendation |
|---|---|---|---|---|---|
| `b1c2d3e4-0014` GROUP_CONTRIBUTION_CEILING | `rules.ts` blocks a proposed per-cycle contribution above the trust-band ceiling; also named by `decisionSnapshots.ts` | **Yes, enforced** | group create/lead-transfer decisions and their snapshots | block still happens; its log row is refused by the foreign key, so there is **no `rule_execution_log` row** (0 rows ever); a customer **appeal** against it (`rule_appeals.rule_id` foreign key) and `behavioral_signals` rows referencing it would also be refused | seed (same compliance-gate row shape as 0018/0019) |
| `-0015` MAX_ACTIVE_GROUPS_EXCEEDED | blocks join/create above the active-membership limit (four call sites) | **Yes** | group join, create; limit also enforced by the Phase-2 database guard | same loss of log and appeal rows | seed |
| `-0016` MAX_GROUPS_LED_EXCEEDED | blocks leading more groups than allowed (two sites) | **Yes** | group create, lead transfer | same | seed |
Seeding changes **no behaviour**: rule ids are fixed constants that code never reads from the table at runtime (`signals.ts`: "seeded once, never queried at runtime"); the rows are signal-neutral (`compliance_gate`, value 0). It would add only the audit/appeal trail. They are neither obsolete nor superseded. These are frozen group-savings rules, so **founder approval is required** before any migration; none was written. If approved: one additive migration modelled on `20260908_emergency_fund_debt_rule_definition.sql` and on this stage's `20261203160000` seed, after a backup.

## 5. Stage 3, batch by batch (unchanged)
| Batch | Status | Remaining | Owner | Blocks closure / launch |
|---|---|---|---|---|
| 0 | PARTIAL | October decrypt, off-laptop copies, custodians, a restore test | founder (restore: me on authorisation) | closure and launch |
| 1, 2 | CLOSED in scope | claim triggers (counsel); wildcard retirement (named holders) | counsel, founder | launch |
| 3, 4 | CLOSED | alert routing live (section 7 of the packs file); app signed-URL change | founder, app | launch |
| 5 | PARTIAL, dormant | production activation (packs file) | founder | launch |
| 6 | PARTIAL | counsel answers | counsel | closure, launch |
| 7 | BLOCKED — PRODUCTION API REQUIRED | VFD | VFD | closure, launch |
D-S3-04, D-S3-08, D-S3-10, D-S3-12 stay AWAITING FOUNDER; plans in `CHIUBA_KYC_DEPENDENCIES_AND_NEXT_STAGE.md`.

## 6. Stage 4, requirement by requirement (stays PARTIAL)
| Requirement | Status | Evidence | Remaining |
|---|---|---|---|
| 1 Revised profile screen and onboarding order pass device testing | **OPEN** | typecheck, tests, hosted routes | a real device |
| 2 Controlled Chiuba-dev gate rehearsal | **DONE, evidence above** (limits stated in section 2) | files `s4_rehearsal_*` | none beyond limits |
| 3 VFD thresholds and provider behaviour | **BLOCKED — PRODUCTION API REQUIRED** | fail-closed verified | VFD answers |
| 4 Independent-review controls before any four-eyes claim | **BLOCKED** (no reviewer) | matrix in packs file | appointment |
| 5 Final regression and documentation | **PARTIAL** | 784 + earlier directory runs; docs updated | re-run after the founder decisions and the device test |
KYC-12 stays CLOSED for sequencing only. KYC-02/03/04/06 stay PARTIAL.

## 7. Stage 5A (bounded; nothing installed this round)
Decision: **preparation only; no migration installed.** Reasons: the D-K8/D-K9 principles and D-K11 are not yet confirmed, Stage 3/4 closure has priority, and installing more schema now adds migration risk while Stage 4 evidence is still being accepted.
**Existing architecture (inspected):** `verification_attempts` (id, user_id, verification_type, provider, status, response_code, created_at) exists on Chiuba-dev with **0 rows, no code using it, no immutability trigger**; `identity_audit_logs` is append-only, 0 rows, unused; Stage 4 added `identity_liveness_evidence` (append-only, every liveness attempt with scores and thresholds in force). No `provider_calls` table exists. **Do not create a third attempt table:** extend `verification_attempts`.
| 5A item | Design (no provider behaviour assumed) | Data owner | Notes |
|---|---|---|---|
| Attempt and provider-call records (KYC-08) | extend `verification_attempts` with step (bvn / nin / liveness), attempt number, outcome class (success / provider_refused / provider_error / timeout / policy_blocked / duplicate), provider reference, mode (mock/live), latency, idempotency key; append-only trigger; written by a database function called from `verify-identity` and `verify-liveness` **before** the provider call (intent) and after (outcome); never stores a BVN/NIN/selfie | backend, service role only | retries add rows; liveness evidence table stays the score record |
| States pending / expired / manual review (KYC-09) | additive status values on the existing records plus an expiry timestamp; transitions only through one function; expired is derived from time, never silently approved | `kyc_profiles` owner = decision function | needs D-K10 for who reviews |
| Per-user caps (KYC-11) | configuration table or environment with **no default number**: unset = the existing per-IP/per-user limiter stays and live mode refuses an unconfigured cap only if you choose so | founder-set | numbers BLOCKED (cost, provider) |
| Escalation record (KYC-21) | `verification_escalations` (attempt reference, reason class, state open / sent / acknowledged, who) append-only history; content and channel need D-K11 and VFD | review queue owner | internal record can be built first |
| Review queue and visibility | admin list over open escalations and manual-review states with the existing permission model and Tier A audit; alert via the existing ops-alert channel | operations | needs a named reviewer for any real use |
| Failure/recovery | outcome rows written even when the provider throws; a failed attempt never changes a tier; replays keyed by idempotency key | — | tests with a fake provider |
Rollback for each: tables kept while rows exist (same pattern as Stage 4). **Stage 5B** (contract tests, thresholds, real calls) waits for VFD documents; BLOCKED — PRODUCTION API REQUIRED. Stage 5 is not complete and has not started installing.

## 8. New findings and risks
1. A failing `audit_fallback_replay` job would not have paged anyone (not in the essential-jobs list). **Fixed:** added to `ESSENTIAL_JOBS` with a test (code change only; no migration).
2. Audit-write failures (the 503 path) raise only a log line (`[AUDIT][ALERT]`); no one is paged. **Open** (needs routing design, packs file section 7).
3. The webhook path answers 409 "in progress" to concurrent duplicates; safe only because the provider retries (documented; VFD retry behaviour is a VFD question).
4. Synthetic customer sessions can no longer be minted by the OTP harness (device credential): future hosted route tests of onboarding need a harness update.
5. Rules 0014-0016 appeal and log rows are lost (section 4).
6. Stage 4 changes are in the integration worktree and the main tree's app only; nothing is committed.

## 9. Files changed or created this round
Backend (integration worktree): `src/lib/spendability.ts` (new), `src/routes/wallet.ts`, `src/routes/webhooks.ts`, `src/lib/jobAlerting.ts`; tests `tests/auth/stage4-liveness-and-gate.isolated.test.ts`, `tests/dashboard/job-alerting.test.ts`. App: `src/hooks/useWalletBalance.ts`, `src/components/BalanceCard.tsx`. Tools/evidence: `s4_rehearsal_matrix.ts`, `s4_rehearsal_inbound.js`, `s4_spend_probe.ts` and the `s4_rehearsal_*` result files. Migrations created this round: **none**. Hosted history stays 265.

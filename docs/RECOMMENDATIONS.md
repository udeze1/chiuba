# Architectural Recommendations

**Purpose.** This file tracks architectural improvements surfaced during backend
architecture reviews that are **not bugs** and **not carry-forwards**. They're
ideas that would improve scalability, resilience, maintainability, or future
capability — genuinely optional, never required for MVP, and never a blocker
for shipping.

**How this differs from `docs/WHAT_NOT_DONE_YET.md`:**
- `WHAT_NOT_DONE_YET.md` = something is genuinely missing or externally
  blocked (a feature that must exist eventually, or work that can't proceed
  without a dependency — VFD sandbox access, a product decision, etc.).
- `RECOMMENDATIONS.md` (this file) = the system already works correctly
  without it. Nothing here should ever be treated as required.

**Rule:** recommendations are **never implemented automatically**. They wait
here until the user explicitly approves one, at which point it moves out of
this file and into the relevant `CLAUDE.md` frozen-baseline entry as real,
completed work.

**Entry format:** each recommendation records what it is, its priority
(Low/Medium/High), the rationale, the expected benefit, and any dependencies
that would need to be satisfied before it could be built.

---

## Open Recommendations

### R-050 — Run the Stage 1 protection verification on a schedule (trigger modes, ownership, ACLs)

**Priority:** Medium. **Found:** 2026-10-31. A data-only `pg_restore --disable-triggers` silently turns the eight protection triggers from ALWAYS to ORIGIN, and an owner can disable triggers; `run_evidence_divergence_check()` compares data, not catalog state. **Done so far (2026-10-31):** `supabase/proposed/stage1_protection_verification.sql`, a read-only 43-check script (trigger modes, ownership, privileges, RLS, search_path, baseline provenance, identity counters) that detected all six deliberate tamperings in a scratch copy; run by hand after any restore, promotion or migration. **Still recommended:** a read-only SQL function version called by the existing hourly evidence job so a drift pages by itself. **Dependencies:** a migration (needs approval).

### R-051 — Acknowledge or resolve divergence findings so a persistent finding is not re-recorded every hour

**Priority:** Low. The hourly check appends a new `evidence_divergence_findings` row for every divergence still present, so one unresolved finding becomes ~24 rows a day (the log is append-only by design). Alerting is already throttled (6 h). **What:** an append-only `resolution` record keyed by source row (or a "known since" marker the check consults). **Dependencies:** a decision on who may acknowledge a finding and how.

### R-053 — Restrict EXECUTE on the public database functions (security) — APPLIED TO CHIUBA-DEV 2026-10-31; VERIFIED 2026-11-17; PRODUCTION APPROVAL REQUIRED

**STATUS CORRECTION 2026-11-17:** the text below is the original 2026-10-31 proposal and is kept as history; its "PROPOSAL READY, AWAITING APPROVAL" status was stale. Migration `20261031120000_restrict_function_execute` is in Chiuba-dev's migration history and in `supabase/migrations/`. Live catalog 2026-11-17 (read-only): of 154 public functions only `rls_auto_enable` (an event-trigger function, excluded from the sweep by design) is executable by anon or authenticated; 0 SECURITY DEFINER functions lack a pinned `search_path`; `ops_function_acl_snapshot` holds 75 rows (the rollback source); the default privileges for `postgres` grant EXECUTE to `service_role` only. A fresh build of the schema baseline has the same state. Evidence: `docs/evidence/money_movement_closure/ow60_followup_2026-11-17/`. Not applied to production (no production project exists in the account).

**Priority:** High. **Verified 2026-10-31:** 43 functions in `public` (9 money-moving, 10 account / membership, the rest triggers and reads) are executable by PUBLIC, anon and authenticated, and the Data API exposes them (a read-only probe with the public anon key answered 200); 19 of the 33 SECURITY DEFINER functions have no fixed `search_path`; new functions inherit the exposure. Nothing was called that writes. **Ready for review:** `supabase/proposed/20261031120000_restrict_function_execute.sql` with an exact rollback (`.down.sql`), tested on a full local copy of the schema (the whole live suite passes as the backend's role, anonymous callers are refused, rollback is exact) and by `tests/security/function-execute-proposal.isolated.test.ts`. **Needs:** the founder's explicit approval (it touches the frozen Wallet & Ledger area), then application in a quiet window followed by `stage1_protection_verification.sql`. Details: STAGE1_EVIDENCE_PROTECTION_DESIGN.md §16.4.

### R-054 — One-time, reviewed settlement of the historical pending money movements on Chiuba-dev

**Priority:** Medium. Record-level review (read-only, 2026-10-31, `docs/stage1-review/RECONCILIATION_AND_RULE_REVIEW.md` and the CSV): of 55 pending movements, **22 EF repayments have a complete, unique, matching ledger movement (propose: record success) and 33 have no ledger entry (17 contributions, 16 EF repayments; propose: record failure, release 2 claims); none is unresolved**. Created 2026-08-01 to 2026-10-09. The new `group_money_outcome_reconciliation` job deliberately ignores anything older than 14 days. **What:** review the list, then settle each from its ledger evidence with the same rules (success once / failure with claim release). **Dependencies:** the founder's go-ahead; mostly test data.

### R-055 — Member and group counters for a contribution recovered by reconciliation

**Priority:** Medium. A contribution settled by the reconciliation job is correct in the ledger, the transaction and the cycle row, but `total_contributions_made`, `total_amount_contributed`, `consecutive_on_time` and the group counter are not incremented (they are accumulated from request-time values and cannot be re-applied exactly once from a job). **Decision needed:** whether to recompute them from the ledger for affected members, and how that interacts with migrated members whose counters began above zero. Trust / Group Health inputs are not changed here.

### R-056 — External heartbeat for the scheduler itself

**Priority:** Medium. Every monitoring and paging job runs inside the one scheduler process; if the process or host stops, nothing detects it. **What:** an external uptime / heartbeat check on `/health` plus a "last scheduler run" probe, alerting a person outside the platform.

### R-057 — Route operational pages to a named accountable administrator

**Priority:** Medium. Pages go to ALL active `admin_users`. **What:** an on-call role or rota (and who covers overnight) so exactly one accountable person is paged first, then escalate. Needs a product decision on ownership.

### R-058 — Give `service_role` a statement timeout

**Priority:** Low. Correction 2026-10-31: role settings on Chiuba-dev are anon 3 s, authenticated 8 s, authenticator 8 s with lock_timeout 8 s, and service_role has none of its own but inherits the session's 8 s limits when PostgREST switches to it, so the database side IS bounded. The unbounded part is the CLIENT: writes and RPCs have no deadline in `resilientFetch.ts` (Node default ≈ 5 min). **What:** consider a request-level deadline for money routes (see the ten-minute-rule options) rather than a role timeout.

### R-060 — Ledger uniqueness and status constraints

**Priority:** Medium-High. `ledger_entries` has only a primary key (no unique (transaction_id, account_id, entry_type)), `transactions.status` has no check constraint, and Chiuba-dev already has 3 duplicate ledger triples (2026-08-05 test data). The reconciler treats "at least the expected number of entries" as posted. **What:** review the 3 triples, then the prepared `supabase/proposed/20261026000000_ledger_integrity_guards.sql`; make "more entries than expected" UNKNOWN. Touches the frozen ledger: needs approval.

### R-061 — Scheduler heartbeat endpoint and external monitor

**Priority:** High before launch. See STAGE1_EVIDENCE_PROTECTION_DESIGN.md §18.3 (supersedes the framing of R-056 with a concrete design).

### R-059 — Outcome classification for provider-backed money movements

**Priority:** Deferred. Deposits, webhook-settled credits, withdrawals and bills depend on a provider's confirmation; applying "the ledger decides" safely needs a verified provider status lookup / idempotency (VFD work is on hold). Not assumed and not built.

### R-040 — `checkUnbalancedTransactions()`/`success_without_ledger` lack the `NULL initiated_by` test-exclusion other checks have

- **Source:** Existing-Group Migration Phase 1 verification pass, 2026-08-15 — a full 8-check reconciliation sweep run to confirm Phase 1's schema change left reconciliation healthy surfaced 763 pre-existing criticals, independently confirmed to have zero overlap with any migration-created data (exactly 1 group in the entire database carries a `migration_checkpoint_id`, this pass's own `ZZ_TEST_MIGRATION_GROUP_*` test fixture, referenced by none of the 763).
- **Priority:** Medium — not a financial defect (every sampled mismatch traces to `emergency_fund_disbursement`/`deposit` transactions with `total_amount: 30` and `initiated_by: null`, or `ZZPAY-`/`ZZEFR-`-prefixed references, matching `tests/reconciliation/emergency-fund-debt-check.test.ts`'s `setupBatchFixtures()` fixture shape exactly — the same test file already found responsible for the `group_emergency_fund_debts` false-positive class fixed 2026-08-14, docs/archive/EF_DEBT_RECONCILIATION_ANOMALY_INVESTIGATION.md), but a real, structural gap.
- **Rationale:** `checkTransactionStates()`'s `stuck_pending` check excludes test data via `getTestUserIds()`, filtering `!tx.initiated_by || !testUserIds.has(tx.initiated_by)` — but this condition actually *keeps* (does not exclude) any transaction with a `NULL initiated_by`, which is exactly what these test-fixture-inserted rows have (created via direct `.insert()`, bypassing every real transaction-creation path that would set a real `initiated_by`). `checkUnbalancedTransactions()`'s `success_without_ledger`/`unbalanced_transaction` mismatches have no group-name-prefix filter available either, since they're transaction-level, not group-level, checks.
- **Expected benefit:** closing this would make these two checks immune to this exact class of noise the same way `checkGroupPools`/`checkTransactionStates`'s other branches already are, and would make a real nightly reconciliation run trustworthy rather than reporting hundreds of stale false criticals.
- **Dependencies:** None technically, but `reconciliation.ts` is frozen — requires explicit user authorization before any code is touched, per the freeze-checkpoint process. Not a blocker for the migration project — confirmed zero overlap with any migration-created row.

### R-039 — `checkEmergencyFundDebt()` is the one reconciliation check missing the standard `getTestUserIds()`/`ZZ_TEST` exclusion filter

- **Source:** 2026-08-14 forensic investigation of the "11 remaining EF reconciliation anomalies" (see `docs/archive/EF_DEBT_RECONCILIATION_ANOMALY_INVESTIGATION.md`).
- **Priority:** Medium — not a financial defect (all 11 flagged rows this pass traced to were 100% synthetic test fixtures with zero real users, zero ledger entries, and zero real money movement), but a real, structural inconsistency inside a frozen file that will keep re-manufacturing "critical" alarm noise every time a test or verification script writes directly to `group_emergency_fund_debts`/`group_cycle_contributions`/`transactions` without going through the real production RPCs.
- **Rationale:** `reconciliation.ts` already has an established, explicitly-documented convention (top-of-file comment, `getTestUserIds()`) that every row-level check excludes `profiles.full_name ILIKE 'ZZ_TEST%'` users/groups before evaluating — `checkTransactionStates()`, `checkUnbalancedTransactions()`, and `checkGroupPools()` all do this. `checkEmergencyFundDebt()` (added later, in the Final Two-Blocker Closure pass) never received the same filter, so it is the one check in this file that evaluates every `group_emergency_fund_debts` row unconditionally, including rows created by test/verification scripts that bypass the real debt-creation/repayment RPCs (`backend/tests/reconciliation/emergency-fund-debt-check.test.ts`'s batching fixtures, `backend/scripts/verify_group_reputation.ts`'s manually-scripted debt-attachment scenario). This pass's fix only cleaned the 11 rows found live and added cleanup to the one test file with automated re-run risk — it deliberately did not touch `reconciliation.ts` itself, per this pass's explicit instruction not to modify reconciliation logic to make anomalies disappear.
- **Expected benefit:** Applying the same `getTestUserIds()` (by `debt.user_id`) filter `checkEmergencyFundDebt()`'s sibling checks already use would make the check permanently immune to this exact class of noise, the same way the other three checks already are — without weakening what it detects for any real user's debt row.
- **Dependencies:** None technically, but `reconciliation.ts` is frozen — this requires explicit user authorization before any code is touched, per the standard freeze-checkpoint process. Not a blocker: zero real anomalies were missed or hidden this pass — all 11 flagged debt rows (13 mismatches, two distinct origins) were individually traced to confirmed-synthetic sources before any cleanup action was taken.

### R-038 — `runReconciliation()`'s full-sweep runtime now exceeds 20 minutes at current test-data scale

- **Source:** Final Consolidated Production Closure verification pass, 2026-08-13.
- **Priority:** Medium — not a defect (the frozen 6-check pipeline is correct and untouched by this pass), but a real, directly-measured scale characteristic worth tracking before launch volume grows further.
- **Rationale:** While diagnosing why `emergency-fund-debt.test.ts`'s scenario 13/15 (which call `runReconciliation()` inline) were timing out at their 90-second test timeout, a direct, isolated invocation of the existing `backend/scripts/runReconciliationOnce.ts` was timed against the live test database (~3,926 users, 99.6% test-pattern, accumulated over this project's whole engineering history) and had not completed after 21.9 minutes (confirmed via `reconciliation_runs.started_at` vs `now()`, not a CPU-time or process-liveness guess). This also explains two genuinely stuck `reconciliation_runs` rows found and cleared this pass (one abandoned ~12 hours, from an earlier interrupted run; one from this pass's own test attempt) — `cleanupAbandonedReconciliationRuns()` already exists to self-heal this, but only runs once at process startup, so a long-lived backend process can carry a stuck lock for a long time before anything notices.
- **Expected benefit:** Investigating why the full sweep is this slow at ~4,000 users (likely one or more of the 6 checks doing a broad table scan rather than an incrementally-scoped one — the same class of problem `list_stale_capital_intelligence_accounts()` was built to solve for Capital Intelligence) would keep the nightly job comfortably within its scheduled window as real user volume grows past this test database's current size, and would make `cleanupAbandonedReconciliationRuns()`'s once-at-startup timing less load-bearing.
- **Dependencies:** None technically, but `reconciliation.ts` is frozen — this requires explicit user authorization before any code is touched, per the standard freeze-checkpoint process. Not a blocker for launch at current expected initial-rollout volume (Enugu), since a 20+ minute nightly job still comfortably fits an overnight window; worth revisiting as the user base grows.

### R-037 — Review `rule_definitions` history-trigger's `WHEN` field list if future rule fields need historical tracking

- **Source:** Surgical Intelligence History Hardening, 2026-08-09
- **Priority:** Low — not a defect; the trigger works exactly as designed today.
- **Rationale:** `trg_rule_definitions_history` (on `rule_definitions`) fires only when one of a fixed, hand-maintained list of enforcement-relevant fields changes (`signal_value`, `is_active`, `min_kyc_tier`, `max_transaction_limit`, `free_rider_threshold`, `contribution_lookback_days`, `min_contribution_rate`, `risk_severity`, `priority`, `scope`) — confirmed live and deliberately left untouched during this hardening pass. This is correct today: it means cosmetic edits (e.g. `description`) don't spuriously version-bump a rule. But if a future rule change adds a new field that genuinely needs historical/audit tracking, it must be added to this `WHEN` list explicitly — it won't happen automatically just because the column exists on both `rule_definitions` and `rule_definitions_history`.
- **Expected benefit:** Prevents a future rule field from silently never being version-tracked, without touching anything now.
- **Dependencies:** None — purely a "remember to check this list" note for whenever a new enforcement-relevant field is added to `rule_definitions`. Not blocking, not a current defect.

### R-036 — Delete the orphaned Storage object when a user removes their avatar

- **Source:** Profile & Settings Production Pass, 2026-07-22/23
- **Priority:** Low — no correctness or security impact, purely storage hygiene.
- **Rationale:** `DELETE /auth/avatar` clears `profiles.profile_image_url` but deliberately leaves the underlying file in the `avatars` Storage bucket in place, to keep the endpoint simple and fast (no extra Storage round-trip on the hot delete path). Avatar files are capped at 3MB and every upload gets a fresh timestamped path, so orphaned files accumulate slowly and cheaply, never overwrite anything, and are trivially identifiable later (any object not referenced by the current `profile_image_url` of the user whose folder it's in).
- **Expected benefit:** Slightly lower Storage usage over time; not currently worth the added latency on every avatar removal.
- **Dependencies:** None — a small scheduled cleanup job (in the style of the existing `scheduler.ts` jobs) reading `avatars/{userId}/*` and comparing against `profiles.profile_image_url` would close this whenever it's prioritized.

### R-035 — Import the brand mark's `.svg` directly via `react-native-svg-transformer` instead of hand-syncing path data

- **Source:** Splash Screen + CHiUBA brand mark, 2026-07-22
- **Priority:** Low — the current setup works correctly today; this is a maintainability improvement, not a fix.
- **Rationale:** `assets/branding/chiuba-logo.svg` (the portable design/export asset) and `src/components/branding/ChiubaLogoMark.tsx` (the real in-app renderer) currently carry the same path data in two places, kept in sync by hand — there's no SVG-to-component build step in this project. `react-native-svg-transformer` would let the app `import Logo from '../../assets/branding/chiuba-logo.svg'` directly and render it as a component, eliminating the duplication, at the cost of a Metro config change (a new transformer + resolver entry in `metro.config.js`) that touches every `.svg` import project-wide, not just this one file.
- **Expected benefit:** One source of truth for the mark's geometry — a future edit to the logo can't silently drift between the exported asset and what the app actually renders.
- **Dependencies:** None technically, but touches shared Metro config — worth doing as its own small, isolated pass rather than a side effect of an unrelated task, per this file's own stated purpose.

### 🟢 HIGHEST PRIORITY — SYSTEM INTEGRATION & INTELLIGENCE VERIFICATION SUITE (POST-BACKEND FREEZE)

- **Ref:** R-008 (kept for stable cross-reference — relocated to the top of this file and retitled per explicit user instruction, 2026-07-20, during the Intelligence History & Reproducibility Hardening pass. Content below is unchanged from its original write-up, plus one addition noted at the end.)
- **Source:** User-directed, 2026-07-20 (recorded ahead of the backend architecture review series completing)
- **Priority:** Highest in this file — not scheduled by convenience; explicitly the next engineering milestone.
- **Timing / trigger — execute immediately after all backend layers have been reviewed and the backend architecture is frozen; required before Beta launch; do NOT implement during any session before that point.** Every prior review in this series has been a single-layer pass (verify one module against its own schema, fix what's broken, confirm its own producers/consumers are correct in isolation). This is different in kind, not degree — it can only be done meaningfully once the full set of layers is frozen and stable, since it exists to verify the *seams between* layers, not any one layer's own internals. Starting it earlier would mean re-doing it every time a later layer review changes an interface.
- **Rationale:** Every review so far has verified a layer against its own schema and found real, live bugs purely by tracing one specific cross-layer relationship by hand — and each time, the bug was exactly the class of thing this suite would catch automatically and continuously instead of one manual trace at a time:
  - **Scale mismatches** — `trust_metrics.trust_score` silently carried a 0–100 value into thresholds written for 0–1 (Analytics review), found only because a specific insight was manually traced end to end.
  - **Silent failures at a producer→consumer boundary** — `financial_metrics`/`user_metrics`/`community_metrics`/`trust_metrics`/`liquidity_metrics`/`settlement_states` all failed their own writes silently (missing `UNIQUE` constraint under an `upsert`'s `onConflict`), three separate times across three separate reviews (see R-005), each one caught only by manually querying row counts and noticing zero.
  - **Orphaned outputs with no consumer path** — `settlement_forecasts` rows created by the synchronous deposit flow had no `transaction_id` to correlate against, so the async webhook-confirmation path could never resolve them (Treasury review).
  - **Broken lineage** — `checkLedgerInvariants()` was the one metric-computing function that never participated in `event_metric_lineage` (Analytics review).
  - **Misclassified event direction** — `payout_disbursed` debited a treasury account for money that never actually left the business, once `totalFloat`'s own accounting was corrected (Treasury review).

  Every one of these was found by a human manually picking one thread and pulling it. The actual claim in the user's prompt — "every module may work correctly in isolation, but production correctness depends on every module reading, transforming, and passing data to the next module exactly as designed" — is not hypothetical; it is a description of what has actually happened in every review conducted so far, just never caught by any repeatable process until now.
- **Scope (as specified):** Full end-to-end tracing of every important business flow, across every listed subsystem — Events, Behavioral Signals, Time-Based Memory/Metrics, Financial Capacity, Group Behavior Intelligence, Trust Engine, Financial Identity, Analytics & Intelligence, Rule Engine, Wallet & Ledger, Treasury & Liquidity, Reconciliation, Transfers & Payments, Notifications, and every downstream consumer.
- **What "verify" means (as specified):** for every producer → consumer relationship — input exists; output is produced; output reaches every required consumer; schemas match; IDs match; data types match; units match (kobo/naira, percentages, timestamps); scale matches (e.g. 0–1 vs 0–100); business meaning matches; ordering is correct; timing is correct; no silent failures; no orphan outputs; no unread outputs; no duplicated computation; no broken lineage; no broken event propagation; no contract mismatches; no invariant violations; **historical reproducibility** — for any intelligence score, that its stored `inputs_snapshot`/history trail (`*_history` tables, `rule_definitions` versioning — see CLAUDE.md, Intelligence History & Reproducibility Hardening, 2026-07-20) is actually sufficient to reconstruct the score exactly, not merely present.
- **Traceability example (as specified):** for a real user action, prove the full chain — User Action → Event → Behavioral Signal → Metrics → Financial Capacity → Group Behavior Intelligence → Trust Engine → Financial Identity → Analytics → Decision/Recommendation/Dashboard — with nothing disappearing, duplicating, stalling, or changing meaning at any hop.
- **Expected benefit / deliverable:** Not a one-time audit — a **permanent, re-runnable System Integration & Intelligence Verification Suite**, executed after every major backend change, that automatically detects: interface contract mismatches, scale mismatches, schema drift, broken consumers, missing lineage, missing event propagation, silent failures, broken sequential flow, and integration regressions. This becomes the production verification layer that guarantees the backend keeps behaving as one coherent system rather than a set of individually-correct modules — the thing every single-layer review in this series has been checking for manually, made repeatable.
- **Dependencies:** All backend architecture layers reviewed and frozen; Maintenance Mode complete. **Explicitly not to be implemented now** — recorded here only, per instruction, as the next milestone once those are done.

---

### R-001 — Cross-check treasury float against VFD's real account balance

- **Source:** Treasury & Liquidity Engine review, 2026-07-20
- **Priority:** Medium
- **Rationale:** Every liquidity figure `treasury.ts` produces today (`total_float`, `available_liquidity`, etc.) is derived entirely from CHiUBA's own database. Nothing independently verifies that CHiUBA's own ledger view agrees with what VFD actually holds — the same class of check Reconciliation already performs per-transaction, just never extended to the aggregate treasury position.
- **Expected benefit:** Would catch a real-world scenario reconciliation can't: CHiUBA's DB says users are owed ₦X in total, but VFD's actual account balance is materially different (settlement lag, a provider-side error, or fraud). Currently invisible until it surfaces as individual transaction-level mismatches.
- **Dependencies:** Needs a `PaymentProvider.getAccountBalance()`-style method added to the provider interface (mock-mode-first, same pattern as every other VFD call site), and real VFD sandbox access to validate the real-mode implementation.

### R-002 — Align `treasury_accounts.account_type` naming to the documented schema

- **Source:** Treasury & Liquidity Engine review, 2026-07-20
- **Priority:** Low
- **Rationale:** The canonical schema names the operational cash position `operational`; the live system has called the same account `float` since before this review (predates the current schema being written down). Purely cosmetic — nothing external depends on the string value.
- **Expected benefit:** Removes a naming inconsistency between documentation and implementation, reducing confusion for anyone reading the schema fresh.
- **Dependencies:** None. Trivial to do whenever this table is already being touched for another reason — not worth a standalone migration on its own.

### R-003 — Provision `partner_float` account type ahead of a second banking partner

- **Source:** Treasury & Liquidity Engine review, 2026-07-20
- **Priority:** Low
- **Rationale:** The schema's `account_type` enum includes `partner_float` for multi-banking-partner support; today CHiUBA only integrates VFD, so nothing exercises this value. `treasury_accounts.provider`/`provider_account_reference` (added 2026-07-20) are the only prep that's actually useful ahead of time — building out `partner_float` logic now would be speculative.
- **Expected benefit:** Ready-made position tracking the day a second provider is actually onboarded.
- **Dependencies:** A second banking/payment partner being commercially and technically integrated. Do not build ahead of that decision.

### R-004 — Reserve release + liquidity accounting for the rare webhook crash-recovery path

- **Source:** Treasury & Liquidity Engine review, 2026-07-20
- **Priority:** Low
- **Rationale:** `webhooks.ts`'s crash-recovery branch (a still-pending withdrawal/utility transaction that receives a late success webhook after the synchronous handler crashed or timed out) doesn't release its settlement reserve or fire a liquidity event. Self-healing today via the reserve's own 2-hour expiry, so it's not a correctness bug — just incomplete accounting in a low-probability edge case.
- **Expected benefit:** Fully accurate treasury accounting even in crash-recovery scenarios, and one less "why did this reserve linger for 2 hours" question during an incident review.
- **Dependencies:** None technically, but this branch's surrounding ledger-reconciliation logic belongs to Transfers & Payments' frozen webhook code — touching it means touching that frozen baseline, so it should be scoped and approved as its own small task, not folded silently into an unrelated pass.

### R-005 — Systemic guard against the missing-UNIQUE-constraint-on-upsert bug class

- **Source:** Analytics & Intelligence Layer review, 2026-07-20
- **Priority:** High
- **Rationale:** The same bug — a `.upsert(..., { onConflict: "col1,col2" })` call targeting columns that only have a plain index, not a real `UNIQUE` constraint, silently failing with `42P10` on every call — has now been found and fixed **three separate times** in three different layers: `settlement_states` (Wallet & Ledger pass), `liquidity_metrics` (Treasury pass), and `financial_metrics`/`user_metrics`/`community_metrics`/`trust_metrics` all at once (this pass — the largest occurrence, since it left the entire business-KPI and insight-generation side of Analytics completely non-functional since inception with nothing surfacing the failure). Each time, the failure was silent: caught, logged to console, and swallowed — nothing alerted that a core pipeline had never once succeeded.
- **Expected benefit:** A recurring bug class this consistent is a process gap, not three unrelated bugs. A lightweight guard — e.g. a startup or scheduled check that verifies every table an upsert targets actually has a `UNIQUE`/exclusion constraint matching that upsert's `onConflict` columns, or simply promoting these specific catch blocks from `console.error` to something that surfaces in `system_state_metrics`/an alert — would have caught all three occurrences on day one instead of after weeks of silent data loss.
- **Dependencies:** None. Could be built as a small standalone audit script (introspect `pg_constraint` for every known upsert call site) or, more robustly, a query against `information_schema` run at scheduler startup alongside the existing abandoned-run cleanup.

### R-006 — Wire a real consumer for the analytics_events real-time channel

- **Source:** Analytics & Intelligence Layer review, 2026-07-20
- **Priority:** Low
- **Rationale:** `analytics_events` has a `pg_notify('analytics_events_channel', ...)` trigger firing on every insert (in the original schema), but no backend code anywhere subscribes to it (confirmed via a full-codebase search). Not dead code to remove — clearly provisioned for a future real-time feed — just currently inert.
- **Expected benefit:** A live-updating ops dashboard feed (new events appearing without a page refresh/poll) instead of the current pull-based KPI queries.
- **Dependencies:** A decision that a real-time ops dashboard view is worth building, plus a WebSocket or SSE bridge from Postgres `LISTEN` to the ops-dashboard frontend.

### R-007 — Expand Prediction Intelligence to more existing predictive signals

- **Source:** Analytics & Intelligence Layer review, 2026-07-20
- **Priority:** Low
- **Rationale:** This pass wired one real, concrete prediction (the free-rider flag) end-to-end deliberately, to validate the `predictions` table pattern before expanding it. Other genuinely predictive signals already exist and could be logged the same way — `capacity_metrics.capacity_trend`, behavioral churn-risk scoring — but weren't wired this pass, to keep the first real example clean and verifiable rather than wiring several at once untested.
- **Expected benefit:** A fuller picture of model accuracy across the platform's various risk/behavior signals, not just free-rider detection.
- **Dependencies:** None technically — same `logPrediction()`/`resolveLatestPredictionForEntity()` pattern applies directly. Worth doing once the free-rider wiring has some real resolved predictions to validate the pattern is producing sensible accuracy numbers.

### R-009 — Refine the seeded admin role→permission mapping

- **Source:** Admin & Operations Dashboard (Layer 16) review, 2026-07-20
- **Priority:** Medium
- **Rationale:** Only one role ("Superadmin", `{"*":true}`) existed live before this review — every other admin action was reachable by any active admin regardless of role, a real privilege-escalation gap (fixed this pass, see CLAUDE.md). The 3 other named roles (`support_admin`, `compliance_officer`, `risk_officer`) were seeded with a reasonable starter permission set so the role hierarchy the schema clearly intends has real data to test against, not an invented final policy — nobody but the product/ops owner can say what a real support agent vs. a real compliance officer should actually be allowed to do at CHiUBA specifically.
- **Expected benefit:** A permission mapping that reflects the actual team structure and risk tolerance, not a reasonable guess. Easy to adjust — `POST /admin/roles` (now correctly gated behind `manage_admins`) already supports editing permission sets without a deploy.
- **Dependencies:** Product/ops input on the real team structure once real admin hires exist. No engineering blocker.

### R-010 — Extend risk-flag and dispute signals to transaction/group entity types

- **Source:** Admin & Operations Dashboard (Layer 16) review, 2026-07-20
- **Priority:** Low
- **Rationale:** The new `risk_flags` module's signal wiring only fires for `entity_type='user'` — a flag on a `transaction` or `group` has no single unambiguous user to attribute a behavioral signal to without an extra lookup (transaction → `initiated_by`, group → every active member). Deliberately not built this pass to keep the first real wiring clean and verifiable.
- **Expected benefit:** Full behavioral-signal coverage for all 3 entity types the schema supports, not just the simplest one.
- **Dependencies:** None technically. A group-level flag would also need a decision on whether to fan out to every member (like `group_frozen` does) or just the leader — a small product call, not a blocker.

### R-011 — User-facing "file a dispute" flow

- **Source:** Admin & Operations Dashboard (Layer 16) review, 2026-07-20
- **Priority:** Medium
- **Rationale:** The `disputes`/`dispute_actions` module built this pass is deliberately admin-only (an internal case tracker an ops person opens after a complaint arrives through any channel), not a second user-facing complaint system competing with `support.ts`'s real ticket system or `chargeback_cases`' financial-dispute flow. Whether users should ever be able to open a dispute directly from the app (as opposed to going through support) is a product decision about the support workflow, not an engineering gap.
- **Expected benefit:** A more structured self-service path for users with a specific transaction/group dispute, if the product wants one, distinct from general support tickets.
- **Dependencies:** A product decision on whether this duplicates or should replace part of the existing support-ticket flow — needs to be resolved deliberately, not organically, to avoid the exact "two systems doing the same thing" risk this review was asked to guard against.

### R-012 — A softer "paused" group state, distinct from "frozen"

- **Source:** Admin & Operations Dashboard (Layer 16) review, 2026-07-20
- **Priority:** Low
- **Rationale:** The schema's `group_admin_state.status` comment names `active | paused | frozen | completed`, but only `active`/`frozen`/`dissolved`/`completed` are ever actually set — "paused" has no code path. `freeze_group` currently serves as the only "stop group activity" mechanism, which may conflate two different real scenarios: a serious compliance/fraud hold (freeze) vs. a routine, no-fault pause (e.g. the leader is unavailable for a cycle, ops wants to hold contributions briefly without implying wrongdoing).
- **Expected benefit:** Clearer signaling to members (a paused group's `group_paused` notification could read very differently from `group_frozen`'s) and a less alarming default for routine operational holds.
- **Dependencies:** A product decision on whether the freeze/pause distinction is actually needed, or whether "freeze" already covers every real scenario ops has encountered. Don't build a second status for a distinction nobody asked for.

### R-013 — Batch the SLA engine's per-ticket queries

- **Status: ✅ IMPLEMENTED + CODE VERIFIED 2026-10-06 (Support P2).** `loadFirstAgentReplies()` in `supportIntelligence.ts` fetches first agent replies in one query per 100 tickets; `getSLADashboard()` and `runSLABreachDetection()` use it, `computeTicketSLA()` accepts the pre-fetched value (single-ticket callers unchanged). Tests: `backend/tests/support/sla-batching.test.ts`. The text below is the original rationale.

- **Source:** Customer Support System (Layer 17) review, 2026-07-21
- **Priority:** Medium
- **Rationale:** `computeTicketSLA()` runs 1-2 queries per ticket (first-agent-message lookup, resolution-time lookup), and both `getSLADashboard()` and this pass's new `runSLABreachDetection()` call it in a loop over every open ticket — an N+1 pattern that predates this review but is now exercised twice as often (an on-demand admin dashboard load, plus a new 15-minute scheduler job). Not broken — correct results, just more round-trips than necessary — but worth flagging since the query volume scales with open-ticket count and now runs on a timer.
- **Expected benefit:** One batched query for "first agent message per ticket ID" (a single `ticket_messages` query grouped client-side) instead of N, cutting the SLA engine's DB round-trips roughly in half at any given open-ticket volume.
- **Dependencies:** None technically — a self-contained refactor of `computeTicketSLA`/`getSLADashboard`'s internals in `supportIntelligence.ts`. Deferred this pass to avoid touching more of the SLA engine's tested logic than the actual gaps required.

### R-014 — Paginate `GET /support/admin/chargebacks`

- **Status: ✅ IMPLEMENTED + CODE VERIFIED 2026-10-06 (Support P2).** `page`/`limit` (default 50, max 100), additive `total`/`page`/`limit`/`hasMore`, `count` keeps its old meaning; ops dashboard Chargebacks and Tickets pages got a Prev/Next pager. Same pass fixed a real boundary bug on all three paginated support lists (a page past the last row returned HTTP 500). Tests: `backend/scripts/verify_support_p2.ts`. The text below is the original rationale.

- **Source:** Customer Support System (Layer 17) review, 2026-07-21
- **Priority:** Low
- **Rationale:** Unlike `GET /support/admin/tickets` (paginated) and `GET /support/tickets` (paginated), the admin chargebacks list returns every matching row unbounded. Harmless at today's real data volume (confirmed low row count live), but the same convention every other admin list route already follows.
- **Expected benefit:** Consistent, bounded response sizes as chargeback volume grows.
- **Dependencies:** None — a small, mechanical addition (`page`/`limit`/`range()`, same pattern as the tickets routes) whenever this route is next touched for another reason.

### R-015 — Field-level encryption for ticket messages/descriptions

- **Status: ✅ IMPLEMENTED + CODE VERIFIED 2026-10-06 (Support P0 pass).** `supportContentCrypto.ts`, `SUPPORT_CONTENT_ENCRYPTION_KEY` (required in production), legacy plaintext rows still readable. The text below is the original rationale.

- **Source:** Customer Support System (Layer 17) review, 2026-07-21
- **Priority:** Low
- **Rationale:** `support_tickets.description` and `ticket_messages.message` are stored as plain text, unlike Download Statement's PDF/CSV blobs (encrypted at rest in Storage). Ticket content can reference real financial details (amounts, transaction context) or personal information a user includes when describing an issue.
- **Expected benefit:** Defense-in-depth for support content at the same standard as statements, in case of a database-level compromise (RLS/access-control already correctly restrict normal read paths — see this pass's hardening).
- **Dependencies:** A real design decision (field-level encryption changes how admin search/filtering over ticket content can work, if that's ever needed) — not a mechanical add-on like the two above. Given the given Layer 17 schema itself specifies plain `text` columns, this is a genuine scope question for the product owner, not an implied gap.

### R-016 — Real FAQ / knowledge-base content

- **Status: ✅ IMPLEMENTED (static) + CODE VERIFIED 2026-10-06 (Support P2); content needs founder review and a device check.** A static in-app FAQ (`src/content/faq.ts`, `src/screens/support/FaqScreen.tsx`) behind Help & Support → FAQs. No CMS/backend, by design. The text below is the original rationale.

- **Source:** Customer Support System (Layer 17) review, 2026-07-21
- **Priority:** Low
- **Rationale:** `HelpSupportScreen`'s "FAQs" row was already decorative before this pass (no backend, no content) and stays that way — this pass fixed "Call Us" (real `tel:` link) and rewired the "Start Live Chat" button honestly to the real ticket flow (no live-chat/websocket infrastructure exists anywhere in this codebase, and inventing one wasn't implied by the given Layer 17 schema), but a real FAQ needs actual authored content and a place to store it, neither of which exist yet.
- **Expected benefit:** Deflects simple, common questions before they become tickets — the entire point of a "quick help" section.
- **Dependencies:** Content authorship (someone has to write real FAQ answers) plus a decision on where it lives (a simple static list shipped in the app vs. a real CMS-backed table) — a product scope question, not an engineering one.

### R-018 — Expose category filtering as UI on the Notification Inbox

- **Source:** Notification Inbox production wiring, 2026-07-21
- **Priority:** Low
- **Rationale:** `GET /notifications` supports `category`/`unreadOnly` query params server-side (same filtering `MyTicketsScreen`'s status tabs use), but the inbox screen itself was told to keep its exact current UI/UX unchanged — no filter chrome was added. The capability exists and is unused.
- **Expected benefit:** Lets a user narrow a long notification history (e.g. "just group activity" or "just unread") the same way `MyTicketsScreen` already lets them filter by status — a small, consistent addition if the product wants it.
- **Dependencies:** A product decision on whether this screen should gain new UI at all, given it was explicitly frozen visually this pass. Purely additive to the backend if approved — no route changes needed.

### R-019 — Enforce session revocation at the request layer (real "log out of all devices")

- **Source:** Security Architecture Verification (Layer 18), 2026-07-21. **Narrowed 2026-07-30** — roadmap continuation Feature 2/9 (SR-09/SR-11/SR-12/SR-16, `backend/src/lib/deviceTracking.ts`) built the real bookkeeping side of this: `devices`/`sessions` (pre-provisioned, previously unwired — see `20260823_devices_sessions_hardening.sql`) now get a real row per login, `DELETE /auth/devices/:deviceId` deletes the device and sets its session(s) `is_active=false`. What remains is specifically the *enforcement* half below.
- **Priority:** Medium
- **Rationale:** `sessions.is_active` is now a real, accurate bookkeeping fact — but nothing reads it. `authMiddleware` only verifies the JWT signature/expiry; it never checks whether the session that JWT belongs to is still `is_active=true`. A stolen access token remains valid until natural JWT expiry even after the owning device is removed via `DELETE /auth/devices/:deviceId`; a stolen refresh token remains usable indefinitely until superseded. `POST /auth/logout` is also still a server-side no-op (no `supabase.auth.signOut({ scope: 'global' })` call). The only way to forcibly kill an active session today is the account-ban path (`supabase.auth.admin.updateUserById(userId, { ban_duration: ... })`), irreversible account termination, not a scoped "remove this one device" or "sign me out everywhere" feature.
- **Expected benefit:** Makes device removal actually revoke access, not just record that it happened. Closes the spec's "stolen token" failure mode for real — today's only mitigation is natural expiry, not on-demand revocation.
- **Dependencies:** A real design decision, not just an implementation — adding an `is_active` check to `authMiddleware` means an extra DB read on every authenticated request (a real latency/cost tradeoff across the whole API surface), and needs a decision on how a JWT maps to a `sessions` row (today's login flow doesn't thread a session identifier back into the issued token). Supabase's own `signOut({ scope: 'global' })` may be sufficient for the "log out everywhere" case specifically (revokes all refresh tokens for that user at the GoTrue level) without needing the request-layer check at all — worth checking whether that alone satisfies the common case before building the heavier per-request enforcement.

### R-020 — Restrict CORS to known origins

- **Source:** Security Architecture Verification (Layer 18), 2026-07-21
- **Priority:** Low
- **Rationale:** `app.use(cors())` (`backend/src/index.ts`) uses default options — no origin allowlist, meaning any website's JavaScript can make a cross-origin request to this API. Materially lower risk than for a cookie-based session app (this API is Bearer-token-only; a browser doesn't automatically attach an `Authorization` header cross-origin the way it attaches cookies), but still not a hardened default, and the spec calls for edge-level traffic control generally.
- **Expected benefit:** Removes a class of browser-based cross-origin probing entirely, at effectively zero cost once the real allowed origins are known.
- **Dependencies:** The real production domain(s) — at minimum the deployed `ops-dashboard` URL — which isn't available from the codebase alone. Trivial to add once known: `cors({ origin: [...] })`.

### R-021 — Secrets rotation mechanism / KMS integration

- **Source:** Security Architecture Verification (Layer 18), 2026-07-21
- **Priority:** Low (matches the spec's own phasing — it names external KMS as future-scale, not baseline)
- **Rationale:** Every secret (Supabase service role key, VFD credentials, webhook secret) is a static, validated-at-startup env var — real, gitignored, never exposed to the frontend, but with no rotation mechanism of any kind. Rotating any of these today is a fully manual, out-of-band operation (edit `.env`, restart).
- **Expected benefit:** Reduces the blast radius of a leaked credential and satisfies a real compliance expectation ("rotation required every cycle") this app doesn't currently meet.
- **Dependencies:** A decision on whether to adopt Supabase Vault (baseline, low effort) or an external KMS (more infrastructure, appropriate only once this app has more than one deployment environment to manage) — genuinely a later-stage concern, not something to build ahead of the need.

---

### R-022 — Sweep raw `console.*` calls onto the structured logger

- **Source:** Infrastructure & DevOps Architecture discovery, 2026-07-21
- **Priority:** Low (cosmetic/consistency, not a bug — every one of these still reaches stdout, just unstructured)
- **Rationale:** `backend/src/lib/logger.ts` exists and is used correctly in `index.ts` and the middleware layer, but 156 raw `console.error`/`console.log` calls remain across 35 files in `backend/src/lib/` and `backend/src/routes/` (e.g. `admin.ts` ×14, `reconciliation.ts` ×15, `treasury.ts` ×14), bypassing structured JSON output entirely. Found while documenting logging/observability reality for `docs/INFRASTRUCTURE_ARCHITECTURE.md` §7 — explicitly not fixed in that same pass, since a 35-file sweep needs per-call-site judgment about log level (info/warn/error), not a mechanical find-replace.
- **Expected benefit:** Once any real log aggregator is pointed at stdout (Datadog/Loki/CloudWatch, per `logger.ts`'s own aspirational comment), these 156 calls would still show up as unparseable plain text instead of structured, filterable JSON.
- **Dependencies:** None — could be done any time; sequencing it after a real hosting/log-aggregator decision (§9.1 of the infra doc) means it only needs doing once, against a known real consumer, rather than guessing at desired log shape twice.

---

### R-023 — `ingestSystemEvent()` for abandoned scheduler runs

- **Source:** Layer 20 (System Intelligence & Control) review, 2026-07-21
- **Priority:** Low
- **Rationale:** `scheduler.ts`'s `cleanupAbandonedRuns()` (startup-only, marks any `scheduler_runs` row stuck `running` >30 min as `failed`) now has a sibling — `executeJob()`'s two normal failure paths were wired to `ingestSystemEvent()` this pass — but the abandoned-run path itself wasn't, since it fires once at process startup, not per-job, and startup is already the noisiest, least-representative moment for a fresh system-health read. In this dev environment specifically, abandoned runs are overwhelmingly the known nodemon-zombie-process artifact (documented elsewhere in this file and in memory), not a genuine production infrastructure failure.
- **Expected benefit:** A real production deployment (with a process supervisor, per `docs/INFRASTRUCTURE_ARCHITECTURE.md` §9.5) would still want visibility if a job is ever found abandoned, since that's evidence of an ungraceful shutdown.
- **Dependencies:** None — small, safe addition whenever wanted; deferred here only to avoid conflating a real production signal with this repo's known dev-only zombie-process noise.

### R-024 — System Health page: metrics trend chart

- **Source:** Layer 20 review, 2026-07-21
- **Priority:** Low
- **Rationale:** `GET /system/metrics/history` (up to 48 historical snapshots) exists and is correctly admin-gated but has no UI consumer — the new `ops-dashboard` System Health page (built this pass) only shows the current snapshot's `StatTile`s, matching `OverviewPage`'s existing health-strip convention rather than introducing a new charting pattern this codebase doesn't otherwise use.
- **Expected benefit:** A trend line (health score over the last 48 hourly snapshots) would surface a slow degradation that a single current reading can't — e.g. `reconciliation_score` drifting down over several days rather than dropping suddenly.
- **Dependencies:** None technically, but this repo has no existing charting library convention to match (`OverviewPage`'s tx-volume/user-growth "charts" are worth checking before picking one) — a small research step before implementation, not a blocker.

### R-025 — Automated external alerting on critical system events

- **Source:** Layer 20 review, 2026-07-21
- **Priority:** Medium
- **Rationale:** `system_events_aggregated` now genuinely receives automatic critical/high-severity events from 6 source layers (this pass), and `system_risk_clusters` already did — but both are pull-only: an admin has to open the new System Health page (or the existing Overview health strip) to see them. Nothing pages anyone. `globalErrorHandler` has the identical gap for unhandled application errors (documented in `docs/INFRASTRUCTURE_ARCHITECTURE.md` §7) — this is the same missing capability surfacing in a second place.
- **Expected benefit:** A critical ledger invariant violation or a reconciliation crisis at 3am currently waits for someone to check the dashboard, rather than paging on-call.
- **Dependencies:** Genuinely blocked on a provider decision (Slack webhook vs. PagerDuty vs. email — same class of external-integration choice already deferred for monitoring/APM in the infra doc), not an engineering gap — do not build against a guessed provider.

---

### R-026 — Feed operational_outcomes' friction/recovery taxonomy into Trust/Behavioral Intelligence

- **Source:** Operational Intelligence review, 2026-07-22
- **Priority:** Medium
- **Rationale:** Answering this review's central architectural question — `operational_outcomes` is correctly a separate **operational subsystem** (a system-of-record/audit-trail for how a financial operation actually resolved), analogous to Ledger/Transactions/Events, not a member of the Intelligence Layer's own computational modules (Trust Engine, Behavioral Signals, Capacity, System Intelligence). It should *feed* those layers as a data source, the same way Ledger/Transactions/Fraud/Events already do — not be merged into them. Today it doesn't feed any of them at all: `emitSignal()` is called independently, in parallel, at the same 19 call sites `recordOutcome()` is, each computing its own fixed signal regardless of *how* an operation resolved. `operational_outcomes`' richer fields — `friction_type` (retry/manual_review/extended_recovery/provider_switch/reversal), `recovery_type` (self_recovered/admin_assisted/system_reversed/emergency_fund/peer_assisted/written_off), `socially_resolved` — capture nuance no `emitSignal()` call currently reflects (e.g. a payout that succeeded only via an Emergency Fund top-up, wired this pass, currently just looks like every other successful payout to the signals pipeline).
- **Expected benefit:** A user whose failures are consistently `self_recovered` is a meaningfully different trust signal than one who's consistently `admin_assisted` or `written_off` — Behavioral Intelligence currently can't see that distinction at all.
- **Dependencies:** A real product/architecture decision on how much weight each friction/recovery type should carry in existing scoring formulas — this is a new scoring dimension, not a "wire an existing gap" fix like this pass's other changes, and guessing at weights would be fabricating intelligence, not extending it.
- **Partial progress (2026-08-01, Emergency Fund Debt Attribution & Recovery):** this pass wires exactly the EF-debt slice of what this recommendation envisions — a real Emergency Fund usage event now applies a distinct, weighted penalty to Trust (`trust.ts`), Group Behaviour (`groupBehavior.ts`), and Group Health (`groupHealth.ts`), sourced from `group_emergency_fund_debts` directly (a new table this pass added), not from `operational_outcomes`' general friction/recovery taxonomy. This does **not** close R-026 — the broader ask (every `friction_type`/`recovery_type` combination feeding Behavioral Intelligence via a real weighting decision) is still fully open; only the one specific signal this pass needed got wired, and it went through a purpose-built new column rather than `operational_outcomes`' existing generic fields.

### R-027 — Restructure `executeUtilityPayment()` to thread a real eventId through its success-path `recordOutcome()` call

- **Source:** Operational Intelligence review, 2026-07-22
- **Priority:** Low
- **Rationale:** `utilities.ts`'s shared `executeUtilityPayment()` (airtime/data/bill) calls `recordOutcome()` on its success path *before* the caller emits its own success event (`airtimeEvent`/`dataEvent`/`billEvent` are emitted by the 3 callers *after* this function returns) — so no real `eventId` exists yet at that point, unlike every other call site in this pass. Left as `eventId: undefined` (documented inline) rather than restructured, since fixing it means moving `recordOutcome()` out of the shared function and into all 3 callers (or passing a callback), a real shape change to a shared, working function for one field.
- **Expected benefit:** Idempotency protection (`uq_outcomes_event_attempt`) would cover airtime/data/bill successes the same way it now covers every other operation type.
- **Dependencies:** None — bounded, mechanical once someone decides it's worth the restructure; the failure-path calls in the same function have no event to reference regardless (see R-028).

### R-028 — Emit a real event for airtime/data/bill payment failures (MM-27)

- **Source:** Operational Intelligence review, 2026-07-22 (confirms an already-tracked gap, not a new finding)
- **Priority:** Already tracked — cross-referenced here for anyone reading this file's Operational Intelligence entries in isolation.
- **Rationale:** `executeUtilityPayment()`'s failure/reversal path never calls `emitEvent()` at all — only `recordOutcome()`. This is the same gap already recorded as MM-27 in the notification-mapping tracker; not duplicated as a new item, just noted here since R-027 above depends on it existing first.

### R-029 — Build the Group Savings social-resolution workflow (`socially_resolved`, `social_resolution_type`)

- **Source:** Operational Intelligence review, 2026-07-22
- **Priority:** Low (no product spec exists yet)
- **Rationale:** `social_resolution_enum` (`leader_waived`, `peer_covered`, `emergency_fund`, `group_vote`) and `socially_resolved` are real, live, hardened columns with zero real callers — no UI or backend workflow exists for a group leader to waive a missed contribution, for peers to cover one, or for a group to vote on a resolution. `recovery_type: 'emergency_fund'` is now wired (this pass, the payout Emergency-Fund-top-up enrichment) but the other 3 recovery/social paths have no product design yet.
- **Expected benefit:** Completes the operational-resolution picture for Group Savings friction beyond the Emergency Fund's own automatic cover.
- **Dependencies:** A real product decision on the actual workflow (who can waive, what a "group vote" means procedurally) — not an engineering gap, genuinely nothing to build against yet.

---

### R-030 — Scheduled-job behavior during MAINTENANCE/DEGRADED/EMERGENCY

- **Source:** Layer 21 (Maintenance Mode System) review, 2026-07-22
- **Priority:** Low
- **Rationale:** `blockDuringMaintenance` (this pass) only gates real user-initiated money-movement routes (deposit/withdraw/transfer, contribute/payout, airtime/data/bill). None of the 24 scheduled jobs (`scheduler.ts`) check `isMaintenanceMode()` — they keep running unconditionally regardless of platform state. This is very likely correct for most of them (reconciliation, ledger-invariant checks, and analytics arguably matter *more* during an incident, not less), but wasn't a deliberate per-job decision — nobody has actually decided this, it's just how it already behaved before this pass touched the layer at all.
- **Expected benefit:** A considered per-job policy (e.g., pause `group_missed_contribution_detection`'s automatic member-removal action during an EMERGENCY, but keep `reconciliation_run` and `system_intelligence` running) would be more deliberate than the current implicit "everything always runs" default.
- **Dependencies:** A real product/ops decision on which of the 24 jobs, if any, should actually change behavior per state — guessing at a blanket policy (e.g., "pause everything during EMERGENCY") risks disabling exactly the observability jobs an incident needs most.

### R-031 — Dedicated mobile-app maintenance-mode UI

- **Source:** Layer 21 review, 2026-07-22
- **Priority:** Low
- **Rationale:** Confirmed the existing baseline UX is already reasonable, not broken: `blockDuringMaintenance`'s 503 (`{ error: "This operation is temporarily unavailable.", code: "SYSTEM_UNAVAILABLE", ... }`) surfaces through the mobile app's existing `ApiError` handling exactly like any other API error — a real, readable message on whatever screen the user was on, not a crash or generic failure. A purpose-built banner or full-screen takeover (matching `GET /maintenance/check`'s already-existing lightweight status payload) would be a nicer experience during a real incident but isn't required — the platform already fails clearly, just not distinctively.
- **Expected benefit:** A dedicated "we're temporarily down for maintenance" screen reads as more intentional/trustworthy than a generic inline error banner during a real incident.
- **Dependencies:** None technically — genuinely just not built yet, deliberately out of scope for a backend-focused Layer 21 pass; would need `GET /maintenance/check` to become a public (non-admin-gated) route or a new lightweight public equivalent, since it's currently behind `requireAdmin` like every other `/maintenance/*` route.

---

### R-032 — Recent/saved billers for Electricity, TV, Betting, and Bills

- **Source:** Frontend Production UX Review — Bills & Utilities, 2026-07-22
- **Priority:** Low
- **Rationale:** UX research into OPay/PalmPay/Moniepoint-class bill payment flows found "recent billers" (tappable chips for a previously-used meter/smartcard/betting account, skipping straight to amount entry) as a real, common convention for repeat payments. `GET /wallet/transactions` already exists and returns transaction metadata that could plausibly be filtered client-side by `transaction_type`/`billType` to derive this without any backend change — but wasn't attempted in this pass, to keep scope bounded to the 4 named screens' core redesign rather than adding a new derived-data feature on top.
- **Expected benefit:** Meaningfully faster repeat payments (the dominant real-world usage pattern for these categories) — matching the research's finding that this is one of the highest-leverage UX conventions in this space.
- **Dependencies:** None technically (existing endpoint, frontend-only work) — needs its own scoped pass to confirm the transaction metadata shape actually supports clean client-side derivation before committing to it.

### R-033 — Real customer/meter/account-holder verification before payment

- **Source:** Frontend Production UX Review — Bills & Utilities, 2026-07-22
- **Priority:** Medium (real trust/safety gap, but genuinely blocked, not an oversight)
- **Rationale:** Every production bill-payment flow researched (OPay, PalmPay, Quickteller, and the underlying VTpass-class rails they run on) verifies the meter/smartcard/betting-account number against the provider **before** payment and displays the real customer name back to the user as a confirmation ("Paying for: [Name]") — explicitly to prevent sending money to the wrong, unrecoverable destination. CHiUBA's backend has no such verification endpoint — `POST /utilities/bill` accepts `customerId`/`customerName` as freeform client-supplied fields with no server-side lookup against a real DISCO/cable/betting provider database (confirmed by reading the route directly; explicitly out of scope to add in this frontend-only pass per this task's own instructions). The redesigned screens are honest about this instead of faking it: no fabricated "Verifying…" spinner, no invented customer name — just a plain reminder that the payment can't be reversed, asking the user to double-check the number themselves.
- **Expected benefit:** Matches the single most consistent safety pattern across every real competitor in this exact product category — meaningfully reduces "sent to the wrong meter/account" support cases.
- **Dependencies:** Genuinely blocked on a real backend capability (a provider verification/lookup integration per bill category) that doesn't exist yet — not a frontend gap, and not something to fake with a client-side-only "spinner that always succeeds," which would be exactly the mock-like experience this review was asked to remove, not add.

### R-041 — Push notifications (or email) to support staff for new tickets and customer replies

**Priority:** Low. **Context:** the Notifications remaining-gap pass (R-5) gave staff an "awaiting staff" badge and "Waiting" tags on the ops dashboard, plus scheduled ops alerts (`support_ticket_awaiting_staff`, `support_queue_backlog`). A push to staff phones was considered and deliberately not built: the ops team works in the web dashboard, so it would only help staff who also have the customer app installed with push credentials, and it needs a change to the frozen 148-event Canonical Event Registry (two new events, like RT-07/RT-08, fanned out to active `admin_users`). **Benefit:** awareness when nobody has the dashboard tab open. **Dependencies:** a product decision that staff carry the app (or an email channel for staff), working push/email credentials, and approval to extend the registry.

### R-042 — Repair the Chiuba-dev migration history — DONE (Phase 3, 2026-10-30)

24 of the 25 unrecorded migrations were verified fully applied against the hosted database and recorded one at a time (history 163 rows, one per file); the liveness backfill was proven already applied (5,746 rows with one identical timestamp) and never replayed. The mislabelled 20260906 row was also corrected (approved): history is 163 rows, one per file, names match. Full evidence matrix: docs/MIGRATION_RECONCILIATION_PHASE3.md. **Standing rule (2026-10-30, founder delegated):** every new migration is named YYYYMMDDHHMMSS_name.sql, never a letter suffix or date-only version; existing files are never renamed; enforced by scripts/check-migration-names.js (CI step, frozen legacy list in scripts/migration-name-legacy.json). Still true: never run `supabase db push` (letter-suffixed files are invisible to the CLI); production has not been touched.

### R-043 — Friendly handling of the database's leadership-cap refusal on the remaining callers

**Priority:** Low. **Context:** now that `supabase/migrations/20261028150000_leadership_cap_guard.sql` is applied to Chiuba-dev (2026-10-30), the database refuses (error text starting `leadership_limit:`, code `23514`) to make a person a leader of more than two live groups when two requests race past the application's pre-check; the calling function rolls back whole. Added 2026-10-30: `isLeadershipLimitError()` and plain 409 messages in `lib/groupLimits.ts`, used by `POST /groups/create`, `/groups/:id/leave` and `/groups/:id/transfer-leadership`, and a checked, restoring promotion in `resolveLeader` (`lib/groupMigration.ts`). Callers that still surface a refusal as a generic failure (no data risk, presentation only): the admin group-creation seed in `routes/admin.ts`, the migration activation's leader assignment (`lib/groupMigration.ts`, already checked and rolled back, but its message carries the raw database text), and the automatic leader-removal succession in `lib/groupMembership.ts` (logs and returns; the group is left as the RPC left it). **Benefit:** consistent, plain messages. **Dependencies:** none beyond approval, since these are frozen Group Savings callers.

### R-044 — Test the backend callers end to end against the real leadership-cap trigger

**Priority:** Medium. **Status:** open. **Context:** the trigger itself is verified: locally on a multi-connection PostgreSQL (13/13 live tests) and on Chiuba-dev with statements that always roll back. The application's handling of its refusal (`isLeadershipLimitError`, the 409 responses on create / leave / transfer-leadership, and the checked, compensating promotion in `resolveLeader`) is covered by tests that inject the exact error text the hosted trigger produced over an in-memory database. It has NOT been exercised by driving the real routes and `resolveLeader` against a real database that raises the refusal. **Benefit:** closes the last unproven link (the real error shape arriving through PostgREST into the callers). **Dependencies:** the local PostgreSQL stack (about 1 GB of free memory), fixtures for a migration checkpoint, and approval to add a live test file. Not claimed as done anywhere.

### R-045 — Production deployment of the leadership-cap safeguard

**Priority:** Decision required before launch. **Status:** not started. **Context:** the safeguard is applied to Chiuba-dev (`pjvspgmciblnmmulkena`) only. Production has not been accessed or changed. **Needs:** its own go decision; a fresh read-only pre-flight on that database (trigger and function absent, people over the limit, migration history state); the same single-file application through a supported procedure (never `supabase db push`, see R-042, whose history gap may exist there too); the rollback ready; the caller fixes shipped with the backend deploy.

### R-046 — A failed leader change followed by a failed restore can leave a group without a leader

**Priority:** Medium (narrow: needs two consecutive database failures). **Status:** mitigated, NOT fully solved. **Context:** in `resolveLeader` (re-designation path) the demotion of the previous leader and the promotion of the new one are two separate writes. If the promotion is refused or fails, the code puts the previous leader back; if that restore also fails, the group is left without a leader. Current behaviour: the caller is told the group may have no leader, and an `admin_actions` entry `migrate_group_leader_restore_failed` is written. Nothing recovers it automatically; it needs manual correction. **Possible hardening:** do the demote and promote in one database function so they are atomic (as `transfer_group_leadership_atomic` is), and alert operations on that audit event. **Dependencies:** approval; this is frozen Group Savings code.

### R-047 — What still stands between the invitation link and a working launch journey (all external)

**Priority:** Required before `ENABLE_GROUP_INVITATIONS` is switched on for native groups (launch admission is by invitation or migration only). **Status (2026-10-30, second pass):** everything that can be built and verified without a phone, an Apple or Google account, a signed build or a store listing is done: server, redirect, Android install recovery, the iPhone original-link path, the home-screen card, boot-time configuration checks, the offline repository check (also in CI), the Netlify rule generator, the post-deployment verifier, and the hosted database safeguard. What remains is external. Exact steps, in order: `docs/INVITATION_LINK_PLATFORM_SETUP.md` section 6. Device tests: `docs/CHiUBA_REAL_DEVICE_TESTING.md` section 7C (rows 114–141, all pending).
1. **Production app identifiers do not exist** (`app.json` has no `ios.bundleIdentifier` or `android.package`; only the Developer Edition has `app.chiuba.dev`). Founder decision. `node scripts/check-invite-link-config.js --strict` fails until they exist.
2. **A public backend address.** None is deployed or recorded. Needed for the Netlify rules: `node scripts/render-hosting-rules.js --host netlify --backend <address> --out website/public`. `chiuba.com` is on Netlify (confirmed from response headers), with no `_redirects` yet; today `/invite/*` and the two `.well-known` files return the website's 404.
3. **Association values** in the backend environment: `APPLE_TEAM_ID`, `IOS_BUNDLE_IDS`, `ANDROID_PACKAGE_NAMES`, `ANDROID_SHA256_FINGERPRINTS` (Apple account; EAS credentials or Play Console).
4. **Signed native builds** carrying the new `associatedDomains` / intent filters and `expo-application` (not an over-the-air update).
5. **Store listings** and `IOS_APP_STORE_URL` / `ANDROID_PLAY_STORE_URL`. Until set, the link falls back to the website home.
6. **Verify** with `node scripts/verify-invite-routing.js https://chiuba.com` (12 checks; all currently FAIL, as expected, before routing exists), then the device tests.
7. **iPhone install recovery is a decision, not a gap in this version.** Agreed approach: no provider and no landing page; after installing and creating an account the person taps the original link again. A provider (for example Branch) can be added later; it needs an account, SDK, native rebuild, privacy disclosures and a compatibility check with React Native 0.86 / Expo 57. Revisit if testing shows too many invitees are lost on iPhone.

### R-048 — "One active invitation link per group" as a database guarantee — DONE on Chiuba-dev 2026-10-30

Migration `supabase/migrations/20261030120000_group_invitation_one_open_link.sql` (partial unique index on `group_invitation_links (group_id) WHERE revoked_at IS NULL`; refuses to run, changing nothing, if a group already has two unrevoked links) with rollback `supabase/proposed/20261030120000_group_invitation_one_open_link.down.sql`. **Applied to Chiuba-dev (`pjvspgmciblnmmulkena`) and verified in the hosted catalog** (unique, valid, ready, column `group_id`, predicate `(revoked_at IS NULL)`); migration history records exactly `20261030120000 group_invitation_one_open_link` (136 -> 137 rows, no duplicates). Hosted tests in aborting transactions: second open link refused with 23505 naming the index; regeneration allowed; expired-unrevoked still counts as open; other groups independent; three real simultaneous sessions serialised; rollback SQL rehearsed. Record counts and the balance sum unchanged. Also tested locally (PGlite, 11 tests) and on the local rehearsal database with eight racing sessions (1 committed, 7 refused). The application maps the refusal to a clear 409. Production untouched.

### R-049 — Phase 2 follow-ups (all founder decisions made 2026-10-30; only production deployment remains)

The completed-group and join-by-code rejoin items are DONE (GROUP_ADMISSION_MIGRATION_RENEWAL_IMPLEMENTATION.md section 21). Decided 2026-10-30: (1) forming, active and paused groups count toward the 2-group limit, completed and dissolved do not (confirmed, no change needed). Still open: (2) leave-and-rejoin window: DECIDED 2026-10-30, none; rejoin only while forming with a free seat and full eligibility; (3) deploying 20261030140000 and 20261030150000 to production follows R-045, and R-042 history reconciliation still applies.

---

## Implemented Recommendations

### R-052 — Page (not only record) a persistent bookkeeping failure — Done 2026-10-31

Built without extending the frozen event registry: `bookkeeping_failure_watch` (every 15 min) and `bookkeeping_failure_escalation` (hourly, 24 h unacknowledged, its own page throttle) in the existing scheduler, paging the active ops admins through the existing `scheduled_job_failure_alert` path; acknowledgement is the existing `PATCH /system/events/:id/status` (open / investigating / resolved); pages carry counts, operations, ages and ids only; each job checks the other ran. Also fixed: a page that reached nobody no longer consumes the 6-hour throttle. Tests: `bookkeeping-watch.isolated` (14), `monitoring.live` on real PostgreSQL (10). Remaining limits are R-056 (scheduler-wide heartbeat) and R-057 (who is accountable). See STAGE1_EVIDENCE_PROTECTION_DESIGN.md §16.2.

### R-034 — Wire the real wallet balance into `BalanceCard`, `ChiubaTransferScreen`, and `OtherBankTransferScreen` — Done 2026-07-22

Completed as its own scoped pass, exactly as this recommendation's own "Dependencies" note asked for. `BalanceCard.tsx` (Home screen), `ChiubaTransferScreen.tsx`, and `OtherBankTransferScreen.tsx` now call the existing `useWalletBalance()` hook instead of reading `mockData.ts`'s hardcoded `USER_BALANCE`; the two transfer screens' client-side sufficient-funds check (`numAmount > balance`) now runs against the real live balance instead of a static ₦245,600 (the backend's own ledger-level check was never affected either way — this was a display/UX-validation bug, not a money-safety one). `USER_BALANCE` itself removed from `mockData.ts` as dead code once its last reader was migrated. See CLAUDE.md's crash-recovery/frontend-wiring entry for full detail and live verification.

### R-017 — Wire `NotificationInboxScreen` to real backend data — Done 2026-07-21

Originally recorded during the Layer 17 final verification pass the same day. Built the same day: `GET /notifications` (paginated, server-resolved deep links), `POST /notifications/:id/read`, `POST /notifications/read-all`, `GET /notifications/unread-count`, a `notifications.read_at` column, and `NotificationInboxScreen` rewired to real data with its exact UI preserved. See CLAUDE.md's Notification Inbox entry for full detail and live verification.

## Stage 1 focused verification (2026-10-31): optional items, none implemented
- **Transaction-status guard adoption** (`supabase/proposed/20261031130000_transaction_status_guard.sql`): needs approval to touch frozen call sites; tests exist (13/13).
- **`movement_key` on ledger writes** for the mirror and fee paths plus a report-only "repeated movement" reconciliation check, instead of a blanket unique index.
- **Remove the unusable 10-argument `create_group_with_pool` overload** (ambiguous with the 11-argument form).
- **Scheduler heartbeat and role-based paging:** requirements now live in `docs/OPS_DASHBOARD_ARCHITECTURE.md` ("Operational monitoring and accountability requirements"); not duplicated here.


## Stage 1 outstanding-findings register (2026-10-31, later)
- **OPEN, mandatory pre-launch:** managed backups + PITR and a real hosted restoration rehearsal (`docs/BACKUP_AND_RECOVERY_RUNBOOK.md` section 9).
- **OPEN, mandatory pre-launch:** provider-backed transaction protection: guard the first debit of withdrawals/bills/airtime/data (needs approval to touch the frozen Transaction Engine), classify VFD codes, and obtain VFD's written answers Q5/Q7/Q8/Q9/Q11 plus sandbox wiring (`docs/VFD_PROVIDER_TRANSACTION_PROTECTION.md`).
- **OPEN, founder decision:** compensating NGN 1,000 entry on `mfb_mirror` for the 2026-08-05 duplicate test credit, or keep it documented (`docs/stage1-review/LEDGER_AND_COUNTER_FINDINGS.md` B).
- **OPEN, optional:** a failed dissolution refund spends its idempotency key, so a refund closed as failed needs manual follow-up (a retry-with-new-key policy would need a founder decision).
- **CLOSED:** admin dissolve refunds; orphan EF record `ZZEFR-1785960167590`; the 10 ledger-less success test contributions are documented as not genuine contributions (counters unchanged).


## Stage 2 decision snapshots (2026-11-01)
- The Stage 2 stage-plan item "decision snapshots" of `CHIUBA_CORE_INTELLIGENCE_ARCHITECTURE_AUDIT.md` section 16 is implemented locally for payout order at activation, leadership hand-over eligibility and Trust band/maturity changes. Remaining decision points, linkage to payout transactions, failure policy and retention are tracked as D-S2-02 to D-S2-08 in `docs/FOUNDER_DECISION_REGISTER.md`; the register is the single place for their status.

### R-062 — Minimal treasury reversal linkage (optional)

**Priority:** Low. Reversal of a reversal is already prohibited (application; database with file 8). A three-statement linkage (nullable reverses_event_id FK, partial unique index, insert check for reversal_credit) would add defence in depth and event-level reconcilability without the whole file-8 event model. Not necessary for correctness today; not prepared; needs approval. See OW85_DAY19_FINAL_DISPOSITION.md.

- Optional (not approved): make apply_treasury_event derive its delta from liquidity_event_sign (removes duplicated sign lists; needs its own migration and approval). 2026-11-30.

- Follow-up (not approved): add backend/tests/security/staff-reads-hardening.isolated.test.ts to tests/isolation-manifest.json on integration/release-candidate-1 (the main-tree manifest already lists it). 2026-11-30.
- Lesson for synthetic-account plans: the mock KYC provider overwrites the profile name; name-prefix separation needs a documented name-setting operation. 2026-11-30.

- Backup retention set after 2026-11-30: 2026-11-27_pre-OW90, 2026-11-28_pre-PILLAR3, 2026-11-29_pre-SESSION-B. Custody (off-laptop, passphrase) remains OPEN before launch.

- Session B installed 2026-11-30. Optional follow-ups (not approved): apply_treasury_event to use liquidity_event_sign; add the hosted withdrawal/utility/reversal runtime checks to the Step 6 test pack. 

- Test-design lesson: group activation needs 5 active members; Stage 4 journey plans must provision 5 synthetic accounts (3 were not enough). 2026-11-30.

- Finding: a refused payment (insufficient funds, rule-engine block) leaves no audit_logs row or transaction record; consider recording refusals (needs approval; frozen areas). 2026-11-30.
- Finding: group_create needs measured Trust evidence, so synthetic test groups need an approved fixture or evidence procedure. 2026-11-30.

- F-S4-001 (OPEN finding, 2026-11-30): refused payment attempts leave no audit record. Assess a security/operational audit record for refusals (separate from the financial transactions table, so no misleading transaction is created). Not implemented; needs approval; touches frozen payment routes.
- BKP-2026-11-30-01 is staged outside the retention root; moving it in requires replacing a retained folder (founder decision).

- Stage 4 test design: with public joining disabled (launch policy), synthetic groups must be filled through leader invitation links; add this to the Stage 4 test pack. 2026-11-30.

- Finding: both member-admission switches (ENABLE_PUBLIC_GROUP_JOINING, ENABLE_GROUP_INVITATIONS) are compiled false, so no admission route is enabled in the current build; the launch policy says invitation is the only path, so the invitation switch must be enabled (after the admission tests) before launch. 2026-11-30.

## Stage 4 closure additions (2026-11-30)
- DEFERRED by founder decision: member admission and group activation until real-device testing with real APIs; contribution, duplicate-cycle, paid-without-transaction and member-removal journeys depend on it (design kept in CHIUBA_STAGE4_STEP6_FINANCIAL_WRITES_FOR_REVIEW.md, reconciled in CHIUBA_STAGE4_FINANCIAL_WRITE_APPROVAL_PACKAGE.md).
- Optional hosted evidence (needs approval): Part B withdrawal and airtime runtime check after Session B.
- Keep `ZZ_TEST_STAGE4_GROUP` (forming) and the five synthetic accounts documented; do not dissolve.
- Pre-launch: enable `ENABLE_GROUP_INVITATIONS` only after the admission tests pass on a device; keep `ENABLE_PUBLIC_GROUP_JOINING` per launch policy.
- Pre-launch: assess F-S4-001; decide the runtime (OW-91) so monitors and jobs run; decisions DP-A3, DP-C1 to C4, DP-E5, D-MF-39; support operations ownership (FI-055); hosted backups and custody.

## KYC audit additions (2026-11-30)
- Verdict NOT PRODUCTION READY; plan in CHIUBA_KYC_REMEDIATION_AND_EXECUTION_PLAN.md. Nothing implemented or approved.
- Locate or supply the original KYC export if it exists outside this machine (audit limitation LIM-1).
- Keep production boot guard that refuses mock KYC; add a similar refusal for the mock sanctions provider before any real customer.
- Start production with keyed identifier hashes (no legacy migration needed there).
- Lock the verified name before real onboarding; do not show an editable name to other customers as the payee name.
- Re-run the OW-69 disposable suite on a restore of the current backup before any installation of the KYC pair; never install the lock first.
- Send VFD the written questions: BVN-or-NIN vs BVN+NIN creation, liveness and image-match API shape, scores and thresholds, timeouts, signatures, sandbox access.
- Confirm CBN tier limits and the AML retention period from the primary CBN texts with counsel; prepare a DPIA and a breach procedure (NDPC 72-hour notice).
- Decisions needed: D-K1 to D-K10 (CHIUBA_KYC_FOUNDER_DECISION_RECONCILIATION.md).

## KYC Stage 1 additions (2026-11-30)
- Commit the untracked KYC package (pair files and rollbacks, OW-69 spec, Day 8 plan, test script and result, the CHIUBA_KYC_* documents) to a KYC branch after approval (KYC-22, D-K12).
- Before any pair installation, re-run the OW-69 disposable suite on a restore of the current backup and add the route tests K1-K11 (KYC-23).
- Prepare, without any provider, a failed-verification record and an escalation hand-off format for VFD (KYC-21, D-K11).
- The authoritative tier for limits is `kyc_profiles`; the `profiles` copy only feeds dashboards: say so in the operator view and the runbook.
- Stage names S2-S8 in the Stage 1 report are proposals; confirm or rename.

## KYC Stage 2 additions (2026-11-30)
- Scope the OW-69 assertion M1 (divergence count) to fixture users and commit the current-baseline script; keep the original as history (KYC-23).
- Add `tests/auth/kyc-admin-decision.isolated.test.ts` to `tests/isolation-manifest.json` after approval (A-4).
- After the function is installed, delete the checked fallback in `lib/kycDecision.ts` (`legacyDecision`) so a missing function can never again degrade to non-atomic writes; the production boot gate could also refuse to start without it.
- Consider a database uniqueness rule for once-only identity events (needs a migration; Stage 3 or later).
- Make `account_created` once-only on resumed runs (outside FI-026).
- Keep the three historical divergent profiles until `sync_profile` is approved (LR-021); keep the 225 ZZ_TEST seeds excluded from monitors.
- Remember to ask for approval to delete the local disposable database `opfund_verify_bkp_sb` (and any earlier rehearsal databases) when testing is finished (A-8).

## KYC Stage 2 completion additions (2026-11-30)
- Install `20261118100000` and `20261202100000` together only after the fresh backup is re-checked, run the bounded real-route check (A-9) immediately, then delete `legacyDecision` (A-11) and only then consider the lock (A-7).
- Decide whether `lib/groupMigration.ts` should gate on `kyc_profiles.kyc_tier >= 1` instead of `profiles.kyc_status = 'tier1_verified'` (KYC-24, D-K13).
- Run the OW-69 script on a FRESH restore once (needs a new local database and later approval to delete it) to record a clean first-run 45/45.
- Keep the OW-69 result history files; they document that three failures were re-run artefacts.
- Two accounts of the three divergent profiles are also held-conflict claimants without a claim: decide in a later stage whether verified-tier accounts must own an identity claim.
- Backup staging now holds BKP-2026-11-30-01 and BKP-2026-11-30-02 outside the retention root; decide which one replaces a retained folder, if any.


## KYC Stage 7/8 recommendations (2026-12-02; not implemented, awaiting explicit approval)
- **R-KYC-S7-1:** make self-service account closure respect active legal holds (`user` or `all_evidence` scope): refuse or defer, and decide with counsel whether the self-service and governed erasure paths should agree on clearing the profile identity fingerprint. Touches frozen retention/deletion logic: needs a written impact analysis first.
- **R-KYC-S7-2:** until D-S3-04 (field encryption) is decided, reject a supplied identity-document number at `POST /auth/identity-documents` (no caller was found in either frontend tree; that does not prove no client sends it).
- **R-KYC-S7-3:** schedule `kyc_daily_exceptions` as a read-only alert (non-zero exit pages the founder) once alert recipients and a channel exist.
- **R-KYC-S7-4:** a read-only weekly correction list (D-K4 enhanced control) once administrator corrections occur.
- Detail: `CHIUBA_KYC_STAGE7_OPERATIONS_REVIEW_AND_SUPPORT.md` section 6; `CHIUBA_KYC_STAGE8_INTEGRATED_TESTING_AND_WORKSTREAM_CLOSURE.md` section 6.

## Confirmed-outflow counting: query cost (2026-12-11; not implemented, awaiting explicit approval)
- **R-CO-1:** each daily-limit and new-device-cap check now makes one extra read (a customer's `reversed` payments of the covered types created in the last 90 days, filtered in code for a provider-sourced confirmation flag). It is deliberately a separate, bounded read, not merged into the main status query (a merge would pull every status for 90 days per check). If it ever shows up in slow-query evidence, add a partial index on `transactions (initiated_by, updated_at) WHERE status = 'reversed'` (W29: the read is bounded by updated_at, not created_at, because a payment created long ago can be confirmed today) (a proposed migration with its own rollback and rehearsal; none has been written or applied). The two proposed triggers read the same rows inside the insert, so the index would serve them too.
- **R-CO-2:** a provider timestamp is only used if the verified event supplies one, and the webhook event type carries no timestamp field today (real VFD field names are unconfirmed pending sandbox access). Extract it, validated by `chooseConfirmedAt`, once the real field is known; until then the time the verified confirmation was received and recorded is used.
- **R-CO-3:** a fully tamper-resistant evidence record needs an append-only evidence table written only by a SECURITY DEFINER function, with `service_role`'s update right on `transactions.metadata` revoked; the proposed guard narrows the gap but does not close it (see the guard's header).

- **R-CO-3 evaluation (W29):** append-only table `provider_confirmed_outflows` plus a returns table, written only through a SECURITY DEFINER function that takes a signature-verified `provider_webhook_events` row as its evidence; `service_role` loses its update right on the evidence keys; a CHECK makes the approver differ from the requester. Benefit: closes deliberate well-formed forgery to the extent the webhook-evidence table is itself protected (unverified). Cost: the counting source switches in the application and both migrations. Recommended order: rehearse the current proposed set first, then add this. Not implemented.

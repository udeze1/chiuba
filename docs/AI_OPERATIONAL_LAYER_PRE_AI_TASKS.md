# Pre-AI Implementation Task List — 5 Critical Gaps

**5 tasks (5 done, 0 in progress, 0 open)** — all five implemented and present in the codebase as of 2026-09-21 (Task 3 by deleting `trustGate.ts`); see `docs/AI_OPERATIONAL_LAYER_V1_ARCHITECTURE.md` ("As-built status") for what was built on top of them.

Scope: planning only. No code, schema, or database changes made in producing this list. Source of truth: live codebase, re-verified during this pass (not carried over from prior audits unchecked). Builds directly on `docs/AI_OPERATIONAL_LAYER_V1_DOMAIN_READINESS.md`'s Section D.

---

## Task 1 — Build Reconciliation & Treasury Human Alert Path

**Current state:**
- Reconciliation: a critical run (`reconciliation.ts:229-241`) calls `console.error` + `ingestSystemEvent({event_type:"reconciliation_critical_mismatches", source_layer:11, ...})`. Confirmed downstream: `notificationEventMapping.ts` has zero case for this or any `system_events_aggregated`-originated event — nothing after `ingestSystemEvent()` reaches a human.
- Treasury: `treasury.ts:494-499` on `healthStatus === "critical"|"stressed"` calls **only** `console.error` — confirmed **no** `ingestSystemEvent()` call at all here, a strictly worse gap than Reconciliation's.
- The Canonical Event Registry already has a precedent for a reconciliation-originated event — `MM-21` ("Disputed transaction (reconciliation)", `eventRegistry.ts:72`) — but it's classified `isInternal: true`, and `notificationDecisionEngine.ts:100-105` hard-throws if an internal event is ever routed toward user-facing delivery. It is also never actually emitted anywhere (zero `emitEvent()` call sites for it). Structurally, the entire Decision Engine pipeline (preference gate, channel selection) is built around an individual end-user's notification preferences — there is no existing concept of a fixed "ops/admin recipient."

**Exact files/systems involved:** `backend/src/lib/reconciliation.ts` (~line 229), `backend/src/lib/treasury.ts` (~line 494), `backend/src/lib/systemIntelligence.ts` (`ingestSystemEvent`), `backend/src/lib/notificationEventMapping.ts`, `backend/src/lib/notificationDecisionEngine.ts`, `backend/src/lib/notificationQueue.ts` (real retry/dead-letter infra), `backend/src/lib/notificationProviders.ts` (real channel dispatch, currently mock-mode).

**What needs to change (surgical, additive only):**
1. Add `ingestSystemEvent()` to Treasury's critical/stressed branch, matching Reconciliation's existing call shape — closes the asymmetry, zero new infrastructure.
2. Decide and implement exactly one delivery mechanism reusing existing pieces — do not build a second notification system:
   - **Preferred:** extend the existing recipient model (which already resolves "Account holder"/"Sender"/"Group leader"/"Ticket owner") with one new recipient type — e.g. "Ops/Admin distribution" — resolved to a fixed, configured set of admin user IDs or a single ops channel, then let the *existing* queue/retry/dead-letter machinery (`notificationQueue.ts`) carry it. This is additive to the recipient concept the pipeline already has, not a redesign of it.
   - **Alternative (smaller footprint):** a new, narrowly-scoped function that reuses `notificationProviders.ts`'s real channel-dispatch calls (email/SMS) directly for exactly this one alert class, bypassing the per-user Decision Engine entirely since ops alerts aren't gated by individual preferences. Simpler, but doesn't inherit retry/dead-letter for free.
3. Wire the new path from both Reconciliation's existing critical branch and Treasury's now-added `ingestSystemEvent()` call.

**Dependencies:** A decision on which of the two mechanisms above to use (architecture call, not engineering-blocked). If the "ops distribution" approach is chosen, needs a real destination (admin email/phone/Slack — same class of provider decision already named in `RECOMMENDATIONS.md` R-025).

**Risk level:** Low-Medium. Additive only — no existing check, threshold, or write path is touched. Main risk is accidentally routing a reconciliation/treasury alert through the Decision Engine's `isInternal` guard incorrectly (would throw at runtime) or double-alerting if wired to both the old console path and a new path without removing/keeping the console log deliberately (keeping both is fine and recommended — console log stays as a low-level trace, notification is the new addition).

**Verification/test required:** A test that forces a critical reconciliation mismatch (or reuses an existing fixture) and asserts the new alert path fires exactly once, with no change to `reconciliation_mismatches`/`reconciliation_runs` write behavior. Same for Treasury's stressed/critical path. Confirm zero regression in `backend/tests/reconciliation/*.test.ts`.

**Definition of done:** A real, critical reconciliation or treasury finding reaches a human (not just a log line) via the existing notification infrastructure's real delivery channels, with no second notification system introduced and no change to either pipeline's actual detection logic.

---

## Task 2 — Build Read-Only Trust Engine Admin/API Surface

**Current state:**
- `GET /admin/users/:userId` (`admin.ts:145-181`) is the only route surfacing anything trust-related to an admin. Its `trustRes` query (line 155) reads **exclusively** from `financial_identity_snapshots` (`trust_score, identity_class, trajectory, snapshot_date`) — confirmed by direct read of the route. `trust_engine`/`chiuba_trust_score` do not appear anywhere in `admin.ts`.
- The real Trust Engine row (`trust.ts`) contains, confirmed by direct read: `chiuba_trust_score` (line 465), `trust_band` (466), `inputs_snapshot` (505), `trust_model_version`/`computation_version` (424/506), plus `severe_violation`, `clean_cycles_after_failure`, `in_recovery_mode`, `recovery_cap`, `score_trend`, `emergency_access`, `ef_debt_penalty_events_applied`, `ef_debt_penalty_total` (all read at line 277). None of this is reachable via any existing admin route.

**Exact files/systems involved:** `backend/src/routes/admin.ts` (new route, modeled on the existing `GET /admin/groups/:groupId` read-route pattern), `backend/src/lib/trust.ts` (source columns only — read, no changes), `trust_engine` table (read-only `.select()`, no write).

**What needs to change:**
- Add one new, additive, read-only route — e.g. `GET /admin/users/:userId/trust-engine` — that does a plain `.select()` against `trust_engine` for the columns listed above, returning the authoritative score (0–1 scale, explicitly labeled as such to prevent the exact scale-confusion risk already found with the Financial Identity copy), band, version fields, computation timestamp, the full `inputs_snapshot`, and the cap/recovery-state fields.
- Do **not** modify the existing `GET /admin/users/:userId` route or its `financial_identity_snapshots`-sourced `trust` field — both are valid, serve different purposes, and removing either risks breaking an existing consumer (`UserSearchPicker` and any future Financial Identity use). The new route makes the real source additionally visible; it does not replace the derived one.
- No new permission key strictly required (every other read-only admin GET in this codebase is ungated beyond blanket `requireAdmin`, per the established convention) — confirmed convention, not a new decision.

**Dependencies:** None technically. Purely additive.

**Risk level:** Low. A brand-new, read-only route with no write path, touching no existing route, no existing table write, no existing consumer.

**Verification/test required:** A direct call against a real (or test) user with a `trust_engine` row confirms the route returns the exact same values already present in the table — no transformation, no recomputation, byte-for-byte from the row. Confirm the existing `GET /admin/users/:userId` route's response is byte-for-byte unchanged before/after.

**Definition of done:** An admin (and, later, the AI explainability layer) can read the real, authoritative `trust_engine` row — score, band, version, `inputs_snapshot`, computation timestamp, caps/recovery state — through one clearly-labeled, read-only endpoint that cannot be confused with the derived Financial Identity copy. Zero write path exists on this route, verified by code review (no `.insert()`/`.update()`/`.upsert()` anywhere in its handler).

---

## Task 3 — Remove or Clearly Deprecate Dormant `requireMinTrust()`

**Current state:**
- `backend/src/middleware/trustGate.ts` exports `requireMinTrust(minScore)`, documented in its own header as "Layer 18 — Trust Score Gating," with example usage comments (`router.post("/large-transfer", requireMinTrust(TRUST.HIGH), handler)`) that were never actually applied.
- Confirmed by exhaustive grep of `backend/src` for the identifier `requireMinTrust`: it appears **only** inside `trustGate.ts` itself (its own definition and doc-comment examples). Zero real route anywhere imports or calls it.
- It reads `financial_identity_snapshots.trust_score` directly (line 31-37) — the same derived/scaled/potentially-stale copy discussed in Task 2, not the real `trust_engine` — meaning if it were ever wired in later by someone trusting its confident header comment, CHiUBA would gain a second, independent trust gate reading a different representation than the one real, live gate (`enforceRules()` in `rules.ts`, which reads `trust_engine` directly).

**Exact files/systems involved:** `backend/src/middleware/trustGate.ts` (the entire file — both its function and its `TRUST` constant), confirmed zero importers anywhere else in `backend/src`.

**What needs to change (a decision, not an implementation, for this pass):** one of two outcomes needs to be chosen and then executed as its own small, isolated change:
1. **Delete the file** — cleanest, since it is genuinely dead code with zero real callers and no test coverage referencing it (confirmed no test file imports it either — worth a final grep across `backend/tests` before deletion to be certain).
2. **Keep it, but make it unmistakably non-authoritative** — rename the export (e.g. `_deprecated_requireMinTrust`), rewrite the header comment to explicitly state it reads a derived/potentially-stale copy and is not the platform's real trust gate, and point to `enforceRules()` as the authoritative mechanism.

Do not, per the explicit constraint, replace it with a new trust gate of any kind — this task is resolve-or-remove only.

**Dependencies:** A final confirmatory grep across `backend/tests/**` (not yet done in this pass) to be certain no test imports it before deleting. None otherwise — this is fully self-contained.

**Risk level:** Very low if deleting (confirmed zero live callers); near-zero if only renaming/redocumenting (touches nothing functionally).

**Verification/test required:** Full-repo grep for `requireMinTrust` and `trustGate` post-change returns only the file's own remnants (if kept) or nothing (if deleted). Full test suite run to confirm zero breakage — expected to be a no-op given zero current callers.

**Definition of done:** No code in the repository can be mistaken for, or accidentally use, `requireMinTrust()` as the platform's authoritative trust gate. Either the file is gone, or it is unmistakably labeled as dead/deprecated and pointed at the real mechanism. `enforceRules()` remains the sole live trust-gating decision point, unchanged.

---

## Task 4 — Build Human STR Review Workflow

**Current state:**
- `compliance.ts`'s `generateStr()` (line 131-160, confirmed by direct read) already writes a real row to `str_reports` on AML severity ≥4 — `status: "draft"`, with `details.note: "Requires compliance review before submission to CBN"` baked into the row itself, plus a real `writeAuditLog()` call.
- `str_reports` schema (confirmed via `supabase/schema.ts:6805-6834`): `id, user_id, risk_reference_id, reason, status, details (jsonb), created_at`. No `reviewed_by`, `reviewed_at`, `submitted_at`, or `submitted_by` columns exist yet.
- Confirmed by grep: **zero** admin routes anywhere reference `str_reports` — no list, no detail, no status-transition route exists. This is a genuine backend absence, not a UI gap.
- A directly-reusable structural precedent already exists in the same file: `POST /admin/aml/cases/:caseId/assign` and `.../resolve` (`admin.ts:2474-2511`+) — permission-gated (`manage_aml_cases`), required-reason field, `logAdminAction()` audit call, clean status-transition shape. STR review routes should mirror this pattern exactly.

**Exact files/systems involved:** `backend/src/routes/admin.ts` (new routes, modeled on the AML case assign/resolve pair above), `str_reports` table (needs new columns — see below), `backend/src/lib/compliance.ts` (`generateStr()` itself needs no change), `backend/src/lib/security.ts`'s `hasPermission()` convention (new key, e.g. `review_str`), audit via the existing `logAdminAction`/`writeAuditLog` pattern (already proven, reuse as-is).

**What needs to change:**
1. **Schema** (flagged for a human decision — this pass makes no schema change): `str_reports` likely needs `status` to support a real lifecycle beyond `"draft"` (e.g. `draft → pending_review → submitted → closed`, matching the lifecycle already described in `compliance.ts`'s own header comment), plus `reviewed_by`/`reviewed_at`/`review_notes` and `submitted_by`/`submitted_at` columns to make the human decision auditable at the row level, not just via the separate `admin_actions` log.
2. **New permission key**: `review_str`, following the existing no-central-registry convention (`hasPermission(req.adminRole, "review_str")` at each new route, documented in `admin.ts`'s header comment alongside the other ~23 keys — no schema/table change needed for this part, since permissions are a jsonb column already).
3. **New routes**, mirroring the AML case precedent exactly: `GET /admin/str-reports` (list, filterable by status), `GET /admin/str-reports/:id` (detail), `POST /admin/str-reports/:id/review` (records a human decision — e.g. `"escalate"`/`"submit"`/`"dismiss"`, required reason, `logAdminAction()` call), and a distinct `POST /admin/str-reports/:id/mark-submitted` step (recording that a human actually sent it to CBN — kept as its own explicit action, not folded into "review," so there's a clear, auditable line between "a human looked at this" and "this was actually sent to the regulator").
4. **Explicit non-goal, per the user's own constraint**: no automatic submission path, ever — the AI layer (built later) may draft the investigation summary attached to a case, but `mark-submitted` must always be a distinct, human-initiated, reason-required action.

**Dependencies:** The schema addition (new `str_reports` columns) needs explicit authorization before any code touches it — this task's own investigation stops at "here's what's needed," not at implementation. No other technical dependency.

**Risk level:** Low-Medium. The route additions themselves are low-risk (additive, mirror a proven pattern). The schema change is the one piece requiring care — must be additive-only (`ALTER TABLE ... ADD COLUMN`, nullable/defaulted), never touching `generateStr()`'s existing insert shape so the auto-draft path is completely unaffected.

**Verification/test required:** A test confirming `generateStr()`'s existing behavior (auto-draft creation) is byte-for-byte unchanged after the schema addition. New tests for each new route: list/detail read correctly, a review decision writes the right audit trail, `mark-submitted` is genuinely a separate, distinct action from `review`, and — critically — confirm no code path anywhere can reach `mark-submitted` without an authenticated admin request (i.e., no scheduled job, no AI-callable function, nothing but a real human-initiated `POST`).

**Definition of done:** Every auto-drafted STR is listable, viewable, and reviewable by a permissioned human, with a real audit trail distinguishing "reviewed" from "submitted to CBN," and there is no code path — now or in any future AI layer — that can mark an STR submitted without a real, authenticated, reason-required human action.

---

## Task 5 — Fix Reconciliation False-Positive Noise

**Current state (re-verified precisely against current code, correcting the prior audit's phrasing):**
- **`checkEmergencyFundDebt()`** (`reconciliation.ts:1146-1270`): confirmed, by direct read, **zero** call to `getTestUserIds()` anywhere in the function — every `group_emergency_fund_debts` row platform-wide is evaluated unconditionally, including rows created by test/verification scripts that bypass the real debt-creation RPCs. This matches `RECOMMENDATIONS.md` R-039 exactly.
- **`checkUnbalancedTransactions()`** (`reconciliation.ts:576-664`): this one is more precise than "missing the filter" — it **does** call `getTestUserIds()` (line 584) and **does** apply a filter (line 595: `!tx.initiated_by || !testUserIds.has(tx.initiated_by)`), but the filter's own logic unconditionally **keeps** (does not exclude) any transaction with a `NULL initiated_by` — which is exactly the shape of a test-fixture row inserted directly via `.insert()`, bypassing every real transaction-creation path that would set a real `initiated_by`. The filter exists; its condition has the gap. Matches `RECOMMENDATIONS.md` R-040 precisely, now confirmed at the exact line.

**Exact files/systems involved:** `backend/src/lib/reconciliation.ts` (both functions, line numbers above), the existing `getTestUserIds()` helper (`reconciliation.ts:64`, already paginated/correct — reused as-is, not modified), `backend/tests/reconciliation/emergency-fund-debt-check.test.ts` (already exists — extend, don't duplicate).

**What needs to change:**
1. `checkEmergencyFundDebt()`: add a `getTestUserIds()` call (parallelized with the existing debt-fetch, matching the `Promise.all` pattern used elsewhere in this same file) and filter the `debts` array by `debt.user_id` before evaluation — mirroring the exact pattern `checkTransactionStates()`/`checkGroupPools()` already use correctly.
2. `checkUnbalancedTransactions()`: tighten line 595's condition so a `NULL initiated_by` transaction is *not* unconditionally kept — it should only be kept if it's genuinely not traceable to a known test group/user by some other signal (e.g. cross-referencing the transaction's `reference`/related group against the `ZZ_TEST%` naming convention the rest of the file already uses), or, if no such signal is reliably available for a `NULL`-initiator row, explicitly documented as a deliberate, narrower residual rather than silently over-including. This needs a precise design decision (not made in this pass) on what a `NULL initiated_by` row *should* mean for this specific check, since some legitimate system-triggered transactions may also have `NULL initiated_by` — the fix must not accidentally start hiding a real system-triggered anomaly.

**Dependencies:** Task 5.2 specifically needs a clear answer to "is every `NULL initiated_by` + no-real-user-trace transaction actually safe to treat as test noise, or could a legitimate system transaction also look like this?" — this is a real correctness question, not just an implementation detail, and should be resolved deliberately (see Definition of Done's test requirement below) rather than assumed.

**Risk level:** Medium — this is the one task in this set that touches `reconciliation.ts`, a frozen file (per CLAUDE.md's frozen-baseline policy), and directly affects what counts as a "critical" finding. The explicit constraint — "fix without weakening real anomaly detection" — makes this the task most likely to introduce a false negative if done carelessly (e.g., a filter written too broadly could hide a genuine unbalanced-transaction defect involving a `NULL`-initiator system transaction).

**Verification/test required (the most important part of this task):**
- Extend `backend/tests/reconciliation/emergency-fund-debt-check.test.ts` with a case proving a real (non-test-user) debt anomaly is still flagged after the fix, alongside a case proving a `ZZ_TEST`-fixture debt anomaly is now correctly excluded.
- Add an equivalent test for `checkUnbalancedTransactions()` proving: (a) a genuine unbalanced transaction with a real `initiated_by` is still flagged, (b) a genuine unbalanced transaction with a `NULL initiated_by` that is **not** test-related is still flagged (this is the critical negative case — proving the fix didn't just blanket-exclude all `NULL` rows), and (c) a `ZZ_TEST`-fixture-inserted row with `NULL initiated_by` is now correctly excluded.
- Run a full reconciliation sweep against current data and confirm the previously-reported false-positive count (763 for R-040, the 11-13 for R-039's EF-debt class) drops to the expected real-anomaly baseline, not to zero (zero would itself be suspicious — it would suggest over-filtering).

**Definition of done:** Both checks exclude confirmed test-fixture data the same way their sibling checks (`checkTransactionStates`, `checkGroupPools`) already correctly do, with an explicit, tested proof that a genuine production anomaly of the same shape as the excluded test noise is still caught — not just "the noisy count went down."

---

## Final Task List (compact, for tracking)

**5 tasks (5 done, 0 in progress, 0 open)**

| # | Task | Risk | Blocking dependency | Status |
|---|---|---|---|---|
| 1 | Reconciliation & Treasury human alert path (reuse existing notification infra; add missing `ingestSystemEvent` to Treasury; add one new admin-recipient delivery path) | Low-Medium | Architecture decision: recipient-model extension vs. direct-dispatch shortcut | Done |
| 2 | Read-only `trust_engine` admin/API surface (new additive route, zero write path, does not touch the existing Financial-Identity-derived route) | Low | None | Done |
| 3 | Remove or clearly deprecate dormant `requireMinTrust()` (zero live callers confirmed; delete or unmistakably relabel — never replace) | Very Low | Final grep of `backend/tests/**` before deletion | Done |
| 4 | Human STR review workflow (list/detail/review/mark-submitted routes, mirroring the existing AML-case pattern; new `str_reports` columns needed) | Low-Medium | Explicit authorization for the additive `str_reports` schema change | Done |
| 5 | Fix reconciliation false-positive noise in `checkEmergencyFundDebt()` (missing filter entirely) and `checkUnbalancedTransactions()` (filter present, `NULL initiated_by` gap) | Medium | Design decision on what a `NULL initiated_by` row should mean for the unbalanced-transaction check specifically | Done |

**Constraints carried into implementation, restated:** no code/schema changes were made producing this list; every task above is additive or narrowly corrective, none redesigns an existing financial system; no task creates a duplicate notification, trust-gating, or reconciliation system; TrustScore (`trust_engine`) gains a new *read* surface only, no new or modified write path, in this list or any task within it.

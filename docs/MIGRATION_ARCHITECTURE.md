# CHiUBA Existing-Group Migration — Architecture

**Status: draft, pending approval. No migration code has been written yet.**

This is the Phase 0 architecture document for existing-group (offline ROSCA)
migration. It was produced by tracing the actual production implementation —
not by assuming from any prior discussion — across five audit passes:
group creation, group membership/invitations, payout ranking, group cycles,
Emergency Fund, ledger, reconciliation, Trust, notifications, admin RBAC,
and the `ops-dashboard/` frontend. Every claim below cites the file/function/line
it was verified against.

**Core principle.** Migration represents historical reality, not CHiUBA
transaction history. CHiUBA never fabricates a historical transaction, ledger
entry, contribution, Emergency Fund debt, Trust event, or fraud/compliance
signal. Historical claims live only in a new, explicitly-labeled migration
layer. From the moment a migrated group is activated, CHiUBA observes it
exactly like any other group — the same engines, the same code paths, no
migration-aware branching anywhere downstream of activation.

**Corollary.** This document exists to make migration an *adapter*, not a
second system. Nowhere in this design does Trust, Group Behaviour, Group
Health, Group Reputation, fraud/AML, the ledger, reconciliation, or payout
ranking get a second implementation. They get, at most, one narrow,
additive integration point each — enumerated explicitly in §4 below — and
every one of those integration points was chosen because tracing the actual
code showed no existing extension point already did the job.

---

## 1. What already exists (full survey)

| Subsystem | File(s) traced | Verified behavior |
|---|---|---|
| **Ops Dashboard** | `ops-dashboard/src/*` (React + TypeScript + Vite) | A real, already-shipped, separate internal web app — not a hypothetical. `AuthContext.tsx:20-41` logs in via the normal `POST /auth/login`, then confirms admin access via a real permission-gated call before treating login as successful. `SeedGroupModal.tsx` is a live precedent: a form that calls `apiRequest("/admin/groups/create-seeded", ...)`. |
| **Admin RBAC** | `backend/src/lib/security.ts:70-77` `hasPermission()` | `role.permissions` is a jsonb map of string keys to booleans; `permissions["*"]`/`["all"]` = superadmin. `seed_group` is a real, live permission key (`admin.ts:1076`). |
| **Group creation** | `backend/src/routes/groups.ts:64` `/create`; `admin.ts:1075` `/create-seeded`; RPC `create_group_with_pool` (`20260718f_group_savings_production_foundation.sql:187-231`) | Always inserts `status='forming'`, `current_member_count=1`, `total_cycles_planned=max_members`, pool + EF accounts at balance `0`. No parameter exists for cycle position, historical contributions, or historical payouts. `/create-seeded` calls the identical RPC, only bypassing the self-serve trust-band gate (`rules.ts:364-394`, `MIN_SCORE_GROUP_CREATE=0.4`, architecturally unreachable before ~180 days of CHiUBA account age per `trust.ts:109-116`). |
| **Invitations** | `groups.ts:1439-1798`; `middleware/groupInvitationGate.ts` | A full targeted-invite subsystem exists (`'invited'` → accept/decline) but is feature-flagged off end-to-end via `blockIfInvitationsDisabled` (`ENABLE_GROUP_INVITATIONS=false`, `groupSavingsConfig.ts`). The live self-serve path is invite-code + `POST /groups/join-request` (`groups.ts:1802`, produces `status='requested'`, leader-approved). |
| **KYC/onboarding** | `auth.ts:122` `/register` (creates the `accounts` row — this is what starts the Trust-engine age clock), `auth.ts:201` `/verify-identity` (BVN/NIN, sets `kyc_tier=1`) | No admin-assisted registration or KYC path exists anywhere. This must stay true for migrated members. |
| **Group membership** | `group_members` table; RPC `join_group_atomic` (`20260813_group_savings_mvp_atomic_operations.sql:71-72`) | `joined_at=NOW()` evaluated inline, per RPC call — each real join is its own transaction, so sequential real joins get distinct, monotonically increasing timestamps in practice. |
| **Payout ranking** | `rules.ts:695-735` `rankPayoutOrder()`; `payoutRanking.ts:29-68` `rankByCriteria()`/`payoutRankCriteria()` | A single, shared, lexicographic-criteria ranking engine — no weighted composite score, no second implementation anywhere else in the codebase (also used by early-payout promotion in `payoutEngine.ts`). Five criteria in priority order: groupBehaviorScore (desc) → contributionConsistency (desc) → completedContributionHistory (desc) → trustBand (desc) → `joined_at` (asc). Trust is the 4th of 5 inputs, never a hard gate — no `if trustScore < X` logic exists anywhere in this function. |
| **Group cycles** | `groupCycles.ts:62-90` `generateCycleSchedule()`, `:95` `openCycle()` | `generateCycleSchedule()` writes every `group_cycles` row `1..totalCyclesPlanned` in one shot at activation, using the ranking computed once. `openCycle()` (which creates per-member `group_cycle_contributions` rows) is **only ever called for the cycle about to start collecting** — at activation for cycle 1, and again after each payout completes for cycle N+1. It is never called retroactively for a past cycle. |
| **Emergency Fund** | `groupAccounts.ts:49` (`EMERGENCY_FUND_CONTRIBUTION_RATE=0.03`); `groups.ts:461-462` (contribution split); `payoutEngine.ts:142-203` (payout formula + shortfall cover); `emergencyFundDebt.ts:33-121` (debt attribution) | `efAmount=round(amount*0.03)`, `poolAmount=amount-efAmount` — sums exactly, no drift. `payoutAmount = (contribution_amount - round(contribution_amount*0.03)) * current_member_count` — a formula recomputed fresh every cycle, **not** a sum of what was actually collected. No branch anywhere reads `payout_collected`/`payout_position` when computing a contribution's split. EF debt (`group_emergency_fund_debts`) is only ever created from a real `emergency_fund_disbursement` transaction tied to a real `group_cycle_contributions.status='missed'` row for a real cycle — structurally unreachable for a cycle that never existed as a real CHiUBA row. |
| **Ledger** | `ledger.ts` (`creditAccount`, `debitAccount`, `transferBetweenAccounts`, `creditAccountsSplit`, `processGroupPayoutWithDebtRepayment`, `processVoluntaryDebtRepayment`, etc.) | No opening-balance / seed-balance primitive exists anywhere in this file. Every function requires a real source/destination account and produces a real, hash-chained `ledger_entries` row, immutable via a `BEFORE UPDATE OR DELETE` trigger. This is a **feature**, not a gap. |
| **Reconciliation** | `reconciliation.ts:732-901` `checkGroupPools()` | Expected pool/EF balances are computed **entirely** from real `transactions` rows scoped by `metadata.group_id` (contributions, payouts, EF disbursements, EF repayments) — never from `groups`/`group_members` fields. A group with zero pre-migration transactions and a real `₦0` opening balance reconciles to `poolExpected=efExpected=0` automatically, with **zero code change required**. This also means any future fabricated historical transaction would be independently caught by this exact check. |
| **Trust** | `trust.ts:109-136` `maturityUnlockedScore()`, `:138-` `triggerTrust()` | Trust score is hard-capped by `accountAgeDays` (from `accounts.created_at`, i.e. CHiUBA registration date) regardless of behavioral signal: `<30d→0.12 max`, `<90d→0.24`, `<180d→0.40`, `<365d→0.55`. Computed from `behavioral_metrics`/`capacity_metrics`/`group_behavior_metrics` — all exclusively CHiUBA-observed. No externally-sourced-evidence input exists. |
| **Notifications** | `eventRegistry.ts:50-129` `EVENT_REGISTRY` | 137 registered events (131 frozen + GS-43, GS-44..48 added the same way this document proposes GS-49+), with a live count assertion (`eventRegistry.ts:218-229`) that must be updated whenever new events are added. |
| **Admin audit logging** | `admin.ts:1133-1138` `logAdminAction()` helper; direct `group_admin_actions.insert()` at freeze (`:1187`), unfreeze (`:1258`), dissolve (`:1375`) | `before_state`/`after_state` jsonb, `actor_id`, `reason`, `action_type` — one consistent, reusable pattern for every privileged admin mutation. |
| **Idempotency** | `idempotency.ts` | `findIdempotentReplay()`, `insertIdempotentTransaction()`, `resolveIdempotencyKey()`, `describeIdempotentReplay()` — the shared pattern every money-movement route already uses. |

---

## 2. Three corrections found by tracing actual constraints (supersede anything implied otherwise in prior discussion)

**Correction 1 — `group_cycles.status` has a hard CHECK constraint.**
`CHECK (status IN ('pending','collecting','ready','completed'))`
(`20260718f_group_savings_production_foundation.sql:38-39`). A brand-new
status string for historical cycles would be rejected by Postgres. **Design
decision:** reuse the existing `'completed'` value for historical cycles
(they did genuinely complete — just not via CHiUBA), distinguished by a new,
additive, nullable `migration_checkpoint_id` column — no CHECK constraint is
altered.

**Correction 2 — `group_cycle_contributions` needs no historical rows at
all.** `openCycle()` (`groupCycles.ts:95`) is only ever called for the cycle
about to start collecting, never retroactively. Historical cycles therefore
need **zero** `group_cycle_contributions` rows — the migration checkpoint's
own claimed-history fields are the sole historical record. This is both
simpler and safer than inventing a parallel status value here too.

**Correction 3 — `group_members.status` is a real Postgres enum, not free
text.** `invited | active | defaulted | removed | left | completed |
requested` (`supabase/schema.ts:8585-8592`). A new enum value would require
`ALTER TYPE` on a frozen enum. **Design decision:** reuse the existing
`'invited'` value — semantically exact for "linked to a migration, not yet
confirmed," and already excluded from Group Behaviour's active-member
computations (`groupBehavior.ts:416,462`, `.neq("status","invited")` —
verified, zero extra filtering required). The existing routes that use this
value (`groups.ts:1439-1798`) are gated by `blockIfInvitationsDisabled`
(feature-flagged off); migration must **not** reuse those routes (that would
silently re-enable the disabled targeted-invitation feature for every user)
— it reuses only the enum value, behind its own, separate, migration-specific
endpoints (see `MIGRATION_MEMBER_WORKFLOW.md`).

**Note on a stale document:** `docs/OPS_DASHBOARD_ARCHITECTURE.md` predates
the actual `ops-dashboard/` build (it says "no frontend code has been
written for this yet" and "only one endpoint calls `hasPermission()`" —
both now false; `ops-dashboard/` exists with real pages, and `seed_group`
is a second live `hasPermission()` call site). This migration blueprint is
grounded in the live code, not that stale document.

---

## 3. Files that must remain untouched

`ledger.ts` (every function), `trust.ts`'s scoring formula, `groupHealth.ts`,
`groupReputation.ts`, `groupBehavior.ts`'s scoring, `reconciliation.ts`
(self-validates with zero changes — see §1), `create_group_with_pool` (its
contract for every non-migration caller stays byte-for-byte identical),
`join_group_atomic`, and every existing route's response shape for
non-migrated groups/users.

## 4. Narrow integration points (the only places existing frozen code changes)

| File | Change | Why unavoidable |
|---|---|---|
| `rules.ts` | A pre-filter *in front of* `rankPayoutOrder()` — excludes members with a claimed prior payout from the ranking input array. The sort algorithm itself (`payoutRanking.ts`) is untouched. | No existing mechanism excludes a member from ranking; adding one outside the sort keeps "one ranking engine" true. |
| `groupCycles.ts` | `generateCycleSchedule()` gains one optional parameter (default preserves current behavior for every non-migration caller) so historical cycle rows get `status='completed'` instead of the hardcoded `cycleNumber===1?'collecting':'pending'`. | Correction 1 — no other way to represent "these cycles already happened" within the existing CHECK constraint. |
| `groups.ts` | New, additive-only migration-confirmation endpoints (not a modification of `/contribute`, `/join`, `/join-request`, or any existing route). | Members need a place to see and confirm their own claim; no existing endpoint does this. |
| `admin.ts` | New, additive-only migration endpoints (not a modification of `/create-seeded`, `/groups/:id/freeze`, etc.). | Same reasoning. |
| `security.ts` | One new permission key, `migrate_group`, added to the existing `permissions` jsonb vocabulary. | Matches the existing pattern exactly (`seed_group`); no new RBAC mechanism. |
| `eventRegistry.ts` | New `GS-49`+ entries, following the exact precedent of how GS-44..48 were added. | Notifications must go through the one existing registry, not a parallel one. |

**Everything else is new, additive-only tables/columns/routes/UI — nothing
existing is modified in place.**

## 5. Frozen-boundary authorization required

Per CLAUDE.md §17 and the `v1-freeze-emergency-fund-debt` checkpoint (which
explicitly names "business rules (`rules.ts`), Trust, Group Behaviour, Group
Health, the payout engine, ... notifications, analytics, and the ledger" as
requiring authorization even for real bugs): `rules.ts`, `groupCycles.ts`,
`groups.ts`, `admin.ts`, `security.ts`, `eventRegistry.ts` each need their
own short impact analysis and explicit sign-off **before any code is
written in them**, individually — this document plus
`MIGRATION_IMPLEMENTATION_PLAN.md`'s per-phase breakdown is that impact
analysis; it is not the approval itself.

## 6. Related documents

- `MIGRATION_STATE_MACHINE.md` — the checkpoint and per-member state machines
- `MIGRATION_ADMIN_WORKFLOW.md` — the ops-dashboard wizard, screen by screen
- `MIGRATION_MEMBER_WORKFLOW.md` — the member/leader lifecycle and every failure path
- `MIGRATION_HISTORICAL_BOUNDARY.md` — the absolute non-negotiable rules
- `MIGRATION_PAYOUT_SCHEDULING.md` — the cold-start ranking trace and math
- `MIGRATION_EMERGENCY_FUND.md` — EF continuity and math
- `MIGRATION_SECURITY_MODEL.md` — RBAC, permissions, audit logging
- `MIGRATION_FAILURE_RETRY_MODEL.md` — every failure point and its handling
- `MIGRATION_TESTING_STRATEGY.md` — the test plan, including non-regression proof
- `MIGRATION_OPERATOR_RUNBOOK.md` — the human operator's step-by-step guide
- `MIGRATION_IMPLEMENTATION_PLAN.md` — the master Phase 0–9 checklist

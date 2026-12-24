> **Superseded in part (2026-10-09).** The dashboard now has Command Center, Money, Reconciliation & Treasury, Risk & KYC, People, Provider, Jobs, Audit, Approvals, MFA and Business sections. This document's plan and its note that only one endpoint uses `hasPermission` are out of date. The current state, decisions and open items are in `CHiUBA_OPERATIONAL_DASHBOARD_PRODUCTION_READINESS.md`.

# CHiUBA Internal Operations Dashboard — Architecture

**Status: draft, pending approval. No frontend code has been written for this yet.**

This document is the mandatory first step before any Ops Dashboard frontend
work begins (per project process): a complete map of every page, which
backend endpoints it uses, who's allowed to see/use it, and what's missing.
It was produced by auditing the entire backend (~15,000 lines across
`backend/src/routes/*.ts` and `backend/src/lib/*.ts`, plus ~65 inline routes
in `backend/src/index.ts`) — not by guessing at what the dashboard should
contain.

**What this is not:** a group-specific dashboard. This is the full
admin-only operations surface — treasury, fraud, support, KYC, groups,
system health, intelligence — everything ops/founders need to see in one
place, sees everything the backend can do.

---

## 1. Cross-cutting findings (read this before the page list)

### 1.1 Permission gating is binary today, not role-based

Every `/admin`, `/treasury`, `/reconciliation`, `/analytics`, `/system`,
`/maintenance`, `/scheduler`, `/support/admin` route requires only
`requireAdmin` — i.e. "is this person *any* active row in `admin_users`."
The `admin_roles.permissions` system and `hasPermission()` helper already
exist in `backend/src/lib/security.ts`, but **only one endpoint in the
entire backend calls it** (`POST /security/admin-actions`, checks
`log_actions`). Every other mutation — freezing a user's account, reversing
a transaction, approving KYC, **granting another user admin access** — needs
nothing more than "is an active admin."

The worst case: `POST /admin/grant` lets any active admin grant *any* role,
including a superadmin-equivalent role (`permissions: ["*"]`), to any user,
with no check on the granting admin's own authority to do so. That's a
privilege-escalation hole that exists in the API today, independent of
whether we build a dashboard.

**Recommendation:** treat backend RBAC enforcement as a co-requirement, not
a nice-to-have, for at least the highest-risk pages (Admin & Role
Management, Transaction Reversal) before they're exposed behind a
point-and-click UI — a UI makes dangerous actions much easier to trigger
than a raw authenticated API call already is. Where backend enforcement
isn't done yet, the dashboard's own client-side role gating is a stopgap,
not a substitute.

### 1.2 Duplicate audit-log endpoints

`GET /admin/audit` (in `routes/admin.ts`) and `GET /security/admin-actions`
(inline in `index.ts`) read the same `admin_actions` table with different,
overlapping filter shapes and inconsistent pagination. Dashboard should
build on `GET /admin/audit` (better filtering/pagination); the
`/security/admin-actions` GETs are redundant and worth deprecating
separately (not blocking, not in this doc's scope to fix).

### 1.3 Net-new backend endpoints this dashboard will need

These don't exist yet. Some are small additions to working features; a few
are named directly in your own docs as dashboard-dependent:

| Endpoint (proposed) | Why it's needed | Priority |
|---|---|---|
| `POST /admin/groups/create-seeded` (or similar) | **Named in `GROUP_MANAGEMENT_MODEL.md`**: self-serve group creation is deliberately gated behind a trust score most users won't clear yet — the first groups are meant to be admin-seeded through this exact dashboard. Nothing blocks building this today. | High — unblocks group growth |
| `POST /admin/groups/:groupId/dissolve` | **Named in `GROUP_MANAGEMENT_MODEL.md` §6**: dissolving an *active* group (real money, mid-rotation) is explicitly documented as an admin-only action, not a leader self-service button. Doesn't exist as an endpoint. | High |
| `POST /admin/groups/:groupId/members/:memberId/remove-for-default` | Wraps the already-built-but-unwired `removeDefaultingMember()` in `groupMembership.ts`. Lets an admin manually do what auto-detection would eventually do. | Medium |
| `GET /admin/groups?sort=health_score&band=&hasDefaults=` (enhance existing) | Current `GET /admin/groups` only filters by status — no way to ask "show me unhealthy groups" without pulling every row client-side. | High — this is the single most on-brand page for this product |
| Persist health band + composition breakdown | `groupHealth.ts` computes band + low/medium/high-risk member counts, then **only logs them to console** — never stored. No history/trend possible without this. | Medium |
| `GET /admin/users/:userId/group-behavior` (or fold into group detail) | `group_behavior_metrics` is fully computed nightly (commitment score, payout-seeking flag, cross-group consistency) and **read by zero routes anywhere**. | Medium |
| `GET /admin/trust/:userId` exposing the raw `trust_engine` row | Existing `GET /analytics/trust/:userId` only returns a simplified daily score+delta rollup, not the richer band/limits/confidence/maturity/velocity-cap row that actually explains *why* a score is what it is. | Medium |
| `GET /capacity/:userId` | `capacity_metrics` (income rhythm, cashflow stability, lump-sum capacity) has zero read routes today, despite feeding 35% of trust score. | Low-medium |
| `GET /signals/:userId` (paginated) | Raw `behavioral_signals` — the most granular fraud/gaming-detection data — has no read route; only visible indirectly through financial-identity evidence. | Low-medium |
| `GET /admin/users/:userId/consents` | `consent_records` are written (compliance flow) but never readable by an admin. | Low |
| STR (Suspicious Transaction Report) CRUD | `str_reports` are auto-drafted by the fraud engine on CRITICAL severity but have **zero admin routes** — nothing to list, review, or mark submitted to CBN. Regulatory exposure if this stays invisible. | High — compliance risk |

### 1.4 Genuinely blocked (not a missing endpoint — a missing feature)

**Contribution & Default Tracking cannot be built yet.** Per
`docs/WHAT_NOT_DONE_YET.md` (GS-04/06/07/08/09), there is no due-date or
overdue-cycle detection anywhere in the codebase — `/groups/contribute`
always hardcodes "paid on time" regardless of actual timing. The
`total_defaults` / `total_contributions_missed` columns exist but nothing
increments them. This is the same blocker that already keeps
`GroupLeaderDashboardScreen` (mobile app) on mock data. Building any part of
this dashboard page would mean inventing the missing detection logic ad
hoc — out of scope here, tracked separately.

---

## 2. Proposed navigation structure

Nine top-level sections, each a sidebar group:

```
├── Overview                 (System Health, Platform KPIs, Behavioral Intelligence Feed)
├── Groups                   (Health Monitor, At-Risk Groups, Group Detail, Interventions, Seed Group)
├── Users & Trust            (User Management, Financial Identity, Trust & Risk, Capacity, Signals)
├── Transactions & Treasury  (Transaction Explorer/Reversal, Treasury Health, Reconciliation)
├── Compliance & Fraud       (KYC Queue, Fraud & AML Cases, STR Review, Ledger Integrity)
├── Support                  (Ticket Queue, SLA Dashboard, Agent Workload, Chargebacks)
├── System                   (Job Scheduler, Event Processor, System Events, Risk Clusters)
├── Maintenance              (Maintenance Control)
└── Admin & Access           (Admin & Role Management, Admin Action Audit Log)
```

---

## 3. Page-by-page catalog

Each entry: **Page** — endpoints — permission — what it shows / what it does.
Proposed permission tiers (client-side gating today; backend enforcement is
the 1.1 recommendation): **Read-only (any admin)**, **Ops**, **Finance**,
**Compliance**, **Superadmin**.

### Overview

- **System Health** — `GET /health`, `GET /system/metrics`, `GET /system/metrics/history`, `POST /system/metrics/compute`, `GET /analytics/invariants/status`, `POST /system/intelligence/run` — *Read-only (any admin)*. Headline health score gauge + trend, ledger-integrity status-light strip (4 chips), "run full scan" button. This is the banner every ops person sees first.
- **Platform KPIs** — `GET /analytics/kpis`, `GET /analytics/recovery`, `GET /analytics/fraud`, `POST /analytics/run*` — *Read-only (any admin)*. Time-series charts (deposits/withdrawals/contributions/volume, new/active/churned users), recovery rate, fraud flag counts. The "traction" page.
- **Behavioral Intelligence Feed** — `GET /analytics/intelligence/financial|community|users|trust` — *Read-only (any admin)*. Plain-language auto-generated insights ("3 groups have a default rate above 30%"), chronological, tabbed by domain. Low-effort, high-value — this is the product's own "intelligence layer" made visible.

### Groups

- **Group Health Monitor** — `GET /admin/groups` (needs sort/filter enhancement — see 1.3) — *Ops*. Sortable/filterable list by health score, band, defaults; aggregate counts per band.
- **At-Risk Groups** — same endpoint, filtered view — *Ops*. The single most on-brand page for this product given its "digitize trust" philosophy — currently buildable once the sort/filter enhancement lands.
- **Group Detail (Ops)** — `GET /admin/groups/:groupId` — *Ops*. Full group record, members, admin freeze state, action history. Extend later with pool balance + payout pipeline.
- **Group Interventions** — `POST /admin/groups/:groupId/freeze|unfreeze` (exists, fully audited) + dissolve-active-group and remove-defaulting-member (net new, see 1.3) — *Ops* for freeze/unfreeze, *Finance or Superadmin* recommended for dissolve (moves real pooled money).
- **Seed/Force-Create Group** — net new (see 1.3) — *Ops*. Directly unblocks growth given the trust-gate on self-serve creation.
- **Contribution & Default Tracking** — **blocked**, see 1.4. Not on the build list.
- **Group Behavior & Trust Signals** — net new read route (see 1.3) — *Ops*, likely a tab inside Group Detail rather than a standalone page.

### Users & Trust

- **User Management** — `GET /admin/users`, `GET /admin/users/:userId`, `POST /admin/users/:userId/freeze|unfreeze` — *Ops* for search/detail, **recommend Finance/Compliance-only for freeze/unfreeze** once RBAC exists (currently any admin).
- **Financial Identity Explorer** — `GET /financial-identity/me*` (needs admin by-userId variant), `POST /financial-identity/run`, `/:userId/compute` — *Read-only (any admin)* for viewing, *Ops* for recompute. Radar chart of 11 traits, class/trajectory timeline, evidence table.
- **Trust & Risk Scoring** — `GET /analytics/trust/:userId` (existing simplified view) + net-new raw `trust_engine` route (see 1.3) — *Read-only (any admin)*.
- **User Capacity Model** — net new (see 1.3) — *Read-only (any admin)*.
- **Signals Inspector** — net new, paginated (see 1.3) — *Compliance* (this is raw fraud/gaming-detection data, more sensitive than the aggregated scores above it).

### Transactions & Treasury

- **Transaction Explorer & Reversal Tool** — `GET /admin/transactions`, `GET /admin/transactions/:txId`, `POST /admin/transactions/:txId/flag` (exists) — *Ops* for explore/flag. `POST /admin/transactions/:txId/reverse` — **highest-risk single action in the whole dashboard** (moves real money, irreversible-in-practice, no dual-control today) — *Finance only*, with a mandatory type-to-confirm-amount UI step regardless of backend fix.
- **Treasury Health** — `GET /treasury/health`, `/metrics`, `/intelligence`, `POST /treasury/snapshot` — *Read-only (any admin)* for viewing, *Finance* to trigger a snapshot.
- **Treasury Accounts / Locked Reserves / Liquidity Forecasts / Event Log** — `GET /treasury/accounts|reserves|forecasts|events` — *Read-only (any admin)*, likely sub-tabs of Treasury Health rather than separate nav items.
- **Reconciliation** — `POST /reconciliation/run`, `GET /reconciliation/runs`, `GET /reconciliation/runs/:runId`, `GET /reconciliation/unreconciled`, `GET /reconciliation/disputed`, `POST /reconciliation/mismatches/:mismatchId/resolve`, `GET /reconciliation/settlement/:transactionId` — *Finance*. Runner + queue (unreconciled/disputed tabs) + run-detail drill-down.

### Compliance & Fraud

- **KYC Queue** — `GET /admin/kyc/pending`, `POST /admin/kyc/:kycUserId/approve|reject` — *Compliance*. Note: `approve` currently has no required reason/notes field (weaker audit trail than `reject`) — flag for later, not blocking.
- **Fraud & AML Cases** — `GET /admin/fraud/flags`, `POST .../resolve`, `GET /admin/aml/cases`, `POST .../assign`, `POST .../resolve` — *Compliance*.
- **STR Review** — **blocked on backend work** (see 1.3, high priority — this is a regulatory-exposure gap, not just a missing UI).
- **Ledger Integrity** — `GET /analytics/invariants`, `/status` — *Read-only (any admin)*, likely folded into the Overview health strip with a drill-down here for the audit history table.

### Support

- **Support Ticket Queue** — `GET /support/admin/tickets`, `GET .../:id` — *Ops*.
- **Ticket Detail / Agent Console** — `GET .../:id`, `PATCH .../status|assign`, `POST .../messages|escalate`, `GET .../history`, `GET /support/admin/sla/:id` — *Ops*.
- **SLA Health Dashboard** — `GET /support/admin/sla` — *Read-only (any admin)*.
- **Agent Workload** — `GET /support/admin/workload` — *Ops*.
- **Chargeback Cases** — `GET /support/admin/chargebacks`, `POST /support/admin/chargebacks`, `PATCH .../resolve` — *Finance or Ops* — resolving a chargeback moves money/liability, currently has no extra gate beyond "any admin."

### System

- **Job Scheduler** — `GET /scheduler/status`, `/runs`, `POST /scheduler/trigger/:jobName` — *Superadmin* (manually triggering jobs like `financial_identity_pipeline` or `notification_dispatch` outside schedule has broad blast radius).
- **Event Processor Monitor** — `GET /events/pending-count`, `POST /events/process` — *Ops*.
- **System Events / Alert Feed** — `GET /system/events`, `POST /system/events`, `PATCH .../status` — *Ops*.
- **Risk Clusters** — `GET /system/risk-clusters*`, `POST .../detect`, `PATCH .../resolve` — *Compliance/Ops*.

### Maintenance

- **Maintenance Control** — `GET /maintenance/status|state|history|events`, `POST /maintenance/transition|events` — *Superadmin only*. This is the "pause the entire app" switch — highest blast radius after Admin & Role Management and Transaction Reversal.

### Admin & Access

- **Admin & Role Management** — `GET /admin/roles`, `POST /admin/roles`, `POST /admin/grant`, `POST /admin/revoke/:adminUserId` — **Superadmin only, hard gate**. Per 1.1, this is currently the least-protected high-risk endpoint in the backend (any admin can grant any role including superadmin-equivalent). Recommend backend fix lands before or alongside this page, not after.
- **Admin Action Audit Log** — `GET /admin/audit` (primary), `GET /admin/audit/system` (broader compliance/auth trail) — *Read-only (any admin)* — this is safe to expose broadly; transparency here is a feature, not a risk.

---

## 4. Tech stack

Not yet decided — matches prior note on this. To be chosen when frontend
work actually begins (separate decision from this architecture doc).

## 5. Suggested build order

Not a commitment, just a sane sequencing given what's live vs. blocked:

1. **Overview + Groups** (Health Monitor, At-Risk Groups, Interventions) — highest product-philosophy alignment, mostly buildable today with one small backend enhancement (sort/filter on `GET /admin/groups`).
2. **Admin & Access + the RBAC backend fix together** — do this early, not last, since every subsequent page's permission model depends on it existing for real, not just client-side.
3. **Transactions & Treasury, Compliance & Fraud** — highest financial/regulatory stakes, needs the RBAC fix from step 2 in place first.
4. **Support** — fully buildable today, no blockers, lower risk — good candidate to build in parallel with step 1 if needed.
5. **Users & Trust (Financial Identity / Capacity / Signals)** — needs the small net-new read routes from 1.3 first.
6. **System + Maintenance** — needed for ops but lower urgency than money-facing pages.

---

*This document is the deliverable for the "audit first" step. Per project
process: no frontend code starts until this is reviewed and approved.*

---

## Operational monitoring and accountability requirements (moved here from Stage 1, 2026-10-31)
Not implemented in the Stage 1 remediation phase; this is the single home for these requirements (no parallel monitoring plan exists elsewhere; `docs/RECOMMENDATIONS.md` R-056 / R-061 point here). Nothing here names a person: the roles below are filled by the founder.
**Facts today (verified in code):** every monitoring and paging job runs inside the one scheduler process; `/health` probes the database only and `/health/live` the process only; an essential job failure pages ALL active `admin_users` (59 on Chiuba-dev) through the critical notification ladder (push, SMS, WhatsApp), throttled to one page per job per 6 hours in process memory; other job-failure pages cannot be acknowledged; bookkeeping failures can be acknowledged (`PATCH /system/events/:id/status`, escalation page after 24 h); the boot gate already requires the attestation `uptime-monitor-configured`.
**Requirements for the dashboard workstream:**
1. **Scheduler and background-job health:** per-job last run, duration, status and staleness against its expected cadence (from `scheduler_runs` / `getSchedulerStatus`); a clear red state when an every-minute job has not started within 3 minutes.
2. **Independent scheduler heartbeat:** a public-safe `GET /health/scheduler` (200 only if an every-minute job started within 3 minutes and the process is not draining; no error text), polled by an external monitor together with `/health`; an optional dead-man's-switch ping job (`HEARTBEAT_PING_URL`, off when unset) so total host loss pages someone. The external monitoring service and account are founder inputs; none exists or was created.
3. **Missed or failed evidence checks:** show the latest `run_evidence_divergence_check` result and findings, `evidence_capture_failures` count, and a stale-check alarm if the daily check did not run.
4. **Failed financial operations:** one panel for transactions pending beyond the lease, transactions flagged `requiresManualReview`, stranded-transaction recovery results, and `report_repeated_ledger_movements()` rows that are not known historic cases.
5. **Critical alerts and acknowledgement:** every critical page can be acknowledged, snoozed with a reason, and escalated; the page records who saw it and when.
6. **Roles:** accountable administrator (paged first), deputy, escalation contact; paging shrinks from "all active admins" to these roles, with automatic escalation to the next role after a stated timeout. Roles are stored (a small table or a role column) and edited only by an administrator holding the `manage_system` permission.
7. **Incident history and audit trail:** each incident (job failure, divergence finding, manual-review hold) keeps open / investigating / resolved with timestamps, the acting administrator, and links to the underlying `system_events_aggregated` / `operational_outcomes` rows; the history is append-only.
8. **Operational status on the dashboard:** one status strip (scheduler, database, provider mode, maintenance mode, backups attested or not, open critical incidents).
Founder inputs still needed: the monitoring service/account, the three named roles, and who restarts the host.

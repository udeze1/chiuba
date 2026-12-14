# Operational readiness and controlled-launch gate — 2026-11-12

Technical test coverage is not operational readiness. This assessment asks a different question: could a small, named team operate Chiuba with a handful of real customers' money tomorrow and notice, understand, investigate and recover from problems? It uses only evidence in the repository, the registers and today's runs. Ratings: **Ready** (evidenced), **Partial** (the tooling exists, something operational is missing), **Not ready**, **Unverified** (cannot be known from here).

| Area | State | Evidence | What is missing |
|---|---|---|---|
| Monitoring and alerts | **Partial** | 31 Command Center controls incl. 14 money controls, browser-tested locally (45/45 + 10/10); scheduled jobs (reconciliation, treasury snapshots, recovery, notification health); honest "unknown" instead of green; the integrity report no longer stacks identical scans (local) | Alerts travel through the same FIFO notification queue (up to N/20 minutes late, OW-41); no paging or on-call; Chiuba-dev has no scheduler (last reconciliation 2026-10-09); no production deployment of any of this exists |
| Stuck and uncertain payments | **Partial** | Bounded back-off, 30-day dormancy, evidence plus a different approver, contradictory evidence refused, a usable page, audit before action (disposable-PostgreSQL 14/14, browser 55 checks across both runs, API-level dual control) | Nobody is named to work the queue; no target time to resolve a dormant payment; evidence sources depend on VFD's reversal/dispute procedure (X-4) which is unknown |
| Provider outage and delayed callbacks | **Partial / Unverified against the real provider** | Status-query poller, webhook evidence-first storage, 503 with Retry-After when evidence cannot be stored, duplicate and out-of-order handling (mock) | VFD's retry guarantees and field names unknown (X-3); no provider-health alert path tested with a real outage; sandbox unstable |
| Reconciliation and exception ownership | **Not ready** | Nightly reconciliation, 34 open findings on dev correctly flagged | The external-partner and bank-mirror checks compare against mock/self, not a VFD statement (X-1, X-8); no owner, cadence or SLA for exceptions; findings are historical test data and nobody has decided how they are closed (OW-44) |
| Incident response and escalation | **Not ready** | `AUDIT_OUTAGE_RUNBOOK.md`; stop conditions and escalation line in the VFD production runbook | No severity scale, on-call roster, customer-communication template, or post-incident procedure covering money; the founder is the single escalation point |
| Customer support and complaints | **Partial** | Support layer (tickets, SLA, chargeback linkage) is complete and frozen; the staff attention endpoint now scales (1,050 tickets, exact counts) | Staffing, hours and a money-complaint playbook (what to do for "debited, no airtime") are not defined; support relies on the notification queue for push |
| Liquidity and settlement visibility | **Not ready** | Treasury engine, float and `operating_funds` and `bank_mirror` controls | No real VFD settlement terms (X-1); the operating account is negative on dev and has no funding policy (OW-45); no verified opening balance for the bank mirror |
| Staff roles and dual control | **Partial** | 16-key permission taxonomy; recovery resolution needs a different person; large reversals need a second admin (`admin-security` 14/15); restricted roles 403 | Real MFA enforcement is not proven end to end (needs real Supabase Auth, OW-35); named staff and role assignments for launch do not exist |
| Backup, restore and continuity | **Not ready** | Chiuba-dev reports `pitr_enabled:false` and no backups; a logical dump/restore rehearsal on a local database passed with identical integrity | No hosted backup, no hosted restore ever demonstrated, no continuity plan (D-S1-01, mandatory) |
| Security and audit evidence | **Partial** | Append-only ledger and audit enforced by triggers and verified after a restore; RLS on 188 tables; fail-closed audit and provider attempts; B-SEC-01 fixed on Chiuba-dev | Production has never been checked for B-SEC-01 or the R-053 function restriction (no production project exists to inspect); production time zone unverified |
| Operational ownership | **Not ready** | | No named owner for money operations, reconciliation exceptions, provider relationship, support, or on-call |

## Controlled-launch gate (all must be true; today's state)
| # | Gate | Today |
|---|---|---|
| 1 | Real-provider verification of deposit, withdrawal, duplicate, rejection and reconciliation under written VFD terms (X-1..X-8, `VFD_PRODUCTION_VERIFICATION_RUNBOOK.md`) | **Not met** (not started; needs credentials, callback, a reviewed production code switch) |
| 2 | Hosted backup and a successful restore demonstrated | **Not met** |
| 3 | MFA proven for staff end to end | **Not met** |
| 4 | Named owners, on-call and an incident procedure for money events | **Not met** |
| 5 | Critical-notification latency bounded (priority or capacity change) or an accepted operating workaround | **Not met** (proposal ready, OW-41) |
| 6 | A funded operating account policy and an explained, clean launch baseline | **Not met** |
| 7 | Production database checked: time zone UTC, B-SEC-01, R-053, migrations reconciled (R-045), backups | **Not met** (no production project available to inspect) |
| 8 | Today's local code changes reviewed, committed and released through the normal process | **Not met** (uncommitted by instruction) |
| 9 | Internal engineering: ledger, idempotency, fail-closed attempts, recovery, journeys incl. bills, Command Center | **Met on mock provider and disposable databases** |
Result: **not eligible for a controlled real-money cohort.** If gates 1-8 were met, the sensible first cohort is staff-owned accounts under the runbook limits (₦100 per transaction, ₦1,000 per day, 10 transactions, one operator on duty), then a small invited group, never a public launch.

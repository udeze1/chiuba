# External dependency register (separate from internal engineering) — 2026-11-12

These items are NOT resolved by anything in the repository. Nothing here is marked resolved without written evidence from the named party. Internal engineering work is in `MONEY_MOVEMENT_OUTSTANDING_WORK_REGISTER.md`.

**Deferred by the founder (2026-11-12 internal-closure mandate): these are recorded dependencies, not active tasks.** VFD terms, callback, production credentials and real-provider verification (X-1 to X-10, X-17); Supabase subscription, hosted backups, PITR and restore (X-12, X-18); the hosted MFA and developer-project tests (X-13). Still open and unresolved: every one of them. Items X-11 (SCUML: submitted is not registered), X-14, X-15 and X-16 are unchanged.

| # | Dependency | Owner | Needed for | Status |
|---|---|---|---|---|
| X-1 | VFD written settlement terms (when outward and inbound money settles, cut-offs) | VFD / founder | Treasury and reconciliation against real statements | Awaiting VFD; unanswered |
| X-2 | Fees and tax (provider fees, VAT/stamp duty treatment) | VFD / founder / tax adviser | Fee engine rates, revenue accounting | Awaiting |
| X-3 | Webhook retry guarantees (how often, how long, ordering, signing) | VFD | Duplicate and out-of-order webhook handling assumptions | Awaiting; real field names also unconfirmed |
| X-4 | Reversal and dispute procedures (how a failed or disputed payment is reversed, timelines, evidence VFD will give) | VFD | Evidence-based resolution of dormant payments (the evidence sources the operator can attach) | Awaiting |
| X-5 | Sender attribution (whether inbound credits carry the sender identity) | VFD | Suspense resolution of unmatched inbound money | Awaiting |
| X-6 | Production credentials and access | Founder / VFD | Any production use | Not issued; not requested here |
| X-7 | Callback URL registration in the VFD dashboard (production https host does not exist yet; header scheme and secret handling specified) | Founder | Real webhooks | **NOT REGISTERED.** Specification and checklist in `VFD_REQUEST_PACKAGE_2026-11-12.md`; not claimed until VFD confirms and a test delivery is recorded |
| X-8 | Controlled production verification (small real transfers, statement comparison) | Founder with VFD | The only valid proof of live provider integration | Not done; runbook: `VFD_PRODUCTION_VERIFICATION_RUNBOOK.md` |
| X-9 | Bills production integration | VFD | Bill payments beyond mock | Blocked on VFD (code on hold by decision) |
| X-10 | Virtual-account creation and verification flow | VFD | One account per user | Blocked on sandbox/production access |
| X-11 | SCUML registration | Founder / regulator | Regulatory readiness | Submission is not registration; no confirmation held |
| X-12 | Hosted backups and point-in-time recovery (Stage 1 blocker D-S1-01) | Founder / hosting | Recovery of financial data | **OPEN.** Chiuba-dev reports `pitr_enabled:false` and no backups; no restore ever demonstrated for any hosted project; plan and prices not visible to the CLI. A local logical restore rehearsal passed (not a hosted result). `backup_and_restore_status_2026-11-12.md` |
| X-13 | Real Supabase Auth MFA environment for `admin-security.e2e`, and a registered developer project for `dev-tools.e2e`. Conflict found: Chiuba-dev is the only registered developer project but is on the test guard DENIED list | Founder (project decision and written approval) | Two environment-specific assertions | Not run. Plan and options in `docs/evidence/money_movement_closure/hosted_developer_project_test_plan_2026-11-12.md` (recommended: a new disposable hosted developer project); work register OW-35 |

The VFD DEV sandbox limitation (instability) is a provider limitation, kept separate from the above; the 18/18 historical sandbox outward-payment evidence is preserved and no new sandbox or production activity occurred this round.
| X-14 | Production database time zone confirmation (`show timezone` expected UTC); Chiuba-dev is verified UTC, production is NOT inspected | Founder / hosting | Whether the 42 timezone-naive identity/KYC/analytics columns behave consistently | Unverified; no production access taken | 
| X-15 | An authorised staff session and a running API/dashboard against Chiuba-dev (or a hosted URL) for a Chiuba-dev Command Center browser check | Founder | Chiuba-dev browser verification (OW-43) | Not available; only the local-stack browser result exists |
| X-16 | Founder decisions on non-provider data: how Chiuba-dev test-origin pending transactions are closed (OW-44), whether to fund or neutralise the −₦86,076 operating account (OW-45), explicit test-account marker for the new-users metric (OW-37) | Founder | Clean non-production reporting and a defensible Chiuba-dev baseline | Awaiting decision; nothing was changed |
| X-17 | A production Supabase project (or read-only access) so time zone, B-SEC-01, R-053, migration reconciliation (R-045) and backups can be inspected | Founder | Any statement about production | None exists in the account's organisation; nothing about production is claimed |
| X-18 | Supabase organisation plan and current prices for backups, PITR and a second project | Founder | Cost decisions for OW-35 and OW-50 | Not visible to the CLI; I enabled and created nothing |

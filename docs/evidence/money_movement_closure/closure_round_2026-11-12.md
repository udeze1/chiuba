# Closure round 2026-11-12 — results by environment (workstream status: OPEN)

Evidence levels are kept separate. A mock-provider test is not provider evidence; a script is not a browser test; the disposable local database is not Chiuba-dev. Raw logs: `~/chiuba-tools/runs/closure8/` (outside the repository).

## 1. Business metric (211 vs 206)
Root cause: `profiles.created_at` is `timestamp without time zone`; the local rehearsal database runs in Africa/Lagos; the metric function compares in that zone while the test's PostgREST filter read `Z` bounds as bare clock time. The five rows are the `DEV · E2E Member 1-5` fixtures created in the last hour of the window. Application metric (211) was correct. Test now uses `TEST_DB_UTC_OFFSET_HOURS` (1 for the rehearsal DB via `run_live_twopin.sh`; default 0 = UTC).
Result: `business-intelligence.e2e` **24/24 passed** on the disposable local stack (offset 1). Caveat: with offset 0 the same test also passes now, only because no profile was created in the final hour of the window, so that run is NOT a demonstration of the UTC configuration.

## 2. Disposable local PostgreSQL ("twopin" stack) — fresh results this round
| File | Result |
|---|---|
| business-intelligence.e2e | 24/24 |
| emergency-fund-debt | 16/16 |
| full-lifecycle-simulation | 1/1 (runs ~25+ minutes; needs a guard above 25 min) |
| leader-succession | 10/10 |
| audit-evidence.live | 23/23 |
| admin-routes-http.live | 26/26 after the index fix below (24/26 before; the two failures were `run-check` timing out) |
| transaction-auth.live / -real-handlers.live | 46/46 and 16/16 |
| transaction-pin-events.live | 7/7 |
| transaction-pin-delivery.live | 5/5 (needs a longer test timeout while a notification backlog drains; see OW-34) |
| money-flows-http.live | 33/33 |
| withdrawal-crash.live | 10/10 (after updating for the back-off schedule) |
| scheduled-airtime-crash.live | 9/9 (same) |
| withdrawal-controls.live | 3/3 |
| pending-escalation.live | 1/1 |
| admin-mismatch-release.live | 5/5 |
| mirror-controls.live | 2/2 |
| ops-money-checks.live | 4/4 (after the wording of the uncertain-outcomes check was updated in the test) |
| old-pending-withdrawal.live (recovery horizon, new) | 13/13 (twice in a row) |
| airtime-data-journey | 13/13 |
| ledger-remediation-e2e | 5/5 |
| emergency-fund-debt-check / external-partner-balance / unbalanced-transactions-check | 3/3, 6/6, 11 passed + 1 skipped |
| evidence-history-reconstruction | 1/1 |
| evidence-reference | **INTERMITTENT**: failed 2 of 7 runs (first assertion, no `trust_score_input` row); 6 of 7 passed. Cause NOT established. OW-32. |
| Notification/event files (18): migration/notifications 4, analytics-recording 3, dedup-and-replay 2, email-channel 5, event-mapping 27, expiry 2, lock-screen-privacy 7, phase2-needs-wiring 18, preferences 3, push-receipts-and-money-health 8, push-tap-and-delivery-hardening 11, push-token-release 8, quiet-hours 3, retry-and-escalation 3, roadmap-remaining-features 36, suppressions 2 | all passed first time |
| roadmap-phase1 | 28/31 in the chain, **31/31 on rerun** and each of the 3 alone (order/state dependent) |
| worker-crash-recovery | failed (1/1) while ~270 older due deliveries were queued; **passed once the due backlog was drained** (shared-state contamination, not a defect) |

Notification reconciliation: the earlier "four failures" count named `evidence-reference`, `migration/notifications`, `roadmap-phase1`, `worker-crash-recovery`. Fresh individual runs: `migration/notifications` passes (4/4); `evidence-reference` is an unrelated Financial Identity file (intermittent, above); `roadmap-phase1` and `worker-crash-recovery` fail only under shared state. The notification/event family is 18 files plus the 3 transaction-PIN notification files already listed.

## 3. Second local stack (S1, database `evid_test`, same PostgreSQL cluster, PostgREST 54340, proxy 54341)
money-outcome.live **26/26**; monitoring.live **10/10**. Kept separate from section 2.

## 4. Isolated (no database)
attempt-fail-closed.isolated + customer-error-safety.isolated: **35/35** (two new fail-closed cases added: statement timeout, thrown network failure).

## 5. Not executed / not passing
- `ledger-movement-key.live`: 6 skipped (needs the R-053 matrix database and `R053_MATRIX=1`; not started).
- `admin-security.e2e`: **14/15** passed locally (shimmed password auth); the MFA enrolment test fails (502) because the local auth shim has no Supabase MFA endpoints. Needs real Supabase Auth MFA. Not a pass.
- `dev-tools.e2e`: **11/12**; the failing assertion requires `edition: developer` and a registered developer project reference. Cannot be satisfied on the local database without faking the project reference (not done).
- `vfd-sandbox-e2e.sandbox`: not run (sandbox unstable; 18/18 historical evidence retained, no new provider activity).
- Live-manifest files not run this round: the remaining unrelated files in `isolation-manifest.json` (87 live files in total). See the per-file coverage tables.

## 6. Defects found and fixed this round (all by tests, none cosmetic)
1. Recovery horizon (old pending withdrawals) designed and built (see `outwardPayments.ts`); 13 regression tests.
2. `detect_audit_discrepancies` was O(n²): one run did not finish in 5 minutes on ~18,800 attempts; `/admin/audit-ops/run-check` timed out. Fix: two additive indexes (`supabase/migrations/20261112120000_audit_outcome_lookup_indexes.sql`, rollback in `supabase/proposed/…down.sql`). Local run: 1.3 s. **Applied to the disposable local database only; NOT applied to Chiuba-dev (needs approval, since this round was read-only there).**
3. Fail-closed gap: a THROWN failure while recording a provider attempt left the provider uncalled (correct) but raised an ambiguous raw error. Now a definite `ProviderNotSentError`.
4. Crash tests assumed an immediate recheck after a provider timeout; updated for the back-off schedule (simulate the wait; the provider answer and assertions are unchanged).

## 7. Found, NOT fixed (frozen area or approval needed)
- `GET /support/admin/attention` returns HTTP 431 once a project has more than roughly 400 open tickets (a 1,000-ticket scan builds an `in(...)` filter of ~36 characters per id; local probe: 300 ids → 200, 717 ids → 431). The Command Center's support badge then fails (HTTP 500 in the browser console). Support System is frozen (Layer 17) and not a money path: needs approval. OW-31.
- Chiuba-dev: the `money_integrity` control returned "unknown" once when all 14 controls ran together; the same RPC alone returned in 2.9 s with the same 13 measures. The check is honest (unknown, not green). OW-38.

## 8. Command Center in a real browser (Microsoft Edge via Playwright, headless)
Run against the LOCAL stack (API :3300 in mock payment mode, dashboard built to a scratch directory outside the repository) with two disposable test admins created in the local database (one all-permission, one `view_money_integrity` only). Credentials never printed; admins deactivated afterwards. NOT Chiuba-dev, NOT production, NOT a real staff account.
Passed (both admins): browser is Edge; unauthenticated visit does not show the Command Center; login reaches it; overview API 200; no error text on the page; all 31 controls the API returned are visible with their labels (14 of these are the money controls); the uncertain-outcomes control is not green and says DORMANT; the drill-down shows waiting days and DORMANT rows and lists payments older than 30 days; pending withdrawals are searchable regardless of age; the limited admin is refused (403) when attaching recovery evidence while the permitted admin reaches the route.
Failed: "no console errors" (HTTP 500 from `/admin/attention`, OW-31; the limited admin also logs expected 403s for panels it may not see). Statuses were not independently judged for truth beyond the uncertain-outcomes control. Not covered: MFA flow in the browser, the evidence-attach and approve forms (the dashboard has no UI for them yet; they exist as API routes only), screenshots reviewed by eye (saved under `~/chiuba-tools/runs/closure8/browser/`).

## 9. Fresh read-only Chiuba-dev verification (registered developer project; SELECT/RPC only)
File: `chiuba_dev_verification_2026-11-12.json` and `command_center_controls_dev_2026-11-12.json`.
- 13 integrity measures: unchanged (same 13 names, verdict `attention`).
- Open reconciliation findings: 34 (12 mirror balance mismatch + 22 external-partner balance mismatch), unchanged.
- 255 pending transactions (unchanged), 0 with a provider-outcome marker, 0 dormant, 0 running reconciliation locks.
- Counts: 16,217 transactions, 19,044 ledger entries, 11,500 accounts.
- Company operating account NEGATIVE (₦-86,076), as before; bank mirror has no verified opening balance.
- 1,352 notifications queued over 30 minutes (no worker on dev); backups UNKNOWN (cannot be measured from the application).
- New-users metric for the year on dev: 127 (the Lagos-zone issue does not apply to a UTC host; host time zone not verified read-only here).
- Not re-verified read-only this round: the 6,415-record contamination inventory (unchanged file from 2026-11-11), OW-22 and the 87 closed findings (no new evidence; dispositions unchanged).

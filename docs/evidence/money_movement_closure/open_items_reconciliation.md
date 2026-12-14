# Reconciliation of the 21 outstanding-work items (2026-11-11, against the current code and evidence)

Categories: **V** completed and verified at the stated level · **I** implemented, not fully verified · **INT** outstanding internal item · **EXT** external/provider dependency · **PROD** production-only verification · **DEF** may legitimately be deferred outside this phase. Evidence levels as in `README.md`. Historical dispositions are unchanged.

| ID | Item | Category | Current state and evidence | Owner / next action |
|---|---|---|---|---|
| OW-01 | Inbound deposit through a REAL VFD webhook | EXT + PROD | Not run. Internal webhook behaviour is verified with LOCAL delivery only (`money-flows-http.live` 33 tests; `webhook-inbound-credit` isolated; `provider-webhook-evidence` isolated; sandbox suite section D, local-only). Not VFD-originated. | Founder registers callback URL + header in VFD's dashboard (runbook); VFD replacement sandbox or production |
| OW-02 | VFD webhook retry behaviour | EXT | Unknown. | VFD (question 4) |
| OW-03 | VFD commercial terms | EXT | Not provided. | VFD (questions 1-3, 5, 9-10) |
| OW-04 | VFD-side refund/reversal | EXT (sandbox limitation) | VFD's sandbox cannot produce one (reversal query: "Reversal Not Found"). Chiuba's own refund after a status-query-confirmed failure: verified at sandbox level (code 51 scenario) and disposable PostgreSQL. | VFD (question 5) |
| OW-05 | Per-customer sender attribution | EXT | Transfers are sent from the pool account. | VFD (question 6) |
| OW-06 | VFD sandbox instability (HTTP 500 windows, "Pending State") | EXT (VFD acknowledged; replacement sandbox under way) | Documented as a provider limitation, not a Chiuba defect. Chiuba's handling is verified: read-only enquiries bounded retry with exponential backoff and jitter (isolated tests), transfer never retried, HTTP 500 on a transfer reported pending, never failed (isolated tests; sandbox scenarios). | None for Chiuba |
| OW-07 | Raw provider text reaching customers | V at isolated level (this phase) | `lib/customerErrors.ts`: `respondWithSafeProviderError` (withdraw, resolve-bank-account, verify-account: 503 "Nothing was charged" before send, else generic) and `safeClientMessage` masking applied to 109 handlers in wallet, utilities, groups, notifications, referrals, support, auth. Type-checked. Tests written (`customer-error-safety.isolated.test.ts`) but the extended file has NOT been run yet. | Run in the final isolated suite |
| OW-08 | Missed withdrawal fee detection | I + PostgreSQL-tested | `lib/withdrawalControls.ts` + control `withdrawal_fees`; `withdrawal-controls.live.test.ts` 3/3 before the wording change; rerun required. Read-only; "cannot be judged" for rows without fee facts; empty window says nothing to check. On Chiuba-dev: 0 successful withdrawals in 14 days (nothing to judge). | Rerun live file |
| OW-09 | Liquidity event detection | I + PostgreSQL-tested | As above, control `liquidity_events`. Chiuba-dev: 0 outward successes in 14 days without a liquidity event. Detection only; not self-healing by design. | Rerun live file |
| OW-10 | Mock provider status query always "success" | DEF | Mock unchanged; real provider answers used as evidence in the sandbox suite. | Keep mock tests labelled |
| OW-11 | Bills provider | EXT + separate gate | Not wired (`ProviderNotSentError`), not tested. | VFD bills answers; separate phase |
| OW-12 | Virtual-account creation | EXT + separate gate | Not wired in sandbox mode. | Separate phase |
| OW-13 | D-MF-04 mirror opening balance | EXT | Unset by decision; needs a verified provider balance. 12 mirror findings stay open. | Founder / VFD statement |
| OW-14 | D-MF-05 operating buffer | EXT/founder | Not set; dev -86,076 is mock data. | Founder after establishing real facts |
| OW-15 | D-MF-07 thresholds | V | Code defaults equal the founder's list (`pendingEscalation.ts`). Alert-only. | None |
| OW-16 | D-MF-08 retention | DEF | Nothing deleted; legal advice needed. | Founder |
| OW-17 | 34 open findings (12 mirror, 22 external-partner) | EXT / unreconstructable (see `historical_findings_disposition.md`) | Still open on Chiuba-dev (34 unresolved, counted 2026-11-11). | See disposition |
| OW-18 | 87 closed findings (12 verified, 75 with limitations) | V with limitations | Unchanged. | None |
| OW-19 | Live regression failures | **INT, UNVERIFIED** | Not rerun on the current code. The earlier classification (50 stale, 13 load-sensitive, 2 environmental, 2 order-dependent) is historical. | Run live suite; establish causes |
| OW-20 | Command Center browser verification | INT (open) | Not browser-tested. Controls type-checked; drill-down code run read-only against Chiuba-dev earlier; two new controls PostgreSQL-tested. | Browser check with a staff login |
| OW-21 | Production gates (backup/PITR, credentials, SMS, SCUML, device) | PROD | Untouched. | Founder |

## Addendum (final closure pass, 2026-11-11): changes to the statuses above
OW-07 verified at isolated level on the final code; OW-08/09 verified on disposable PostgreSQL (3/3 and 4/4) after the last code change; OW-15 verified; OW-19 reassessed (37 live failures in 12 files, classified with evidence in `test_execution_status.md`; **INTERNAL, unresolved**); OW-20 not browser-tested (controls run against Chiuba-dev by script); OW-22 preserved as a historical exception; **OW-23** (16 unresolved withdrawals, ₦104,000) and **OW-24** (seven carried-forward isolated files) added to the outstanding-work register. External items (OW-01 to OW-06, 11 to 14, 16, 17, 21) are unchanged. A final re-read of Chiuba-dev at the very end was ATTEMPTED and FAILED (the hosted CLI could not reach api.supabase.com: network disruption), so no `_final` verification file exists. The Chiuba-dev state is evidenced by `chiuba_dev_verification_2026-11-11.json` (morning) and by the read-only queries run during this pass up to about 20:20 (contamination inventory, 6,415 records; the 13-measure and 53-payment traces), which are consistent with it.

## Addendum (targeted closure pass, 2026-11-12): changes since the previous addendum
* **OW-23** (16 withdrawals, ₦104,000): **RESOLVED as a classification**: confirmed internal test debits (`withdrawals_16_disposition.md`). Retained, not deleted.
* **OW-24** (7 carried-forward isolated files): **RESOLVED**: executed on the current code (138/138).
* **OW-19** (live failures): reassessed in `test_execution_status.md`: 31 stale Two-PIN-era fixtures fixed and passing; the two "unexplained" failures explained and fixed (a real unordered-paging defect in treasury float; a time-bomb in a Trust test); `emergency-fund-debt` 16/16 earlier today; 3 environmental (1 now passing after a local shim extension, 2 remain); **20 live files still lack a fresh passing result**, so OW-19 stays **INTERNAL, open**.
* **OW-25 (new, fixed)**: unordered offset paging mis-stated total float and three other figures (treasury, EF-debt reconciliation, test-user exclusion, Command Center pending sum); guard test added.
* **OW-26 (new, fixed)**: the provider call was fail-open when its attempt record could not be written; now fail closed.
* **OW-27 (new)**: 12 live files not executed after today's changes (memory) and 4 notification/event tests failing in sequence: **INTERNAL, open**.
* **OW-28 (new)**: `business-intelligence.e2e` test-side count disagrees with the verified-correct SQL metric: open, non-money.
* **OW-20** (Command Center browser): still open (no automation tool, no staff login).
* The 34 open findings are unchanged (fresh count on Chiuba-dev: 34 unresolved; 12 high, 22 low). OW-22 preserved as a historical exception. External items (OW-01..06, 11..14, 16, 17, 21) unchanged. The final Chiuba-dev re-read now exists: `chiuba_dev_verification_2026-11-11_final.json`.

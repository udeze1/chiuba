# Final installation readiness register (2026-11-29)

Read-only. Supersedes the installation tables of `CHIUBA_STAGE3_CONTROLLED_INSTALLATION_PLAN.md` where they differ (differences are marked CHANGED). Target Chiuba-dev only (development data). Nothing here is approved or executed.

## 1. The six candidates, reassessed against the latest evidence
| # | File (version) | sha256 (up), recomputed today | Intended effect today | Necessary? | Data preconditions | RLS / privilege effect | Application code ready? | Backend release needed? | Depends on the 71? | Independent? |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 20261117130000_treasury_privilege_boundary | d13eaa3d9cadb065381397808b89d1f5ed58c4a32f93946843cf520b65532aa4 | **ABSENT**: service_role still has UPDATE and DELETE on `liquidity_events`, DELETE on `treasury_accounts`; 0 truncate triggers | Yes | its guard function `block_financial_truncate` exists (installed 20261116120000, verified) | acts on grants, not policies; RLS on both tables with service_role policy only | yes: no source file updates or deletes `liquidity_events`; only `treasury.ts` writes the counter | no | no new dependency | **Yes** |
| 2 | 20261118110000_treasury_event_model | bf17f2ce9222e6b198bb286eed20374c75b933e235735c8093af5111008ef92e | **ABSENT** (none of its columns, functions, triggers or indexes on `liquidity_events`) | Yes | 1,313 events: amounts all > 0, types all within the allowed list, constraints NOT VALID, one duplicate pair tolerated by the OW-90 date-cut index | none (no policy change) | yes: installed `apply_treasury_event` already detects `reverses_event_id` dynamically; append-only trigger is safe because nothing updates events | no | no | Independent of 3 and 6/7; **before 5** |
| 3 | 20261129110000_treasury_event_gaps_coverage | 601d4c3e18aae238f746cc3ff6ad1638f34d7543b5911ca8ab07f01cb8fd0f7e | **ABSENT** | Yes (detector) | none | execute granted to service_role only | the c221379 code calls it | none, but install BEFORE deploying c221379 | no | **CHANGED: no schema dependency on step 2**: the function reads only `transaction_reversals`, `transactions`, `liquidity_events` and `treasury_event_outbox` (all existing). Order 1, 2, 3 kept only by convention; it can be installed on its own |
| 5 | 20261118110500_treasury_balance_projection | 85e64cdec0d59ef7323139f21569a9f3fc51b192b9d2a0d6e68d5a0c1a9cbbca | **ABSENT** (no `trg_liquidity_events_apply`) | Yes | prerequisite `liquidity_event_sign` comes from step 2 (the file raises if missing) | revokes service_role UPDATE on `treasury_accounts` | yes in code (c221379) but NOT DEPLOYED anywhere | **YES: deployed c221379 and no older writer** | no | **No: must follow steps 1 to 3 and the release** |
| 6 | 20261130100000_contribution_paid_requires_transaction | 67d5edb46d5b914090a751663b8c9acfbce1ac264ca2ca18c24298cda609e321 | **ABSENT** | Yes | 2,362 paid contributions already linked and conforming; 1,287 legacy paid rows with no transaction (test data) are untouched because the trigger fires only on inserts and on updates that change status or transaction | none (no policy change) | yes: no source change needed; fixtures updated in tests | no (integrated build recommended) | no | **Yes** |
| 7 | 20261201100000_remove_member_atomic | 0ef50a1525fe8ec586207b4662f35c1596120e49228c57e0fbcd854b62617fd1 | **ABSENT** | Yes | none | function revoked from PUBLIC, anon, authenticated; granted to service_role | yes (531f5b3, with a safe fallback) | no (needed only to USE it) | no | **Yes** |

**All six remain genuinely necessary and none is already present**, so no history-repair-only or no-action outcome applies to any of them. Hosted state re-read today: history 249 rows; counter −578,579; 1,313 events; ledger 19,063; transactions 16,235.

## 2. Final installation order (reflects every dependency and security finding)
| Session | Step | Item | Why here |
|---|---|---|---|
| A (database-only, one backed-up session, one approval per file) | A1 | 20261117130000 | first: closes treasury evidence tampering; prerequisite function present |
| | A2 | 20261118110000 | before the projection (step 5 needs its function) |
| | A3 | 20261129110000 | before the release; independent of A2 in schema terms |
| | A4 | 20261130100000 | independent; its probe is rolled back |
| | A5 | 20261201100000 | independent; remember the schema-cache reload |
| **Gate** | | integration branch, runtime (OW-91), deployment of a backend containing c221379 | no installation of step 5 without it |
| B (after the gate) | B1 | 20261118110500 | requires deployed c221379 and no old writer |
| Separate track | | 36-payout SQL, then the 18 and 2 if approved | operational SQL, own approvals |
Order inside session A is a recommendation; A1 to A5 are not in conflict with one another. **CHANGED from the Stage 3 plan:** guard (old step 6) and removal function (old step 7) moved into session A because nothing blocks them; step 3 shown as schema-independent.

## 3. Unresolved items
Legend: **GLOBAL** blocks all installation; **MIG** blocks specific migrations; **SEC** security-critical; **OPT** optional; **DEF** deferred workstream; **POL** founder policy decision.

| Ref | Class | Description | Evidence | Severity | Blocks | Owner | Required decision or action | Sequence |
|---|---|---|---|---|---|---|---|---|
| G-1 | GLOBAL | Backup choice for the installation session | BKP-2026-11-28-02 fingerprint equals the live database today (history 249, ledger 19,063, transactions 16,235, counter −578,579); rule says "fresh" | Required control | all hosted writes until chosen | Founder | choose: re-verify BKP-2026-11-28-02 immediately before the session, or take a new backup | before session A |
| G-2 | GLOBAL | Exact-file founder approval for each installation | the approval boundary | Required control | each file until approved | Founder | one approval per file | at session A |
| M-1 | MIG (B1) | No backend runtime exists (OW-91) | nothing deployed | High | step 5; all end-to-end proof | Founder | choose runtime | gate |
| M-2 | MIG (B1) | No integration branch (INT) | main tree and lineage diverge | High | step 5 and the release | Founder | approve branch creation | gate |
| M-3 | MIG (A4, A5) | Integrated build recommended before the guard; the safe fallback covers removal | Stage 2 mapping | Low | nothing mandatory | Engineer | decide whether to wait for integration | before A4 |
| S-1 to S-5 | SEC | See the RLS report: RLS is on everywhere and consistent with source; no API-role grants; residual items are low (S-2 supabase_admin default privileges, S-3 API-executable functions by design, S-4 legacy claim setting, S-5 org-claim policies) | RLS reconciliation | Low to medium | **none of the six candidates** | Engineer / founder (S-2 confirmation) | confirm nothing creates public tables as supabase_admin; re-review S-5 before any API grant | any time |
| H-1 | OPT | History row 20261120130000 records the rollback text and name | anomaly report | Low (hazard: `migration fetch`) | nothing | Founder | leave, or separately approved re-record | after installs |
| O-1 | OPT | Optional unique index on payment_references | assessment: DEFER, provider semantics unknown | Low now | nothing | Founder | decide after VFD answers | Pillar 2 review |
| O-2 | OPT | 20261027000000 subject_key; 20261113100000 priority rank | Stage 1 register | Low | nothing | Founder | decide at hardening review | later |
| O-3 | OPT | Retire 36 stale copies and 6 superseded proposals (file moves) | Stage 1 | Housekeeping | nothing | Founder | approve a retirement commit | later |
| V-1 | OPT | Seed row VALUES (not just existence) and full function bodies of the 71 not compared; policies not executed under each role | 71 report limits | Low | nothing | Engineer | optional deeper pass if wanted | later |
| V-2 | OPT | 5 identity-verification rows not backfilled | 71 report | Low | nothing | Founder (Stage 6) | handle in KYC workstream | Stage 6 |
| D-1 | DEF | KYC pair 20261118100000 / 20261118100500 and the KYC gap | reserved | n/a | nothing here | Founder | start Stage 6 when ready | after closure |
| D-2 | DEF | Operating-account controls (D-MF-29): code mounted, RPCs absent; numbers undecided | Stage 2 | Medium financial-control gap | nothing in the six | Founder | set floor, budget, second officer or accept the risk | before launch |
| D-3 | DEF | 20261126130000 role seed (version collision) | Stage 1 | Low | nothing | Founder/Engineer | renumber when staff are named | later |
| D-4 | DEF | Held 20261104110000 | founder hold | n/a | nothing | Founder | untouched | n/a |
| P-1 | POL | The Phase 2 policy decisions (rotation slot, resolver, excuse authority, grace pause, removal message, refund versus pool, the 18 and 2, notification wording, ticket linking, reinstatement, support promise) | status register | various | none of the installs | Founder | answer in Phase 2 order | parallel |
| P-2 | POL | Backup custody, runtime, VFD questions | D-MF-61, OW-91 | before launch | gate for step 5 / launch | Founder | decide | parallel |

**Optional items do not block unrelated safe work:** none of O-*, V-*, H-1, S-* or D-* blocks session A.

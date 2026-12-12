# Stage 4 — Financial Integrity and Money Movement: final closure report (2026-11-30)

**Stage 4 status: PARTIAL, ready to close on two founder acceptances (section 11).** Chiuba-dev is development data; nothing here is production or real-provider evidence. Launch readiness is NOT claimed.

## 1. Original scope
`CHIUBA_FINANCIAL_INTEGRITY_AND_MONEY_MOVEMENT_ROADMAP_2026-11-29.md` and the Stage 4 sequence: install the treasury, contribution-guard and atomic-removal hardening on Chiuba-dev (Session A), install the treasury balance projection (Session B), integrate the staff-authority route, create synthetic accounts, and verify money movement end to end with mock providers; consolidate and close.

## 2. Completed before this closure sequence (accepted as evidence, not repeated)
- Session A, five migrations installed individually on Chiuba-dev with before/after captures and history rows (reports `CHIUBA_STAGE4_SESSION_A_*`): `20261117130000` treasury privilege boundary, `20261118110000` treasury event model, `20261129110000` event-gap coverage, `20261130100000` contribution-paid-requires-transaction trigger, `20261201100000` `remove_member_atomic`. Database-verified (privileges, constraints, triggers, append-only, function permissions) and restore-tested on a disposable copy.
- Session B, `20261118110500_treasury_balance_projection` (SHA-256 `85e64cde...cbba`): database-verified (trigger, function privileges, service_role without UPDATE) and runtime-verified (3 deposits, replay, same-key concurrency, older-writer refusal 42501); history row recorded after the checks (255 rows).
- Admin staff integration: local commit `6c575f0` (165 + 16 tests pass, type check clean; not pushed or merged).
- Backups: BKP-2026-11-29-01 in the retention root (OW90, PILLAR3, SESSION-B); BKP-2026-11-30-01 verified and staged outside it.
- Synthetic population: five ZZ_TEST_STAGE4 accounts (mock KYC tier 1, PINs, bound devices) and the fixture group `ZZ_TEST_STAGE4_GROUP` (id 440ca847-eab7-46fd-add5-f187be39e1eb, forming, 1 leader, 5 planned cycles).
- Runtime journeys passed: funding (3 x 5,000 through the real device-signed route), idempotent replay, simultaneous same-key requests (one winner), insufficient-funds refusal through the full per-payment authorisation (no write), Tier 1 daily-limit refusal. Earlier accepted passes (per the frozen-baseline entries and registers): transfer duplicate/idempotency tests, replay-safety audit (15/15), suspense/deletion/recovery/reversal pass (40/40), OW-90 A2 hosted synthetic withdrawal, reconciliation, drift monitor.

## 3. New work in this closure sequence (read-only)
Fresh baseline `capture_final_closure.json` plus all-table counts `s4_final_tables.json`; reconciliation against the post-Session-B capture; reconciliation of the financial-write review against the live implementation and database (`CHIUBA_STAGE4_FINANCIAL_WRITE_APPROVAL_PACKAGE.md`). No hosted writes, backend stopped (0 node processes), no provider call.

## 4. Fresh baseline and reconciliation (all differences explained)
| Item | Last recorded | Now | Explanation |
|---|---|---|---|
| Ledger entries / transactions | 19,069 / 16,238 | 19,069 / 16,238 | unchanged since the three deposits; fixture and refusals wrote no ledger rows |
| Liquidity events | 1,316 | 1,316 | unchanged |
| Treasury counter / derived / difference | -563,579 / -548,079 / -15,500 | identical | accepted exception FI-037 preserved, not repaired |
| Migration history | 254 (post-Session-A) | 255 | the Session B row `20261118110500` |
| Accounts | 11,509 | 11,513 | +2 fixture group accounts (pool and EF, balance 0) |
| group_members / groups / status history | 2,922 / 1,390 / 0 | 2,923 / 1,391 / 1 | fixture leader, group, trigger history row |
| audit_logs, events | +1 each | | fixture audit row and `group_created` event |
| system_events_aggregated | 2,153 | 2,154 | one `backend_started` row from the last local backend start |
| User balances (user_main) | 138,020,199 | 138,020,199 | unchanged |
| test_origin_policy | false, 2026-11-13 | identical | untouched |
| Retained backups | | OW90, PILLAR3, SESSION-B checksums unchanged | |
Total public rows 351,482 across 195 tables. Genuine evidence gaps: none new. No unexplained change.

## 5. Historical anomalies preserved (visible, not repaired)
Success transactions without ledger: 413. Unlinked legacy paid contributions: 1,287. Float counter exception -15,500 (FI-037, OW-93 option A). 56 pending payouts (36/18/2 classification; the 36-payout reconciliation SQL remains a separate approved-by-decision operation). Member-count discrepancies: 377. Six reversal gaps. 23 accounts whose balance differs from their ledger (NGN 511,655, FI-011). 179 pending outward transactions (withdrawal, airtime, data, bill) and 73 reversed. One treasury outbox row `blocked`. 12 `stuck_running` scheduler runs. Two historical deposit events without a transaction (reference type `debug`, 1,554) and one deposit event pointing at a withdrawal (reported in `CHIUBA_SESSION_B_EVENT_TYPE_SIGN_INVESTIGATION.md`).

## 6. Failures and corrections during Stage 4
Migration 1 was executed on an overly broad reading of "proceed"; recorded plainly, approval rule tightened, migration preserved on founder direction. The plan for synthetic accounts omitted the name-prefix operation (found and approved). Session B sign-rule difference between `apply_treasury_event` and `liquidity_event_sign` investigated: no reachable divergence; one optional hardening recorded. The group_create Rule Engine refusal and both admission switches being compiled false were reported, not bypassed.

## 7. Deferred and blocked
- **DEFERRED — REAL-DEVICE TESTING REQUIRED (founder decision 2026-11-30):** member admission (invitation links, redemption, acceptance), group activation, and everything that depends on an active group: contribution journey (97/3 split, fee, duplicate-cycle, replay, paid-without-transaction probe on a real group), member removal, default handling end to end. Switches `ENABLE_GROUP_INVITATIONS` and `ENABLE_PUBLIC_GROUP_JOINING` remain false and untouched; the fixture stays, undissolved.
- **BLOCKED — PRODUCTION API REQUIRED:** real deposits through virtual accounts and real webhooks; real withdrawals/transfers and their provider reversals; bills; provider statements and mirror comparison; external suspense refund (gated off); real retry/timeout behaviour; hosted backups/PITR and independent custody; real-money rehearsal.

## 8. Money-movement route coverage (Step 3)
| Area | Evidence accepted | Gap | Status |
|---|---|---|---|
| Internal transfers | duplicate/idempotency tests; Stage 4 insufficient-funds and daily-limit refusals through full authorisation; atomic ledger functions; self-transfer money-creation fixed (FI-001) | no new successful hosted transfer in Stage 4 (earlier passes accepted) | CLOSED (accepted prior evidence) |
| Treasury deposits (mock) | Stage 4 hosted: 3 deposits, replay, concurrency, counter/derived/mirror exact | real provider path | CLOSED for mock; real = BLOCKED — PRODUCTION API REQUIRED |
| Withdrawals | OW-90 A2 hosted synthetic withdrawal; disposable matrix and concurrency after Session B | hosted post-Session-B `withdrawal_processed` not exercised; real VFD never | PARTIAL (optional Part B would close the hosted mock gap); real = BLOCKED — PRODUCTION API REQUIRED |
| Utility payments (airtime, data, bills) | stranded recovery, replay-safety, disposable matrix | hosted post-Session-B `utility_payment_processed` not exercised; bills need real provider verification | PARTIAL; real = BLOCKED — PRODUCTION API REQUIRED |
| Reversals and refunds | admin reversal atomic and `UNIQUE` (40/40 pass), chargeback refund through operating account, fee reversal verified, 12 reversal records | hosted reversal needs an admin identity (not created); FI-031 chargeback refund-before-credit; FI-039 refunded contribution still reads paid | PARTIAL |
| Suspense and refund resolution | internal staging and resolution verified (both ways); external refund gated off | external refund | CLOSED internal; external BLOCKED — PRODUCTION API REQUIRED |
| Payment verification and reconciliation | signature verification, evidence log, uncertain-outcome monitor, 8-check reconciliation, drift monitor, integrity report (17 checks); all with mocks | no real webhook ever received; scheduler/monitors do not run continuously (FI-018, D-MF-39) | PARTIAL; real = BLOCKED — PRODUCTION API REQUIRED |
| Contribution and removal | database-level guards installed and tested on disposable | application journeys on a real group | DEFERRED — REAL-DEVICE TESTING REQUIRED |

## 9. The six mandatory launch-readiness pillars
| Pillar | Implemented | Actually tested | Unverified / limits | Status |
|---|---|---|---|---|
| 1 Accurate balances | atomic ledger RPCs, hash chain, privilege boundary, commit-time balance check, treasury projection, drift monitor, reconciliation | Stage 4 hosted deposits/replay/concurrency, projection matrix on disposable, privilege probes | -15,500 exception (cause unproven), 23 historical balance differences, 413 ledgerless successes, opening balances (FI-004), mirror vs provider statement | PARTIAL |
| 2 Reliable payment verification | webhook signature check, evidence log, uncertain-outcome monitor, recovery job, suspense staging | all with mocks and fakes; mock deposit end to end | no real webhook or provider timeout ever observed; monitors not running continuously | BLOCKED — PRODUCTION API REQUIRED |
| 3 Correct contribution records | atomic claim, one-per-cycle DB claim, paid-requires-transaction trigger, fee on top, 97/3 split | guards tested on disposable and database level | no real-group journey; FI-038 (upsert may reset a row), FI-039 (refund leaves paid), FI-040 (screen shows success for pending), 1,287 unlinked legacy rows | PARTIAL (journey DEFERRED) |
| 4 Clear payout management | atomic idempotent engine, hold for restricted recipients, held notification | earlier passes; replay-safety audit | 56 pending payouts, FI-042/043/044/045; payout needs an active rotation | PARTIAL |
| 5 Proper default handling | `remove_member_atomic`, missed-contribution detection, EF debt recovery | atomic removal on disposable; Pillar 5 findings reproduced | policy decisions DP-C1 to C4 pending; documented sequence differs from code (FI-049); stale obligations FI-050; no live removal | PARTIAL (journey DEFERRED) |
| 6 Support and dispute resolution | ticket state machine, SLA engine, auto-routing, chargeback linkage, notification inbox | earlier passes | FI-052 (0 of 432 tickets linked), FI-053 (no default-dispute route), FI-054 (no refund case screen), FI-055 (369 open tickets, nothing runs support operations), FI-056 | PARTIAL |
No pillar is declared ready. Code existence and isolated passing tests are not launch readiness.

## 10. Open findings added or confirmed in Stage 4
F-S4-001 OPEN: refused payment attempts leave no audit record (insufficient funds, rule-engine block); assess separately, no fix made. Fixture and admission switches: documented. Sign-rule hardening and manifest-line follow-ups in `RECOMMENDATIONS.md`. All FI-001 to FI-056 keep their existing statuses.

## 11. Closure decision
The original scope is complete EXCEPT two items, both needing only a founder decision:
1. **Contribution, duplicate-cycle and member-removal application journeys.** They cannot run: the group is not active and admission is deferred by the founder (they depend on it). Minimum action: founder accepts them as `DEFERRED — REAL-DEVICE TESTING REQUIRED`, carried to the real-device admission test (no work now).
2. **Hosted post-Session-B evidence for withdrawal and utility event types.** Minimum action: founder either approves Part B of `CHIUBA_STAGE4_FINANCIAL_WRITE_APPROVAL_PACKAGE.md` (a 500-naira withdrawal, its replay and a 200-naira airtime purchase, mock provider, synthetic accounts) or accepts the check as `PARTIAL` (disposable-verified).
With those two decisions Stage 4 can be marked **CLOSED with deferred items**; I have not marked it CLOSED because those decisions are the founder's. Separately tracked launch blockers (not Stage 4): every `BLOCKED — PRODUCTION API REQUIRED` item; founder decisions DP-A3, DP-C1 to C4, DP-E5, D-MF-39; the runtime decision (deploy a backend so monitors and jobs run); the 36-payout operation and the 18 and 2 classifications; support operations ownership (FI-055); hosted backups and custody; `ENABLE_GROUP_INVITATIONS` after admission tests; F-S4-001 assessment; move of BKP-2026-11-30-01 into the retention root.

## 12. Next workstream
KYC gap workstream (register row "KYC", DEFERRED, next workstream): begin only after the two decisions above. Carry forward only documented dependencies: FI-013 (non-atomic KYC dual write, tier without evidence), FI-014 (B-SEC-01 reconciled), FI-026 (duplicate `identity_verification_completed` event), the CBN liveness requirement and the VFD KYC pricing decision on record, and that Stage 4 test accounts use the MOCK KYC provider.

# Stage 1 focused verification phase (2026-10-31)

Nothing in this phase was applied to Chiuba-dev or anywhere real: no migration, no settlement, no counter or ledger change, no policy change, no commit. All tests ran on the local PostgreSQL 17 cluster (database `evid_matrix`, a copy of Chiuba-dev's function layer; database `evid_test` for the earlier stack). Chiuba-dev was queried read-only (SELECT and catalog reads). Stage 2 was not started. `VFD_MOCK_MODE=true` and every feature switch are unchanged. The backup/recovery blocker stands as recorded (`docs/BACKUP_AND_RECOVERY_RUNBOOK.md` section 8); no subscription or billing change was made.

## 1. R-053 permission matrix and test coverage

**How the local copy was made equal to Chiuba-dev:** a read-only catalog snapshot of Chiuba-dev's 76 public functions (bodies, owners, SECURITY DEFINER, `search_path`, ACLs) was applied to the local database by `~/chiuba-tools/s1verify/parity.js`; pgcrypto and uuid-ossp live in an `extensions` schema as on Supabase (so `digest()` resolves only through the `extensions` search_path entry, exactly as hosted). Parity check: 76 functions, 0 mismatches.

**Test:** `backend/tests/security/function-permission-matrix.live.test.ts` (11 tests, all pass; registered LIVE; run by `~/chiuba-tools/s1verify/run_matrix.sh`). The fixture list of the 43 signatures is `backend/tests/fixtures/security/exposed_functions_chiuba_dev_2026-10-31.json`.

| What is proved | Result |
|---|---|
| Precondition: all 43 exist and are executable by PUBLIC, anon, authenticated and service_role; definer flags and `search_path` equal Chiuba-dev | pass |
| Baseline: all 24 callable (non-trigger) signatures run as `service_role` in rolled-back transactions with purpose-built fixtures (wallet, ledger credit/debit, contribution split, platform fee charge/reversal/expense, payout with debt repayment, EF voluntary repayment, chain integrity, three detectors, ingestion, admit/join/leave/remove-leader/transfer-leadership, both `create_group_with_pool` overloads, migrated group, onboarding, account deletion) | 23 executed (several return the function's own business answer, e.g. `not_pending`, `already_started`); the 10-argument `create_group_with_pool` is uncallable for everyone (see below); all recorded |
| After applying the proposal: anon, authenticated and PUBLIC hold no EXECUTE on any of the 42 swept functions | pass |
| After: anonymous and authenticated calls are refused by the database (`permission denied for function`) for every one of the 42, without the body running | pass |
| After: `service_role` keeps EXECUTE on all 43 and every one of the 24 behaves **identically** to its baseline (same successes, same business refusals; no permission or `search_path` regression) | pass |
| `rls_auto_enable` (event trigger) is excluded: grants unchanged, not directly callable | pass |
| Trigger functions: not executable by API roles, still fire for table writes; calling one directly fails only because it is a trigger | pass |
| Default privileges: a function created after the migration is not executable by anon/authenticated and is by service_role | pass |
| Rollback restores a digest of every function (ACL, config, body) **exactly**, and re-opens the defaults; snapshot table kept | pass |
| Re-apply after rollback is idempotent | pass |

Also: the PGlite proposal test gained the event-trigger exclusion case (10/10), and `stage1_protection_verification.sql` now excludes event-trigger functions from its "no public function executable by anon/authenticated" check.

**Matrix of the 43 (the full per-function table, with callers, is `r053_function_inventory_43.csv`):** 1 event trigger (`rls_auto_enable`: excluded), 18 trigger functions (API roles lose EXECUTE; triggers keep firing), 24 callable functions (all exercised above). Finding: the **10-argument form of `create_group_with_pool` cannot be called by anyone**, because the 11-argument overload's defaulted `p_location` makes the call ambiguous (SQLSTATE 42725) before any permission check. The backend must (and does) pass the 11th argument. The ambiguity is pinned in the test; the 10-argument overload is a candidate for removal later (not proposed now).

**Auth hooks, dashboard webhooks and Edge Functions (read-only inspection of Chiuba-dev):** Edge Functions: none deployed (`supabase functions list` returned an empty list). Database webhooks: the `pg_net` and `supabase_functions` schemas do not exist and no trigger in any schema references an HTTP call. Auth hooks: no public function takes a single `jsonb` event or carries a hook name; the repository's `supabase/config.toml` has every `[auth.hook.*]` block commented out; no public function grants EXECUTE to `supabase_auth_admin` explicitly. Extensions installed: pg_graphql, pg_stat_statements, pgcrypto, plpgsql, supabase_vault, uuid-ossp (no pg_cron, no pg_net). **Not verifiable from SQL:** the hosted dashboard's own hook settings (a hook configured only in the dashboard would have to point at a public function, and none qualifies, so the revoke cannot break one). Recommended: look at Dashboard → Authentication → Hooks once before applying.
**Verdict:** the migration remains ready and **not applied**. Exact files are unchanged apart from the event-trigger exclusion made earlier in this phase (previous text preserved in `supabase/proposed/superseded/`).

## 2. Transaction-status guard: exact design

**Defect being closed.** `process_group_contribution_split` (and `process_wallet_transfer`, `process_group_payout_with_debt_repayment`, `process_emergency_fund_debt_voluntary_repayment`) never read `transactions`. A request delayed in flight can reach the database after the reconciler decided the transaction failed and the money would still move, leaving a failed transaction that owns ledger entries. The client has no deadline for writes and the database limit is 8 s, so a long stall is possible.

**Design (additive; the frozen functions are not edited):**
1. `guard_transaction_for_movement(tx, expected_type)`: `SELECT … FROM transactions WHERE id = tx FOR UPDATE` (the row lock is held to the end of the caller's transaction); refuses with SQLSTATE `CG001` not found, `CG002` not open (status is not `pending`/`processing`, or wrong type), `CG003` held for manual review (`metadata.requiresManualReview`), `CG004` ledger entries already exist for it.
2. Four wrappers `guarded_process_*` (same arguments, same results) call the guard and then the frozen function **in the same transaction**: contribution split, wallet transfer, payout with debt repayment, EF voluntary repayment.
3. `reconcile_fail_transaction_if_no_ledger(tx)`: the reconciler's atomic decision. Takes the same lock, re-reads the ledger under it, and returns `failed`, `has_ledger` (refused) or `not_pending`.
4. Only `service_role` may execute them. Rollback drops the six functions.
Deliberately not covered: `process_ledger_credit/debit` (multi-step transactions legitimately already hold entries and receive compensating credits), the fee functions (fee transaction inserted as success first).
Files: `supabase/proposed/20261031130000_transaction_status_guard.sql` and `.down.sql` (not in `supabase/migrations`). **Adoption needs separate approval** because it requires (a) applying the migration, (b) changing the four backend call sites in `ledger.ts` to call the wrappers and mapping `CG00x` to existing outcomes, and (c) switching the reconciliation job's failure branch to the new function. These touch frozen Wallet & Ledger and Group Savings code, so none is done.

How each required property is met:
| Property | Mechanism |
|---|---|
| FAILED / reconciliation-required cannot initiate a movement | CG002 / CG003 |
| Locked and checked atomically with the movement | the row lock and the movement share one database transaction |
| Concurrent requests cannot both execute | the second blocks on the lock, then sees the ledger entries (CG004) |
| A successful movement cannot execute again | CG004 while still pending; CG002 once success |
| A delayed request after reconciliation cannot bypass | reconciler and mover contend for the same lock; whichever is second sees the other's result |
| Existing valid flows stay compatible | identical arguments and results; verified equal to the frozen function's balances and entries |

## 3. Real-PostgreSQL tests (run: 13 of 13 pass)
`backend/tests/security/transaction-status-guard.live.test.ts` (LIVE; separate `psql` sessions give real lock waits): valid flow equals the frozen function; delayed request after FAILED refused with no entry and no balance change; manual-review hold refused; replay after success refused (twice, before and after the status update); wrong type, missing transaction, `processing`; **simultaneous identical requests** (second waited >1 s, then refused; money moved once); **reconciler first, delayed request waits then refused**; **movement first, reconciler waits and refuses to mark failed (`has_ledger`)**; operator state change honoured; rollback on insufficient funds leaves the transaction open and a retry succeeds exactly once; the other three wrappers; API roles refused; the six frozen money functions are byte-identical before and after (digest) and the rollback removes only the six new functions.

## 4. The 55 pending records: second review
Files: `PENDING_SECOND_REVIEW.md` and `pending_second_review_55_records.csv` (the first CSV is preserved unchanged). Groups: **A 22** EF repayments with a complete ledger movement (NGN 22,000; propose success), **B 17** contributions with no ledger entry (propose failed + release the 2 claims that exist; NGN 452,000), **C 16** EF repayments with no ledger entry (propose failed). **New finding:** all 55 are test data on direct evidence (initiating accounts are `zz-test-…@chiuba.test` identities in `ZZ_TEST_*` groups, references carry `RACEB`/`ZZT-CAP`/`ZZEFR` markers; one initiating user row no longer exists); the first review's "15 not test data" came from missing group names, not from real customers. No settlement or claim release was performed.

## 5. Counters and downstream intelligence (read-only preview)
Members whose stored counters differ from what their successful transactions imply: **48 of 2,922** (re-measured). All 48 are test users in 33 `ZZ_TEST_*` groups; every one is **exactly one contribution short** (sum +48 contributions, +NGN 975,000; amounts 1,000/2,000/20,000/30,000/50,000); none is higher, none has missed contributions. 15 are leaders and 17 members of dissolved groups, 4 leaders of active and 12 members of forming groups. 6 have a streak above zero and 25 already have paid cycle rows (so the cycle table is already right; only `group_members.total_contributions_made` and `total_amount_contributed` lag).
Settling the 55 pending records does **not** change any of these counters (the money-reconciliation code writes only the transaction status, cycle rows for settled contributions, and claim releases; it never writes `group_members` counters, and no pending contribution has ledger entries). A recompute is a separate, optional policy action.
If the 48 were recomputed (not proposed now): readers are `groupBehavior.ts` (completion and streak ratios), `groupHealth.ts` (group totals, not member totals), `payoutEngine.ts`/`payoutRanking` (`completedContributionHistory`), `rules.ts` (reliability and free-rider checks), `signals.ts`, `groupReputation.ts` and the analytics and admin dashboards. Because every affected group is a test group and the change is +1, impact on real Trust, Group Health and ranking is nil; within the test groups, the 16 non-dissolved ones would gain one contribution of history for ranking inputs. Trust, Group Health and ranking are frozen and are not recomputed by this phase.

## 6. The three duplicate ledger triples (read-only)
| # | Transaction | Account | What happened | Real or test | Legitimate? |
|---|---|---|---|---|---|
| 1 | `WDR-1785938509891-6CH9WX` (withdrawal NGN 1,000, now `reversed`, 2026-08-05) | `mfb_mirror` credit | the mirror was credited twice, 1 second apart (14:01:56 and 14:01:57), balance 4,777 → 5,777 → 6,777; the transaction's only other mirror entry is the original debit | pre-hardening test withdrawal | **No: a genuine double mirror credit**; `mfb_mirror` is overstated by NGN 1,000 versus its liquidity-event history (`checkMfbMirror` is the check that should see it; it compares against `liquidity_events`, which also recorded two events) |
| 2 and 3 | `RPCTEST-1785912566.890798` (fee tx NGN 10, 2026-08-05, "RPCTEST" = a hand test of the fee RPC) | `user_main` debit and `chiuba_operating` credit | two calls of `process_platform_fee_charge` on the same fee transaction, amounts 10 then 1, 2 min 26 s apart | manual RPC test | **Not an accident of the same movement**: different amounts at different times |
Neither pattern reproduced in later data. The mirror write (`treasury.ts`) is "best effort" and passes the money transaction's id with no idempotency key, so two liquidity events for one transaction (for example an automatic reversal and an admin reversal) each post a mirror entry.

**Prevention proposal (nothing applied; no unique index; no deletion or edit):**
1. A blanket unique index on (transaction, account, direction) is **wrong**: legitimate multi-step transactions (a withdrawal debited then reversed, fee corrections, the guard's own flows) hold several entries per account.
2. Ledger functions' one-shot cases are already covered by the guard (CG004).
3. For the mirror and fee paths, add an optional deterministic `movement_key` to the ledger write (a nullable column with a partial unique index `WHERE movement_key IS NOT NULL`), populated by the mirror (`<liquidity_event_id>`) and fee-charge callers. Existing rows and callers are untouched; legitimate repeated entries without a key are still allowed. This changes frozen ledger functions and so needs its own review and approval.
4. Meanwhile add a report-only 9th reconciliation check "repeated movement on one transaction/account/direction" with an allow-list for the two known historic cases, so new duplicates are seen the night they happen.
The two historic cases should be documented as known test artefacts rather than corrected (corrections must be compensating entries, never edits).

## 7. External scheduler heartbeat
Moved (2026-10-31) into the single operations document: `docs/OPS_DASHBOARD_ARCHITECTURE.md`, section "Operational monitoring and accountability requirements". No separate plan is kept here.

## 8. Remaining decisions requiring founder approval
1. Apply the R-053 migration to Chiuba-dev (after glancing at Dashboard → Authentication → Hooks).
2. Adopt the transaction-status guard (apply migration, switch four call sites and the reconciler to it), including permission to touch the frozen Wallet & Ledger / Group Savings code paths.
3. Settle the 55 test records (22 success, 33 failed with 2 claim releases), or leave them.
4. Ten-minute-rule option, and whether the stalled-request lease should be shortened/lengthened once the guard exists (the guard removes the safety dependency on the lease).
5. Counter recompute policy for the 48 test members (recompute or leave).
6. Duplicate-entry prevention: `movement_key` approach and the report-only reconciliation check; whether to remove the unusable 10-argument `create_group_with_pool`.
7. Heartbeat: monitoring service/account, the three named roles, restart responsibility.
8. Standing: backup/PITR subscription is already decided and remains a HIGH-PRIORITY PRE-LAUNCH BLOCKER; nothing here changes it.

# Money movement and financial integrity: discovery, flow map and gap register

Started 2026-11-09 (Stages A to C of the programme). Branch `expo-sdk-57-upgrade`, HEAD `de50f68` (the audit foundation is committed and pushed; the programme brief's "uncommitted / 636fd17" was out of date). Everything in this document was established by **read-only** inspection: source, the local disposable PostgreSQL, and read-only queries on Chiuba-dev (`pjvspgmciblnmmulkena`). No production, no live VFD, `VFD_MOCK_MODE=true`, `OTP_MOCK_MODE=true`. Evidence level is stated on every claim: **[code]** read in source, **[local]** disposable PostgreSQL, **[dev]** read-only query on Chiuba-dev.

## 1. The architecture as it actually is (one funnel)

**Every balance change passes through ten database functions called only from `backend/src/lib/ledger.ts`** [code]: `process_ledger_credit`, `process_ledger_debit`, `process_wallet_transfer`, `process_group_contribution_split`, `process_group_payout_with_debt_repayment`, `process_emergency_fund_debt_voluntary_repayment`, `process_platform_fee_charge`, `process_platform_fee_reversal`, `process_platform_expense`, and the five `guarded_*` wrappers that add the transaction-status guard (CG001-CG004). A grep for direct writes found none to `ledger_entries` and only two `accounts` updates, both `account_status` (freeze / unfreeze) [code]. The ledger is append-only and hash-chained (`trg_prevent_ledger_mutation`, `entry_hash` present on every entry, `ledger_entries_movement_key_uniq` blocks a repeated movement) [dev]. So the question "do different routes implement separate money-movement logic?" has a good answer: **no, they share one funnel; they differ only in what happens around it** (claim, provider call, recovery).

Six account types exist (`user_main`, `group_pool`, `group_emergency_fund`, `chiuba_operating`, `mfb_mirror`, `suspense`), so customer, group, Emergency Fund, company and suspense money are separate accounts [dev].

## 2. Complete money-flow inventory

Common front door for customer-initiated flows: `auditMoneyMovement` (required attempt record), `blockDuringMaintenance`, `requireBoundDevice`, `requirePinVerified`, `requireDeviceSignature`, `requireTransactionAuthorisation(<purpose>)` [code, wallet.ts / utilities.ts]. Then rules (`enforceRules`), an idempotent transaction claim (`insertIdempotentTransaction`, client or server key), then the flow below.

| # | Flow | Trigger | Ledger path | Provider | Recovery / uncertainty handling | Notes |
|---|---|---|---|---|---|---|
| A1 | Deposit by bank transfer (provider webhook) | webhook, static auth header | `process_ledger_credit` to `user_main`, after a compare-and-set claim on the deposit transaction | VFD notification (mock-shaped today) | claim lease (5 min), stale-staging takeover, ledger re-read before posting, duplicate delivery returns `alreadyProcessed` | webhooks.ts |
| A2 | Unsolicited inbound credit | webhook with `account_number`, no reference | `process_ledger_credit` to the owning user account | as above | same claim pattern | real VFD field names unconfirmed |
| A3 | Unmatched credit to Suspense | inbound credit with no matching account | credit to `suspense` (real transaction + entry) | as above | admin resolve: `guarded_process_wallet_transfer` suspense to user; admin refund: debit suspense; `suspense_age` check | no signals fire on staging |
| A4 | Synchronous deposit | `POST /wallet/deposit` | `process_ledger_credit` | `paymentProvider.deposit` | idempotent replay | **mock-only in effect**: live `deposit()` is a TODO and production boot refuses `VFD_MOCK_MODE != false` (env.ts) [code] |
| B1 | Internal wallet transfer | `POST /wallet/transfer` | `guarded_process_wallet_transfer` user to user | none | idempotency, atomic RPC | pure ledger-to-ledger |
| B2 | External transfer / withdrawal | `POST /wallet/transfer`, `/wallet/withdraw` | debit first (`guarded_process_ledger_debit_first`), fee via `process_platform_fee_charge` on success, compensating credit on failure | `transfer` | 3-way classification success / failed / unknown; unknown keeps the debit and is resolved by `outward_payment_resolution` (checkStatus), never auto-reversed; double-failure job `stranded_transaction_recovery` | outwardPayments.ts |
| B3 | Airtime, data, bill (electricity, TV, betting) | `POST /utilities/*` | same as B2 | `buyAirtime` / `buyData` / `payBill` | same as B2 | betting uses type `bill` |
| B4 | Scheduled airtime | job `scheduled_payments` | same as B3, system actor, `auditSystemMovement` | mock | schedule fingerprint, replay checks | |
| B5 | Manual-review withdrawal release | admin release | debit then provider, `withdrawalRelease.ts` | `transfer` | same as B2 | |
| C1 | Group contribution | `POST /groups/contribute` | `guarded_process_group_contribution_split`: member to pool 97% and Emergency Fund 3%; platform fee 100 via `process_platform_fee_charge` | none | atomic duplicate guard (`group_cycle_contributions.transaction_id IS NULL` claim), idempotent replay | |
| C2 | Group payout | job `group_automatic_payouts` | `transferBetweenAccounts` pool to recipient, or `guarded_process_group_payout_with_debt_repayment` when the recipient owes Emergency Fund debt | none | deterministic keys, ledger-existence self-heal, `group_money_outcome_reconciliation` | |
| C3 | Emergency Fund shortfall cover (disbursement) | payout engine | `transferBetweenAccounts` EF to pool | none | creates `group_emergency_fund_debts` row | debt must be backed by this movement |
| C4 | Emergency Fund repayment (voluntary / by payout deduction) | `POST /groups/emergency-fund/repay`, payout | `guarded_process_emergency_fund_debt_voluntary_repayment` / payout RPC | none | `repaid_amount` and repayment rows in the same transaction | |
| C5 | Group dissolution refund | admin | `transferBetweenAccounts` pool to members | none | atomic per refund | failed refund spends its key (D-S1-04) |
| D1 | Platform fee, fee reversal | with B2/B3/C1 | `process_platform_fee_charge` / `_reversal` to `chiuba_operating` | none | `feeReversal.ts`, double-reversal rejected | |
| D2 | Referral reward, chargeback refund, admin transaction reversal | system / admin | `process_platform_expense` from `chiuba_operating` | none | `transaction_reversals.transaction_id` UNIQUE, atomic claim | `chiuba_operating` may go negative by design |
| D3 | Treasury mirror | `recordLiquidityEvent` | ledger post to `mfb_mirror` with a movement key | none | failure is only logged (design gap N6) | |
| D4 | Developer-edition money | dev tools only | `creditAccount` | none | refused outside development | not a production flow |

Recovery jobs on the money path [code, scheduler.ts]: `scheduled_payments`, `group_automatic_payouts`, `outward_payment_resolution`, `stranded_transaction_recovery`, `group_money_outcome_reconciliation`, `settlement_batch_processing`, `ledger_invariants`, the grouped reconciliation jobs and `reconciliation_coverage_watchdog`, plus this programme's predecessor `audit_outcome_check`.

**Bypass check.** No flow reaches the ledger outside the funnel [code]. Two flows legitimately skip a *provider* step (all internal ones) and one skips the *customer* front door (webhooks, system jobs), which is why they carry the webhook / scheduler actor and their own claims. The customer-visible side maps outcomes correctly: success only on a real success, `processing` tells the customer not to retry, a held payment says nothing left the wallet (`src/lib/transferOutcome.ts`, `purchaseOutcome.ts`) [code].

## 3. Outcome vocabularies (there is no single canonical model today)

| Where | Values |
|---|---|
| `transactions.status` (enum) | pending, processing, success, failed, reversed |
| `transaction_attempts.status` | initiated, validated, failed, completed |
| `operational_outcomes.status` | success, failed, pending, reversed, partially_completed, recovered, pending_review |
| `payment_references.status` | pending, success, failed |
| provider result (`ProviderResult.status`) | success, failed, pending; thrown `ProviderNotSentError` (provably not sent) or anything else (unknown) |
| uncertainty marker | `transactions.metadata.providerOutcome = unknown / resolved_*`, `requiresManualReview` |
| audit outcome (audit foundation) | attempted, succeeded, failed, rejected, reversed, pending, unknown |

The nine outcomes the programme asks for (initiated, authorised, submitted, pending, succeeded, failed, rejected, reversed, unknown) are all derivable from existing evidence, but **no function does the derivation**, and the database enum cannot express `unknown`, `rejected`, `authorised` or `submitted`. Design (Stage C): a read-only derived mapping, no change to the frozen status enum.

## 4. Live invariants, run now (read-only)

Method: `inv_pack*.sql` run on Chiuba-dev and on the local copy. "real" = initiator not a `ZZ_TEST` profile (the reconciliation engine's own convention).

| Invariant | Chiuba-dev [dev] | Verdict |
|---|---|---|
| Rows | 19,044 ledger entries; 16,217 transactions; 11,500 accounts | |
| Sum of balances vs ledger net | 190,237,408 vs 189,725,753; **difference 511,655 on 23 `user_main` accounts** | exactly the known A1 (10 accounts, 500,000) + A2 (13 accounts, 11,655); historical test data |
| Entries with null / unknown transaction | 0 | OK |
| Duplicate idempotency keys / duplicate provider references | 0 / 0 | OK |
| Duplicate ledger triples (txn, account, type) | **3 groups** | historical, test, 2026-08-05 |
| Entries with wrong arithmetic | **15** | the 13 forged fixture accounts (2026-09-21) |
| Hash-chain continuity breaks | **2** | same fixtures |
| Negative balances | only `chiuba_operating` = -86,076 | by design |
| Success / reversed transactions with no ledger entry | **4,788** (4,787 test, 1 orphan deposit) | historical; see section 6 |
| Pending / processing | 255 (all older than 24 h; 254 test initiators; the "real" payout `ZZPAY-1785960161267` is a test row) | none real |
| ...of which **already have ledger entries** | **53 (payout 36, withdrawal 16, transfer 1), ₦178,400, all test** | the crash window "ledger posted, status not finalised"; each type has a recovery job, proven in Stage E |
| EF debts | 2,576; `repaid_amount` equals the sum of repayments on all; every repayment has a transaction with ledger entries | OK |
| EF debts whose disbursement has no ledger entry | **1,542** (all in `ZZ_TEST` groups) | unproven debts; nothing prevents a new one (migration not applied) |
| Suspense | balance **₦320,002**; 19 credits ₦333,643 never released, oldest 2026-07-16; 13,641 released or refunded | test deposits; process exists |
| `mfb_mirror` | balance 19; variance to its liquidity-event history 641,348 | design gap N6 |
| Reconciliation | last completed run **2026-10-09**; 174 runs; 4,273 resolved; 121 open; `settlement_states` 219 reconciled / 373 unreconciled | not running in dev |
| `payment_references` / `external_statements` | 193 | external statements are built from our own references (section 5) |

The local copy shows the same shape plus extra test activity (it is a disposable copy, not authoritative).

## 5. Reconciliation: what exists and what is missing

Existing [code, reconciliation.ts, 2,412 lines]: 11 required checks (`ledger_balance`, `transaction_state`, `group_pool`, `provider_settlement`, `unbalanced_transaction`, `hash_chain_integrity`, `emergency_fund_debt`, `mfb_mirror`, `external_partner_balance`, `suspense_age`, `reserve_reconciliation`), grouped scheduled runs with deadlines, a single-active-run lock with stale recovery, a coverage watchdog, a derivability check (balance recomputed from entries), a test-fixture exclusion, per-subject de-duplication, paginated reads, `settlement_states` as an independent verdict. Resolution is `resolveMismatch(id, by, reason)`: sets `resolved=true` and writes an `audit_logs` row.

Missing or weak:
1. **No provider-to-internal completeness direction.** `provider_settlement` asks the provider about each reference *we hold* (`checkStatus`); a provider-side credit or debit we never recorded is found only if its webhook arrived. No statement or settlement-file ingestion (the VFD `accountTransactions` client function exists but is unused). In mock mode every check returns a synthetic success. [code]
2. **Exception workflow is thin.** `reconciliation_mismatches` has only `resolved`, `severity`, `created_at`: no owner, no investigating state, no resolution category, no resolver or time in the row (the reason lives in `audit_logs`). Age is computable, not reported. The per-subject key migration is unapplied (section 7).
3. **`external_partner_balance`** compares Chiuba's customer total with the provider balance, but in mock mode the provider balance is 0 and the 22 findings are labelled mock; it cannot be verified without a real balance.
4. **`mfb_mirror`** compares the mirror with its own event history only (self-consistency).
5. Dev has not run reconciliation since 2026-10-09 (nothing runs the scheduler against it). The production schedule is real (groups and a watchdog) but unproven on a fresh database.

## 6. Historical findings: re-checked against Chiuba-dev today

| # | Brief's item | Current status [dev] | Money at risk? | Evidence / note |
|---|---|---|---|---|
| 1 | Seven orphan-deposit findings (one exception) | **CLOSED as a documented historical exception (D-MF-03, closed 2026-11-10, independently reviewed 2026-11-11; all seven findings `resolved = true`, re-verified read-only on Chiuba-dev 2026-11-16, `docs/evidence/money_movement_closure/financial_integrity_privilege_boundary_2026-11-16.md` section 6). No ledger entry or customer data was created or changed.** Original status when this row was written: *Open, 7 findings = 1 transaction*: `a895a19a-9fca-4db4-bbc2-17d0a8603a97`, ₦5,000 mock deposit 2026-07-12, owning account hard-deleted before the 2026-07-16 immutability trigger | No (mock, ₦0 customer money) | `docs/evidence/ev_g.tsv`; the only success-with-no-ledger row with a real-looking initiator |
| 2 | Six Emergency Fund account findings | **Open but stale**: all six groups now own both accounts (₦0); the check no longer raises them | No | `ev_n2.tsv` |
| 3 | 74 repayment-log mismatches | **Open (74)** | Not quantifiable | all concern 29 debts that no longer exist (test deletion); the table had no delete guard (still none besides evidence triggers) |
| 4 | 29 missing Emergency Fund debt records | **Same 29 debts as item 3**, do not double count | No | `ev_n3.tsv` |
| 5 | 12 bank-mirror / liquidity findings | **Open (12)** | Not customer money | design gap N6: variance 641,348 = 638,900 + 7,000 refused debits - 4,554 skipped credits +/- 2; plus 83,750 of pre-mirror events and no opening balance |
| 6 | 3 duplicate ledger triples | **Still present (3)**; going forward blocked by `ledger_entries_movement_key_uniq` | No (test, 2026-08-05) | the proposed partial unique index on the triple is unapplied |
| 7 | 55 pending records (22 with ledger, 33 without) | **Resolved 2026-10-31: 55 of 55 (22 success, 33 failed)** | No | `LEDGER_AND_COUNTER_FINDINGS.md` A. **Today there are 255 other pending test rows (53 with ledger entries)** that are a new population, not the 55 |
| 8 | 48 counter mismatches | **Unchanged**: 48 members, all test users; ledger-backed shortfall 38 contributions / ₦775,000; counters left untouched by decision | No | `LEDGER_AND_COUNTER_FINDINGS.md` C |
| N1 | "Twelve reconciliation findings untouched" (notebook) | **= the twelve bank-mirror findings (item 5).** Total open findings are 121, none executed: 74 + 22 + 12 + 6 + 5 + 2 | | do not read it as twelve extra items |
| N2 | "Database protection migration" (notebook) | **Not applied anywhere.** Best match: `supabase/proposed/20261028000000_ef_debt_integrity.sql` (Emergency Fund debt integrity). Two siblings are also unapplied: `20261026000000_ledger_integrity_guards.sql` and `20261027000000_reconciliation_subject_key.sql`. Confirmed on Chiuba-dev and local: no `trg_ef_debt_integrity`, no `ledger_entries_no_duplicate_posting`, no `subject_key` column | **Yes, structurally** (see GAP-03, GAP-04) | the note does not name the file; if it meant another migration please say so |
| N3 | "Potential financial loss" | **No customer loss found.** Every pending, orphan, unproven or unbalanced row traced is test data; the amounts are in section 4. The structural exposures that *could* cause loss in production are GAP-03, GAP-04, GAP-05 and the unbuilt provider path | | |

New findings (not in the brief): 15 wrong-arithmetic entries and 2 chain breaks (the A2 fixtures); 23 accounts whose balance differs from the ledger by ₦511,655 (A1 + A2); 4,788 success-without-ledger rows (A3); 1,542 unproven EF debts; Suspense ₦320,002; the 53 pending-with-ledger rows. All are test data on Chiuba-dev; none has been changed.

## 7. Gap register (ranked)

Severity: **C** critical for a real-money pilot, **H** high, **M** medium, **L** low. Class: **D** defect, **M** missing capability, **X** externally blocked, **P** needs a founder policy decision, **H** historical data.

| ID | Sev | Class | Gap | Evidence | Closable locally? |
|---|---|---|---|---|---|
| G-01 | C | X | The real VFD provider does not exist: every live method is a TODO; real money cannot enter or leave. Real webhook field names and TSQ shapes unconfirmed (D-S1-08). | VFDPaymentProvider.ts [code] | No (VFD access and written answers) |
| G-02 | H | M | No function mapped VFD's documented codes to the outcome model. | VFD_API_REFERENCE section 4 | **CLOSED LOCALLY (not wired):** `lib/payments/vfdStatus.ts`: `classifyVfdTransferStatus`, `classifyVfdBillStatus`, `combineProviderEvidence`, `compareProviderAmount`, `classifyVfdWebhookPayload`. 69 tests pass (every documented code is checked against the parsed table in the VFD document; properties: success only for `00` / `26`; pending, absent, undocumented, contradictory = unknown; a failure counts only from a status query). Wiring needs D-S1-06 + VFD access. |
| G-03 | H | D | The ten money functions accepted fractional amounts and rounded silently. | local reproduction | **CLOSED on Chiuba-dev 2026-11-10 (VERIFIED ON CHIUBA-DEV):** `20261111110000_ledger_integrity_guards.sql`, regenerated from the actual hosted definitions (security settings kept; generator proof that the hosted text is present line for line and the only additions are the whole-naira checks). Refuses zero, negative, fractional, forged and duplicate postings; legitimate transfers still work; fund segregation enforced. One rule corrected after testing real flows: `group_pool` may fund a `refund` (group dissolution). Rollback proven byte-identical on the local mirror. The optional payment-reference uniqueness index was left out. |
| G-04 | H | M / P | Nothing prevented an Emergency Fund debt without a proven disbursement. | catalog | **CLOSED on Chiuba-dev 2026-11-10 (VERIFIED ON CHIUBA-DEV):** `20261111120000_ef_debt_integrity.sql` (adopted from the proposal with a fixed `search_path` and revoked API grants). Refuses an unproven debt, repaying an unproven debt and deleting a debt; no data changed (2,576 debts before and after); the 15 passing Emergency Fund live tests are unchanged (the same single scenario fails at the clean baseline). |
| G-05 | H | M / P | `transactions.status` has no transition guard or ledger tie. | catalog | **Detection applied to Chiuba-dev (VERIFIED ON CHIUBA-DEV):** `canonical_transaction_outcome()` and `money_integrity_report()` (`20261111100000`). A transition trigger remains a frozen-engine change (D-MF-06, recommended after a pilot rehearsal). |
| G-06 | H | M | Reconciliation has not run on Chiuba-dev since 2026-10-09; a pilot needs proof of the nightly schedule on a clean database. | runs table [dev] | Partly (local run + schedule test) |
| G-07 | H | X / M | No provider-to-internal completeness reconciliation. | reconciliation.ts [code] | **BUILT LOCALLY, verified on local PostgreSQL with fixtures (not on Chiuba-dev: D-MF-13; not on real data: BLOCKED BY EXTERNAL DEPENDENCY).** Statement tables, nine finding kinds, repeatable runs, operator queue, VFD-documented-shape adapter. Exact missing VFD information is listed in the provider-reconciliation note. |
| G-08 | M | M | Raw inbound webhook payloads are not preserved immutably: `payment_references.response_payload` is overwritten by each delivery; the audit row carries no payload. | webhooks.ts [code] | Additive table; hooking the frozen route needs approval |
| G-09 | M | M | Exception workflow: no owner, state, category, resolver or time on a finding; no aged-discrepancy report; subject-key migration unapplied. | schema [dev] | **Ageing report built** (`reconciliation.oldest_open_finding_days`, severity counts, hours since the last completed run). Workflow columns still need a migration (not built). |
| G-10 | M | H | 121 open historical findings and the derivability breaks (section 6). Dispositions were written 2026-10-26/27 and **never approved or executed**. | docs; counts [dev] | Documentation only; executing needs approval |
| G-11 | M | D | Crash windows must be proven recoverable for each type. | counts | **RE-TESTED 2026-11-10 (see section 13):** contributions, Emergency Fund cover, outward payments and group dissolution refunds recover as designed; **payouts and held-withdrawal release do not** (G-22, G-23, G-24). |
| G-12 | M | P | `mfb_mirror` cannot represent the provider balance (opening balance, below-zero rule, durable failed posting: options 1 to 4 pending). | `RECONCILIATION_FINDINGS_DISPOSITION` section 5 | No (decision) |
| G-13 | M | P | Who funds `chiuba_operating` (negative -86,076 on dev), opening balances, float policy. | catalog [dev] | No (decision) |
| G-14 | L | M | Suspense ₦320,002 of test items aged since 2026-07-16 sits in dev; production must start clean. | [dev] | **Proven locally:** unmatched credit enters Suspense once with its reference; kobo is staged whole; both appear in the report (`suspense_balance_held`). Resolution / refund paths have their own isolated tests. |
| G-15 | L | M | Group contribution / payout front-end outcome mapping was not reviewed in depth (transfer and purchase mappings were). | [code] | Yes |
| G-16 | L | D | The first full reconciliation on a project with this much test data will be noisy by design (about 3,588 `success_without_ledger`); production must be built from the baseline, not from dev. | docs | n/a |
| G-17 | H | D | Provider-confirmed amount never compared (requested 3,000, confirmed 1,000, credited 3,000). | live reproduction | **FIXED 2026-11-10 (VERIFIED ON LOCAL DATABASE, real routes):** a lower or higher confirmed amount is held in Suspense under a key tied to the deposit, the deposit closes with the reason, the first provider message is kept, an alert is raised; a missing or malformed amount credits nothing, stages nothing and leaves the deposit pending and flagged; an exact confirmation later clears the flag; the outward-payment path holds a success for a different amount for review. Tests: exact, lower, higher, five concurrent deliveries, repeated deliveries, missing, four malformed shapes; plus outward amount hold. Code only: no hosted backend exists to deploy to. |
| G-18 | M | D | The documented VFD payout webhook was not understood; pre-settlement flag ignored. | isolated tests | **FIXED 2026-11-10 (VERIFIED ON LOCAL DATABASE, real routes):** `parseWebhookEvent` reads the documented payout shape (reference inside `data`, code `00`, event name) and never sets a destination account; a pre-settlement credit is `pending` and never credited; a webhook FAILURE is confirmed with the provider's status query before any refund (and a wrong failure webhook that the status query contradicts completes the payment instead of refunding it); payment lookup falls back to our own reference after a timeout. Webhook-first, poller-first, duplicate, simultaneous, out-of-order, contradictory, delayed and malformed cases are tested. |
| G-19 | L | D | The local disposable database differs from Chiuba-dev in one respect for the nine money functions: hosted ones carry `SET search_path TO 'pg_catalog','public','extensions','pg_temp'` (hardening), local ones do not. Logic is identical (diff of `process_ledger_credit`). Local tests therefore exercise the same logic but not the same function settings. | definition diff | Rebuild the local copy from the hosted catalog before the pilot rehearsal. |
| G-20 | M | D | Two older live suites were silently stale (skipped by default): `money-outcome.live` failed 14 of 16 on every run because the route gained `requirePinVerified` after the suite was written (**fixed: harness now stubs it; 16 / 16, 4 of 5 runs, the first run had 2 timing flakes under load**); `monitoring.live` fails 5 of its tests on the older stack and **identically on the clean parent commit** (pre-existing, not investigated further here). | runs against `636fd17` and this tree | monitoring: open. |
| G-21 | L | D | A defensive webhook branch marks a still-pending non-deposit, non-outward transaction `success` without a ledger entry (comment: "none was ever posted"). No flow known to reach it, but it is the exact `success_without_ledger` pattern the detector exists for. | webhooks.ts [code] | Frozen route; note for the approval package. |
| G-22 | M | D | **A payout whose money moved but whose "success" mark failed stays `pending` forever.** The failed mark does not stop the bookkeeping, the group advances to the next cycle, and the payout engine refuses to resume an attempt for an earlier cycle (409); the group-money reconciliation job does not cover `payout`. No money lost or duplicated; the status never says paid. | `money-outcome.live` (`it.fails`) | Needs approval (D-MF-11). |
| G-23 | M | D | **A payout whose request was lost before the database saw it is held for manual review with no way out.** The hold makes the first-debit guard refuse every retry (safe), but the recovery job does not cover payouts and the admin manual-review tools exist for withdrawals only. | `money-outcome.live` (`it.fails`) | Needs approval (D-MF-11). |
| G-24 | H | D | **Releasing a withdrawal held for review fails it.** `releaseHeldWithdrawal` debits while the hold flag is still set; the first-debit guard (2026-11-06) refuses (CG003); the function's error handler then marks the withdrawal `failed` (without checking it is still pending, so a double click could also fail an already-paid one). No money lost; a held withdrawal can only be rejected. | `money-flows-http.live` (characterisation + 4 `it.fails`) | Needs approval (D-MF-12). |
| G-25 | L | M | The local disposable database lacked the hosted function hardening for the nine money functions; it was aligned with Chiuba-dev on 2026-11-10 (definitions and grants), closing G-19 for those functions. | catalog | VERIFIED ON LOCAL DATABASE. |
| G-26 | L | D | `monitoring.live` (reconciliation monitoring on the Stage 1 stack) fails 5 tests, identically on the clean parent commit; `admin-dissolve-refund.live` is intermittently flaky (1 of 4 runs failed 1 to 3 of 6 tests with the guards OFF as well). Neither is caused by this work. | clean-baseline comparison | Open, low. |

## 8. Founder decisions this programme needs (policy, not engineering)

| ID | Decision | Recommendation |
|---|---|---|
| D-MF-01 | Apply `20261028000000_ef_debt_integrity.sql` to Chiuba-dev (and it is the production baseline). | Approve after reviewing the local proof (Stage E). It changes no data and edits no function. |
| D-MF-02 | Regenerate and apply `ledger_integrity_guards` (whole positive naira in the ten money functions; entry-arithmetic trigger). | Approve: closes G-03. Touches frozen ledger functions, so it needs your explicit go. |
| D-MF-03 | Approve or amend the historical-finding dispositions (exceptions for the seven orphan, six stale EF, 74 repayment-log findings; N7 and N6 stay open). | Approve the three "subject no longer exists" exceptions; keep N6 and N7 open until a real provider balance exists. |
| D-MF-04 | `mfb_mirror` design (options 1 + 3 recommended). | Decide before pilot. |
| D-MF-05 | `chiuba_operating` funding and opening-balance policy. | Decide before pilot. |
| D-MF-06 | Add a transition guard on `transactions.status` (frozen engine). | Recommend a detector first; a guard after the pilot rehearsal. |
| D-MF-07 | Age thresholds that make a pending transaction "overdue" per type (VFD says bills 4 to 8 h, transfers 24 h). | Use VFD's stated windows as defaults. |
| D-MF-08 | Retention of raw provider webhook evidence (ties to D-AUD-06). | Keep alongside financial records. |

## 9. Stage D: what was built and proven (local only; nothing applied to Chiuba-dev)

| Item | What | Evidence level |
|---|---|---|
| VFD status mapping | `lib/payments/vfdStatus.ts`, pure, not wired | 69 isolated tests pass + 1 documented `it.fails` (G-18) |
| Money-integrity report + canonical outcome | migration `20261111100000_money_integrity_report.sql` (+ rollback), two read-only SQL functions | SQL suite `tests/transactions/sql/money_integrity.sql` passes (deltas against fixtures; all derivable outcomes; no false alarm for in-flight; run inside a READ ONLY transaction); applied to the **local disposable database only** |
| Operator access | `routes/adminMoneyIntegrity.ts` at `/admin/money-integrity` (`view_money_integrity` or `view_financial_trace`; lifecycle read is a required audit write) | real-HTTP tests: 4 new, file 22 / 22 |
| Money flows end to end | `tests/transactions/money-flows-http.live.test.ts` | 11 pass + 1 documented `it.fails` (G-17), stable over 3 runs; each scenario audited by the integrity report |
| Group money outcomes | `money-outcome.live` harness repaired (one stub) | 16 / 16 on real PostgreSQL with fault injection (see G-20) |
| Stage 1 database protections | transaction-status guard 13, ledger movement key 6, function permission matrix 11 | 30 / 30 on the Stage 1 local stack |
| Proposed protections, rehearsed | EF debt integrity (rolled back, data unchanged); ledger guards (applied, tested, rolled back byte-identically) | local PostgreSQL |

## 10. Test matrix: every money movement and where it is proven

L = disposable PostgreSQL through the real routes / functions; I = isolated unit tests; S = static or SQL. "dev" = Chiuba-dev (read-only checks only in this programme).

| Flow | Success | Failure / reversal | Duplicate / retry | Unknown / delayed / lost | Concurrency | Books balanced |
|---|---|---|---|---|---|---|
| A1/A2 Inbound credit | L | n/a | L (5 simultaneous deliveries = 1 credit; late 6th = no change) | L (409 in-progress then already-processed) | L | L (oracle) |
| A3 Suspense | L (staged once, reference kept, kobo whole) | I (resolve / refund: `suspense-release`) | L | L | I | L (suspense balance shown) |
| A4 Sync deposit | existing live (`audit-evidence`) | | L (idempotency) | | | mock-only in production |
| B1 Internal transfer | L | L (insufficient funds refused, nothing moved) | L (same key twice = one debit) | L (audit fail-closed) | L (claim) | L |
| B2/B3 Withdrawal, airtime, data, bill | L | L (provider failure = one compensating entry, restored, reversed, compensated) | L | L (timeout = unknown, never refunded or resent; later success / failure resolved once; still-pending stays visible) | I (outward-payments, stranded-recovery) | L |
| C1 Contribution | L (money-outcome) | L (DB error = 503, nothing moved) | L (concurrent duplicate = one, 409) | L (lost response, timeout, interruption) | L | L |
| C2 Payout, C3 EF cover | L (EF cover claims) | L | L (claims once) | L (lost response, unknown) | L | L |
| C4 EF repayment | existing isolated + live | I | I | I | I | SQL (report: repaid vs repayments) |
| C5 Dissolution refund | live (admin-dissolve) | I | I | | | |
| D1-D3 Fee, reward, refund, mirror | existing isolated / live | I | L (movement key) | | | L |
| Provider mapping | I (69) | I | I (order- and repeat-insensitive) | I (timeout, pending, contradictory, missing reference, kobo, pre-settlement) | | |
| Reconciliation engine | I (engine, evidence, safeguards) | I | I | I | I | L (new report) |

Gaps in this matrix, stated plainly: payout and withdrawal-release crash windows and the dissolution refund were not re-driven live in this programme; `monitoring.live` is stale (G-20); full live HTTP coverage of group payouts through the scheduler was not built.

## 11. What needs your approval (nothing below was done)

| # | Item | Why |
|---|---|---|
| D-MF-01 | Apply `20261028000000_ef_debt_integrity.sql` to Chiuba-dev | verified locally; closes G-04 |
| D-MF-02 | Regenerate `20261026000000_ledger_integrity_guards.sql` from the hosted function definitions, then apply to Chiuba-dev | rehearsed locally; closes G-03; the current file would abort on Chiuba-dev |
| D-MF-03 | Historical-finding dispositions (section 6) | never approved or executed |
| D-MF-04 / 05 | Mirror design; `chiuba_operating` funding | policy |
| D-MF-06 | Transaction-status transition guard | frozen engine |
| D-MF-09 | Compare the provider-confirmed amount in the deposit-confirmation and outward-resolution paths (G-17), and teach the adapter the payout webhook (G-18) | frozen routes |
| D-MF-10 | Apply `20261111100000_money_integrity_report.sql` to Chiuba-dev (read-only functions) | the migration protocol requires an approved apply; local only so far |

## 13. Status ledger (2026-11-10, execution and closure)

Section 11 above is the pre-approval list and is superseded by this section and by `docs/FOUNDER_DECISION_REGISTER.md` (D-MF-01 to D-MF-14).

| Item | Status | Evidence |
|---|---|---|
| G-17 provider-confirmed amount | VERIFIED ON LOCAL DATABASE (real routes) | `money-flows-http.live` matrix: exact / lower / higher / missing / malformed / retry / concurrent |
| G-18 VFD payout webhook, pre-settlement flag | VERIFIED ON LOCAL DATABASE (real routes) | `vfd-status-mapping.isolated` (80), `outward-payments` (32), `money-flows-http.live` |
| G-03 ledger integrity guards | VERIFIED ON CHIUBA-DEV | `20261111110000`, hosted function hashes compared, counts unchanged |
| G-04 EF debt integrity | VERIFIED ON CHIUBA-DEV | `20261111120000`, 2,576 debts unchanged |
| G-05 status-transition detection | VERIFIED ON CHIUBA-DEV (detection only) | `20261111100000`; guard itself REQUIRES FOUNDER DECISION (D-MF-06) |
| G-07 provider reconciliation | IMPLEMENTED, VERIFIED ON LOCAL DATABASE with fixtures; BLOCKED BY EXTERNAL DEPENDENCY for real data (VFD); apply to Chiuba-dev REQUIRES FOUNDER DECISION (D-MF-13) | `provider_reconciliation.sql`, `provider-statements.isolated`, route tests |
| G-22, G-23 payout stuck states | REQUIRES FOUNDER DECISION (D-MF-11); defect proven, `it.fails` tests ready | `money-outcome.live` |
| G-24 held-withdrawal release fails it | REQUIRES FOUNDER DECISION (D-MF-12); defect proven | `money-flows-http.live` |
| G-26 flaky / stale suites | Open, low | clean-baseline comparison |
| G-27 (new) five live tests forge Emergency Fund debts with fake disbursements | Expected consequence of D-MF-01: the guard refuses exactly what those fixtures do. Tests: `reconciliation/emergency-fund-debt-check` (3), `groupSavings/ownership-attribution` (2). Fixtures need real ledger-backed disbursements; not changed in this programme. | live run, error text "needs a successful, ledger-backed disbursement" |
| Historical findings (121) | Evidence complete; none closed; DEFERRED until D-MF-03 | historical ledger |
| Notification `retry-and-escalation` (2 tests) | Flaky, unrelated (1 of 3 failed on rerun; no notification code touched) | rerun |
| Audit trace secret-scan test | Fixed: the pattern matched the value `"method":"pin"` (a label, not a secret) | 26/26 |
| Static checks | `tsc --noEmit` clean; floating-promise check OK | run 2026-11-10 |
| Isolated suite (completed 2026-11-10) | **180 files, 3,039 tests, 0 failed** (first 50 files 790/790 in two batches of 25; remaining 130 files 2,249/2,249 in 11 batches of 12, one process at a time) | `reg/iso3` (batches 000-001) and `reg/iso4` |
| G-27 fixtures (2026-11-10) | **FIXED, VERIFIED LOCAL DATABASE: 9/9** (`emergency-fund-debt-check` 3, `ownership-attribution` 6). Guard NOT weakened. New helper `tests/helpers/efBackedDisbursement.ts` posts a real ledger-backed disbursement (movement posted while pending, then marked success). One scenario changed meaning: the "orphaned reference" case can no longer be manufactured because the database refuses it, so that test now asserts the refusal. | live run |

## 14. Five-phase programme: investigation results and approval packages (2026-11-10)

Nothing in this section changed protected (frozen) code. Each package below is a proposal waiting for approval.

### Phase 1: money-movement engine

**G-24 (held withdrawal release), D-MF-12.** Root cause confirmed in `lib/withdrawalRelease.ts`: `releaseHeldWithdrawal` reads the held transaction (pending plus `metadata.requiresManualReview`), then calls `debitAccount(... firstMovementGuard: true)` while that flag is still set; the guard (CG003) refuses; the `catch` at lines 81-85 then marks the withdrawal `failed` unconditionally. Proposed change (2 edits, one file):
1. Before the debit, clear the hold by a compare-and-set on the transaction row (`requiresManualReview:false`, `releasedBy`, `releasedAt`; the staff decision stays in the audit record) where `status='pending'` and the flag is still set; if zero rows match, stop ("already released or no longer held").
2. In the `catch`, fail the withdrawal only if it is still `pending` AND the ledger shows no entry for it; otherwise leave it and report. A double click then fails at step 1 and can neither debit twice nor fail a paid withdrawal.
Risk: low; the debit, provider call, reversal and fee code are untouched. Tests ready (4 `it.fails` in `money-flows-http.live`) flip to must-pass.

**G-22 and G-23 (stuck payouts), D-MF-11.** Root cause for G-22 confirmed in `lib/payoutEngine.ts` lines 674-699: the "success" mark, member flag, group counter and cycle row are written by `Promise.all` of unchecked updates (the client returns `{error}`, it does not throw), so a failed status write is ignored and the cycle advances at line 699; `decidePayoutResume` then refuses an attempt whose cycle is not the group's current cycle, so the payout stays pending forever. Proposed change:
1. Check the result of the status write; if it failed, do not advance the cycle (the existing resume path, which reads the ledger and pays nobody twice, then completes it on the next run).
2. Extend `reconcileUnresolvedGroupMoney` (it already settles contributions and EF movements purely from the ledger, compare-and-set, never repeating a movement) to cover `payout`: all expected entries present: mark success; none after the lease: release the hold only if the first-debit guard's hold was the cause, so the engine retries the SAME transaction; partial or unreadable: left for investigation and paged.
Open detail: the expected ledger-entry count for a payout varies when debt is deducted (extra EF-repayment entries), so the check must derive it per transaction from metadata, not use a fixed number.
Risk: medium (frozen group-savings recovery). Tests ready (2 `it.fails`).

**Additional lifecycle review (genuine findings only):** no new defect beyond G-22/23/24 was found in contributions, EF cover, dissolution refunds or outward payments; those recover as designed (re-driven live). Not re-driven this session: scheduled airtime and EF debt repayment crash windows (covered by earlier passes only).

### Phase 2: financial integrity

**D-MF-06 (prevent success without ledger evidence).** Inventory: about 20 application writers set `transactions.status='success'` (wallet.ts x3, utilities.ts, groups.ts, webhooks.ts x5, payoutEngine x2, withdrawalRelease, emergencyFundDebt, adminGroupDissolution x2, outwardPayments x2, groupMoneyReconciliation, devEdition/simulation); none is a database function. Key architectural fact: several paths INSERT the transaction as `success` BEFORE the ledger posts (the fee and reversal rows in `withdrawalRelease.ts` lines 109-123 and 167-172, and the same pattern elsewhere), so a database trigger on INSERT would break real flows, and a deferred commit-time check cannot span separate API calls. Recommended enforcement: a trigger on UPDATE to `success` only, for money-moving types, requiring at least one ledger entry for that transaction, with fee, reversal, fee_reversal and the insert-as-success paths left to detection (`money_integrity_report`) until the code is reordered. NOT rehearsed yet: it needs a disposable-database run against the live suite to measure what it blocks. Awaiting your approval for the rehearsal and the change.

**G-17 customer-facing state.** Current behaviour: a deposit confirmed for a different amount is closed `failed`, the confirmed money is staged in Suspense under a key tied to the deposit, the first provider message is kept, and an alert is raised. Assessment: the internal handling is right (no credit, evidence preserved, traceable). The customer-facing label is the weak point: for a LOWER confirmed amount real money has arrived, so "failed" alone is misleading. Proposed (new decision D-MF-15): keep the internal status, but show the customer "received a different amount; held for review", and decide the resolution rule: staff-released credit of the confirmed amount (recommended) versus automatic credit of a lower amount (not recommended until VFD statement evidence exists). Higher amounts stay in Suspense for staff either way.

### Phase 3: historical findings
The 121 findings are explained by class in `MONEY_HISTORICAL_FINDINGS_LEDGER.md` and none is closed. Per-finding identifiers are held in the evidence pack `docs/evidence/money_historical_findings_pack.sql`; a per-finding disposition export has not been produced in this session. Status: DEFERRED until D-MF-03.

### Phase 4: controls (designs for approval, nothing implemented)
* **D-MF-04 mirror:** recommendation unchanged (verified opening balance posted as an explicit entry at go-live, plus recording and retrying failed mirror postings), with one added rule: the mirror is a record of what the provider says, so a difference between it and the provider balance must raise a finding and never be netted away.
* **D-MF-05 operating account:** recommendation unchanged; no amounts are proposed because none can be derived without pilot volumes and the founder's risk appetite.
* **D-MF-07 thresholds:** the proposed numbers are alert and escalation times only. No timer may refund, retry or fail a pending transaction: that remains the provider's answer or a staff decision.
* **D-MF-08 evidence:** design = append-only `provider_webhook_events` (raw payload with secrets and signature material removed, provider and internal references, received time, provider time, verification result, processing outcome, duplicate-of link, request id), written before processing. Needs your approval and a frozen webhook-route change.
* **D-MF-13:** migration `20261111130000` re-read: two append-only evidence tables, one matching function, nine finding kinds, repeat runs deterministic, resolved findings never re-raised, mock evidence cannot be marked live. It does NOT detect fee or currency differences (statements carry no fee field in VFD's documented shape) and matches transactions, not settlements. Recommendation: approve applying to Chiuba-dev; it stays unusable on real data until VFD answers.

### Phase 5
No work possible without VFD; tracked in the provider-reconciliation note and the decision list.

### New decision
* **D-MF-15 (new):** customer-facing wording and resolution rule for a deposit confirmed at a different amount (above).

## 15. Five-phase programme: execution results (2026-11-10, after the approvals in the instruction)

Evidence levels used below: IMPLEMENTED, TYPE-CHECKED, ISOLATED (mocked), LOCAL DB (disposable PostgreSQL through the real routes), CHIUBA-DEV (applied and verified on the hosted dev database), PROVIDER (real VFD), PRODUCTION, DEVICE. Nothing here is PROVIDER, PRODUCTION or DEVICE verified. Nothing was committed or pushed. The mock modes are unchanged.

### Phase 1: money-movement engine (D-MF-11, D-MF-12 approved)
| Item | Change | Evidence |
|---|---|---|
| G-24 held-withdrawal release | `lib/withdrawalRelease.ts`: atomic compare-and-set clears the hold before the debit; a failed debit marks the withdrawal failed only if still pending AND the ledger shows no entry (otherwise left and logged CRITICAL) | LOCAL DB: `money-flows-http.live` 29/29 incl. the four former `it.fails` and two simultaneous releases (one customer debit). Note: the mirror account posts its own entry under the same transaction, so the test counts the customer's account |
| G-22 payout stays pending | `lib/payoutEngine.ts`: status, member, group and cycle writes are checked (`runChecked`); on any failure the cycle does NOT advance (so `decidePayoutResume` resumes the same transaction from the ledger) and the run answers 202 | LOCAL DB: `money-outcome.live` 26/26 |
| G-23 lost payout request | `lib/groupMoneyReconciliation.ts`: payouts joined to the recovery job; judged by AMOUNTS (one debit of the full amount on the pool account, credits summing to it), so debt deductions (3 entries) work; never fails a payout, only lifts the hold when the ledger shows nothing moved after the lease; a partial state is reported, not touched | LOCAL DB: repeat recovery, debt-deduction payout, unheld payout left alone, concurrent execution all pass |
| Static | `tsc` clean; `check:floating` clean; 10 related isolated files 147/147 | |

**F-C1 (NEW, reproduced by code reading only, NOT fixed, needs approval):** a process crash between the debit and the recorded provider result of a scheduled airtime (and the same window in withdrawal, data and bill purchases) leaves the transaction `pending` with money debited. Nothing settles it automatically (the outward-payment resolver needs `providerOutcome=unknown`, the stranded-transaction job needs `failed`). It is DETECTED (`pending_with_ledger_entries`, overdue pending, and the new D-MF-07 alert). For scheduled airtime specifically, the next run marks the SCHEDULE `failed` (`scheduledPayments.ts` replay branches) although money moved. Smallest safe correction: in those two replay branches, read the ledger first; if an entry exists, mark the schedule as processed with the transaction id and leave the transaction for the integrity report. EF repayment and group money are covered by the recovery job.

### Phase 2
* **D-MF-06 rehearsal (disposable database only; NOT applied to Chiuba-dev):** proposed trigger `supabase/proposed/20261111140000_success_requires_ledger.sql` (UPDATE-to-success, ten money-moving types, ledger evidence required; fee, reversal, refund and insert-as-success rows untouched). Full live suite run twice on the same code: without trigger 802 tests / 551 passed / 107 failed / 144 skipped; with trigger 552 / 106 / 144. The trigger refused nothing (no CG005 in any batch log). Differences: 5 tests change status between the two runs, all infrastructure or notification flakiness (ECONNRESET; a notification test that also fails alone without the trigger). Recommendation: safe to apply after your approval.
* **D-MF-15:** `lib/heldDepositReview.ts`; `GET /wallet/transactions` now returns `displayStatus`/`displayMessage` and strips provider evidence and staging pointers; `/wallet/statement` shows a held deposit as pending with the "Held for review" text and hides it once released; `POST /admin/suspense/:id/resolve` for a mismatch item requires same customer, amount = provider-confirmed amount, NGN, same provider reference, `fundsConfirmed` and `confirmationSource`, audits refusals and records the release on the original deposit. Evidence: ISOLATED 14 tests; LOCAL DB live test of both histories. The admin release route itself has NO live HTTP test (the admin router is not mounted in that suite): UNIT-LEVEL proof only.

### Phase 3
Per-finding export from a read-only read of Chiuba-dev: `docs/evidence/money_historical_findings_disposition_2026-11-10.{csv,json}` (121 rows: 74 repayment-log on 29 debts, 7 orphan-deposit on 1 transaction, 6 stale accounts, 12 bank-mirror, 22 external-partner) and the re-runnable script `docs/evidence/export_historical_findings_disposition.mjs`. Every row has a cause, evidence, money status, confirmed-or-suspected, recommended disposition and status. NOTHING was closed. The 87 rows of the three classes are "ready for decision (D-MF-03)", conditional on a fresh backup; N6 stays open (D-MF-04); N7 is blocked on a real provider balance.

### Phase 4
* **D-MF-13 applied to Chiuba-dev** (see the decision register): rolled-back rehearsal, apply, history repair, identical catalog, behaviour rehearsal, data unchanged.
* **D-MF-08:** migrations `20261111150000` and `20261111151000` applied to Chiuba-dev with the same protocol (append-only proved on the hosted database inside a rolled-back test). Route change: `routes/webhooks.ts` records before processing and records the outcome after. LOCAL DB live test: redaction, duplicate marking, outcome rows, UPDATE/DELETE/TRUNCATE refused. Not deployed anywhere.
* **D-MF-07:** `lib/pendingEscalation.ts` + job `pending_transaction_escalation` + `GET /admin/money-integrity/pending-thresholds`; ISOLATED 9 tests (never writes; unlisted types get no threshold).
* **D-MF-05:** `lib/operatingFunds.ts` + job `operating_funds_check` + `GET /admin/money-integrity/operating-funds`; ISOLATED 7 tests. No float assumed.
* **D-MF-04 (not built):** the opening balance cannot be invented and the retry of failed mirror postings needs a failure-record design that depends on the option you choose; the existing eighth reconciliation check already raises a finding for any unexplained difference and nothing nets it away.
* **D-MF-14:** not applied.

### Phase 5 (documentation only; nothing here is evidence of readiness)
Provider: VFD sandbox access, written answers on settlement process and timing, fees, tax, provider references and statement capability, webhook behaviour for deposits and payouts, status-query semantics, and failure, reversal, refund and dispute procedures are all OPEN and BLOCKED EXTERNAL DEPENDENCY; the code paths exist behind mock mode and are LOCAL verified only. D-S1-08 stays open (no live VFD code enabled). Backups (D-S1-01): the production Supabase plan and PITR state were NOT inspected (no authorised production access) and are not assumed. Required: a plan with PITR enabled, a documented retention window, and a restoration drill into a scratch project that proves (1) the latest ledger entry is present, (2) every account balance equals its ledger net, (3) `verify_ledger_chain` passes, (4) the migration history matches, (5) the time taken is recorded. D-S1-02 stays open pending evidence. Operational ownership for financial exceptions (who is paged for the new alerts, who may release held deposits and payouts, the escalation path) is a founder decision.

### Test debt
* Isolated suite: see the final report line below. Live regression (802 tests): 107 failed. 104 fail in two consecutive identical runs, 5 flip. 51 of the stable failures are in files covered by the clean baseline run and fail there too (PROVEN pre-existing); 48 more fail in every earlier run too but were not covered by the clean run (REPRODUCIBLE, not proven baseline); 5 are not reproducible. Largest groups: `auth/mock-otp-gating` 13, `security/request-signing` 13, `security/device-binding` 12, `security/session-restore` 9, `security/otp-device-e2e` 8, `security/new-device-cap-atomic` 7, `groupSavings/rotation-renewal` 6.
* G-26 (`admin-dissolve-refund`): fails intermittently, unfixed. Notification retry/escalation tests: flaky (they fail or pass between identical runs; one fails alone with no change); no code touched.
* The first hosted-database error this session (DNS to Chiuba-dev) cleared by itself; the PostgREST schema cache of the local stack had to be restarted after a new table was added.

* **Isolated suite after all changes (2026-11-10): 184 files, 3,078 tests, 0 failed** (16 batches of 12, run one at a time; previous 180 files / 3,039; +4 files / +39 tests: webhook evidence, pending escalation, operating funds, held-deposit review). Live files re-run individually after the changes: money-flows-http 30/30 (one connection-reset flake, passes alone), money-outcome 26/26.

## 16. Second execution round: gap resolution and verification (2026-11-10)

Evidence levels: IMPLEMENTED, TYPE-CHECKED, ISOLATED (mocked), LOCAL DB (disposable PostgreSQL through real routes), CHIUBA-DEV (applied and verified on the hosted dev database), PROVIDER (sandbox/real VFD), PRODUCTION, DEVICE. Nothing below is PROVIDER, PRODUCTION or DEVICE verified. Nothing was committed or pushed; mock modes unchanged; production untouched.

### F-C1 scheduled airtime crash window: FIXED (LOCAL DB)
* **Reproduced** on the original code: a schedule whose purchase was debited but not recorded was marked `failed` (test failed with `expected 'failed' to be 'executed'`, one debit in the ledger).
* **Crash windows** of the purchase sequence (insert pending, debit, attempt record, provider call, attempt result, mark success): before the debit = no money moved; after the debit = money moved, outcome unknown (nothing settled it before this change); provider confirmed but success not recorded; provider declined but reversal not done.
* **Change:** `lib/interruptedUtilityRecovery.ts` (new): for a pending airtime/data/bill purchase older than 15 min with a ledger debit and no outcome marker, it reads our own provider-attempt record and classifies confirmed / declined-for-certain / unknown, marks it as an ordinary unknown outcome, and lets the EXISTING audited resolver settle it (success from our record, one reversal for a certain decline, the provider's own status answer otherwise). It never debits, never sends to the provider, never touches a purchase with no debit. Called at the start of `runOutwardPaymentResolution` (existing scheduled job). `lib/scheduledPayments.ts`: both replay branches now follow the ledger (debit exists -> schedule "executed", never "failed"; no debit and young -> untouched; no debit and old -> transaction closed failed through the existing atomic `reconcile_fail_transaction_if_no_ledger`, schedule failed).
* **Not covered (stated):** withdrawals share the window but carry a fee and a settlement reserve the resolver must know about; they stay visible through the pending-age alert. In mock mode the provider's status check answers "success" for anything, so the "provider outcome unknown" path cannot be exercised against a real not-found answer until the sandbox exists.
* **Evidence:** `scheduled-airtime-crash.live.test.ts` 9/9 (crash after debit before any attempt; during the call; confirmed before success recorded; declined before reversal; before the debit young and old; within the lease; two recoveries at once; each asserts one debit, at most one refund, `buyAirtime` never called). 218 related isolated tests pass.

### D-MF-06 transition-to-success trigger: APPLIED to Chiuba-dev (as `20261111160000`)
* **The one-test difference explained:** 5 tests change status between two runs of identical code. Re-run 3 times with and 3 times without the trigger: the money-notification health test fails 6/6 either way (see test debt below); `evidence-reference` failed 1 of 3 with and 0 of 3 without but also failed in an earlier no-trigger run; `email-channel` flips. The trigger refused nothing in any log (no CG005). A direct SQL test (`tests/transactions/sql/success_requires_ledger.sql`) passes on the disposable database AND on Chiuba-dev (rolled back): for each of the 10 covered types a move to success without a ledger entry is refused and allowed with one; the six exempt types (fee, fee_reversal, reversal, refund, reward, suspense_credit), INSERT-as-success, and the other transitions are unaffected.
* **Applied** with the protocol: rolled-back rehearsal, apply, `migration repair`, catalog check (trigger, function, grantees), behaviour test on the hosted database in a rolled-back transaction; ledger entries (19,044), balance total (190,237,408), transactions (16,217) and successes (15,807) identical before and after. The migration was renumbered from the proposed 140000 to 160000 because it must sort after the applied 150000/151000.
* **Limitation:** fee, reversal and refund rows and any INSERT-as-success remain under detection only.

### D-MF-15 staff release: STRENGTHENED (LOCAL DB through the real admin route)
* **New defect found and fixed (G-28):** `POST /admin/suspense/:id/resolve` inserted the resolution deposit as `success` BEFORE moving the money; the first-debit guard (already on Chiuba-dev) refuses a movement under a successful transaction, so staff could not release ANY suspense item (HTTP 500 "is success and cannot start a money movement"). Fixed: insert pending, move, then mark success; both replay branches finish a crash-left pending status once the ledger proves the money moved.
* **Rule enforced in the route** (`lib/heldDepositReview.ts`): same customer, amount equal to the provider-confirmed amount recorded from the authenticated webhook, NGN, same provider reference, `fundsConfirmed: true`, and a stated `confirmationSource`; a refusal is a 422 listing every problem and is itself audited; the original deposit stays failed and records how it was released.
* **Evidence:** `admin-mismatch-release.live.test.ts` 5/5 through the real guard chain: 401/403 without permission; five refusals with nothing moved and five audit rows; release credits exactly the confirmed amount (1,000 not 3,000) once, two entries, audit with actor, reason and evidence source; a second and a simultaneous release credit nothing more; an ordinary suspense item is unaffected. Customer responses never contain provider evidence (live test in `money-flows-http.live`).
* **Limitation:** "funds actually arrived and are available" is the staff member's recorded confirmation plus its source; there is no provider statement to check it against until VFD supplies statements (D-MF-13 can compare later).

### D-MF-08 webhook evidence: POLICY CHANGED as instructed (LOCAL DB; tables on Chiuba-dev)
* VFD's retry behaviour is NOT established (no sandbox), so the design does not rely on provider retries: (1) the evidence table; (2) fallback: a REQUIRED audit record carrying hash, size, identifiers and the redacted payload; (3) neither: the callback is NOT processed and the route answers 503 with `Retry-After: 30`. A refused credit that is never re-sent stays safe at the provider and appears as a provider-only inflow in the statement reconciliation.
* Evidence: `money-flows-http.live` (table down: processed once, evidence in the audit trail, no secret stored; both down: 503, nothing moves, resent callback credits exactly once, duplicates recorded); `provider-webhook-evidence.isolated` 12 tests. Retention: NOT decided; nothing is deleted. Staff read the evidence through `GET /admin/money-integrity/webhook-events` (permission `view_money_integrity` / `view_financial_trace`, an audited read).

### D-MF-03 historical findings: 87 CLOSED INDIVIDUALLY on Chiuba-dev; 34 remain open
* **Backup:** `~/chiuba-tools/backups/dmf03_2026-11-10T15-57-53-186Z` (10 tables, read-only export, row counts equal the server's, SHA-256 per file in `manifest.json`: reconciliation_mismatches 4,394; runs 174; EF debts 2,576; repayments 473; accounts 11,500; ledger entries 19,044; transactions 16,217; payment references 193; groups 1,390; members 2,922; balance total 190,237,408; open findings 121).
* **Restore rehearsal PASSED** into a throwaway local database from the backup files only: every count, the balance total, the 121 open findings and every finding id came back identical (`restore_dmf03.mjs`).
* **Individual review then closure** (`close_findings_dmf03.mjs`, dry run first): each finding was re-verified live and closed one at a time with its own audit row (`reconciliation_mismatch_resolved`, source `d_mf_03_closure`, the checks and evidence, the backup reference). 74 repayment-log findings on 29 debts (debt row gone, no repayment row, no ledger entry mentions it), 7 orphan-deposit findings on 1 mock transaction (no ledger entry, mock provider reference, owning account gone), 6 stale-account findings (both accounts exist; each account's balance equals its ledger net). The review refused to treat one of the six as "no money": that group (Enugu Market Ajo) had two ₦5,000 contributions and a ₦10,000 payout; its pool balance 0 equals its ledger net 0, so the money is accounted for and the finding is only stale. The closure condition was therefore stated as "balance equals ledger net", not "no entries".
* **Post-state on Chiuba-dev:** 87 audit rows for 87 distinct findings; open findings 34 = 12 bank-mirror + 22 external-partner; ledger entries 19,044, balance total 190,237,408, transactions 16,217 and EF debts 2,576 all UNCHANGED. A closed finding does not return: the reconciliation pipeline pre-resolves a finding that matches an earlier accepted exception (reconciliation.ts, accepted-exception rule). Evidence files: `docs/evidence/money_historical_findings_disposition_2026-11-10.{csv,json}` (all 121 rows, read from Chiuba-dev) and `money_historical_findings_closure_2026-11-10.json`.
* **Not closed, by design:** the 12 bank-mirror findings (D-MF-04) and 22 external-partner findings (need a real provider balance).

### D-MF-04 bank mirror: CONTROLS BUILT (LOCAL DB); opening balance OUTSTANDING
* `lib/mirrorControls.ts`: finds float cash movements with no mirror posting (derived from `liquidity_events` against the movement key, paged over the whole window so a permanently blocked old gap cannot hide a newer one); retries the same idempotent posting; a debit the mirror cannot cover is counted as blocked and NEVER forced or netted (the mirror cannot go negative); `GET /admin/money-integrity/mirror` explains it in plain words; scheduled job `mfb_mirror_retry` (30 min). The opening balance is never invented: "established" is true only if a ledger entry carries `mirror_opening_balance`, which nothing here can create. The existing eighth reconciliation check still raises a finding for any unexplained difference.
* Evidence: 7 isolated tests; `mirror-controls.live` 2/2 on the real ledger (posted exactly once, concurrent retries post once, an uncoverable debit is not forced). A gap-scan bug (row limit hiding newer gaps) was found by the live test and fixed.

### D-MF-05 operating funds: STRENGTHENED (ISOLATED + dashboard)
Report now shows balance, fees received, refunds / reversals / rewards paid (by purpose, 30 days), pending company-funded obligations, days of cover at the recent outflow rate (labelled "not a buffer"), and states that an unset buffer means adequacy is UNKNOWN; the dashboard check is never "ok" while the buffer is unset. 11 isolated tests. The buffer amount stays a founder decision.

### D-MF-07 pending-age alerts: COMPLETE (LOCAL DB)
Provisional thresholds as approved (transfers and withdrawals 24h, bills 4h with escalation at 8h, payouts 30 min, deposits 2h), configurable, alert-only; `pending-escalation.live` shows an overdue payout raises one event and fails the job while the transaction, ledger and balances are byte-identical, and repeats change nothing.

### Founder dashboard visibility (existing Command Center, backend checks added)
`lib/opsMoneyChecks.ts` adds eight READ-ONLY checks to the existing `/admin/ops/overview` (rendered by the existing Command Center cards): money integrity, deposits held for review, group payouts awaiting recovery, uncertain provider outcomes, transactions past their alert time, provider-notification evidence, company operating funds, bank mirror. Each answers what happened, whether customer money is affected, what needs attention and what was already done, in plain words (`summary`, plus `details.whyItMatters / customerMoney / needsAttention / alreadyDone / resolved`); a check that cannot measure shows "unknown", never "ok"; the mirror and operating-funds checks are never "ok" while the opening balance / buffer is unset. Evidence: `ops-money-checks.live` 2/2 (read-only proved by identical row counts, ledger count and balance total before and after; held deposit, held payout and uncertain outcome each appear with the right status and wording). **Not verified:** the ops-dashboard front end was not rebuilt or opened in a browser; the existing card renderer shows `summary`. **Gap (proposal):** a drill-down page for `details` and an action button to release a held deposit; held-withdrawal and "recent recovery actions" lists exist only through existing screens and the audit log.

### Test regression classification (live suite, 822 tests on the earlier run)
* **Environmental, local stack has no Supabase Auth server ("auth shim not implemented POST /auth/v1/token"):** about 45 tests in `security/*`, `auth/*`, `daily-limit-withdrawal`, `new-device-cap-atomic` (13 + 11 + 13 + 5 + 8 ...). They cannot pass on this stack; they need a real Auth service.
* **Test-environment defect:** `session-restore` mocks `expo-crypto` without `getRandomBytes` (4).
* **Invalid fixtures (the G-27 class), FIXED:** 10 tests inserted a transaction as `success` and then moved money under it, which the first-debit guard rightly refuses: `rotation-renewal.live` (3), `end-to-end-transaction-types`, `cross-account-signals` (3), `emergency-fund-debt` (1), `full-lifecycle-simulation`, `hardening`. Fixed by the established order (insert pending, move, mark success); each file passes (hardening 3/3 and the pair 11/11, emergency-fund-debt + rotation-renewal 24/24, lifecycle 1/1). The guard was not weakened.
* **G-26 `admin-dissolve-refund`: ROOT CAUSE FOUND AND FIXED.** The dissolve route read active members with no ORDER BY, so the order of refunds (and, when the pool cannot cover everyone, WHICH member is refunded first) depended on the order the database returned rows. Fixed in `routes/admin.ts` (ordered by joined_at then id). 6/6 on three consecutive runs on each local stack.
* **Notification failures, reproduced:** (1) R-3 "money notification stuck unsent": ROOT CAUSE PROVEN: `notificationDeliveryHealth.ts` reads 500 money notifications with no ORDER BY and only then discards the delivered ones; this database has about 2,450 money-category high-priority notifications in the 48-hour window, so the stuck one is usually not among the 500 read. This is a latent defect in a FROZEN area that would also hide undelivered notifications at production volume; **the fix (page through all, or filter undelivered in the query) is proposed, NOT applied, and needs your approval.** (2) retry-and-escalation, worker-crash-recovery, roadmap-phase1, push-receipts R-2: they flip between identical runs and time out at 60 s; the shared test queue holds 485 queued, 908 dead-lettered and 29,829 failed deliveries, which plausibly starves their time-bound waits; LIKELY, NOT PROVEN (it would need a fresh database).
* **Other groups** (membership-limit fixtures in `leadership-cap` and `leader-succession` (4), scheduled-payment tests written before the approval requirement (4), `mock-otp-gating` and `otp-device-e2e` (mostly the Auth stack), tpv-parity, decision-paths (2), capitalIntelligence hooks (3), `daily-limit-withdrawal`): reproducible in every earlier run; causes read from their failure messages above; NOT individually fixed; NOT proven baseline unless they appear in the clean baseline run (51 do).

### Phase 10 external dependencies (documentation only; nothing here is readiness)
VFD sandbox access, written settlement terms, provider fees and tax, provider references and statements, deposit and payout webhook behaviour, retry behaviour, status-query semantics, failure / reversal / refund / dispute procedures: all BLOCKED EXTERNAL DEPENDENCY. D-S1-01 (hosted backups and PITR): the production plan and PITR were NOT inspected and are not assumed; required evidence is in section 15. D-S1-02, D-S1-08 stay OPEN. The restore rehearsal above is the procedure to repeat against production once authorised access exists.

### Continuity ledger (this round)
| Item | Status |
|---|---|
| F-C1 scheduled airtime | COMPLETED (local DB); withdrawals' share of the window OUTSTANDING (alert only) |
| D-MF-06 trigger | COMPLETED, applied to Chiuba-dev |
| D-MF-15 staff release | COMPLETED (local DB); funds-arrival check awaits provider statements |
| G-28 suspense release broken | COMPLETED (local DB), found this round |
| D-MF-08 route and policy | COMPLETED (local DB); retention DEFERRED (legal) |
| D-MF-03 87 findings | COMPLETED on Chiuba-dev; 12 + 22 OUTSTANDING |
| D-MF-04 mirror | controls COMPLETED (local DB); opening balance OUTSTANDING (needs verified evidence) |
| D-MF-05 operating funds | monitoring COMPLETED; buffer amount REQUIRES FOUNDER DECISION |
| D-MF-07 alerts | COMPLETED (local DB) |
| Dashboard | backend checks COMPLETED (local DB); front end NOT verified; drill-down proposed |
| G-26 | COMPLETED (fixed) |
| 10 invalid fixtures | COMPLETED |
| Notification R-3 defect | REQUIRES APPROVAL (frozen notification code) |
| Other notification flakiness | IN PROGRESS (cause likely, not proven) |
| ~45 Auth-stack tests | DEFERRED (need a real Auth service in the test stack) |
| Production backup / PITR, VFD, settlement, fees, tax, D-S1-01/02/08 | BLOCKED EXTERNAL DEPENDENCY |

### Final test results for this round (2026-11-10)
* **TypeScript clean, floating-promise check clean, migration-name check clean (213 files).**
* **Isolated suite:** 185 files, 3,092 tests, 0 failed (16 batches of 12, one at a time). One batch initially failed (26 tests in `webhook-inbound-credit.test.ts`): a regression of mine; the test's in-memory database did not know the new evidence tables, so the route correctly refused under the new "no evidence, no processing" policy. The test now stubs the evidence module (it is about credit idempotency; evidence has its own tests); that file 28/28 and the whole batch (12 files, 256 passed plus 6 pre-existing "known gap" tests) re-run clean. The 6 "expected fail" tests are the pre-existing KNOWN GAP tests in `ledger-rpc` and `funds-segregation`.
* **Live regression (disposable PostgreSQL), full run `live6`:** 824 tests, 594 passed, 86 failed, 144 skipped (first run of this programme: 802 / 551 / 107 / 144). All 25 new live tests from this programme pass except one that failed only in the full run because the resolver also processes another test's seeded payment in the shared database; its assertion now concerns its own transaction and it passes with the test that seeded the other payment (11/11). After that fix the known failures are 85. Targeted reruns after `live6`: 10 fixture files, G-26 (6/6 three times on each stack).
* **The remaining 85 live failures, by cause:** 68 in files that need a Supabase Auth server the local stack does not have (mock-otp-gating 13, request-signing 13, device-binding 12, otp-device-e2e 9, session-restore 9 (4 of them an `expo-crypto` mock defect), new-device-cap-atomic 7, session-revocation 4, daily-limit-withdrawal 1: ENVIRONMENTAL); 5 scheduled-payment tests written before the approval requirement (roadmap-remaining-features: STALE FIXTURES); 4 membership-limit fixtures (leadership-cap 2, leader-succession 2: STALE FIXTURES); 2 decision-paths, 1 retention-and-backstop, 1 wrapper-and-capacity-hook, 1 tpv-parity: UNCLASSIFIED beyond "reproducible in every run"; 3 notification tests (retry-and-escalation 2, analytics-recording 1): FLAKY by time and shared queue backlog, LIKELY not proven. The R-3 health-check defect (above) did not fail in `live6` only because its result depends on which 500 rows are read.
* **Not claimed:** none of the 85 is proven pre-existing except those covered by the clean baseline run; none was weakened or skipped.

### What is still needed from you (this round)
1. **Approve or refuse** the fix to the frozen notification health check (reads only 500 money notifications with no ordering; proposed: page through all or filter undelivered in the query).
2. **D-MF-05:** the operating-funds buffer amount.
3. **D-MF-04:** the verified opening balance of the bank mirror, when the real provider balance is known.
4. **D-MF-08:** the retention period (legal advice); nothing is deleted meanwhile.
5. Whether to build the dashboard drill-down page and a "release held deposit" button (proposal only; the checks already show in the Command Center).
6. VFD: sandbox access, written settlement terms, fees and tax, statements, retry behaviour; production backup and PITR inspection when authorised access exists.

## 17. Third execution round: outstanding-work register, fixes and verification (2026-11-11)

Evidence levels: IMPLEMENTED, TYPE-CHECKED, ISOLATED (mocked), LOCAL DB (disposable PostgreSQL through real routes), CHIUBA-DEV (applied and verified on the hosted dev database), PROVIDER (VFD sandbox or live), PRODUCTION, DEVICE. **Nothing below is PROVIDER, PRODUCTION or DEVICE verified.** Nothing was committed or pushed; mock modes unchanged; production untouched.

### 17.1 Outstanding-work register (re-verified against the present state, not copied from earlier reports)

| # | Item | Status | Implemented | Tested where | On Chiuba-dev? | Customer money at risk? | Remaining risk | Next action | Evidence |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Notification R-3 health check | FIXED (LOCAL DB) | keyset paging over the whole 48h window, hard cap that FAILS the run instead of reporting healthy, partial index | `money-health-volume.live` 2/2 (1,300 healthy + stuck at newest, middle, oldest end; repeat and concurrent runs raise one alert each); reproduced on the original code (alert missing); original R-3 file 8/8 three times | index `20261111170000` APPLIED and verified; code not deployed | no (customers might not be TOLD) | `raiseOnce` is check-then-insert (not atomic); cap 20,000 | none required; consider an atomic raise later | `notificationDeliveryHealth.ts`, migration, tests |
| 2 | Withdrawal crash windows | FIXED (LOCAL DB) | route writes fee, fee rule, narration and reserve id onto the transaction BEFORE the debit; recovery extended to withdrawals; pending-no-debit older than the lease closed atomically and its reserve released; held-for-review rows never touched; query excludes skipped rows (no starvation) | `withdrawal-crash.live` 10/10 (8 fail without the change); `money-flows-http.live` 33/33 incl. route facts | code not deployed | only if the provider's answer is wrong; recovery never sends | mock provider says "success" to any status query, so the "unknown" path is untested against a real answer; a withdrawal created before this change has no fee facts (settled without a fee, counted); a missed fee on an already-successful withdrawal and an unrecorded liquidity event are not detected | VFD sandbox test (item 21) | `interruptedUtilityRecovery.ts`, `wallet.ts`, tests |
| 3 | Live regression failures | RECOUNTED: 67 failing of 839, every one classified in 17.8 | | | | | | | final run |
| 4 | Five unclassified failures | ALL FIVE RESOLVED | `tpv-parity` (test now runs the real rollup job for the days it compares); `wrapper-and-capacity-hook` (test expected a score the settled decision D-S3-05 makes null); `retention-and-backstop` (REAL DEFECT: nightly capital-intelligence backstop failed every night on any account whose owner no longer exists; now counted and skipped); `decision-paths` x2 (stack mismatch: run on the S1 stack they pass 8/8; skipped elsewhere) | each file | n/a | no | | | `capitalIntelligence.ts`, tests |
| 5 | Nine stale fixtures | ALL FIXED | scheduled-payment fixtures (approval enforcement kept ON; the due time is no longer edited after approval); referral phone canonical form; membership-limit fixtures (legacy over-limit state built with the guard bypassed on the test database only, assertions unchanged); `leadership-cap` now detects the installed guard instead of an unset variable (9 previously skipped tests now run) | `roadmap-remaining-features` 36/36, `leader-succession` 10/10, `leadership-cap.live` 13/13 | n/a | no | | | tests |
| 6 | Three flaky notification tests | CAUSE ESTABLISHED, NOT A DEFECT | `retry-and-escalation` (2) and `analytics-recording` (1) pass 3/3 alone and 2/2 in the whole notification group; their earlier failures were 40-60 s waits timing out under full-suite load | repeated runs | n/a | no | real-time waits are inherently load-sensitive | none | runs |
| 7 | 87 closed findings | REVIEWED INDEPENDENTLY, see 17.2 | | | closures stand | no | | | `money_historical_findings_closure_review_2026-11-11.json` |
| 8 | 34 open findings | ALL STILL OPEN, each explained, see 17.3 | | | open | no | | verified opening balance; real provider balance | `money_mirror_findings_review_2026-11-11.json` |
| 9 | D-MF-04 mirror gap and retry | BUILT; no database object, so nothing to apply | `mirrorControls.ts`, job `mfb_mirror_retry` | `mirror-controls` isolated 7 + live 2 | n/a (code only) | no | opening balance outstanding; 83 debits (₦645,900) cannot be posted | founder: verified opening balance | tests |
| 10 | D-MF-05 operating funds | BUILT (code only) | report + job + Command Center control; no buffer assumed | isolated 11 | n/a | company, not customers | dev shows the company operating account at ₦-86,076 (mock-mode fees and refunds) | founder: buffer amount | dev read-only output |
| 11 | D-MF-07 pending thresholds | BUILT (code only), alert-only | `pendingEscalation.ts`, job, Command Center control | isolated 9 + live 1 | n/a | no | thresholds provisional | founder confirmation | tests |
| 12 | Command Center drill-down | BUILT (read-only), see 17.5 | `opsDrilldown.ts`, routes, `MoneyControlsPage.tsx` | live 4/4 + run against real Chiuba-dev data (read-only) | not deployed | no | front end type-checked but not opened in a browser; a bug in my own money-integrity control (it read a non-existent key and showed GREEN) was found by the real-data run and fixed | open it in a browser with a staff login | |
| 13 | Production backup / PITR | UNVERIFIED | restore drill procedure rehearsed on a throwaway database from a verified backup | local | NO (production not inspected) | possible if a database loss occurred | unknown | D-S1-01: inspect plan, enable PITR, run a restore drill into a scratch project | |
| 14 | VFD sandbox end-to-end | **NOT DONE: needs your approval** | none | none | n/a | n/a | the live VFD methods are not wired (`checkStatus` and the live branch throw), `VFD_MOCK_MODE=true` | see 17.6 | |
| 15 | Provider settlement, fees, tax | BLOCKED EXTERNAL DEPENDENCY | none | none | n/a | n/a | unknown | written answers from VFD | |
| 16 | `20261111130000` / `150000` / `151000` / `160000` / `170000` | APPLIED and verified on Chiuba-dev | | catalog identical to local; rolled-back behaviour tests; data unchanged each time | yes | no | | | migrations |
| 17 | New (found this round): customer-facing list endpoint exposed provider evidence | FIXED earlier this programme | `customerSafeTransaction` | live | n/a | no | | | |
| 18 | New: nightly capital-intelligence job paging forever on orphaned accounts | FIXED (item 4) | | | | no | | | |
| 19 | New: dissolution refund order was arbitrary | FIXED (G-26, earlier round) | | | | possibly (who is refunded first when the pool is short) | | | |
| 20 | New: Money-integrity dashboard control showed healthy while 13 measures were open | FIXED before release | key name corrected; an unexpected report shape now shows UNKNOWN | live test compares the control with the report | n/a | no | | | `opsMoneyChecks.ts` |

### 17.2 Independent review of the 87 closed findings
(Read-only; the original closure evidence and audit rows are untouched. Method: re-derived from the pre-closure backup and live reads, NOT by reusing the closure script.)
* **12 independently verified:** the 7 orphan-deposit findings (one mock deposit: no ledger entry for it, none for the deleted account, nothing in the ledger mentions its references, account still gone, mock provider reference) and 5 of the 6 stale-account groups (no financial activity; both accounts exist at zero with no entries).
* **75 verified with limitations:** the 74 repayment-log findings on 29 debts and the sixth group.
  * **N3:** the debt rows no longer exist, so what each debt WAS cannot be reconstructed. What IS proven: none of the 29 ids appears in any ledger entry, transaction, payment reference, repayment row or other table of the backup, and none exists live. The independent question "could repayment MONEY have moved without a repayment record?" found 7 emergency-fund repayment transactions with ledger entries and no repayment row; all 7 are deliberate test fixtures (`"test":"ownership-attribution-repayment-inclusion"`, ₦2,000 each to a different group Emergency Fund), none matches the claimed amounts (₦15 and ₦1,000) or names any of the 29 debts, so they are explained and unrelated.
  * **The sixth group (Enugu Market Ajo, 2026-06-30):** FULL LIFECYCLE RECONSTRUCTED: two ₦5,000 contributions in, one ₦10,000 payout out, no refunds, pool and Emergency Fund both ₦0 equal to their ledger nets, each member's counters equal the ledger. LIMITATION: the leader (`4a105194`, a dev persona) paid ₦5,000 and was never paid out or refunded because the group was dissolved in the documented 2026-08-16 test-data cleanup before their turn (the other member received ₦10,000). Money is conserved; the shortfall is a test-data artifact, not customer money. No group-cycle rows exist for it (pre-cycle architecture), so per-cycle obligations cannot be reconstructed.
* **0 insufficient evidence, 0 incorrectly closed. No finding was reopened.**

### 17.3 The 34 open findings, individually
* **12 bank-mirror findings:** each recomputed at its own timestamp from the mirror's ledger entries and the liquidity events. 11 of the 12 stated figures reproduce exactly; the first two (2026-08-05) do not: they came from an earlier version of the check that summed all history (a defect since fixed in `reconciliation.ts`), so their stated variance of ₦83,804 was never real (recomputed: ₦2,831 expected against ₦2,777). Decomposition of the rest: float debits the mirror could not post (it never held enough), one credit that was skipped, two liquidity events with no transaction reference (₦1,554, can never be mirrored), and exactly ₦2 from two ₦1 credits a test posted directly to the mirror ("TEST — treasury float account-type regression", 2026-08-20). The latest (2026-10-09) variance of ₦641,348 is 83 unposted debits totalling ₦645,900 plus the above. **Every difference is accounted for; none is resolved.** No verified opening balance exists, the real provider balance is unavailable, and the mirror (₦19) shadows provider cash that has never existed (mock). Customer funds are not affected. The treasury float account (mock provider cash) is ₦-573,079 because mock withdrawals and purchases exceeded mock deposits; the company operating account is ₦-86,076. **All 12 stay open.**
* **22 external-partner findings:** every one is the same structural comparison against the mock provider: "CHiUBA-recorded total ₦1,835,030 does not match vfd-reported balance ₦0" with the marker "[MOCK MODE: structural check only]". No transaction or customer is involved; the provider outcome is not known because no real provider exists; exposure: none (no real money exists with the provider); missing evidence: the real provider balance. **All 22 stay open, BLOCKED EXTERNAL DEPENDENCY.**

### 17.4 Auth-stack failures: 26 of the 68 were environmental and now pass; the rest are not
The local test stack had no Supabase Auth server (the tests call password login). I extended the local test shim (tooling outside the repository: password login, current-user lookup, logout) and re-ran the eight files: **141 tests, 99 pass, 42 fail** (was about 68 failing). The 42 are NOT environmental: `request-signing` (13), `daily-limit-withdrawal` (1), `new-device-cap-atomic` (2): written before Two-PIN, a customer with no PIN now gets `PIN_ENROLMENT_REQUIRED` and the gated-route list has grown from eight routes to nine; `mock-otp-gating` (12), `otp-device-e2e` (9): the OTP flow and phone normalisation changed (the tests use number formats the current code rejects and assert call arguments that changed); `session-restore` (4): the app test's `expo-crypto` mock lacks `getRandomBytes`; `session-revocation` (1): needs a refresh-token grant my shim does not implement; `device-binding` (1). These are stale tests, not application defects that I found, but I did NOT rewrite them in this round (rewriting the request-signing suite for PIN enrolment and per-payment approval is a separate piece of work); they remain failing and are reported as such.

### 17.5 What a founder can now do in the dashboard (read-only)
Command Center gains twelve money-control checks, each linking to a drill-down page (`/money/controls/<key>`) that answers ten questions in words (what happened, why it matters, is customer money affected, the amount, the status, what has been done, the evidence, the action required, who may take it, whether it is resolved) and lists the rows behind it. Run read-only against REAL Chiuba-dev data it showed, in plain words: money integrity needs attention (13 measures, most from historical test fixtures); 255 transactions past their alert time (53 already debited); 56 group payouts pending (36 of them already paid, record incomplete: a 101-day-old test backlog older than the 14-day group-reconciliation window (group payouts only; withdrawals have no age ceiling, corrected 2026-11-12)); company operating account negative; bank mirror has no opening balance and 114 unmirrored movements; 34 reconciliation findings open; 1,352 notifications queued for over 30 minutes (no worker on dev); backups UNKNOWN (never shown healthy). **Not built, by design:** any release / refund / retry button. **Not verified:** the page was type-checked but not opened in a browser. Existing screens still cover held-withdrawal review, suspense release and refund, outcome resolution and the audit log.

### 17.6 VFD sandbox end-to-end testing: STOPPED, approval needed (not marked verified)
Present: sandbox credentials are configured in `backend/.env` (names only checked: `VFD_BASE_URL`, `VFD_CLIENT_ID`, `VFD_CLIENT_SECRET`, `VFD_WEBHOOK_SECRET`) and a standalone sandbox client exists (`vfdHttpClient.ts`, earlier sandbox tests on 2026-10-02). Missing / blocked: (1) the application's provider (`VFDPaymentProvider.ts`) runs ONLY in mock mode; its live branch is unbuilt (`checkStatus` live throws `ProviderNotSentError`), so Chiuba's own withdrawal, status-query, webhook and recovery code cannot be exercised against the sandbox without wiring it (decision D-S1-08, deliberately held on 2026-10-02 and 2026-10-04 until you say go); (2) running it needs `VFD_MOCK_MODE=false` in a sandbox-only process, which you have told me not to change without explicit approval; (3) webhook tests need a publicly reachable callback URL registered with VFD; (4) VFD must answer in writing: settlement timing, fees, tax, retry behaviour, dispute and reversal procedure. **Approval needed from you:** (a) permission to call the VFD DEV sandbox with the existing credentials; (b) permission to wire the live methods in `VFDPaymentProvider.ts` behind a separate sandbox-only switch (mock stays the default); (c) permission to run with `VFD_MOCK_MODE=false` in a local, sandbox-only process, never written to `.env`; (d) a decision on the webhook callback URL (a temporary tunnel to the local server). Until then, the workstream cannot be declared complete.

### 17.7 Launch-readiness items (kept open, none touched)
Production Supabase backup and PITR (unverified); restore readiness (rehearsed locally only); production provider credentials and live VFD configuration (not authorised); production SMS configuration and sender readiness (unverified); SCUML registration (NOT represented as complete: needs official confirmation); provider settlement, fee and tax terms (written confirmation outstanding); the 34 historical findings (open); physical-device and native-build verification (separate from every result here).

### 17.8 Final test results for this round (2026-11-11)
* **TypeScript clean** (backend and ops-dashboard), **floating-promise check clean**, **migration-name check clean**.
* **Isolated suite: 185 files, 3,092 tests, 0 failed** (16 batches of 12, one at a time).
* **S1-stack live files** (`money-outcome` 26, `decision-paths` 8): **34/34**. The first run of the final sweep failed 2 contribution tests with a transient `503 "Could not query the database for the schema cache"` (the same PostgREST hiccup seen before on this stack); they pass on re-run.
* **Live regression, full run `live7`, 839 tests: 690 passed, 67 failed, 82 skipped** (first run of this programme: 802 / 551 / 107 / 144; previous round 824 / 594 / 86 / 144). Skips fell because nine guard-mode leadership tests, previously skipped by an unset variable, now run and pass.
* **The 67 remaining failures, every one classified** (none skipped, none loosened):
  * **43 stale tests (Two-PIN / OTP / app-mock / shim gap), not application defects found:** `mock-otp-gating` 13 and `otp-device-e2e` 9 (OTP flow and phone normalisation changed under them), `request-signing` 12 and `new-device-cap-atomic` 2, `daily-limit-withdrawal` 1 (written before Two-PIN: `PIN_ENROLMENT_REQUIRED`; one gated-route list drifted from eight to nine), `session-restore` 4 (the app test's `expo-crypto` mock lacks `getRandomBytes`), `session-revocation` 1 (needs a refresh-token grant the local shim does not implement), `device-binding` 1.
  * **7 stale fixtures newly exposed** by the auth shim: `airtime-data-journey` (`PIN_ENROLMENT_REQUIRED`; previously hidden because login itself failed).
  * **13 notification tests that are load- and state-sensitive:** `roadmap-phase1` 5, `retry-and-escalation` 3, `analytics-recording` 2, `notifications` 1, `worker-crash-recovery` 1, `transaction-pin-delivery` 1. Individually and in the whole notification group these pass or flip; the full-suite failures are time-bound waits timing out under load. Cause: LIKELY, NOT PROVEN beyond repeated runs.
  * **2 environmental:** `admin-security.e2e` (MFA enrolment needs the real Auth service's factor endpoints) and `dev-tools.e2e` (expects the database to be the designated developer project).
  * **2 that pass alone and fail only after other tests:** `evidence-reference`, `ledger-remediation-e2e` (shared-state sensitive).
* **Notification R-3 reproduced, fixed, verified** (17.1 item 1). It is NOT in the failure list.
* **Evidence of non-vacuity:** the withdrawal tests fail 8 of 9 without the recovery change; the volume test fails without the query exclusions; the R-3 volume test fails on the original code; the integrity-control test fails if the control ignores the report.
* **Not run this round:** the hosted-database part of the dashboard (the drill-down code was run read-only against Chiuba-dev through a script, not through a deployed backend); any browser test of the dashboard; the VFD sandbox (17.6).

### 17.9 Money-movement lifecycle review by transaction type (evidence that exists; gaps stated)
| Type | Authorisation | Ledger and idempotency | Crash / retry recovery | Webhook / provider | Reconciliation | Customer status | Gaps |
|---|---|---|---|---|---|---|---|
| Wallet deposit | provider-verified callback | credited once under concurrent and duplicate delivery (`money-flows`) | unmatched credit staged in Suspense; claim recovery | evidence-first policy, invalid signature, mismatch held | statement reconciliation (applied, unused until VFD) | held-for-review wording | real provider behaviour untested |
| Internal transfer | Two-PIN + per-payment approval | pure ledger, two entries, conserved | atomic RPC | n/a | ledger invariants | normal | none found |
| External transfer / withdrawal | Two-PIN + approval + device signature | debit once; fee once; guard | crash windows now covered (10 tests) | status query + webhook, out-of-order cases covered | pending-age alert; integrity report | pending / reversed | fee missed on an already-successful withdrawal and an unrecorded liquidity event are not detected; provider answers mocked |
| Airtime / data (manual and scheduled) | Two-PIN + approval; scheduled approval fingerprint | debit once | F-C1 recovery (9 tests) | provider mocked | as above | pending / reversed | provider answers mocked |
| Electricity / TV bills | as airtime | same primitive (`bill` type) | covered by the same recovery | provider NOT wired (bill code held until VFD replies) | as above | as above | **real bill-provider path untested** |
| Group contribution | member session | one claim per cycle (database referee), split once | claim recovery, ledger decides | n/a | group-pool check | member-visible | counters not re-applied on recovered contributions (founder decision recorded earlier) |
| Group payout | system | exactly once, debt deductions handled | G-22/G-23 recovery by ledger amounts | n/a | group-pool check | pending until recorded | none new |
| Dissolution refund | staff | one refund transaction per member, deterministic order (G-26) | repeat-safe | n/a | integrity report | refunded / failed per member | none new |
| Held deposit / Suspense release | staff, `reverse_transactions` + evidence | one credit under simultaneous release | crash-left pending status completed from the ledger | evidence kept | Suspense control | held for review | funds-arrival check is staff-recorded until statements exist |
| Reversal / refund / fee reversal | staff or system | compensating entries only | stranded-transaction recovery | n/a | integrity report | reversed | fee and reversal rows are inserted as success before posting (left to detection) |
| Fees | rule engine | one fee transaction per withdrawal, keyed | resolver charges it once | n/a | operating-funds report | shown on the debit | see withdrawal gaps |
| Emergency Fund movements | system | backed disbursements only (trigger on Chiuba-dev) | recovery job | n/a | EF checks | n/a | historical test-data debts remain in the report |

### 17.10 What is safe, what is not, and whether a controlled launch is possible
SAFE to claim: the internal money engine's behaviour under crashes, duplicates and concurrency for deposits, transfers, withdrawals, airtime and data, group contributions, payouts, refunds, Suspense releases, fees and EF movements, **in the mock-provider local and Chiuba-dev environments**; every database change from this programme is applied and verified on Chiuba-dev; the historical findings are all accounted for and 34 are honestly open; the founder can see the money controls in words.
NOT SAFE to claim: provider behaviour of any kind (nothing has touched the real VFD API through Chiuba's code); hosted backup and restore; production configuration; SMS sender readiness; SCUML; the real bill-provider path; fee and settlement terms.
**A controlled launch with real money is NOT supported by the evidence yet.** The blocking items are the VFD sandbox end-to-end gate (17.6), a verified hosted backup with a restore drill (D-S1-01), VFD's written settlement / fee / tax / retry answers, and a verified mirror opening balance (D-MF-04).


## 18. D-MF-16: VFD DEV sandbox, end to end through Chiuba's own backend (2026-11-11)

Authorised 2026-11-11 (sandbox only; production, production credentials and real money remain out of bounds). Runbook: `docs/launch/VFD_SANDBOX_RUNBOOK.md`. Consolidated open items: `docs/launch/MONEY_MOVEMENT_OUTSTANDING_WORK_REGISTER.md`.

### 18.1 What was built (code only; no database migration; `backend/.env` unchanged, `VFD_MOCK_MODE=true`, `OTP_MOCK_MODE=true`)
* `vfdSandboxGuard.ts`: fail-closed switch. Mock default; needs `VFD_MOCK_MODE=false` AND `VFD_SANDBOX_LIVE=true` AND the exact DEV host AND not production AND credentials. The HTTP client checks the host before **every** request.
* `vfdLive.ts` + `VFDPaymentProvider.ts`: live name enquiry, transfer, status query and balance. Mapping: success only for `00`/`26`; everything else from a transfer is reported **pending** (a failure is acted on only after a status query confirms it); a status query is `failed` only for a documented failed code and only when the answer is about our reference; "no record" (`108`) is unknown; a thrown error after the transfer request is made is **unknown** (never refunded, never resent); only a provably-not-sent error is "not sent". Read-only enquiries are retried a bounded number of times; the transfer is never retried. Deposits (webhook-driven), airtime, data, bills and virtual-account creation are deliberately NOT wired (bills are a separate gate).
* `vfdHttpClient.ts`: added the status query (`/transactions`) and reversal query (`/transactions/reversal`).
* `withdrawalControls.ts` + two Command Center controls (`withdrawal_fees`, `liquidity_events`): read-only detection of missed/duplicated withdrawal fees and missing/duplicated liquidity events (the two gaps left open in 17.x).

### 18.2 Evidence levels, kept separate
| Level | Count | What |
|---|---|---|
| Isolated (no network) | 31 | `vfd-sandbox-boundaries.isolated.test.ts`: switch refusals (15 cases), production host refused by the client before any request, 11 status mappings, lost network answer is not a failure |
| Disposable PostgreSQL | 3 | `withdrawal-controls.live.test.ts` |
| **VFD DEV sandbox (real API, local disposable ledger)** | **18 pass** | `vfd-sandbox-e2e.sandbox.test.ts`; final run `docs/evidence/vfd_sandbox/vfd_sandbox_e2e_run_2026-11-11T10-19-10-934Z.json` (137 VFD requests, 13 transfer requests) |

Inside the 18: scenarios labelled **provider-generated** (VFD answered), **simulated-fault-after-real-request** (the request really reached VFD; the response was discarded locally), **local-only** (documented VFD webhook payloads delivered locally with the real `x-auth-token` check; VFD did not send them).

### 18.3 What the sandbox showed (provider-generated unless stated)
* **Authentication:** valid credentials work; wrong credentials are refused by VFD (`403`, `01 Invalid wallet credentials`), Chiuba treats it as NOT SENT, no transfer request, then recovers with valid credentials.
* **Intra-bank withdrawal** through the real route: one VFD transfer request, status query `00`, customer debited amount plus fee, books balanced, canonical outcome succeeded with no anomalies.
* **Inter-bank withdrawal:** succeeded (VFD answered `00 Simulated Successful Response From Nibss`; the sandbox pool paid 10 more than the amount sent, an observation not a contract). In an EARLIER run the same kind of transfer was answered `HTTP 500, code 500 "Pending State....run tsq"`: Chiuba kept it **unknown** (debited, not refunded, not resent) and VFD's status query later returned `00` (`docs/evidence/vfd_sandbox/vfd_observed_pending_state_inter_transfer_tsq_2026-11-11.json`).
* **Duplicates:** the same request three times, two of them simultaneous: one VFD transfer request, one debit. The same provider reference sent twice: VFD answered `98 Transaction Exist`; Chiuba did not treat it as a second success; the status query shows one transaction.
* **Rejection before sending:** an unresolvable beneficiary is refused (`104 Account Not Found`), nothing debited, no transfer request.
* **Rejection after sending (insufficient provider balance, VFD `51`):** through the real route the debit was held as unknown, the real status query returned failed `51`, and the customer was refunded exactly once with no fee (books balanced).
* **Response lost after VFD paid (simulated after a real request):** debit stands, no refund, no second request; the real status query completes it once; fee exactly once. Concurrent recovery of the same payment: exactly one completes (`completed / busy / already_resolved`).
* **Generic network failure before an answer:** kept unknown (the engine cannot prove non-delivery), never refunded on a guess; VFD's status query for a reference it never received says `108 No Transaction!` which stays unknown.
* **Webhook authenticity (local-only):** a missing or wrong token is refused 401 and processes nothing; a valid `payout.success` completes once, a duplicate changes nothing, fee once; a contradictory `payout.failed` for a payment VFD actually made is NOT refunded: the real status query says success and the payment is completed from that.
* **Reversal query:** for a normal success VFD answers `404 Reversal Not Found`. VFD's sandbox cannot produce a reversal, so a VFD-side reversal is **unverified**.
* **Sandbox reliability:** read-only enquiries returned `HTTP 500 "Runtime Error"` in windows of up to about a minute, several times, across several runs. Nothing moved on a guess.

### 18.4 What the sandbox did NOT show (stays OPEN)
Inbound deposits through a real VFD webhook and VFD retry behaviour (needs the founder to register a callback URL in VFD's dashboard: runbook); VFD-side reversals; bills; virtual-account creation; settlement, fees, tax, retry, disputes in writing (sandbox numbers are not contractual); per-customer sender attribution (transfers are sent from the pool account).

### 18.5 Gap closures and new findings
* **Missed withdrawal fee (open since 17.9):** DETECTION built; the fee itself proven exactly-once on the success, lost-response, concurrent-recovery and webhook paths. Nothing is charged or "corrected" automatically.
* **Unrecorded liquidity event:** DETECTION built; the event is fire-and-forget after the status flips, so a crash in between can lose it. Not self-healing by design.
* **New:** the customer-facing error body for a failed provider name enquiry includes the provider's raw error text (low; frozen route; needs approval).
* **New:** the first run of the rejection-through-route test returned early because Chiuba's own Tier 1 daily limit (₦50,000) and then the ₦1,000,000 review hold stopped the request. Both are correct controls. The test now fails instead of returning if the request is stopped, and raises the disposable customer's tier; the first-run evidence files are kept.


## 19. Final closure pass (2026-11-11): result OPEN, internal gaps remain
Full detail: `docs/evidence/money_movement_closure/` (`final_closure_assessment.md`, `test_execution_status.md`, `integrity_measures_disposition.md`, `historical_findings_disposition.md`, `contamination_inventory_2026-11-11.csv`).
* **Tests, final code:** isolated 3,019 executed + 138 carried forward (7 heavy files, dependency-proven), 0 failed; live 85 of 86 files, 803 passed, 37 failed in 12 files (31 stale Two-PIN fixtures, 3 environmental, 2 unexplained, 1 unverified), 1 file not completed. Memory limits forced many batches to be rerun smaller; a batch stopped by the memory monitor is never counted as a result. My own memory stops left a reconciliation lock that failed four later tests (rerun: pass).
* **Fixed:** customer error masking (109 handlers); retry policy tests; fee/liquidity/webhook-evidence empty-window wording; stale fixtures in `mock-otp-gating` (13) and `session-restore` (4).
* **Contamination:** 6,415 records behind the 13 measures inventoried and classified from Chiuba-dev (read-only). None created after 2026-10-09. **No cleanup executed** (nothing proven safe to alter; the reports must keep showing them). One class is unresolved: 16 withdrawals (₦104,000, OW-23).
* **Not done:** browser verification, full-lifecycle-simulation run, re-execution of 7 carried-forward isolated files, rewrite of 31 stale live tests, VFD/production items.


## 20. Targeted closure pass (2026-11-12): result OPEN, narrower
Detail: `docs/evidence/money_movement_closure/` (`final_closure_assessment.md`, `test_execution_status.md`, `withdrawals_16_disposition.md`).
* **The 16 withdrawals are explained:** confirmed internal test debits (writer test identified; ledger descriptions; owners). Not a provider operation; no customer exposure; nothing deleted or edited.
* **Real defects found and fixed:** (1) the provider-call wrapper was fail-open when its attempt record could not be written (now fails closed); (2) four offset-paged reads had no stable ORDER BY (treasury total float, EF debt reconciliation, test-user set, Command Center pending sum), found through a test whose float delta varied each run; guard test added.
* **Tests (current code):** isolated 3,162 passed, 0 failed (the 7 heavy files executed); live: 66 of 86 files fresh (561 passed); 20 without a fresh pass (12 not executable under the memory limit, 4 notification/event in sequence, 1 test-side, 2 environmental, 1 by design).
* **Two-PIN fixtures** now follow the real protocol (separate Login PIN and Transaction PIN, per-payment approval); stale policy assertions aligned with the founder-approved 2026-11-08 new-device policy.
* **Chiuba-dev:** fresh read-only verification file now exists (`chiuba_dev_verification_2026-11-11_final.json`).
* **Not done:** browser verification (no tool, no staff login); the 12 live files; expired/reused OTP (provider-side).

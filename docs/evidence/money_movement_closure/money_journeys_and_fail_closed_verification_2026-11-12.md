# Money journeys and fail-closed provider attempts — verification matrix — 2026-11-12

Evidence levels are kept apart. **Every provider interaction in these tests is the mock provider (`VFD_MOCK_MODE=true`) or a test double. None of it is provider evidence.** The only provider evidence that exists is the earlier, separately preserved VFD DEV sandbox record (18/18 outward payments, not rerun; the sandbox is known to be unstable). No production, no real money, no hosted project was touched by anything below. "L" = isolated (no database), "P-twopin" = local disposable PostgreSQL (`twopin_rehearsal`), "P-S1" = local disposable PostgreSQL (`evid_test`), "P-matrix" = local scratch database (`evid_matrix`).

## Part 4 — fail-closed provider attempts (12 scenarios)
Rule under test: a money-moving provider call is made only after its attempt row is durably written; no durable attempt means the provider is provably never called.
| # | Scenario | Test (this round) | Level / result |
|---|---|---|---|
| 1 | Attempt persisted | `attempt-fail-closed.isolated` "normal path unchanged" (now asserts STRICT ORDER `attempt_insert → attempt_update:validated → provider_call → attempt_update:completed`) | L 36/36 for the pair with `customer-error-safety` |
| 2 | Attempt insert fails | same file, case 1 (provider not called; error says provably not sent) | L |
| 3 | Database statement timeout during attempt creation | case 2 | L |
| 4 | Thrown attempt-recording failure (no answer at all) | case 3 | L |
| 5 | Provider never called when durable creation fails | cases 1-3 plus the new all-forms case (`h.order` equals only `attempt_insert`, no update recorded) | L |
| 6 | Provider called only after the durable attempt | the strict-order assertion above (new this round; previously the order was collected but not asserted) | L |
| 7 | Duplicate client requests | `money-flows-http.live` "the same request sent twice moves the money once and returns the original transaction"; `airtime-data-journey` "a replay of a successful purchase never charges twice" | P-twopin, rerun in the final regression chain |
| 8 | Idempotent replay | same two, plus `withdrawal-crash` "SIMULTANEOUS RECOVERY RUNS: one marking, one settlement, at most one refund, never a second debit" | P-twopin |
| 9 | Interruption at the provider-call boundary | `withdrawal-crash` (crash after debit before any attempt; crash while in flight; crash after provider confirmed; crash after provider declined; crash before debit) 10 tests; `scheduled-airtime-crash` 9 tests | P-twopin |
| 10 | Provider timeout after a durable attempt | `money-flows-http` "provider TIMEOUT (outcome unknown): the debit stands, nothing is refunded or resent ..."; `withdrawal-crash`; `old-pending-withdrawal` | P-twopin |
| 11 | Uncertain outcome | `attempt-fail-closed` case 5 (recorded unknown, never retried); `money-flows-http` pending/unknown cases; `old-pending-withdrawal` 14 | L and P-twopin |
| 12 | Restart and recovery | `old-pending-withdrawal` "RECOVERY AFTER A RESTART: every marker is in the database ..." (fresh module graph, parked rows not checked, due rows checked); `withdrawal-crash` | P-twopin |
Properties checked in those files: no refund without a confirmed failure or approved evidence from a different person; fee at most once; the provider's `transfer` is spied to fail the test if recovery ever tries to send; every outcome has audit evidence (`audit_logs`, required write first); the audit detector (`detect_audit_discrepancies`) is exercised by `audit-evidence.live` and `admin-routes-http.live`.
Not proven by any of this: the behaviour of a real provider at these boundaries (X-3, X-4, X-8).

## Part 5 — journeys (request → authorisation → durable record → attempt → outcome → ledger → audit → customer-visible → reconciliation → recovery)
| # | Journey | Where it is verified (fresh results; counts in the closure report) | Gap or limit |
|---|---|---|---|
| 1 | Wallet deposit | `money-flows-http` (inward credit once at the confirmed amount; five concurrent deliveries credit once; unmatched account → Suspense, never lost; kobo staged whole; lower/higher/missing/malformed amounts); `audit-evidence` | Real VFD webhook never observed (X-3, X-7, OW-01) |
| 2 | Internal transfer | `money-flows-http` "moves exactly the amount, one transaction, two entries, succeeded; nothing created, nothing lost"; insufficient funds refused with nothing moved; `transaction-auth` (per-payment authorisation) | none beyond mock |
| 3 | External withdrawal | `money-flows-http`, `withdrawal-crash`, `withdrawal-controls`, `old-pending-withdrawal`, S1 `money-outcome` | Real provider payout only in the preserved 18/18 sandbox record |
| 4 | Group contribution | P-twopin: `emergency-fund-debt` and `full-lifecycle-simulation` (contributions with the 97/3 pool/Emergency-Fund split inside real cycles); `leader-succession`, `rotation-renewal`, `ownership-attribution` (group state around contributions). L: duplicate-contribution protection in `contribute-route.isolated` and `contribution-claim-classification.isolated` (not a live-database duplicate test this round) | none beyond mock; the platform-fee line is not individually re-asserted by a file I can cite from this round |
| 5 | Group payout | `full-lifecycle-simulation` (10-member, 10-cycle rotation), `emergency-fund-debt`, `admin-dissolve-refund`, `payout recovery` control | none beyond mock |
| 6 | Emergency Fund debt and recovery | `emergency-fund-debt` 16, `emergency-fund-debt-check` 3 | none beyond mock |
| 7 | Airtime purchase | `airtime-data-journey` 13, `scheduled-airtime-crash` 9 | mock provider |
| 8 | Data purchase | `airtime-data-journey` (plan recorded, statement line) | mock provider |
| 9 | Bill payments | Isolated: `bills-journey.test.ts` (46 tests, in-memory fakes, real route and resolution code) plus the shared outward-payment rules (`outward-payments.test`) and `stranded-recovery.test`. **Disposable PostgreSQL, second mandate: `bills-live-journey.test.ts` 15/15** (see the addendum). | Mock provider only; no real biller; no customer-id verification capability; bills production integration is VFD-dependent (X-9, bills hold) |
| 10 | Failed provider operation and reversal | `money-flows-http` provider FAILURE: separate compensating entry, balance restored; `airtime-data-journey` reversed purchase; `ledger-remediation-e2e` | VFD-side reversal never observed (X-4) |
| 11 | Duplicate requests, idempotency | see Part 4 rows 7-8 | |
| 12 | Duplicate webhooks | `money-flows-http` (duplicate delivery changes nothing; "WEBHOOK FIRST ... a duplicate and the poller then change nothing") | real retry schedule unknown (X-3) |
| 13 | Out-of-order webhooks | `money-flows-http` (late `payout.success` after a confirmed `payout.failed`; poller first then webhook; "payout.failed but the status query says the provider PAID: completed, never refunded") | field names/ordering of the real provider unconfirmed |
| 14 | Provider timeout | `money-flows-http`, `withdrawal-crash` | |
| 15 | Uncertain provider outcome | `old-pending-withdrawal` 14, `ops-money-checks` 4 (the control reports it, never green), S1 `monitoring` 10 | |
| 16 | Reconciliation | `unbalanced-transactions-check`, `external-partner-balance`, `evidence-history-reconstruction`, `admin-mismatch-release`, `mirror-controls`, S1 `monitoring` | The external-partner and bank-mirror checks compare the ledger with itself/mock: no real VFD statement exists (X-1, X-8) |
| 17 | Operator investigation and resolution | `old-pending-withdrawal` (API), `admin-routes-http` 26, the Edge run (45/45) | refund-from-evidence in the browser not shown (mock provider always answers "success") |
| 18 | Balance and ledger consistency | `nonnegative-balance-constraint` 7, `function-permission-matrix` 11 (P-matrix), `ledger-movement-key` 6 (P-matrix), `transaction-status-guard` 13 (P-matrix), `money_integrity_report` on Chiuba-dev (13 measures, read-only) | Chiuba-dev integrity verdict is "attention" (historical test data; see the closure report) |

A transaction is only counted proven where the test asserts the durable ledger entries and the audit record, not the HTTP 200. Where a file only asserts a status code, it is not cited above as proof of the ledger.

## Addendum (second mandate, 2026-11-12): bills and airtime/data now have dedicated journeys, and a per-journey evidence-level view
- **Bills:** the committed isolated journey `utilities/bills-journey.test.ts` (46 tests, in-memory fakes) was kept; the NEW `utilities/bills-live-journey.test.ts` 15/15 adds the real-database level (disposable PostgreSQL, real routers over HTTP, mock provider). Categories in the code: `electricity`, `cable_tv`, `internet`, `betting` (betting uses the `bill` transaction type). Each outcome asserts the durable transaction row, the wallet ledger entry (exactly the amount, no fee), the provider-attempt row and the statement; success, validation at two layers, insufficient funds, definite provider failure reversed once through a compensating entry, "provider not wired" (what live mode does today) reversed once after the designed second attempt (`DEFAULT_MAX_ATTEMPTS = 2`, new attempt row each time, 300 ms back-off), replay and five simultaneous duplicates (one transaction, one debit), timeout kept uncertain and completed once from an authoritative answer, timeout then authoritative FAILED refunded once, still-unknown stays unknown, fail-closed attempt write (provider never called, 0 attempt rows, refunded once), customer isolation and unauthenticated refusal. The one-attempt expectation I first wrote was wrong; the test now pins the real behaviour.
- **Airtime and data:** `airtime-data-journey` 15/15 (13 + 2 new: timeout then authoritative failure refunds once for both routes; fail-closed attempt write for both routes).
- **What is still not proven for bills:** a real biller was never involved, and there is no customer-id verification capability in the provider interface; VFD's flow needs biller code, payment item and validation that Chiuba does not model (X-9; bills hold).

| Journey | Isolated | Disposable PG (twopin) | S1 / matrix | Browser (local) | Chiuba-dev | Provider sandbox | Production |
|---|---|---|---|---|---|---|---|
| Wallet deposit, webhooks (duplicate, out of order) | yes (`webhook-inbound-credit`, `vfd-status-mapping`) | yes (`money-flows-http`) | no | no | read-only integrity only | **not run** (inbound credit never observed, OW-01) | no |
| Internal transfer | yes | yes | no | no | no | n/a | no |
| External withdrawal and recovery | yes | yes (crash, controls, recovery horizon, journeys) | S1 `money-outcome` (group money) | yes (evidence, approval, refund, contradiction) | no | **historical 18/18 outward payments only** | no |
| Group contribution, payout, Emergency Fund | yes | yes (lifecycle, debt, succession) | S1 `money-outcome` | no | read-only measures | no | no |
| Airtime, data | yes | yes (15 + 9 crash) | no | no | no | no | no |
| Bills | yes (shared rules) | **yes, new (15)** | no | no | no | no | no |
| Reconciliation, balance and ledger integrity | yes | yes | S1 `monitoring`, matrix (`ledger-movement-key`, permissions) | Command Center controls | read-only integrity report (13 measures) | no (no real statement) | no |
| Operator investigation and resolution | yes | yes (14) | no | **yes (45 + 10)** | no (no staff session) | no | no |

# Pre-production observability, auditability and financial evidence: foundation ledger

Started 2026-11-09. Branch `expo-sdk-57-upgrade` (work is **uncommitted**; commit and push need separate founder approval). Local only: no production, no live VFD, no real money, no hosting, no build, no devices. `OTP_MOCK_MODE` and `VFD_MOCK_MODE` stay `true`.

Principle: Chiuba must be able to explain every material movement of customer money, reconstruct important decisions and identify the actors responsible. The **ledger** proves money moved; the **audit trail** explains the actions, decisions and actors around it. They stay separate.

## 1. Original-state assessment (read from the code and a disposable PostgreSQL copy, not from documents)

**Existing and reliable (reused, not duplicated):** `events` (hash-chained, v2 content hash, `correlation_id` column), `ledger_entries` (immutable trigger), `transaction_attempts`, `payment_references` (provider response), `operational_outcomes`, `evidence_capture_failures`, request-id middleware, `redact.ts` (log redaction), the fraud/AML engine (`fraud.ts`: velocity, structuring, round trip, spike, to `risk_signals`, `fraud_flags`, `aml_cases`, STR drafts; `crossAccountIntelligence.ts`), `admin_actions` (actor, before/after, reason), the payment-authorisation records from the Two-PIN phase.

**Gaps found**

| # | Gap | Evidence |
|---|---|---|
| G1 | `audit_logs` was editable and deletable by the application role (no trigger); it had no actor, outcome, correlation, source or transaction link, and `user_id` was ambiguous between actor and subject. `admin_actions` was documented "immutable" with nothing enforcing it. `events` could be deleted. | 5,521 rows, no triggers |
| G2 | `writeAuditLog` swallowed insert errors: a money operation could proceed with no audit record | `compliance.ts` |
| G3 | The money routes wrote no audit record of the request, the actor, the authorisation or the outcome; events covered only part of the transactions | e.g. 89 events for 4,474 contributions |
| G4 | No correlation: `events.correlation_id` was set on 0 of 21,809 events; provider-call telemetry had no request or transaction link; the request id reached none of them | queries |
| G5 | Tracing one transaction meant hand-joining about eight tables; the payment authorisation was linked only by a fuzzy key match | schema |
| G6 | The fraud engine looked for transaction type `"withdraw"`; the real type is `"withdrawal"`, so **withdrawals were invisible to every rule** (the same slip `rules.ts` fixed on 2026-10-04). Detections cited no evidence ids, and every run inserted another identical flag (double-counting risk). | `fraud.ts` |
| G7 | No signal for repeated PIN lockouts, repeated failures or reversals, or outflow after a recovery / PIN reset / phone change | code |
| G8 | Unhandled 500s were logged but not persisted with request or customer context | `errorHandler.ts` |

## 2. Architecture and why it fits Chiuba

The simplest design that answers the requirement: **harden and extend what exists; add no platform.**

1. **One request context** (`lib/requestContext.ts`, AsyncLocalStorage): request id, a deterministic correlation UUID, and the actor (customer, staff, system, scheduler, provider). The audit trail, event bus and provider telemetry read it, so everything one request caused shares one id and names one actor. Scheduled jobs run under `runAsSystem(name, …)`.
2. **`audit_logs` becomes the audit trail** (migration `20261110100000`): additive nullable columns (`actor_type`, `actor_id`, `outcome`, `correlation_id`, `request_id`, `source`, `transaction_id`, `reason`, `before_state`, `after_state`) and indexes; **append-only for every database role** (UPDATE, DELETE, TRUNCATE blocked by trigger, also for `admin_actions`); `events` can never be deleted and only `status` / `processed_at` may change. `user_id` keeps its meaning (the customer the action is about); the actor is separate.
3. **`lib/audit.ts` `recordAudit`**: one write path with automatic redaction (credentials removed by key and pattern; account / phone style identifiers reduced to the last four). Two modes: **required** (throws `AuditUnavailableError`, the caller must stop) and **best-effort** (returns false, logs loudly, keeps a record in `evidence_capture_failures`). The existing 44 `writeAuditLog` call sites now go through it unchanged.
4. **Money-route audit middleware** (`middleware/auditMoneyMovement.ts`) on transfer, withdraw, deposit, airtime, data, bill, scheduled airtime, group contribution and Emergency Fund repayment. **Before** the handler it writes a *required* `payment_attempted` record (the request fails closed with 503 if it cannot). **After** the response it writes `payment_outcome` with an honest outcome. It stores only allow-listed, non-secret request fields and never changes the handler's answer. An attempt is never rewritten into a success: the outcome is a separate record.
5. **Outcome taxonomy** (never interchangeable): `rejected` (refused before processing: validation, rules, authorisation, funds; HTTP 4xx), `failed` (processing finished unsuccessfully), `unknown` (provider outcome not known, or a server error after the attempt), `reversed` (money returned), `pending` (held or awaiting settlement), `succeeded`. For 2xx and 5xx the **transaction record decides** (a debit followed by a provider failure answers 5xx but the transaction is `reversed`); a 4xx is never relabelled even if the idempotency key matches an older transaction.
6. **`financial_trace(transaction_id)`** (read-only, service role only) returns the transaction, attempts, provider references, ledger entries, events, audit records (including those sharing its request), the customer's payment authorisation (joined exactly through `user:idempotency_key`), outcomes, reversals and any signal that cites it. Exposed to staff at `GET /admin/trace/transaction/:id|reference` and `GET /admin/trace/request/:requestId`, under a narrow permission (`view_financial_trace`); **every read is itself audited with the staff member as actor, and nothing is shown if that record cannot be written.**
7. **Events:** the existing bus is reused; `correlation_id` is now stamped from the request context. No second event system.
8. **Errors:** the existing logger and request id remain; unhandled errors are now also persisted (`unhandled_error`: request id, customer if known, redacted message, no stack); provider calls are recorded through the audit path with the request's correlation id.
9. **Signals:** the existing engine is extended, not replaced. Existing rules now cite evidence ids, count withdrawals, and raise **one open flag per pattern per day**. Three new rules (repeated PIN lockouts, repeated failures / reversals, outflow after account recovery / PIN reset / phone change) are **investigation leads only**: an open `fraud_flags` row with reasons and evidence ids, and nothing else. They do not enter `risk_signals`, the risk profile, AML escalation or STR drafts, so they can never change a limit or hold a payment on their own.

## 3. Founder decisions D-AUD-01..07: APPROVED (instruction of 2026-11-09) and how each was implemented

| ID | Decision | Implementation | Evidence level |
|---|---|---|---|
| D-AUD-01 | Fail-closed required audit writes; keep required vs best-effort | `recordAudit(input, {required:true})` throws `AuditUnavailableError`; money routes answer 503 `AUDIT_UNAVAILABLE`, nothing moves, the approval stays usable; system movements (`auditSystemMovement`) refuse to run the money step when the attempt cannot be recorded; staff trace reads, staff changes, legal holds and erasures are required writes. Best-effort writes return false and keep a note in `evidence_capture_failures`. | unit (fake data layer) + live PostgreSQL |
| D-AUD-02 | Keep the audit middleware on the protected money routes | `auditMoneyMovement(kind)` is the first handler on deposit, transfer, withdraw, airtime, airtime/schedule, data, bill, contribute, emergency-fund/repay. Coverage verified by reading the route chains; no handler body changed. | live PostgreSQL (real handlers) |
| D-AUD-03 | Preserve append-only protection; be honest about the owner limit | Triggers block UPDATE / DELETE / TRUNCATE on `audit_logs`, `admin_actions`, `provider_interactions`, `erasure_operations`; `events` cannot be deleted and only `status` / `processed_at` may change. A database owner / superuser can disable a trigger: this is **not** absolute immutability (section 9). | live PostgreSQL, Chiuba-dev catalog |
| D-AUD-04 | Withdrawal fraud-rule correction | `"withdraw"` to `"withdrawal"` in the existing rules, with evidence ids and one open flag per pattern per day; manual-review controls unchanged; no auto-freeze, no automatic penalty. | live PostgreSQL |
| D-AUD-05 | **No second hash chain** | None built. Assessment: `events` is already hash-chained (v2 content hash) and `ledger_entries` are hash-chained; `audit_logs` is protected by append-only triggers and now carries `correlation_id` and `transaction_id`, so any audit row can be tied to the events and ledger entries of the same transaction. `audit_logs` itself is **not** hash-linked, so a database owner could alter it undetected by the database; detection would rely on the ledger / event chains (which cover the money facts), on the discrepancy detector, and on backups. Proportionate future option (not built): a periodic signed digest (Merkle root) of `audit_logs` written to an external write-once store, or one extra `previous_hash` column on `audit_logs` guarded by the same trigger. | design only |
| D-AUD-06 | Configurable retention and erasure framework | Migration `20261110130000`: classes on the existing `data_retention_policies` (financial records, audit evidence, security events, operational errors, application logs, personal data), 1,826 days (5 years) **provisional** minimum for financial and audit evidence, `legal_review_status` default `unconfirmed`; `legal_holds`; `erasure_operations`; `plan_erasure`, `execute_erasure` (two different people), `reapply_erasures`. | live PostgreSQL + Chiuba-dev |
| D-AUD-07 | Apply `20261110100000` to Chiuba-dev after inspection | Inspected (schema, constraints, indexes, trigger behaviour, role assumptions, data compatibility, rollback safety), rehearsed in a rolled-back batch, applied, history repaired, catalog and function hashes compared with local, row counts unchanged. Production untouched. | applied and verified on Chiuba-dev |

## 4. Stage records

### Stage 2: system-driven financial movements
* **Gap:** scheduled airtime, automatic group payouts, provider callbacks and recovery jobs moved money with no actor and no attempt / outcome record.
* **Decision / design:** one wrapper, `auditSystemMovement`, writes a required `system_payment_attempted` (before the money step) and a `system_payment_outcome` (after), paired by `attempt_ref`, naming the actor (`scheduler`, `system`, `provider`, `webhook`; never a person), the trigger (schedule id, group cycle, provider reference), the kind, the amount, the retry number and whether the result is confirmed or uncertain. Scheduler jobs run under `runAsSystem(jobName)`; the webhook router runs under `webhookContextMiddleware`.
* **Implemented:** scheduled airtime (`scheduledPayments.ts`), automatic group payouts (`payoutEngine.ts`, both call sites), outward-payment resolution (`outwardPayments.ts`), provider calls (`payments/instrument.ts`), webhooks, scheduler. The wrapper never moves money, so idempotency keys, replay checks and ledger RPCs are untouched; the money step's own result or exception is returned or rethrown unchanged.
* **Not separately wrapped (stated honestly):** automated Emergency Fund repayment through the payout deduction is recorded as part of the payout; reconciliation corrections and stranded-transaction recovery have a defined kind in the wrapper but no new call site: they keep their existing ledger, event and `operational_outcomes` records and now run under the system actor.
* **Tests:** 12 isolated tests (`system-provider-evidence.isolated.test.ts`): actor never a person, attempt before step, fail-closed, thrown step recorded as unknown, thrown step after a reversal recorded from the transaction, retry marker.
* **Limitation:** not exercised end to end through the real scheduler against PostgreSQL in this phase.

### Stage 3: payment attempts without a final outcome
* **Gap:** an attempt with no outcome (crash, lost write) was invisible.
* **Design:** `detect_audit_discrepancies()` (SQL, scheduled every 5 minutes as `audit_outcome_check`; no queue, no new platform). In flight = attempt younger than 15 minutes with no outcome (counted, not alerted). Overdue = older with no outcome: finding `attempt_without_outcome`. An outcome of `unknown` / `pending` older than 2 hours whose transaction is still pending: finding `unknown_outcome_unresolved`. **An absent outcome is a finding, never a failed payment.** One finding per source record (unique), only new findings alert, a late outcome or a settled transaction closes the finding automatically and says so in the audit trail. Staff with `view_audit_health` read, with `investigate_audit_discrepancies` claim and resolve (every change audited), at `/admin/audit-ops`.
* **Tests (disposable PostgreSQL, `tests/audit/sql/detector_evidence.sql`, all pass):** in flight not flagged; overdue flagged as missing not failed; second run raises no new alert and does not duplicate; late outcome closes and is recorded; system attempt with a recorded failure is not flagged; crashed system attempt is flagged; unknown outcome with pending transaction flagged then closed when the transaction settles; trace includes the finding and the provider timeout; append-only on audit and provider evidence.
* **Limitation:** the staff claim / resolve routes were type-checked and reviewed but not driven through HTTP in this phase.

### Stage 4: founder and staff administration
* **Design:** extends `admin_users` / `admin_roles` (permissions jsonb, server-side `hasPermission`). Role templates (categories, no accounts): `founder_owner` (wildcard), `operations`, `finance_reconciliation`, `compliance_investigation`, `read_only_auditor`. Distinct permissions: `view_financial_trace`, `view_sensitive_identity`, `investigate_signals` (no money-moving permission), `view_audit_health`, `investigate_audit_discrepancies`, `view_retention`, `manage_retention`, `manage_legal_holds`, `approve_erasure`. People are added only by invitation (single use, expiring, token stored as a SHA-256 hash, shown once) redeemed while signed in as themselves, with a confirmed matching email; **customer accounts (wallet or customer profile) are refused**; there is no public registration. `founder_positions`: `founder_1` and `founder_2` seats, both **unassigned**; no account, credential or shared login exists for Founder 2. Role changes, revocations and permission edits are atomic SQL functions that write `audit_logs` and `admin_actions` in the same transaction; nobody grants a permission they lack; only an owner creates or changes an owner; the last active owner cannot be removed; nobody changes or revokes their own access.
* **Tests (`tests/audit/sql/staff_rbac.sql`, all pass):** seats unassigned; investigator and auditor templates hold no money-moving permission; operations and auditor lack identity access; invalid / expired / mismatched / revoked / reused invitations refused; customer identity refused; founder seat filled once; last-owner, self-revoke, self-change, owner-only, least-privilege and reason rules; audit and `admin_actions` written; API roles cannot execute. Previously run live: unprivileged staff get 403 on traces.
* **Limitation:** the primary founder's own account is **not** created by this work: Founder 1 must be seated by redeeming an invitation (or an existing super-admin keeps access, as before: existing wildcard roles are untouched). Login, second factor and invitation delivery were not driven through real HTTP / email in this phase.

### Stage 5: retention, erasure and backup
* **Policy (provisional, needs qualified legal / CBN confirmation, nothing invented):**

| Class | Provisional minimum | Treatment |
|---|---|---|
| Financial records (`ledger_entries`, `transactions`, `str_reports`, `aml_cases`) | 5 years (1,826 days) | never erased, including on account-erasure requests |
| Audit evidence (`audit_logs`, `admin_actions`, `events`, `provider_interactions`, `audit_discrepancies`) | 5 years | append-only; never erased; contains no credentials and only masked identifiers |
| Security events | 2 years (placeholder) | kept in the audit trail |
| Operational errors | 1 year (placeholder) | |
| Ordinary application logs | 90 days (placeholder) | outside the database |
| Personal data (`users`, `profiles` contact / profile fields) | n/a | anonymised on a lawful request when nothing blocks it |

Nothing deletes on a schedule: the framework records the policy and enforces holds; periods are table rows, editable by `manage_retention` (audited), not code constants.
* **Legal holds:** on a user, a transaction, a group, or all evidence; any active hold blocks erasure of its scope; a hold placed by one person must be released by another.
* **Erasure:** requested by one staff member (`manage_retention`, audited), approved and executed by a different one (`approve_erasure`). The database re-checks: legal hold, non-zero balance, in-flight transaction, open compliance case, regulatory report on file, open audit discrepancy, open recovery case. If clear, it anonymises only phone, email, name, date of birth, gender, address, profile image, occupation (phone becomes `deleted-<id>`); the user row and id stay because the ledger refers to them. BVN / NIN hashes are **kept** (one-way) for duplicate-identity prevention pending a legal decision. The record (`erasure_operations`, append-only) stores counts only, never the erased values; the audit row likewise.
* **Backups:** a backup taken before an erasure still contains the erased data. After any restore run `SELECT public.reapply_erasures();` (idempotent) to anonymise it again, then check the audit entry `erasures_reapplied_after_restore`. Hosted backup retention must not exceed what legal review allows for personal data; ledger and audit evidence are meant to be restorable.
* **Backup / restore procedure for evidence (local, tested):** `pg_dump -Fc`, restore into a clean database, compare row counts of `audit_logs`, `admin_actions`, `events`, `provider_interactions`, `audit_discrepancies`, `ledger_entries`, `transactions`, `erasure_operations`, `legal_holds`; confirm triggers and functions came back; run `reapply_erasures()`; confirm an UPDATE on `audit_logs` is refused in the restored copy. Local result: counts identical (audit_logs 7,058; events 22,182; ledger_entries 20,603; transactions 17,353), append-only trigger still blocking, `reapply_erasures` ran.
* **Tests (`tests/audit/sql/retention_erasure.sql`, all pass):** unknown / clean subject plan; same person cannot request and approve; reason required; user hold blocks; all-evidence hold blocks; completed erasure anonymises, keeps the user row, writes audit; erased values absent from the record and the audit row; erasure record append-only; restore simulation re-anonymised and idempotent; other users untouched; no write path to money tables; API roles cannot execute. The run found and fixed a real defect (array append of a string literal).
* **Not claimed:** production backups / point-in-time recovery do not exist yet (D-S1-01 OPEN); no retention schedule runs; legal periods are unconfirmed.

### Stage 6: VFD evidence integration preparation (mock only)
* `provider_interactions` (append-only): provider, operation, `mode` (`mock` / `live`), our reference, the provider's reference, requested / responded timestamps, latency, provider status exactly as reported, `timed_out`, attempt number (retries counted by reference), outcome `confirmed_success` / `confirmed_failure` / `unknown`, redacted request / response evidence, correlation, request and transaction ids. A pending answer, an exception and a timeout are all `unknown`.
* **Done locally:** structure, redaction, confirmed / unknown mapping, timeout detection, retry counting, trace inclusion; 6 unit tests on the mapping and redaction, plus database tests above.
* **Deferred:** every row says `mode='mock'` and is **not** evidence about the live VFD API; real request / response shapes, real timeout behaviour and real webhook field names need VFD sandbox / production access.

### Stage 7: audit-failure monitoring
* `audit_health_report(hours)` and `GET /admin/audit-ops/health` separate: **recorded failure** (`recorded_audit_write_failures`: an audit write failed and a note was kept), **unrecorded failure** (`transactions_without_audit_record`: a transaction exists but no attempt record names it), **missing outcome** (`open_attempts_without_outcome`), **uncertain outcome** (`open_unknown_outcomes`), plus in-flight, unhandled errors, trace-service failures, repeated failures by kind (5 or more in the window) and the last detector run. New findings alert once. Trace-service failure is itself audited.
* **Operator response to an audit outage:** see `docs/launch/AUDIT_OUTAGE_RUNBOOK.md`.

### Stage 8: Stage 1 blockers: exact status
See `docs/FOUNDER_DECISION_REGISTER.md` section A: D-S1-01, D-S1-02 and D-S1-08 remain **OPEN**; evidence updates and exact dependencies are recorded there. Nothing was marked complete from local tests.

## 5. Migrations

| Migration | Purpose | Local PostgreSQL | Chiuba-dev | Production |
|---|---|---|---|---|
| `20261110100000_audit_foundation.sql` | audit columns, append-only triggers, `events` protection, first `financial_trace` | applied | applied, history recorded, catalog and function hashes identical | not applied |
| `20261110110000_audit_operations.sql` | detector, discrepancies, provider evidence, health report, trace v2 | applied | rehearsed (rolled back), applied, history recorded, hashes identical | not applied |
| `20261110120000_staff_administration.sql` | role templates, invitations, founder seats, staff functions | applied | same | not applied |
| `20261110130000_evidence_retention.sql` | retention classes, legal holds, erasure | applied | same | not applied |

Rollbacks: `supabase/proposed/*.down.sql` (they keep audit columns and `erasure_operations` on purpose, because dropping them would destroy evidence). Chiuba-dev row counts before and after were identical (audit_logs 5,195; admin_actions 1,360; events 20,969; transactions 16,217; ledger_entries 19,044; account balance sum 190,237,408). Production is untouched: apply only after **R-045** reconciliation and the production backup / restore blockers.

## 6. Verification actually performed

**Earlier in this work (before this phase):** full isolated suite 59 batches, 177 files, 2,928 tests passed; live PostgreSQL files 97 / 97; backend type-check 0 errors; floating-promise guard passing; a mutation check (trigger disabled) made the integrity test fail before restoration.

**This phase (each actually run):**
* Disposable PostgreSQL SQL suites: retention / erasure (all checks pass), staff RBAC (all pass), detector and evidence (all pass). Stored in `backend/tests/audit/sql/`; run with `psql -f` against a database carrying the migrations; each runs in a transaction that rolls back.
* Isolated unit tests: `audit-unit.isolated.test.ts` 29 / 29; `system-provider-evidence.isolated.test.ts` 12 / 12.
* Backend type-check: 0 errors; floating-promise guard: OK.
* Local backup / restore of the evidence data: counts identical, triggers intact, erasures re-applied.
* Chiuba-dev: rolled-back rehearsal with assertions (tables, 14 functions, seats, privileges, append-only triggers, retention classes, detector / health / erasure behaviour), then apply, history repair, hash comparison, counts unchanged.
* The earlier tables below remain valid for the first foundation phase.

| Required scenario | Result |
|---|---|
| Successful operation, complete trail | transfer: attempt + outcome (succeeded, linked transaction id, same correlation id as the event), ledger debit and credit, authorisation row, all reconstructed by one `financial_trace` call, by id and by reference through the admin endpoint; the staff read is audited with the staff actor |
| Rejected transaction and recorded outcome | no authorisation: attempt + `rejected` (reason `TRANSACTION_AUTH_REQUIRED`), no transaction, balance unchanged; insufficient funds likewise |
| Provider failure and reversal | outcome equals the real transaction state (`failed` / `reversed`), never `rejected` or `succeeded`; the debit is visible in the trace |
| Duplicate request / idempotency | two attempt and two outcome records, one transaction, one debit, the second outcome marked `idempotent_replay`; a gate refusal of a replay stays `rejected` |
| Uncertain provider outcome | provider answer "pending/processing" is recorded as `unknown` (never a success), with the transaction linked |
| Failed audit operation | attempt write lost: payment refused 503 `AUDIT_UNAVAILABLE`, nothing moved, approval untouched and usable afterwards; staff evidence read refused when its own record cannot be written; best-effort write lost: caller not blocked, failure kept in `evidence_capture_failures`; outcome write lost: customer's answer unchanged, attempt stands, no false success record |
| Administrative changes and attribution | staff trace reads recorded with `actor_type=staff` and the staff id; unprivileged staff refused (403) |
| Suspicious-activity signals | each of the three leads fires only above its threshold and cites ids that resolve to real records; one open flag per pattern; withdrawals now counted; leads create no risk signal, AML case, STR or profile change |
| Protection against modification | UPDATE / DELETE / TRUNCATE rejected on `audit_logs` and `admin_actions`; `events` reject DELETE and any change beyond `status` / `processed_at`; API roles have no access |
| Redaction | PINs, OTPs, tokens, passwords, signatures, private keys, BVN/NIN, JWTs absent; account and phone numbers reduced to the last four |

## 7. Not tested in this phase (stated plainly)

**Final regression (2026-11-09, local only):** isolated suite 178 files / 2,947 tests, all passed, none skipped (run in 18 single-process batches). Live suite 76 files / 755 tests on the disposable local PostgreSQL stack: 501 passed, 120 failed, 134 skipped; every failing file was compared against a clean export of HEAD (636fd17) on the same stack and fails identically there (environment: no Supabase Auth login in the local stack, the Phase 2 membership-limit trigger, the first-debit / transaction-status guards that closed fixtures predate, shared notification-queue state); 3 files that showed extra failures in the full run passed or matched baseline when re-run alone. New real-HTTP test `tests/audit/admin-routes-http.live.test.ts`: 18 / 18 passed (real guard chain, staff, retention, trace and audit-ops routes). Not tested at all: hosted behaviour beyond the Chiuba-dev rehearsal and catalog comparison, real SMS / email delivery of invitations, the live VFD API, real network timeouts, any device.

## 8. Closed versus open

**Closed (locally, with the evidence level above):** fail-closed audit writes; money-route audit coverage; append-only protection; withdrawal rule fix; system-driven movement audit (airtime, payouts, outward resolution, webhooks, provider calls); missing / unknown outcome detection; provider evidence structure (mock); staff RBAC and founder seats (unassigned); retention classes, legal holds, two-person erasure, restore re-application; audit health report; migrations applied to Chiuba-dev.

**Open (cannot be closed locally; the HTTP-route gap listed earlier is now closed against the local stack):** hosted backups / PITR and a tested hosted restore (D-S1-01); provider-backed first-debit protection and live VFD evidence (D-S1-02, D-S1-08); legal / CBN confirmation of the retention periods; the BVN / NIN hash retention decision; production migration (after R-045); Founder 1 seating and Founder 2 invitation (real people, real emails); real invitation delivery; hash-link or external digest for `audit_logs` (future, optional); database-owner access control in production (restricted production access).

## 9. Honest limits

* A database owner or superuser can disable a trigger. The protections stop the application and every ordinary role; they are not absolute immutability. Compensating controls: restricted production database access, the hash-chained ledger and events, the discrepancy detector, backups.
* `audit_logs` is not hash-linked (decision D-AUD-05).
* The outcome record is written after the response and cannot block it; a lost one is found by the detector.
* Fail-closed means an audit outage stops money routes (503): an availability dependency, by decision.
* `audit_logs.user_id` on rows written before this work is ambiguous (subject or actor); not rewritten.
* Old dev scripts that delete from `events` fail by design.

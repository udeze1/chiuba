# CHIUBA KYC — Stage 5 and Stage 6 readiness report (2026-12-01)
Authority for decisions: `CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md` (section "Stage 5 and Stage 6 — readiness, shared decisions and deferred dependencies"). This report holds inspection evidence only. Stage 3 and Stage 4 stay IC. Statuses: CLOSED / IMPLEMENTED — NOT VERIFIED / PARTIAL / OPEN / BLOCKED / DEFERRED / BLOCKED — PRODUCTION API REQUIRED; plus IC / OV / ED / PR.

## 1. Inventory of what exists (inspected read-only; hosted history 266)
| Area | What exists | State |
|---|---|---|
| KYC provider contract | `lib/kyc/types.ts` (`KYCProvider`: verifyBVN, verifyNIN, verifyLiveness), `index.ts` selector, `vfdProvider.ts` | Mock only. Live mode throws "not yet configured". Contract is an **internal assumption** (its own comment says VFD's real docs are unconfirmed). Unversioned; no selfie-to-ID match as a separate call; no outcome states beyond success/false |
| Payment adapter | `lib/payments/*` (VFDPaymentProvider, vfdHttpClient 583 lines, vfdLive, sandbox guard, vfdStatus) | Money-side; separate from KYC. Not to be reused for KYC contracts |
| Sanctions | `lib/sanctions/types.ts` (provider interface with `result: match / no_match / error`), `mockProvider.ts` (fixture list, `SANCTIONS_MOCK_MODE`), `lib/sanctionsScreening.ts` (orchestrator: audit, `sanctions_checks`, escalation to fraud_flags / aml_cases / STR, re-screening job) | Orchestrator and escalation are real; provider is mock. Findings F5-1 to F5-4 below |
| Liveness | `lib/kyc/onboardingLivenessPolicy.ts`, `livenessAttempt.ts`, append-only `identity_liveness_evidence` (match_score, provider mode) | IC (Stage 4). Live mode fails closed without both thresholds (D-K8) |
| Provider interaction history | table `provider_interactions` (89 rows: provider, operation, mode, correlation_id, request/response reference, latency, timed_out, attempt_number, outcome, request/response evidence, error) | Exists and is payment-oriented. Fit for KYC calls to be assessed in Stage 5 (reuse before building) |
| Consent | table `consent_records` (469 rows: consent_type, accepted, policy_version, ip, device, accepted_at, withdrawn_at) | Exists. D-S3-08 (explicit consent per purpose, no default 1.0.0, biometric) still AWAITING FOUNDER |
| Retention | `data_retention_policies` (18 rows, all provisional and unconfirmed; no job applies any period) | Labels only. No periods invented |
| Erasure and holds | `erasure_operations` (0 rows), `legal_holds` (0 rows), `plan_erasure`, two-person approval (code-enforced, never run with two real people), `reapply_erasures()` | IC for the framework; gaps in `CHIUBA_KYC_STAGE3_RETENTION_ERASURE_PRIVACY.md` section 3 |
| Correction | `correct_verified_identity()`, append-only `profile_corrections` | IC, interim single-person (D-K4) |
| Identity audit | `identity_audit_logs` (0 rows, unused); `audit_logs` is the live trail | Dormant table |
| Support, appeals, escalation | support tickets, `rule_appeals`, aml_cases / fraud_flags / STR pipeline | Exists |
| Credentials | `lib/env.ts` boot validation; VFD secrets required in production; keyed-hash ring check | Exists; no KYC-provider credential contract or rotation design yet |
| Documents | counsel brief (17 questions), retention/erasure/privacy position, external action packs | Exist. **No** NDPA/GAID review, DPIA, breach/incident runbook or CBN/AML requirements matrix exists yet |

## 2. Reusable as is
Sanctions orchestrator and escalation pipeline; `provider_interactions` (candidate); `identity_liveness_evidence`; `consent_records`; erasure, legal-hold and correction frameworks; the fail-closed live-mode pattern; the audit design (tiers A/B/C and paging).

## 3. Findings from this inspection (new; evidence is code, nothing was run against customers)
- **F5-1 (unsafe, latent): an `error` result can clear a customer.** `runSanctionsScreening` returns `cleared: result.result !== "match"`. A provider that returns `{success:false, result:"error"}` instead of throwing is treated as CLEARED, and the error is written to `sanctions_checks` as a normal row. Today only the mock exists (it never returns `error`), so no customer is affected. It must be fixed before any real provider is attached.
- **F5-2: mock results are recorded as if from a real provider.** `sanctions_checks.provider` is hard-coded `chiuba_sanctions_gateway`, with no mode, no provider reference and no failure rows; a mock "clear" is indistinguishable from a real one in the database.
- **F5-3: no pending, unavailable or potential-match state.** The contract has only match / no_match / error; there is no confirmed-versus-potential distinction, no pending, no retry record.
- **F5-4: the re-screening job counts every non-clearance as a "match"** (an unavailable provider would be reported as matches) and uses a 30-day constant that is not a founder decision.
- **F5-5: KYC provider contract is unversioned and success-boolean only**; no distinct failure classes (timeout, unavailable, rejected input, ambiguous).
- **F6-1: no NDPA/GAID mapping, DPIA, breach runbook or CBN/AML matrix** exist; Stage 3 only listed counsel questions.
- **F6-2: `identity_audit_logs` is unused**, leaving a second, empty identity trail.

## 4. Stage 5 requirement by requirement
| Req | Status | Note |
|---|---|---|
| 5.1 adapter review | **PARTIAL** (this report) | findings F5-5; payment adapter must stay separate |
| 5.2 versioned internal contracts | **OPEN** | to be written as INTERNAL PROPOSED contracts, each field labelled confirmed / internal / assumed / provider-specific deferred. No field is confirmed today |
| 5.3 real verification, liveness, image match boundaries | **OPEN**; real provider execution **BLOCKED — PRODUCTION API REQUIRED** (ED) | boundaries internal only |
| 5.4 KYC-07 sanctions replacement | **OPEN**; first batch below fixes F5-1 and F5-3 internally; real screening ED | no sanctions provider is named or assumed |
| 5.5 KYC-08 request/response/outcome history | **OPEN**; design reuse of `provider_interactions` vs a KYC-specific minimised table is a shared decision (S56-03) | no raw payloads or documents by default |
| 5.6 reliability | **PARTIAL**: idempotency of the tier decision exists; no KYC-call timeout, bounded retry, duplicate-call or pending handling | no assumption that VFD retries |
| 5.7 credentials | **OPEN**: boot-check pattern exists; design needed | no production credential activated |
| 5.8 controlled production-test preparation | **OPEN** (documentation) | VFD sandbox unstable; production access ED |
| 5.9 ₦230 | **PRESERVED**; no pricing change; any provider-cost uncertainty is listed for founder review, not assumed | |

## 5. Stage 6 requirement by requirement
| Req | Status | Note |
|---|---|---|
| 6.1 retention | **PARTIAL**: labels exist, no periods (none invented); needs a per-category matrix separating legal requirement, recommended practice and founder decision | counsel-dependent |
| 6.2 account deletion and identity records | **PARTIAL**: framework IC; two deletion paths differ (counsel Q2); documents and attachments untouched (counsel Q5) | no deletion performed |
| 6.3 correction procedure | **PARTIAL**: mechanism IC; end-to-end procedure (request, ownership proof, disputed or fraudulent requests, escalation) not written; four-eyes not claimed | |
| 6.4 consent | **PARTIAL**: table exists; D-S3-08 awaiting; lawful-basis mapping not done | |
| 6.5 access and correction rights | **OPEN**: no access-request process or tracking | |
| 6.6 NDPA and GAID review | **OPEN**: primary-source research needed; counsel for interpretation | |
| 6.7 DPIA | **OPEN**: internal draft possible now | |
| 6.8 breach detection and notification | **OPEN**: audit paging exists (delivery unverified, OV); no incident runbook; D-S3-12 awaiting | |
| 6.9 CBN KYC and liveness | **OPEN**: primary-source review needed | |
| 6.10 AML/CFT retention | **OPEN**: primary-source review needed | |
| 6.11 auditable lifecycle | **PARTIAL**: audit, corrections and erasure ledgers exist; consent, access and restriction events not unified | |

## 6. Shared architecture and lifecycle dependencies
1. **Provider payload minimisation (S56-02):** Stage 5 stores outcome, scores, provider reference, mode, timings and a hash of the request; not raw images or documents; Stage 6 retention then has little to delete.
2. **One history store (S56-03):** reuse `provider_interactions` (needs a minimised KYC evidence shape and `operation` values) rather than a second table, unless inspection shows it cannot hold KYC safely.
3. **Lawful basis per processing activity (S56-04):** consent is not assumed for identity verification required by regulation; biometric/liveness consent is a counsel question.
4. **Retention of provider evidence** follows the retention matrix; nothing is deleted until periods exist.
5. **Disputed outcomes:** a failed verification or sanctions hold links to appeals and correction; a correction never silently rewrites provider evidence.
6. **Erasure vs required records:** provider references, outcomes and audit are retained or restricted, not deleted, until counsel answers Q1–Q6.
7. **Secrets and access:** staff access to provider evidence reuses `view_sensitive_identity` with audit and reason.

## 7. Risks
Customer money: none introduced; F5-1 is latent and fixed first. Security: credential handling not yet designed (5.7). Privacy: biometric and image handling lack a settled lawful basis and DPIA (6.6, 6.7). Compliance: no verified CBN, NDPA or AML mapping exists, so no compliance claim is made.

## 8. External dependencies deferred (ED; none blocks internal work)
X-VFD-01 to 06 (see register). Plus: sanctions provider not chosen (founder and commercial decision, ED); VFD sandbox unstable and production API access outstanding; provider DPA; counsel answers (17 questions); primary-source legal text must be fetched and cited, any interpretation goes to counsel.

## 9. Existing decisions needing no further approval
D-K1 (BVN or NIN; ₦230 package), D-K3, D-K4 (interim), D-K5, D-K7, D-K8, D-K9, the legacy-cohort policy, rules 0014–0016 seed. D-K8/D-K9 remain principles with numbers deferred.

## 10. New decisions requiring founder approval (proposed in the register, none approved)
S56-01 provider-agnostic contract versioning approach; S56-02 payload minimisation (no raw images/documents stored by default); S56-03 reuse `provider_interactions` for KYC history; S56-04 lawful-basis mapping approach; S56-05 sanctions outcome vocabulary and fail-closed rule (clearance requires a real, successful, non-match result; mock results are marked and never count as production clearance); S56-06 re-screening interval (the current 30 days is an unapproved constant); S56-07 sanctions provider selection (not before founder and commercial input).

## 11. Recommended sequence (both workstreams)
1. **Batch A1 (now, authorised): sanctions fail-closed fix** (F5-1/F5-3): clearance only for a successful, non-match, non-mock-in-production result; error/unavailable/pending give a hold-and-retry state, never a clearance. No migration.
2. **Batch B1 (documentation, parallel): primary-source regulatory research** (NDPA, GAID, CBN KYC/liveness, AML/CFT retention) into three matrices, each row citing its source and labelled confirmed / counsel.
3. **Batch A2: internal versioned contracts** (identity, liveness, image match, sanctions, outcomes, error classes) as types plus a contract document; labels confirmed/internal/assumed/deferred.
4. **Batch B2: lifecycle record** (retention matrix, deletion/anonymisation map, correction and access-request procedures, consent/lawful-basis map).
5. **Batch A3 and B3 together (shared decisions S56-02/03 first): provider history (KYC-08)** with minimised evidence and sanctions recording (mode, reference, outcome), as a migration only after backup-first and review.
6. **Batch A4: reliability** (timeout, bounded retry, duplicate protection, pending handling) against a simulated provider only.
7. **Batch B4: DPIA draft and breach/incident runbook**; **A5: credential and production-test preparation documents**.
8. Final reconciliation of both stages.

## 12. Smallest safe first batch and its evidence
**A1.** Change: `runSanctionsScreening` clears only when the provider call succeeded and returned `no_match`; `error`, `success:false` or an unreadable result gives a hold (as today for a thrown error) with an audit row of `sanctions_screening_unavailable`; the re-screening job stops counting non-clearances as matches. Evidence: focused isolated tests (match holds; no_match clears; `error` holds; thrown holds; mock behaviour unchanged) plus the existing onboarding tests; typecheck. No schema change, no customer data touched, hosted history stays 266.

## 13. Exclusions and non-goals
No production change, deploy, commit or push; no db push; no secrets printed; no change to balances; no weakening of KYC, sanctions or spending controls; no invented VFD fields, score scales, retry guarantees, retention periods or legal conclusions; no sanctions provider named; ₦230 unchanged; the 30 synthetic records unchanged; Stage 3 and 4 not reopened; D-S3-04/08/10/12 stay AWAITING FOUNDER; no second reviewer assumed; no outbound message to VFD or counsel.

## 14. Batch A1 executed (2026-12-01): sanctions fail-closed — IMPLEMENTED, tests passed
Files (integration worktree, uncommitted): `src/lib/sanctionsScreening.ts`, `src/lib/sanctions/types.ts` (adds optional `mode`), `src/lib/sanctions/mockProvider.ts` (marks `mode: "mock"`), new `tests/auth/sanctions-fail-closed.isolated.test.ts` (7 tests, registered in the isolation manifest).
Behaviour now: clearance only from a successful call answering `no_match`; `success:false`, `error`, pending, unknown or null results and thrown errors give a hold with a `sanctions_screening_error` audit row and no `sanctions_checks` row; mock results are recorded as `mock_sanctions_fixture`; the re-screening job counts only real matches. Behaviour for a match or a clean mock result is unchanged. No migration, no data touched, history 266.
Results: new tests 7/7; whole `tests/auth` directory 482/482; backend typecheck clean. Findings F5-1, F5-2, F5-3 (outcome vocabulary partially: unavailable vs match vs cleared), F5-4 fixed in code. Still open: a distinct *pending / potential match* stored state and retry records (A3/A4); the real provider (ED). Stage 5 status: PARTIAL (A1 IMPLEMENTED — tested in isolation; hosted route behaviour not re-run).

## 15. B1 and A2 delivered (2026-12-01)
B1: `CHIUBA_KYC_STAGE6_B1_REGULATORY_RESEARCH.md`. A2: `CHIUBA_KYC_STAGE5_A2_PROVIDER_CONTRACTS_PROPOSAL.md`. Summary and classification in the central register (section "B1 and A2 delivered for review"). A1 stays IMPLEMENTED — NOT VERIFIED at the hosted route. Dependent work (adapter refactor, A3 storage, A4 reliability, B2 lifecycle record) waits for review.



## Stage 5 A3 / Stage 6 B2 round (2026-12-01): evidence entry
Authority: the central register section "Stage 5 A3 (Option C) and Stage 6 B2: revised proposals delivered for review". This round was **design and read-only inspection only**.
- Read-only inspection of Chiuba-dev (role `supabase_read_only_user`; SELECT only): `chiuba-tools/a3_inspect.sh`, `a3_inspect2.sh`, `a3_inspect3.sh`, `a3_inspect4.sh`; verbatim results `a3_inspection_result.txt`, `_part2.txt`, `_part3.txt`, `_part4.txt` (copies in `docs/evidence/money_movement_closure/kyc_stage3/`). Includes `has_table_privilege` for `anon`, `authenticated` (all false) and the raw ACL for `service_role` (full privileges), table and trigger-function owners (`postgres`), trigger state (enabled), default privileges, existing identity history tables, `plan_erasure` references, legal-hold constraints, retention labels.
- **Not tested:** that the triggers actually refuse a mutation; that the owner or superuser cannot disable them (they can); any behaviour of the proposed table (it does not exist). No protection is claimed that was not tested.
- Documents produced: `CHIUBA_KYC_STAGE5_A3_STORAGE_PROPOSAL.md` (revised, Option C), `CHIUBA_KYC_STAGE6_B2_IDENTITY_LIFECYCLE_RECORD.md` (draft). Five-year retention minimum: PROVISIONAL.
- Hosted migration history 266 (unchanged). No SQL written, no migration, no application code change, no customer data change, no hosted or production change, nothing staged, committed, pushed or deployed.


## B2 revision (2026-12-01)
B2 is now Revision 2 (`CHIUBA_KYC_STAGE6_B2_IDENTITY_LIFECYCLE_RECORD.md`); decisions B2-01 to B2-05 are entered individually in the central register, all PROPOSED and none approved.



## Closure assessment (2026-12-01): classification and corrections
Authority: the central register section "Stages 5 and 6: closure assessment (2026-12-01): NEITHER STAGE QUALIFIES FOR IC"; full evidence in `CHIUBA_KYC_STAGE5_STAGE6_CLOSURE_ASSESSMENT.md`. **Stage 5 = PARTIAL; Stage 6 = PARTIAL; no PR claimed.** Corrections recorded there: (a) Batch A1's mock handling is a **database label only**; in production a mock sanctions `no_match` still clears (finding F5-7); (b) A1 is IMPLEMENTED — NOT VERIFIED at the route and hosted level; (c) A2 is a design approval, not implemented; (d) the sanctions rows stored before A1 (54 labelled `chiuba_sanctions_gateway`, 32 with a null provider) are all mock-era; (e) the original PDF of CBN circular 001/053 was read as images and matches the OCR text, and MLPPA s.7, s.8 and s.19 were read from a Gazette-layout copy; the CBN AML/CFT/CPF Regulations 2022 remain unverified; (f) migration history: 266 is a row count, `20261203170000` the largest version, ten versions are future-dated labels; new migrations must exceed `20261203170000`. No code, migration, database, provider or production change was made.


## Completion programme, Priorities 1 to 7 (2026-12-01): outcome
Authority: the central register section "Stages 5 and 6: Completion Programme, Priorities 1 to 7: outcome" and `CHIUBA_KYC_STAGE5_STAGE6_CLOSURE_ASSESSMENT.md` section 7. **Stage 5 = PARTIAL; Stage 6 = PARTIAL; no PR.** Findings: **F5-7 CLOSED (internal)**; F5-8 recorded and mitigated (historical sanctions rows untrusted in production, not rewritten); F5-9 closed by the A2 adapter; F5-10 closed in-process (durable protection awaits A3). New: S56-08 (outage handling, PROPOSED). Regression: 28 files, 741 tests pass; typecheck clean; hosted history 266 unchanged; no migration applied; nothing staged, committed, pushed or deployed.



## Final completion programme (Tasks 1 to 7), 2026-12-01: outcome
Authority: the central register section "Stages 5 and 6: final completion programme (Tasks 1 to 7): outcome and decisions" and `CHIUBA_KYC_STAGE5_STAGE6_CLOSURE_ASSESSMENT.md` section 8. **Stage 5 = PARTIAL; Stage 6 = PARTIAL; no PR.** Findings: A3 review changed the prepared migration (`phase` model; 114/114 scratch checks; NOT applied); **S56-08 implemented** (an outage is not a match; no hold; throttled page; retryable) with the principle agreed by the founder and the numbers not approved; **A2/Priority 5 reconciled** (logical submission versus provider attempt); new primary-source finding **GAID Art 18(1)(b): consent is required for processing sensitive personal data** (counsel on interaction with NDPA s.30); consent recorded as seven bundled rows per customer, all version `1.0.0`, 0 withdrawals, consent events unaudited; device photo cleanup on leaving the liveness screen (app, type-checked, not device-tested); Stage 5.7 credential design and 5.8 production-test plan written (not performed). Hosted migration history 266 unchanged; no migration applied; no production change; nothing staged, committed, pushed or deployed.

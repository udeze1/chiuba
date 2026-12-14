# CHIUBA KYC Stages 5 and 6 — closure assessment (2026-12-01)
**Result: neither stage qualifies for IC. Stage 5 = PARTIAL. Stage 6 = PARTIAL.** Neither is forced closed. No PR (production readiness) is claimed for either. This document is an **evidence record**; decisions stay in `CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md` (section "Stages 5 and 6 — closure assessment"). Stages 3 and 4 are IC and were **not reopened**. This exercise made **no code change, no migration, no database write, no provider call, no customer-data change**; nothing was staged, committed, pushed or deployed.
Evidence classes (as in the B2 record): **FV** freshly verified in this exercise; **INH** inherited, not re-verified; **CI** code-inspection observation (read, not run); **UA** untested assumption; **PC** proposed control (does not exist).

## 1. Baseline established in this exercise (FV unless stated)
Files: `chiuba-tools/close56_baseline.sh` and `close56_baseline_result.txt` (copies in `docs/evidence/money_movement_closure/kyc_stage3/`). All queries are SELECT-only, run as `supabase_read_only_user`.

### 1.1 Migration history and the reported "discrepancy" (FV)
| Evidence | Value |
|---|---|
| Database clock | `2026-12-01 17:37:43 UTC`; the local machine date is also 2026-12-01 |
| Rows in `schema_migrations` | **266** |
| Earliest and latest version | `20260701` and **`20261203170000`** |
| Columns of `schema_migrations` | `version`, `statements`, `name` only: **no applied-at timestamp exists** |
| Versions dated after today (2026-12-01) | **10**: `20261202100000`, `20261202110000`, `20261203100000` to `20261203170000` (names: identity_event_once, claim_identity_same_user_race, identity_record_protection, kyc_tier23_and_assignment_guards, sanctions_hold_guard, audit_reliability, identity_hash_versioning, kyc_verification_quality, liveness_rule_definition_seed, group_rule_definitions_seed) |
| File modification times of those ten | 2026-11-30 14:11 to 2026-12-01 12:29 local: **each file was authored before its own version date** |
| `20261201100000_remove_member_atomic` | dated today, consistent with the real clock |
| Proposed table `kyc_provider_interactions` | **does not exist** (`to_regclass` null) |
**Conclusion.** (1) **"266" and "20261203170000" are two different measures**, not a conflict: 266 is the **count of rows**; 20261203170000 is the **largest version string**. (2) It is **not a clock fault**: the database and the machine agree on 1 December 2026. (3) It is **not a history anomaly**: no gaps or duplicates were observed in the newest rows, and nothing was altered. (4) The ten versions are **future-dated version labels**: their dates are one to two days ahead of the day they were authored. The authoring pattern (files created on 30 November to 1 December, labelled 2 and 3 December, grouped by batch) is consistent with **deliberate labelling chosen to sort after existing versions**, but **the database cannot prove intent and no document records who decided it (UA)**. (5) **Operational consequence:** migrations are applied in version order, so **any new migration must carry a version greater than `20261203170000` regardless of the calendar date**, otherwise it would sort before the future-dated ones and be reported out of order. Migration history was **not modified**. Recommended (founder awareness, not a defect): record the labelling convention in the migration runbook.

### 1.2 What exists in the database today (FV)
`sanctions_checks`: **54 rows labelled `chiuba_sanctions_gateway`** (51 no_match, 3 match) and **32 rows with a null provider** (all match). **Every one was produced by the mock provider** (the code path has only the mock). They are **indistinguishable from real provider rows in the data**, and the table is append-only, so they cannot be relabelled: they must be annotated in the documentation as mock-era (finding F5-8). The label `mock_sanctions_fixture` (added by the A1 code) has **0 rows** because A1 was never run against the hosted database. `identity_liveness_evidence`: 4 rows, all `provider_mode = mock`. `consent_records` 469; `erasure_operations` 0; `legal_holds` 0; `identity_audit_logs` 0; active admin accounts 5 (this is not evidence of an **independent authorised reviewer**: none is appointed per the register).

## 2. Stage 5 assessment (VFD and external verification integration preparation)

### 2.1 Required checks
**A. A1 sanctions provider-result safety fix: IMPLEMENTED — NOT VERIFIED (route/hosted).**
- **FV:** re-ran the focused file `tests/auth/sanctions-fail-closed.isolated.test.ts`: **7/7 pass**. Code (read): `runSanctionsScreening` returns `cleared` only when the call did not throw, `result.success === true` **and** `result.result` is `match` or `no_match`, and then `cleared = (result === "no_match")`. A thrown error, `success:false`, `error`, an unknown or unreadable value, or null → hold, audit entry `sanctions_screening_error`, **no** `sanctions_checks` row. Mock results are written as `mock_sanctions_fixture`. The re-screening job counts only real matches.
- **So** for **sanctions**, an error, failed, unreadable or unknown result cannot clear (FV by the 7 tests). **"Pending" is not a distinct state in code**: it is covered only because it is not `no_match` (CI/test: an unknown value `pending` holds). There is **no `potential_match` or `ambiguous` state in code**.
- **Not verified:** (i) **route level**: the onboarding route test replaces the screening function with a stub, so it does **not** exercise A1; (ii) **hosted level**: A1 was never run against Chiuba-dev; (iii) **no test for mock-in-production** (see finding F5-7 below).
- **Identity lookup (BVN/NIN) is not covered by A1 (CI):** the route treats `result.success === true` as sufficient; it does **not** check that the provider answer is *valid* (for example a non-empty verified name or a provider reference). The "completed, valid, operation-specific result" rule of A2 is **not implemented** for identity lookup.

**B. A2 provider contracts: APPROVED WITH AMENDMENTS (design); NOT IMPLEMENTED.** The register records the five outcomes, `rejected_input` as Chiuba-side validation only, separate operations for liveness and image matching, and provider-specific fields deferred. **None is in code:** `KYCProvider` still returns `{success, ...}`; the five outcomes, the `kyc.v1` contract and the adapter split do not exist (CI). So B is a **design approval, not a verified implementation**. Provider-specific details remain DEFERRED; no field is confirmed by a VFD specification.

**C. A3 storage: founder approval is NOT given for implementation.** The founder approved **Option C for further design only**, expressly "NOT approval to implement a migration". **Founder approval of the revised design is outstanding**, as are acceptance of **dropping the request hash** (recorded as a *proposed departure from the S56-02 wording*, **not accepted**), no foreign key on `subject_user_id`, `service_role` limited to INSERT and SELECT, and the digit-run guards. **FV: no table and no migration exists.** Impact: **KYC-08 cannot be implemented, so Stage 5 cannot close, until this decision is made.**

**D. Sanctions mock handling: PARTIAL, with one genuine defect.**
- Mock fixtures **cannot be stored as the production provider name** from now on (code: `mock_sanctions_fixture`); the stored data from before A1 **can** (finding F5-8).
- **Finding F5-7 (internal defect, mandatory to fix before Stage 5 can close): in production the sanctions provider still runs in mock mode by default and a mock `no_match` still CLEARS a customer.** Evidence (CI): `SANCTIONS_MOCK_MODE !== "false"` selects the mock; the production boot check enforces `VFD_MOCK_MODE` but **never mentions `SANCTIONS_MOCK_MODE`**; `runSanctionsScreening` does not look at `mode` when deciding `cleared`; the comment in `sanctions/types.ts` ("a mock result is … never a production clearance") **describes a behaviour the code does not have**. The liveness path does refuse mock in production (`mock_not_accepted_in_production`); sanctions does not. **Today** production cannot onboard anyone anyway (live BVN/NIN mode throws "not configured"), so no customer is affected, **but the first real identity integration would expose it.** The register entry for S56-05 ("a mock result … never counts as production clearance") is therefore **only a label, not a refusal**; it is corrected in the register.
- Treatment today: error, thrown, unreadable and unknown → hold; pending → hold (by exclusion); **potential match is not a state** (a provider "match" goes to the AML-case and STR path as a match, there is no softer grade). Needs a real sanctions provider (not chosen, S56-07) and VFD or provider specifications to define potential versus confirmed.

**E. Provider operations: mostly NOT BUILT.**
| Control | State |
|---|---|
| Timeout | **none** in the KYC or sanctions provider code (CI): the mock providers only add a delay |
| Bounded retry | **none** (and the bound is a deferred D-K9 decision) |
| Duplicate-request protection for provider calls | **none** at the provider-call level; what exists is the **tier-decision idempotency key** (`kyc-verify:...`) and the identity-claim logic (INH, Stage 2/3) |
| Provider reference tracking | the reference is stored on `identity_verification`, `identity_liveness_evidence` and the `audit_logs` entry (INH/CI); **no call-level history** (KYC-08 not built) |
| Failed-verification escalation | sanctions match → AML case and STR (INH, built); **no escalation for repeated provider unavailability**, **no VFD notification** (PC) |
| Credentials | production boot requires VFD secrets (FV in `env.ts`); **no KYC-provider credential contract, rotation design or production-access checklist document exists** (5.7, 5.8: not written) |

### 2.2 Stage 5 classification
| Area | Status | Evidence | Remaining dependency | Closure impact |
|---|---|---|---|---|
| 5.1 adapter and architecture review | **CLOSED (document)** | readiness report; A2 | none | none |
| 5.2 versioned contracts | **PARTIAL**: designed and approved with amendments; not implemented | A2 section 13 | adapter refactor (needs founder go-ahead for implementation) | mandatory internal work remains |
| 5.3 real identity, liveness, image-match boundaries | **PARTIAL (boundaries designed) / BLOCKED — PRODUCTION API REQUIRED (real execution)** | A2 | X-VFD-01 to 06 | real execution is ED; the internal boundary code is not built |
| 5.4 KYC-07 sanctions replacement | **PARTIAL**: A1 **IMPLEMENTED — NOT VERIFIED**; **F5-7 open** | 7/7 tests; code read | route and hosted verification; production-mock refusal; real provider (ED, S56-07) | **internal blocker** (F5-7) |
| 5.5 KYC-08 call history | **OPEN / BLOCKED (founder)** | A3; no table | **founder approval of A3** | **founder-controlled blocker** |
| 5.6 reliability (timeout, bounded retry, duplicates, pending) | **OPEN** | none built | A4 (internal, simulated provider) | **internal blocker** |
| 5.7 credential management | **OPEN** | none written | design document; production host (ED) | internal documentation outstanding |
| 5.8 controlled production-test preparation | **OPEN** | none written | checklist, test cases, rollback; VFD access (ED) | internal documentation outstanding |
| 5.9 ₦230 preserved | **CLOSED (unchanged)** | no change anywhere | VFD pricing detail DEFERRED | none |
**Stage 5 outcome: PARTIAL.** Not IC. (Internal complete: architecture review, contract design, A1 code with isolated tests. Internal not complete: F5-7, call history, reliability, credential and production-test documents, adapter implementation. Founder-controlled: A3 approval.)
**Smallest exact remaining internal work to reach IC** (each needs separate founder authorisation for implementation items): (1) F5-7: make a mock sanctions result non-clearing in production and make production boot refuse `SANCTIONS_MOCK_MODE` other than `false` (two small changes plus tests); (2) route-level and hosted verification of A1 with synthetic accounts; (3) founder decision on A3, then the KYC-08 migration through backup-first, scratch tests and the standard procedure; (4) A4 reliability controls against a **simulated** provider; (5) the `kyc.v1` adapter layer (validity checks for identity lookup, the five outcomes); (6) write the 5.7 credential design and 5.8 production-test preparation documents. Real provider execution stays ED and does not block IC.

## 3. Stage 6 assessment (identity lifecycle, privacy and regulatory controls)

### 3.1 B1 research: verification status (FV in this exercise)
| Item | Result | Class |
|---|---|---|
| **CBN circular PSM/DIR/PUB/CIR/001/053 (1 December 2023) checked against the original PDF** | The PDF (sha256 `8b09dce6…f561`, from cbn.gov.ng, 3 pages, scanned images) was **rendered and read page by page as images, not through OCR**. All three pages match the earlier OCR text: Tier 1 needs BVN and/or NIN; Tiers 2 and 3 need BVN and NIN; onboarding starts with electronic retrieval; retained details are "the authentic customer's details"; **where any or all underlying details are inconsistent with those the potential customer provides, "that onboarding process shall cease immediately" and the potential customer "may wish to follow established protocols and seek to update the BVN or NIN details"**; placeholder numbers prohibited; ICAD profiling within 24 hours. **Scope limits seen in the original:** it is addressed to banks, other financial institutions and mobile money operators; the "inconsistent details" passage concerns **onboarding of new customers**: it says nothing about correcting an **already verified** name afterwards | **FV (read by the reviewer; a human confirmation of the quotation remains advisable)** |
| Money Laundering (Prevention and Prohibition) Act 2022: s.7, s.8, s.19 | Read from the **Official Gazette page-layout copy** (No. 90, Lagos, 13 May 2022, Vol. 109, Government Notice 67, Act No. 14; pdf sha256 `246b858a…ddfcff`, hosted by lawpadi.com, text layer extracted). **s.8(1)(a)**: transaction records "at least five years following completion of the transaction"; **s.8(1)(b)**: records under s.4, account files, correspondence and analysis results "at least five years following the termination of the business relationship"; **s.8(2)**: reconstruction; **s.7**: suspicious transactions reported immediately and a written report within 24 hours; **s.19(1)(a)**: a director or employee of a financial institution who "warns or in any other way intimates the owner of the funds" about the s.7 report commits an offence; **s.19(1)(b)**: destroying or removing a register or record required to be kept. **The duties bind "financial institution" and "designated non-financial business and profession"** (the Act's definition is broad: whether Chiuba or VFD MFB is within it is **counsel**) | **FV from a Gazette-layout copy hosted by a third party; not a government-hosted file** |
| CBN AML/CFT/CPF Regulations 2022 (regs 35, 36) | **still not verified** against the CBN's own copy: the CBN laws page is script-rendered and its link was not retrievable; the bank-hosted copy is OCR. Its reference is FPR/DIR/PUB/CIR/001/052, 20 June 2022 (CBN listing) versus 20 May 2022 (CBN annual report): unresolved. A press report mentions a court order concerning a separate EFCC regulation; its reach is **unknown, not relied on** | **OPEN** |
| CBN CDD Regulations 2023, reg 23 (five years after the relationship ends) | read from the CBN Gazette print in B1; not re-read here | INH (B1), primary text |
| NDPA 2023 and GAID 2025 | B1 read the sections cited; the NDPA copy is hosted by a third party; GAID parts not read are listed in B1 | INH |
| Liveness mandatory? | CBN's own summary says only "strengthen identity verification"; "liveliness checks" appears only in law-firm summaries; the 12 March 2026 circular PDFs **were not found**; **unconfirmed** | **OPEN (secondary only)** |
| **Selfie-to-ID matching mandatory?** | **no source read says so; not claimed** | OPEN |
| Data localisation (15 June 2026 circular) | primary text read: **payments transaction data**; identity and biometric data **not mentioned** | INH (B1); scope = counsel |
| Which obligations bind Chiuba versus VFD MFB | **unresolved** (CDD Regs reg 20(2) places ultimate responsibility on the relying institution) | counsel |
| Retention clock start and any maximum | **unresolved; none invented** | founder + counsel |

### 3.2 B2 record check (FV by reading Revision 2 against the retention-label query)
Revision 2 correctly separates verified labels, provisional readings, founder decisions, counsel questions and evidence classes. Confirmed again: the **18 retention-policy rows are all provisional and unconfirmed**; **no label exists** for `sanctions_checks`, `identity_liveness_evidence`, `kyc_profiles`, `identity_verification`, `identity_claims`, `bvn_checks`, `nin_checks`, `profile_corrections`, `kyc_actions`, `fraud_flags` or support records; no universal five-year period is applied; the selfie-storage claim stays **UNVERIFIED** (the seven-part path has not been inspected in this exercise). **Safeguard distinctions:** the two-person erasure rule is **structurally enforced by a database constraint** (FV) but **not operational**: no second authorised approver exists (register), `erasure_operations` has 0 rows (FV), and a constraint cannot create an independent person; the same applies to independent correction review. **Consent:** NDPA lawful basis and the BVN-framework consent condition remain separate; **consent withdrawal is not operational** (no flow, INH/CI); **access requests are not built** (no tracking, topic or role); **no response deadline is invented.** One code observation reinforces D-S3-08: the onboarding route defaults the consent policy version to `"1.0.0"` when the client sends none (CI, `auth.ts`). Statements marked INH were not re-tested.

### 3.3 DPIA, breach, processors, DPO: documents prepared versus actions completed
| Item | Prepared | Actually completed |
|---|---|---|
| DPIA | B1 and B2 identify that a DPIA is mandatory and filed (NDPA s.28; GAID Art 28(3)); **no DPIA draft exists** | **nothing filed; no draft** |
| Breach detection and response | B1 records the 72-hour and data-subject duties; audit-failure paging exists in code and tests (INH; **delivery to a person unverified**, no recipient or channel) | **no breach runbook, no exercise, no notification template** |
| NDPC and affected-person notification | requirements recorded (NDPA s.40; GAID Art 33(5) contents) | **no process or template** |
| Processor agreements and locations | requirements recorded (NDPA s.29(2); GAID Art 34); VFD questions V13 to V16 prepared | **no agreement; nothing sent** |
| Identity-data access and auditability | existing audit tiers and reason-gated staff routes (INH); provider-history read route is a proposal (PC) | provider-history auditing does not exist |
| Data-protection role / DPO | recorded as a counsel question (Q20) | **no role appointed** |

### 3.4 Stage 6 classification
| Area | Status | Evidence | Remaining dependency | Closure impact |
|---|---|---|---|---|
| 6.1 retention | **PARTIAL**: inventory and labels recorded; no confirmed period | B2 sections 2 to 4 | founder + counsel; Gazette/CBN copies | decisions pending; not an implementation blocker if "delete nothing" is accepted |
| 6.2 account deletion and identity records | **PARTIAL**: framework (INH) and map documented | B2 section 6 | Q2, Q5, Q8; second approver (OV) | OV and counsel |
| 6.3 correction procedures | **PARTIAL**: mechanism INH; procedure drafted; principle **conditional** | B2 section 7; original PDF read | founder decision B2-02 | founder |
| 6.4 consent | **PARTIAL**: model exists; weaknesses documented; withdrawal not built | B2 section 9; `auth.ts` default | B2-04, D-S3-08; Q19, Q27 | founder + counsel |
| 6.5 access and correction rights | **PARTIAL (framework only)**; tracking, topic, role **missing**; deadline **not set** | B2 section 8 | B2-03; legal review for the deadline | founder + counsel |
| 6.6 NDPA and GAID mapping | **PARTIAL**: B1 cites provisions read; **no full obligation-by-obligation mapping** | B1 sections 1, 2 | complete the mapping (internal); counsel | **internal work remains** |
| 6.7 DPIA | **OPEN**: nothing drafted | none | internal draft | **internal work remains** |
| 6.8 breach detection and notification | **OPEN**: no runbook | none | internal draft; D-S3-12 | **internal work remains**; D-S3-12 AWAITING FOUNDER |
| 6.9 CBN KYC and liveness | **PARTIAL**: 2023 circular verified against the original PDF; 2026 circulars unread; liveness unconfirmed | section 3.1 | circular PDFs; counsel | ED/counsel |
| 6.10 AML/CFT retention | **PARTIAL**: MLPPA s.8, s.7, s.19 now verified against a Gazette-layout copy; CBN Regs 2022 unverified | section 3.1 | CBN copy; counsel on applicability | counsel |
| 6.11 auditable lifecycle | **PARTIAL**: lifecycle-event map; consent, access and restriction events not unified | B2 section 10 | build decisions (not authorised) | OV |
**Stage 6 outcome: PARTIAL.** Not IC. **Smallest exact remaining internal work to reach IC:** (1) draft the **DPIA** (NDPA s.28(4) four-part structure) as an internal draft, not filed; (2) draft the **breach and incident runbook** with the NDPA s.40 and GAID Art 33(5) content, roles and evidence preservation, marked as a proposal; (3) complete the **obligation-by-obligation NDPA/GAID mapping** (read the GAID articles and NDPA sections not yet read); (4) record the **founder decisions** B2-01 to B2-05; (5) **inspect the seven-part selfie path** (read-only) and record the result. Filing, appointment of roles, counsel answers and the real exercise of the runbook are OV/ED and do not block IC of the internal record.

## 4. Consolidated founder decision and action list
| # | Item | Why it matters | Blocks |
|---|---|---|---|
| 1 | **A3 storage design**: approve, amend or reject Option C; accept or refuse **dropping the request hash**; no foreign key; `service_role` INSERT and SELECT only; digit-run guards | without it KYC-08 cannot be built | **Stage 5 internal implementation** |
| 2 | **Authorise the F5-7 fix** (mock sanctions never clears in production; production boot refuses mock sanctions) | prevents a mock from clearing real customers once real identity checks exist | **Stage 5 internal implementation** |
| 3 | Authorise **route and hosted verification of A1** with synthetic accounts, and the A4 reliability and adapter work (simulated provider) | A1 is only unit-tested | Stage 5 verification and closure |
| 4 | **B2-01 to B2-05** (each PROPOSED, none approved) | the lifecycle record cannot become a working reference without them | Stage 6 internal record |
| 5 | **D-S3-04, D-S3-08, D-S3-10, D-S3-12** (AWAITING FOUNDER) | encryption, consent, backup custody and incident response; D-S3-10 and D-S3-12 are launch gates | Stage 6 (6.4, 6.8) and operational validation |
| 6 | **Authorise the remaining Stage 6 documents** (DPIA draft, breach runbook, NDPA/GAID mapping, selfie-path inspection) | these are the mandatory internal Stage 6 items | **Stage 6 internal closure** |
| 7 | **S56-01, S56-04**: confirm status; **S56-06, S56-07** stay DEFERRED | S56-05 wording corrected in the register | none |
| 8 | Name a **second independent reviewer / second erasure approver** and a **data protection role** | the two-person controls cannot operate without people | OV |
| 9 | Retention periods, clock start, maximum; access-request deadline | need counsel first | OV / later stage |
| 10 | Confirm the CBN circular quotation (a person reading the PDF) and record the migration-version labelling convention | evidence hygiene | none |

## 5. Outstanding dependencies (not blockers of internal closure unless stated)
**OV:** device test of the read-only name screen and onboarding order; A1 route/hosted verification; selfie-path inspection; second reviewer and second approver; audit-alert delivery to a real person; backup restore test (BKP-07 to BKP-11 INTEGRITY-VERIFIED, RESTORE-NOT-VERIFIED); consent withdrawal flow and access-request process; DPIA filing; breach runbook exercise.
**ED:** VFD items X-VFD-01 to 06 and questions V1 to V16 (16, not sent); sanctions provider (S56-07); counsel brief (29 questions, not sent); the 12 March 2026 CBN circular PDFs; the CBN's own copy of the 2022 AML/CFT/CPF Regulations; production host, secret store and key custody; production API access.
**Counsel and VFD:** which rules bind Chiuba versus VFD MFB; the biometric lawful basis; tipping-off scope; the retention clock and maximum; access deadline; DPO; localisation reach; ICAD profiling responsibility; BVN-framework consent.

## 6. Conclusion
**Chiuba cannot formally close Stage 5 or Stage 6 at the internal implementation level yet.** Both are **PARTIAL**. Mandatory internal work remains in each (Stage 5: finding F5-7, call-history storage, reliability controls, the adapter layer, credential and production-test documents; Stage 6: DPIA draft, breach runbook, full NDPA/GAID mapping, founder decisions B2-01 to B2-05), and Stage 5 additionally waits on a **founder decision (A3)**. The external dependencies (VFD, counsel, production) are correctly deferred and are **not** the reason for the classification. Once the items in sections 2.2 and 3.4 are done and the founder decisions are made, both stages can be re-assessed for **IC with the OV and ED items above kept visible**.



## 7. Programme outcome (2026-12-01): Priorities 1 to 7 executed; neither stage qualifies for IC
**Stage 5 = PARTIAL. Stage 6 = PARTIAL.** PR is not claimed for either. This section supersedes sections 2.2 and 3.4 where they differ; the earlier sections remain as the baseline. Evidence classes: FV verified now, INH inherited, CI code inspection, PC proposed.

### 7.1 Stage 5 closure table
| Area | Status | Evidence | Remaining dependency | Closure impact |
|---|---|---|---|---|
| F5-7 production mock safety | **CLOSED (internal)** | `sanctions/index.ts`, `sanctionsScreening.ts`, `routes/auth.ts`, `scheduler.ts`, `env.ts`; 59 tests in `sanctions-production-safety.isolated.test.ts` incl. selection under every flag combination, orchestrator, stored-row gate, re-screening, static guards; hosted read-only: the real gate over all 86 hosted `sanctions_checks` rows trusts **0** in production | real sanctions provider (S56-07, ED) | none |
| A1 verification | **CLOSED (internal): route level and in-process hosted level (7.4)**; HTTP-with-real-session and production-provider verification **BLOCKED — PRODUCTION API REQUIRED** | 27 route tests in `onboarding-state.isolated.test.ts` over the REAL auth router and REAL orchestrator (no_match, match, error, pending, ambiguous, malformed, thrown, mock-in-production, registered live, stored-row labels); `a1_hosted_gate_check_result.txt` | live provider | none for IC if 7.4 holds |
| A2 adapter and response validation | **CLOSED (internal)** | `kyc/contract.ts`, `adapter.ts`; `kyc-adapter-contract.isolated.test.ts` (success:true never verifies; malformed/contradictory answers ambiguous; liveness and image match separate; one provider call per submission; no extra paid call) plus 17 route tests | VFD specifications (ED): provider mapping not built | none for IC; live execution BLOCKED — PRODUCTION API REQUIRED |
| A3 storage and KYC-08 | **BLOCKED (founder)**: prepared, NOT applied | `20261203180000_kyc_provider_interactions.sql/.down.sql`; `p4_scratch_tests_result.txt` 98/98 | founder approval of the exact design and of omitting the request hash | **mandatory for Stage 5 IC: KYC-08 is a required requirement** |
| Reliability controls | **CLOSED (internal, in-process)** | `kyc/providerCall.ts`; 34 tests in `kyc-provider-reliability.isolated.test.ts` plus 2 route tests (timeout; double tap) | durable cross-process protection needs the A3 table; numbers are recommendations (D-K9) | closes the mandatory internal item; durability depends on A3 |
| Credential and production-test preparation (5.7, 5.8) | **OPEN** | none written | production host and secret store (ED); VFD access | **mandatory documentation not written**: smallest remaining internal item |
| VFD and sanctions-provider dependencies | **DEFERRED** (ED) | register X-VFD-01 to 06, V1 to V16 (unsent) | VFD; provider selection | none |
**Stage 5 outcome: PARTIAL.** Not IC because (1) KYC-08 is blocked on a founder decision and is a mandatory requirement; (2) the 5.7 credential design and 5.8 production-test preparation are not written; (3) production-provider verification is not possible without a provider. Everything else in Stage 5's internal scope is implemented and tested. **Smallest remaining internal work:** founder decision on A3, then apply the reviewed migration (backup-first, standard procedure), write the durable store, and write 5.7 and 5.8.

### 7.2 Stage 6 closure table
| Area | Status | Evidence | Remaining dependency | Closure impact |
|---|---|---|---|---|
| Regulatory source verification | **PARTIAL** | B1; this programme: CBN circular 001/053 read as images; MLPPA ss.7, 8, 19 from a Gazette-layout copy; CBN circular 004 | CBN AML Regulations 2022 (own copy), 12 March 2026 circulars; counsel | not an IC blocker if recorded as ED/counsel |
| DPIA | **PARTIAL**: substantive draft exists, not filed, not reviewed | `CHIUBA_KYC_STAGE6_DPIA_DRAFT.md` | counsel; filing decision | internal draft complete; filing is OV/ED |
| Breach runbook | **PARTIAL**: proposed runbook; not exercised; no roles or channel | `CHIUBA_KYC_STAGE6_BREACH_RUNBOOK.md`; 9 paging tests pass | roles, channel, a tabletop | internal draft complete; exercise is OV |
| NDPA/GAID control mapping | **PARTIAL**: 13 obligations mapped; several provisions not read | `CHIUBA_KYC_STAGE6_CONTROL_MAPPING.md` | read remaining GAID articles and NDPA ss.41-44; counsel | **internal reading remains** |
| Selfie/identity-data path | **PARTIAL**: backend and schema verified (no image persisted); end to end not established | DPIA section 1.2 | provider, device, hosting logs | recorded; not claimable end to end |
| Consent, access, correction, erasure controls | **OPEN / PARTIAL** | control mapping section 2 | B2-01 to B2-05 decisions; roles; counsel | **mandatory implementation depends on founder decisions** |
| Retention and lifecycle controls | **OPEN** (labels only; no period; no expiry) | B2 | founder + counsel | decisions pending |
**Stage 6 outcome: PARTIAL.** Not IC because the lifecycle controls (consent withdrawal and versioning, access requests) are unbuilt and are gated by PROPOSED decisions B2-03 and B2-04 that the founder has not made, and because the control mapping still has provisions unread. **Smallest remaining internal work:** founder decisions B2-01 to B2-05; implement the approved ones (consent version required per purpose and a withdrawal endpoint; access-request record and intake) with tests; finish reading the unread GAID/NDPA provisions.

### 7.3 Programme verification (P7 checks)
Focused regression: ****28 test files, 741 tests, all pass** (`tests/auth`, the sanctions production-safety, restricted-customer route-refusal and audit-paging tests, boot-config and job-alerting; `p7_regression.txt`)**. Backend typecheck: clean. Hosted migration history: **266, latest `20261203170000` (unchanged; no migration applied)**. Hosted state: `kyc_provider_interactions` absent; `sanctions_checks` 86 rows before the programme and **87 after** (the one synthetic row recorded in 7.4); `provider_interactions` 89 rows; `data_retention_policies` 18 rows; `identity_liveness_evidence` 4; `erasure_operations` 0; `legal_holds` 0. No historical sanctions row was modified (the table is append-only). No production provider call and no deployment occurred.

### 7.4 Hosted write verification (Chiuba-dev)
Run on Chiuba-dev (project pjvspgmciblnmmulkena) after the REST host became reachable again (it had failed DNS earlier in the programme), in-process, with the REAL orchestrator and the REAL gate function against the REAL database, a synthetic fixture user (a ZZ_TEST/MOCK customer), the mock provider and NO paid call. No match scenario was run (so no AML case or STR was created). Evidence: `a1_hosted_verification_result.txt`.
- **Production mode, no live provider:** outcome `unavailable`, **0 `sanctions_checks` rows added**, 1 audit row `sanctions_screening_error` added; readiness report: not ready (restricted mode), `SANCTIONS_MOCK_MODE=true` noted as ignored.
- **Development mode, mock provider:** outcome `cleared`; the stored row is labelled **`mock_sanctions_fixture`** (first hosted evidence of the label); +1 row (a permanent append-only row for the synthetic fixture user; the table now has **87** rows).
- **The Tier 1 gate over every hosted row (87):** **0 trusted in production**; the 51 mock-era `chiuba_sanctions_gateway/no_match` rows are trusted only in development. No historical row was changed.
- **Limitation:** this is in-process hosted verification, not an HTTP request with a real session (the harness cannot log in as synthetic customers without a device credential). Production-provider verification is BLOCKED — PRODUCTION API REQUIRED.



## 8. Final completion programme (Tasks 1 to 7), 2026-12-01: outcome
**Stage 5 = PARTIAL. Stage 6 = PARTIAL.** Neither qualifies for IC; no PR. This section supersedes sections 2.2, 3.4 and 7 where they differ. The founder agreed only the design **principles** (logical submission versus attempt, outage is not a match, B2 items considered individually); that does **not** approve the final A3 schema, the migration, the request-hash omission, any B2 policy, any retention period or legal interpretation, or any numeric retry/timeout policy.

### 8.1 Verification performed in Task 7 (FV)
- **Focused regression:** **28 test files, 762 tests, all pass** (`tests/auth`, sanctions production-safety, restricted-customer route refusals, audit paging, boot-config, job-alerting; `final_regression.txt`); backend typecheck clean; app typecheck (filtered for the changed screen) clean.
- **Scratch database:** 114/114 checks on the prepared migration (`p4_scratch_tests_result.txt`); local PostgreSQL stopped afterwards.
- **Hosted state (read-only):** migration history **266, latest `20261203170000`**; `kyc_provider_interactions` absent; `sanctions_checks` 87 rows (86 historical plus the one synthetic Priority 2 row; **no historical row modified**); `provider_interactions` 89; `data_retention_policies` 18; `erasure_operations` 0; `legal_holds` 0.
- **No** production provider call, deployment, credential activation, external contact, `db push` or staging/commit/push occurred.

### 8.2 Final closure table
| Area | Status | Evidence | Remaining dependency |
|---|---|---|---|
| A3 / KYC-08 | **PROPOSED; migration prepared, NOT applied** (BLOCKED on founder approval) | A3 Revision 3; 114/114 scratch checks | founder approval list R3.8; durable store code after approval |
| A2 / Priority 5 consistency | **CLOSED (internal)** | one logical submission, many attempts model in code, A2, A3; 46 reliability tests | durable cross-process protection awaits A3 |
| S56-08 | **principle agreed; IMPLEMENTED — NOT VERIFIED (hosted/HTTP)**; route and unit tested | `onboarding-state` S56-08 tests, `sanctions-production-safety` pager tests | alert delivery unverified; numeric settings (D-K9) |
| B2-01 | **PROPOSED** (decision pack) | B2 Revision 3 | founder; counsel Q18, Q23, Q25 |
| B2-02 | **PROPOSED, conditional** (decision pack) | original PDF read; GAID Art 36 | founder; counsel/provider |
| B2-03 | **PROPOSED** (decision pack) | B2 Revision 3 | founder; deadline after legal review |
| B2-04 | **PROPOSED** (decision pack; GAID Art 18(1)(b) found) | consent facts (7 bundled rows, v1.0.0, 0 withdrawals) | founder; counsel Q19, Q21, Q27 |
| B2-05 | **PROPOSED** (decision pack) | audit matrix; consent events unaudited | founder (with B2-04) |
| Stage 5.7 credential design | **CLOSED (internal design document)** | `CHIUBA_KYC_STAGE5_CREDENTIAL_DESIGN.md` | host, secret store, provider model (ED) |
| Stage 5.8 production-test preparation | **PREPARED PLAN; NOT PERFORMED** | `CHIUBA_KYC_STAGE5_PRODUCTION_TEST_PREPARATION.md` | every precondition and gate (ED/founder) |
| DPIA | **PARTIAL** (draft; not filed) | `CHIUBA_KYC_STAGE6_DPIA_DRAFT.md` Rev 2 | counsel; filing decision |
| Breach runbook | **PARTIAL** (not exercised) | `CHIUBA_KYC_STAGE6_BREACH_RUNBOOK.md` | roles, channel, tabletop |
| NDPA/GAID mapping | **PARTIAL** | mapping Rev 2 and 2b | unread GAID articles; counsel |
| Selfie/biometric path | **PARTIAL** | DPIA 1.2 and Rev 2 | provider, device test, host logs |
| **Stage 5** | **PARTIAL** | as above | **A3 approval then KYC-08 implementation (the one mandatory internal item left)**; ED/OV items below |
| **Stage 6** | **PARTIAL** | as above | **B2-03/B2-04 decisions then the consent-withdrawal, versioning and access-request controls; remaining reading; counsel** |

### 8.3 Why neither stage closes, and the smallest remaining internal work
**Stage 5.** Everything in the internal scope is implemented and tested **except KYC-08 durable call history**, which is a **required** requirement and is **blocked on a founder decision** (A3 schema and request-hash). **Smallest remaining work:** founder decision on A3, then backup-first install on Chiuba-dev, hosted verification, and the durable store (about one bounded batch). The 5.7 and 5.8 documents now exist; hosted HTTP-with-session verification and every provider-specific item are ED/OV and do not block IC.
**Stage 6.** The DPIA, runbook and mapping exist as internal drafts, and the selfie path is inspected. **Mandatory consent and rights controls (versioned per-purpose consent with a recorded version, withdrawal, access-request intake and tracking) are not built** because B2-03 and B2-04 are PROPOSED. **Smallest remaining work:** founder decisions on B2-04 and B2-03 (with counsel's lawful-basis answers for the build to be correct), implementation of those two controls with tests, and reading the remaining GAID articles. Filing the DPIA, appointing roles, exercising the runbook and counsel answers are OV/ED and do not block IC of the internal record.

### 8.4 Dependencies that remain visible
**OV:** device test (including the new photo cleanup), hosted HTTP verification of the outage behaviour, alert delivery to a real person, runbook tabletop, restore tests (BKP-07 to BKP-11 integrity-verified only), second reviewer/approver, DPIA filing decision. **ED:** VFD (X-VFD-01 to 06, questions V1 to V16, unsent), a sanctions provider, counsel brief (29 questions, unsent), CBN AML Regulations 2022 own copy, 12 March 2026 circular PDFs, production host, secret store and credentials. **Production readiness: not established.**



## 9. Final consolidated closure programme (Tasks 1 to 8), 2026-12-01: outcome
**Stage 5 = CLOSED — IMPLEMENTATION (internal scope). Stage 6 = PARTIAL.** Production readiness is **not** established for either. The founder's dispositions, the full status table and the outstanding decisions are in the central register section "Stages 5 and 6: final consolidated closure programme (Tasks 1 to 8): dispositions and outcome"; this section holds the verification evidence. This section supersedes sections 2.2, 3.4, 7 and 8 where they differ.

### 9.1 Why Stage 5 now qualifies for implementation closure
Every authorised internal requirement of the Stage 5 scope is implemented with evidence: F5-7 production mock safety (59 tests, hosted gate trusts 0 of 87 rows in production); A1 route verification (27 route tests) and in-process hosted verification; the A2 adapter and response validation (contract, adapter, 80 module tests plus route tests); **KYC-08**: the final approved table is **installed on Chiuba-dev** (114/114 scratch checks, 22 hosted checks, BKP-12, history 267) with the durable store implemented (13 tests; rows verified against the real constraints); provider reliability controls with the **definite-failure-only retry rule**, uncertain completion recorded as ambiguous and never retried, late answers audited, history failures fail safe; S56-08 outage handling (route and unit); the 5.7 credential design and the 5.8 production-test plan. **What this closure does NOT mean:** no live provider is integrated (DEFERRED — EXTERNAL PROVIDER), nothing is production-ready (BLOCKED — PRODUCTION DEPENDENCY), the durable store is not enabled in any environment and has no hosted end-to-end write, the outage/Tier 1 behaviour has no hosted HTTP-with-session verification, alert delivery is unverified, and the retry bound and alert window are recommendations (D-K9). These are operational validation, not missing implementation.

### 9.2 Why Stage 6 stays PARTIAL
The authorised internal controls and documents are complete: B2 dispositions recorded; the B2-03 interim manual process written; the B2-04 audit visibility (`version_defaulted_by_server`) and the **inert** withdrawal route (tested, off by default); DPIA, breach runbook and control mapping updated; AML/CFT role analysis; the selfie path inspected (backend and schema); device cleanup implemented and type-checked. **It is not closed** because original-scope controls are not operational (per-purpose consent versions, active withdrawal, access-request handling) and are BLOCKED — COUNSEL / FOUNDER, and because the DPIA is unfiled, the runbook unexercised, no roles exist, GAID Schedules 1 and 5 and the remainders of Arts 16 and 19 are unread, and the CBN 2022 AML Regulations copy and the 12 March 2026 PDFs were not obtained through permitted channels.

### 9.3 Verification performed (FV)
- **Focused regression:** focused regression (`final_regression2.txt`: 31 files, 795 of 796 passed on the run; the one failure was a stale source-guard in the new consent test, fixed and re-run green, 12/12: `tests/auth` including the new store, consent, consent-route, reliability, adapter and sanctions tests; sanctions production-safety; restricted-customer route refusals; audit paging; boot-config; job alerting). **Backend typecheck clean.** App typecheck (filtered for the changed liveness screen) clean.
- **Scratch database:** 114/114 on the final migration; local PostgreSQL stopped afterwards.
- **Hosted (Chiuba-dev, read-only and rolled-back checks only):** history **267**, latest `20261203180000`; `kyc_provider_interactions` present with **0 rows**; `sanctions_checks` **87** rows (86 historical plus the one synthetic Priority 2 row; **no historical row modified**); `provider_interactions` **89 rows, md5 `10f3800a…d721d`, ACL and triggers unchanged**; `data_retention_policies` 19 (the 18 originals plus the new label with no period); `consent_records` 469 (**not rewritten**); `erasure_operations` 0; `legal_holds` 0.
- **No** production change, provider call, credential activation, external contact, `db push`, or staging/commit/push/deploy occurred. The only repair of migration history was the single established `migration repair` for `20261203180000`.
- **Permission note:** an attempt to call an undocumented CBN data endpoint was denied by the environment's permission control in the previous programme and was not retried; no such call was made in this one.

### 9.4 Final closure table
| Area | Status | Evidence | Remaining dependency |
|---|---|---|---|
| A3 table (KYC-08) | CLOSED — IMPLEMENTATION | installed, 114/114 scratch, 22 hosted checks, BKP-12, history 267 | none for implementation |
| Durable store | CLOSED — IMPLEMENTATION; hosted end-to-end IMPLEMENTED — NOT VERIFIED | 13 tests; 8 rows vs real constraints | enable per environment (founder); end-to-end write (OV) |
| A2 / Priority 5 | CLOSED — IMPLEMENTATION | definite-failure retry rule; 80 tests | live mapping DEFERRED — EXTERNAL PROVIDER |
| S56-08 | CLOSED — IMPLEMENTATION (route/unit); hosted and alert delivery IMPLEMENTED — NOT VERIFIED | route and pager tests | D-K9 numbers; OV |
| B2-01 | APPROVED working reference; periods BLOCKED — COUNSEL | B2 Rev 4 | counsel/founder |
| B2-02 | APPROVED principle; Chiuba-side correction BLOCKED — COUNSEL | B2 Rev 4 | counsel; second reviewer |
| B2-03 | APPROVED interim manual process; deadline BLOCKED — COUNSEL | B2 Rev 4 procedure | counsel |
| B2-04 | APPROVED direction; activation BLOCKED — COUNSEL; independent portion CLOSED — IMPLEMENTATION | audit flag; inert route; 12 tests | counsel (Q19, Q21, Q27) |
| B2-05 | APPROVED keep dormant | no change needed | none |
| Stage 5.7 / 5.8 | CLOSED as internal documents; 5.8 NOT PERFORMED | the two documents | host, provider, gates |
| DPIA | PARTIAL (draft, not filed) | DPIA Rev 2 | counsel; founder |
| Breach runbook | PARTIAL (not exercised) | runbook Rev 2 | roles; tabletop |
| NDPA/GAID mapping | CLOSED — IMPLEMENTATION (document) with unread Schedules 1, 5, Arts 16/19 remainders | mapping Rev 2, 2b, 3 | counsel |
| Selfie/biometric path | PARTIAL | DPIA 1.2; device checklist section E | provider, device test, host logs |
| **Stage 5** | **CLOSED — IMPLEMENTATION** | sections 9.1, 9.3 | OV items; DEFERRED — EXTERNAL PROVIDER; BLOCKED — PRODUCTION DEPENDENCY |
| **Stage 6** | **PARTIAL** | section 9.2 | BLOCKED — COUNSEL / FOUNDER items |



## 10. Final Stage 6 closure and KYC technical-verification programme (2026-12-01)
Supersedes section 9.2 (Stage 6 PARTIAL) where they differ. Stage 5 is not reopened; only its critical evidence was re-verified.

### 10.1 Technical verification (FV)
- **Stale-guard fix:** `tests/auth/consent-records.isolated.test.ts` line 48 to 51: the source guard asserted that nothing outside `lib/compliance.ts` references `withdrawConsent`; that predated the prepared inert route. It now asserts the **only** reference is `routes/consentRights.ts`. (A first attempt at the fix left a malformed regex; corrected to `replace(/\\/g, "/")`.) No source code changed for the fix; the test was brought in line with the intended design.
- **Post-fix regression (`final_regression3.txt`):** **31 test files, 31 passed, 0 failed, 0 skipped; 796 tests, 796 passed, 0 failed, 0 skipped.** It covers `tests/auth` (including the store, consent, consent-route, reliability, adapter, sanctions-outage and onboarding tests), sanctions production safety, restricted-customer route refusals, audit paging, boot configuration and job alerting. This is a **focused relevant suite**, not the entire repository suite; the broader hosted live suites were not run and are not claimed.
- **Typechecks:** backend `tsc --noEmit` clean; the app typecheck, filtered for `LivenessCheckScreen.tsx`, reports nothing for that file.
- **No new change** invalidated this evidence after the run (only documents were edited afterwards).

### 10.2 A3 migration provenance (read-only)
Files: `supabase/proposed/20261203180000_kyc_provider_interactions.sql` (sha256 `501440ef…41c7`, identical to the file the scratch suite and the install used) and `.down.sql` (`e3670177…`). **Convention check:** the nine Stage 3 to 5 migrations `20261203100000` to `20261203180000` all sit in `supabase/proposed/` (untracked) while `supabase/migrations/` ends at `20261129100000`; the established procedure for this workstream applies the proposed file with `db query --linked -f`, copies it into `supabase/migrations` only for `migration repair --status applied`, then removes it. So the location is **consistent with the existing convention and no move was made**. Hosted history lists all nine versions, ending `20261203180000 kyc_provider_interactions`. Hosted table matches the source: 28 columns, 30 checks, 0 foreign keys, 6 indexes, RLS on with 0 policies, raw ACL `{postgres=arwdDxtm/postgres,service_role=ar/postgres}`, both append-only triggers enabled, 0 rows. The migration was **not** re-applied. **Open note:** the proposed files are untracked in Git; committing them is a founder decision (nothing was staged).

### 10.3 Durable provider history (code and test verified; hosted write NOT performed)
Switch `KYC_PROVIDER_HISTORY=durable`; otherwise memory (single-process protection only). Verified by 13 store tests and the reliability suite over synthetic data: history failure means no provider call; a second completed result is refused by the table; a started-but-unfinished old attempt is closed as interrupted and never repeated; definite failures only are retried; uncertain failures never; completed submissions never re-called; concurrent identical submissions make one call. **Recorded readiness gap:** no boot or code check requires `durable` when live mode is on; the exact configuration list is in `CHiUBA_REAL_DEVICE_TESTING.md` section 7F.3. Durable history was **not** enabled globally or anywhere, and no hosted write was made (append-only rows would block rollback before founder confirmation).

### 10.4 Regulatory source status (updated)
Read now from the NDPC GAID copy (permitted source already held): **Art 16** in full, **Art 17 and 18(1)** (consent accountability, easy withdrawal, no detriment, accept/decline), **Art 19** to 19(7)(b) (cookies and tracking tools: web-focused, low relevance to the app; the remainder not read), **Schedule 1** introduction and the first two principles (the rest unread), **Schedule 5** (cross-border transfer grounds and the adequacy conditions up to 2(e); the remainder unread). **Still unobtained:** CBN's own copy of the **AML/CFT/CPF Regulations 2022** and the **12 March 2026 circular PDFs** (no permitted channel produced them; the undocumented endpoint remains off limits). **Not established from primary text:** that liveness is mandatory, or that selfie-to-ID matching is required; no obligation of VFD MFB or a bank has been transferred to Chiuba without an applicability analysis (counsel Q20, Q25, Q26, Q28, Q29).

### 10.5 DPIA, runbook, mapping, AML analysis
**DPIA** (data categories, purposes, flows, providers and processors, risks, measures, residual risks, unknowns, counsel decisions, filing requirement in s.1 to 6 and Revisions 2 to 3): internal draft complete to the extent evidence permits; **not filed**; filing and applicability counsel/founder. **Breach runbook** (11-phase workflow: detect, triage, contain, preserve evidence, investigate, risk assessment, Commission notice, data-subject notice, other notices, recover, review): complete internal procedure; **no alert recipient invented, alert delivery not verified, not exercised**. **Mapping:** complete except the unread parts above. **AML/CFT:** the responsibility table separates Chiuba's controls from those of a regulated provider and leaves the allocation to counsel and the VFD contract; no standalone AML policy was written.

### 10.6 Operational preparation (Task 5): nothing appointed, filed, created or contacted
| Item | Implemented / evidence | Remains | Who provides | Blocks internal closure? |
|---|---|---|---|---|
| Backup restore verification | encrypted backups BKP-07 to BKP-12 INTEGRITY-VERIFIED; restore script and runbook exist | an actual restore test into a scratch database | founder authorises; engineering performs | **No** (production readiness) |
| Named backup custodians | passphrase-file practice; three-custodian plan for the hash ring | names, off-laptop copies, access rule | founder | No (production) |
| Second reviewer and erasure approver | erasure two-person flow built; one operator exists | appoint a second person | founder | No (operational) |
| Alert recipients and channel | ops-page code, throttling, tests | recipients, channel, delivery test | founder | No (production) |
| Data-protection role and registration | DPO roles and Schedule 7 indicator documented | decide the role; registration/applicability | founder; counsel (Q20) | No (legal/operational) |
| Retention approval and clock start | inventory, labels without periods | periods and clock starts | counsel, founder | No (counsel); blocks any deletion job |
| Access-request deadline | manual process documented | deadline | counsel | No |
| DPIA filing decision | draft | filing decision | counsel, founder | No |
| Counsel review | 29-question brief, unsent | send and answer | founder sends | No (blocks activation of counsel-dependent controls) |
| Provider access | contracts of the internal layer ready | VFD access, specifications, DPA | VFD, founder | No (DEFERRED — EXTERNAL PROVIDER) |
| Production host and secret store | design only | choose and provision | founder | No (BLOCKED — PRODUCTION DEPENDENCY) |

### 10.7 Final classification
**Stage 5: CLOSED — IMPLEMENTATION (unchanged; critical evidence re-verified).**
**Stage 6: CLOSED — IMPLEMENTATION (internal scope).** Basis: every authorised internal control and document is complete: B2-01 to B2-05 dispositions implemented as procedures (correction, access request) or documented; the independent B2-04 code (audit visibility, inert withdrawal route) is implemented and tested; the counsel-dependent per-purpose consent and withdrawal activation have a **complete technical design and stay inactive**; the DPIA, breach runbook, control mapping and AML responsibility analysis are complete drafts; the selfie path is inspected; the device cleanup is implemented; the VFD and device test plans are documented. **This is not production readiness and does not close the following, which stay explicit outstanding dependencies:** counsel decisions (lawful bases, retention periods and clocks, correction authority, access deadline, withdrawal consequences, designation and registration, DPIA filing); regulatory sources not obtained or partly unread; **IMPLEMENTED — NOT DEVICE-VERIFIED** photo cleanup; **IMPLEMENTED — NOT VERIFIED** items (hosted HTTP outage path, alert delivery, durable store end to end); the durable-history-in-live readiness gap; VFD access and every API test (**DOCUMENTED — NOT PERFORMED**, **DEFERRED — EXTERNAL PROVIDER**, **BLOCKED — PRODUCTION DEPENDENCY**).


## 11. Durable history mandatory in live mode (2026-12-02)
Supersedes 10.3's "recorded readiness gap": it is now **enforced** (boot refusal, read-only startup probe, per-call gate before any provider call, no memory fallback in live mode). Evidence and limitation in the central register section "Durable KYC provider history mandatory in live mode". Stage 5 and Stage 6 remain CLOSED — IMPLEMENTATION; hosted end-to-end write remains IMPLEMENTED — NOT VERIFIED.

### 11.1 Status reconciliation (2026-12-02; documentation only)
Durable provider history in live mode: **IMPLEMENTED — INTERNAL VERIFICATION PASSED; HOSTED WRITE NOT VERIFIED.** Focused regression 32 files / 813 tests, 0 failed, 0 skipped; backend typecheck clean; whole-repository suite and hosted live suites not run. **HOSTED END-TO-END DURABLE WRITE: NOT VERIFIED — FOUNDER APPROVAL REQUIRED** (read-only probe cannot show INSERT permission; a hosted write would create permanent Chiuba-dev rows; not authorised; not performed). Stage 5 and Stage 6: **CLOSED — IMPLEMENTATION (INTERNAL SCOPE)**, unchanged, not production-ready, not reopened. No live-provider test of VFD or a sanctions provider has occurred. **STAGES 7 AND 8: NOT STARTED — AWAITING FOUNDER REVIEW AND AUTHORISATION.** Migration audit: deferred until after Stages 7 and 8, not performed. Authority: the central register section "Status reconciliation: Stages 1 to 6 and durable provider history".

# KYC Stage 1 — 2. Documentation reconciliation (2026-11-30)

Columns: what it establishes; findings covered; currency; evidence behind its claims; conflicts. "Verified now" = checked again in Stage 1 against code or the live catalog.

## A. The eight KYC audit documents (written earlier today)
| Document | Establishes | Covers | Currency | Evidence | Conflicts / corrections |
|---|---|---|---|---|---|
| `CHIUBA_KYC_ORIGINAL_WORKSTREAM_RECONCILIATION` | no single KYC export exists; focal reference set; historical-concern table | FI-013/014/026, H1-H7, LIM-1 | CURRENT; "pricing mismatch" row SUPERSEDED by founder context (section D) | verified now | none other |
| `CHIUBA_KYC_ARCHITECTURE_AND_DATA_FLOW_AUDIT` | lifecycle, data flow, inventory | all | CURRENT; Stage 1 architecture baseline refines it (adds migration history, tests executed, mandatory/conditional/mocked table) | verified now | none |
| `CHIUBA_KYC_SECURITY_PRIVACY_AND_DATA_INTEGRITY_AUDIT` | storage, hashing, atomicity, access, privacy | KYC-01,02,04,05,08,10,11,13,14,16,18 | CURRENT | verified now (privileges re-queried on 18 tables) | none |
| `CHIUBA_KYC_PROVIDER_AND_REGULATORY_READINESS_AUDIT` | provider state, regulatory table | KYC-07,15,19 | CURRENT except the pricing mismatch and "BVN+NIN mandatory" doubt (founder-settled); regulatory facts rest on secondary sources | provider code verified; regulations NOT primary | KC-1 below |
| `CHIUBA_KYC_TEST_EVIDENCE_AND_GAP_REGISTER` | test matrix and gaps G1-G8 | evidence | CURRENT; Stage 1 added executed counts (189 isolated passes) | verified now | none |
| `CHIUBA_KYC_FOUNDER_DECISION_RECONCILIATION` | existing decisions, D-K1 to D-K10 | decisions | CURRENT; D-K9/K10 context extended by the VFD constraints | verified now | KC-1 |
| `CHIUBA_KYC_PRODUCTION_READINESS_REPORT` | findings KYC-01 to KYC-20, dimensions, verdict | all | CURRENT; findings re-labelled in the Stage 1 register (statuses and three new IDs KYC-21 to KYC-23) | verified now | KC-2 |
| `CHIUBA_KYC_REMEDIATION_AND_EXECUTION_PLAN` | R1-R13, pair assessment, sequence | plan | CURRENT but it is a PLAN: nothing in it is implemented; stage names are proposals | n/a | KC-3 |

## B. Other records
| Record | Establishes | Currency and evidence | Notes |
|---|---|---|---|
| `RECOMMENDATIONS.md` (KYC sections) | recommendations from the audit | CURRENT; not requirements | recommendations are not decisions |
| `CHIUBA_CLOSURE_PROGRAMME_STATUS_REGISTER.md` KYC rows | status of KYC-01..20 and the pair | CURRENT until the Stage 1 register supersedes the statuses | the older row "recorded only; not inspected" is SUPERSEDED |
| FI-013 / FI-014 / FI-026 (`launch/CHIUBA_FINANCIAL_INTEGRITY_FINDING_REGISTER.md`) | original findings | FI-013 CURRENT and verified; FI-014 verified (Chiuba-dev); FI-026 CURRENT, reward half refined in the Stage 1 register | original IDs preserved |
| D-MF-42, D-MF-37 (`FOUNDER_DECISION_REGISTER.md`) | KYC deferral scope; atomic KYC approvals | D-MF-42 CURRENT; D-MF-37 UNRESOLVED (not approved) | |
| LR-004, LR-018 to LR-021 (`launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md`) | launch gates for real verification, the function, route integration, lock, repair | CURRENT; NOT APPLIED / DEFERRED | LR-021 repair is low priority |
| OW-69 package: `ow69_kyc_atomic_tests.sh/_result.txt`, `OW69_ROUTE_CHANGE_SPEC.md`, `DAY8_KYC_ROUTE_INTEGRATION_PLAN_REVISED.md`, the pair files | design and disposable evidence | INCOMPLETE (not applied); **all untracked in Git** (KYC-22) | result file shows 45/45 PASS on 2026-11-18 |
| `20261108140000_identity_claims.sql` | uniqueness registry | INSTALLED on Chiuba-dev; committed (b9c0cd6); present on the integration branch | the uniqueness rule header says "founder-approved" |
| `CHIUBA_CORE_INTELLIGENCE_INTEGRITY_REVIEW.md` I-7 | "uniqueness not enforced" | SUPERSEDED by identity_claims for new claims; historical duplicates stay (held for review) | |
| `INITIAL_RISK_ASSESSMENT.md` F1 | no duplicate control; plain SHA-256 | duplicate half SUPERSEDED; hash half CURRENT | |
| `launch/ONBOARDING_STAGE_LEDGER.md` | onboarding stages, "same BVN on two accounts is possible" | duplicate half SUPERSEDED; liveness/PIN/device parts CURRENT | |
| `launch/AUTH_RECOVERY_AND_LIVENESS_DESIGN.md`, `LOST_NUMBER_AND_IDENTITY_REVIEW_LEDGER.md` | liveness contract, recovery review | CURRENT; liveness wiring for recovery is PREPARED, NOT WIRED | |
| `legal/IMPLEMENTATION_AND_VERIFICATION_GUIDE.md` 3.3 | says the hash-only claim in the Privacy Policy is accurate | accurate that the raw number is not stored; does NOT address that the hash is unkeyed | KC-4 |
| memory: CBN liveness and VFD pricing | circular, prices, all-VFD decision | now confirmed by the founder context (₦230 package, BVN or NIN) | secondary-source regulatory claim |
| `CHIUBA_STAGE4_FINAL_CLOSURE_REPORT.md` / Stage 4 evidence | KYC accounts in Stage 4 used the mock provider | CURRENT | |

## C. Conflicts and unresolved questions
- **KC-1** the audit documents list the BVN-or-NIN versus ₦100 BVN+NIN fee as an open provider question; the founder context settles BVN-or-NIN and ₦230. Resolution: record as a confirmed decision; leave only the provider contract open.
- **KC-2** the production-readiness report labels KYC-18 "documented, not repaired"; the Stage 1 register uses the established label DEFERRED for it.
- **KC-3** the remediation plan's phase names are proposals; the Stage 1 register assigns "recommended stage" using the proposal in the Stage 1 report.
- **KC-4** legal guide 3.3 versus the security audit on hash strength: both are true (raw number not stored; hash weak); the register states both.
- **KC-5** statuses: the status register still shows the older KYC row text; the Stage 1 register is the single source of truth and the status register now points to it.
- **KC-6** the founder-supplied list names "KYC-01 to KYC-20"; Stage 1 adds KYC-21 (escalation of failed verification to VFD), KYC-22 (KYC package untracked in Git), KYC-23 (OW-69 reproducibility), each linked to its source.

## D. Founder context recorded in Stage 1 (fixed assumptions)
BVN or NIN accepted; ₦230 per customer; VFD sandbox unstable, internal readiness first; VFD wants to test against production; failed verification escalated and communicated to VFD, never silently approved; production API access not available. Source: the Stage 1 instruction of 2026-11-30 (a founder instruction, not previously in any register: recorded now in the Stage 1 founder decisions register).

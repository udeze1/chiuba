> **ARCHIVAL (2026-11-30):** Stage 1 record; its decision ids are indexed in `CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md` (Part 3). Kept unchanged below.

# KYC audit — 6. Founder decision reconciliation (2026-11-30)

Retrieved from `FOUNDER_DECISION_REGISTER.md`, `launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md` and the identity-claims migration header. Decision IDs are quoted, not invented. "Missing" means I searched the registers and found no decision.

## A. Existing decisions
| Decision | Original decision | Approved/deferred | Implementation matches? | Current blocker? |
|---|---|---|---|---|
| D-MF-42 (Day 9) | KYC (OW-79, D-MF-37, LR-018 to LR-021) is a separate subsequent workstream; evidence preserved | recorded (founder) | yes: nothing KYC changed during Stage 4 | none; this audit is that workstream |
| D-MF-37 (Day 4/8) | atomic KYC writes: approve function + lock, route change (`auth.ts`, `admin.ts`), repair of the 3 divergent profiles | NOT APPROVED (route plan not ready; revised Day 8, not approved) | not implemented | **yes: gates FI-013/FI-026 (decision D-K1 below)** |
| Identity uniqueness rule (header of `20261108140000_identity_claims.sql`, "founder-approved rule") | one verified BVN and one NIN belong to one Chiuba account; conflicts never merged or revealed; manual review | approved and installed on Chiuba-dev | yes (index, function, review table) | none; hash weakness separate |
| B-SEC-01 | revoke API-role table writes | approved, applied 2026-11-06 | yes on Chiuba-dev | production unverified (X-17) |
| LR-004 | real identity verification with CBN liveness evidence is a PRODUCTION GATE (critical) | register item | mock only | yes, BLOCKED — PRODUCTION API REQUIRED |
| LR-018 to LR-021 | install function, route integration at four sites, lock only after routes, repair 3 profiles (LOW, after launch) | all NOT APPLIED / DEFERRED | not implemented | LR-018/019/020 are "BEFORE CONTROLLED LAUNCH" |
| VFD KYC pricing and all-VFD decision (2026-09-24) | ₦230/user; no Mono | decided (memory record; no register entry) | not implemented (mock) | confirmation of the BVN+NIN mismatch needed |
| CBN liveness requirement | build liveness against VFD's APIs | decided | built to a mock, contract unknown | provider |
| Founder Decision Register line 84: "legal confirmation of retention periods and the BVN / NIN hash decision" | listed as OPEN consequences (founder / external) | open | n/a | yes (D-K2, D-K6) |
| Separation of verified facts from calculated financial identity (FD-04, D-S2-10) | four-part record authoritative; Financial Identity decision interface reserved | decided | `financialIdentityRecord.ts` reads verified facts separately | none for KYC |
| Frozen baseline policy (CLAUDE.md section 17) | Auth/KYC route files are frozen; changes need a bug or a dependent feature and, for frozen areas, authorisation | standing | applies to every fix below | each fix needs explicit approval |
| KYC tier and eligibility requirements | CBN tiers in the Rule Engine | implemented | partly (KYC-06) | confirm figures against CBN text |
| **Verified identity correction policy** | requested by the brief | **MISSING** | none | yes (D-K4) |
| **Keyed hashing (pepper) of BVN/NIN** | historical recommendation (INITIAL_RISK_ASSESSMENT F1 "SHOULD") | **no decision recorded** | not implemented | yes (D-K2) |

## B. Decisions this workstream needs (only those; unrelated decisions stay in the register)
Each lists the options and consequences. None has been made for the founder.
| ID | Decision | Options and consequences |
|---|---|---|
| D-K1 | D-MF-37: approve the atomic KYC route change and the migration pair | (a) approve the four-site route change plus `20261118100000`, then the lock after the routes are live: fixes FI-013/FI-026 and gives an audit row per decision; needs frozen-file approval and the code written first. (b) approve the route change but never the lock: tiers stay writable by the service key. (c) defer to the real-provider integration: divergence persists but only test data is affected today. Recommendation (a), sequenced: code, function, then lock. |
| D-K2 | keyed hashing of BVN/NIN | (a) keyed HMAC for new claims and re-key legacy on next verification, with dual lookup during migration; a secret to custody and rotate; (b) keep plain SHA-256 and accept offline-guess risk if the table leaks; (c) store nothing but the claim row and drop `bvn_hash` from profiles. Recommendation (a) before real customers, since production is built fresh and has no legacy hashes (so it can start keyed with no migration). |
| D-K3 | verified-name policy | (a) the legal name is immutable once verified and shown to others; customers can add a display nickname; (b) allow edits with re-verification; (c) status quo. Recommendation (a): the displayed recipient name is a payment-safety control. |
| D-K4 | correction process for verified identity | a staff-reviewed correction that records old and new values, evidence and reviewer; consequence: needs a table and an operator. |
| D-K5 | tier 0 policy | (a) tier 0 cannot move money (block) ; (b) keep Tier 1 limits for tier 0 (today). Recommendation (a), with the liveness and identity gate both required. |
| D-K6 | retention and deletion of identity rows (claims, checks, consents, documents, sanctions) | needs counsel input: AML retention period (to be confirmed from the CBN text) versus NDPA erasure; choose a schedule and what survives account deletion. |
| D-K7 | tier 2 and 3 evidence rules and four-eyes approval | what evidence (document, address) is required, who may approve; recommendation: require a reviewed document plus a second approver for Tier 3. |
| D-K8 | selfie/liveness policy | thresholds and what happens on a fail or a marginal match (retry limit, manual review), once VFD's scores and scales are known. |
| D-K9 | KYC provider call limits | per-user daily cap and cost ceiling for verification calls. |
| D-K10 | operating model | who reviews identity conflicts and failed verifications at launch, and how fast (see the readiness report section 5). |

> Founder decisions and context are carried in CHIUBA_KYC_STAGE1_FOUNDER_DECISIONS_REGISTER.md (adds D-K11, D-K12 and the confirmed VFD context).

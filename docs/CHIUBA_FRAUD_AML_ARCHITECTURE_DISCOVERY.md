# CHIUBA: Fraud and AML/CFT/CPF architecture (discovery and design; 2026-12-02)

**Status: DISCOVERY AND PROPOSAL ONLY. Nothing here is approved, implemented or applied.** No code, schema, migration, hosted write, provider call, credential or configuration change. Decisions are recorded only in `CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md`. This is not a legal opinion; regulatory interpretation is for counsel, the regulator, the licensed partner and an appointed compliance officer.
**Evidence basis:** read-only inspection of `C:\Users\DELL\chiuba-integration\backend` (the approved backend/KYC lineage, RL-1; includes uncommitted Stage 3 to 8 work), the documents in `C:\Users\DELL\chiuba\docs`, and limited public web search for current regulatory material. Nothing was run against a database. **Evidence labels:** **IV** implemented and verified (tests or recorded hosted checks exist) · **IU** implemented, not verified · **DOC** documented only · **PNI** proposed, not implemented · **MIS** missing (not found; absence in the paths inspected, not proof) · **FD** blocked by founder decision · **EXT** blocked by external dependency.

## 0. Principles
Fraud prevention protects customers, money and integrity against dishonest behaviour. AML/CFT/CPF identifies, assesses, monitors, investigates and reports possible laundering, terrorist or proliferation financing. They share evidence, never meaning: a fraud signal is not an AML suspicion; an AML alert is not proof; a Trust or behaviour signal is neither. No opaque combined score. Legitimate users must be able to understand, contest and recover.

---

## 1. Current state and evidence inventory

### 1.1 Preventive controls (stop or gate an action)
| Control | Where | Label |
|---|---|---|
| Single decision layer `enforceRules` (risk state, KYC tier, sanctions hold, liveness, eligibility) gates money and group actions | `lib/rules.ts` | IV (frozen; route and rule tests) |
| 6-digit login PIN, 4-digit transaction PIN, per-payment authorisation; attempt limits (15 min and 24 h tiers) and rate limiters | `transactionAuth`, `attemptGuard.ts`, middleware | IV for isolated tests; biometric NOT device-verified |
| Device binding and signed requests; new-device transfer restriction | `requireBoundDevice`, `requireDeviceSignature` | IV (isolated); device behaviour IU |
| Session revocation on device removal; auth rejects revoked sessions, **fails open with no session row**; no operator revocation | `deviceTracking.ts`, `middleware/auth.ts` | IU; operator revocation MIS (D-S3-12) |
| Verified identity: BVN/NIN lookup, one identity per account, tier-0 cannot transact, verified name read-only, Tier 2/3 disabled | KYC Stages 2 to 6 | IV internally; live provider EXT; app side only in the main tree (N-1) |
| Idempotency keys on money movement; atomic ledger RPCs; immutable, hash-chained ledger; duplicate-contribution guard; payout hold re-check | frozen money-integrity work | IV (extensive earlier evidence) |
| Webhook signature verification, production boot refuses it disabled; unmatched inbound goes to Suspense | webhooks, `env.ts` | IV for code; real VFD fields and signature EXT |
| Withdrawal manual-review hold by admin-editable risk policy (amount, risk state) | `riskPolicy.ts`, `rules.ts` | IU; `deviceRiskThreshold`, `minTrustScore`, `minAccountAgeDays` have **no live signal** |
| Account and group freeze with permission and audit; frozen/closed account handling; two-person erasure; audit-first admin actions; staff MFA | admin routes, `tierAIntent`, `adminMfa` | IV in parts (isolated and some hosted); role holders MIS |

### 1.2 Detective controls (observe and record)
| Control | Behaviour | Label |
|---|---|---|
| `fraud.ts`, four rules: velocity (10 outgoing in 1 h), "structuring" (3+ transactions of ₦45,000 to ₦49,999 in 24 h), round trip (2 h), spike (3x 30-day average, 5+ history) | **runs after events, asynchronously** (called from `signals.ts` and, for leads, `auditMoneyMovement`); records `fraud_flags` and `risk_signals`; severity 3+ **auto-opens an AML case**; severity 4 **auto-drafts an STR** | IU; only velocity has a live test (not run here); structuring, round trip, spike: no test found. **The ₦45,000 to ₦49,999 band rests on an assumed ₦50,000 "CBN reporting threshold" written in code; no authoritative source for it is recorded: UNVERIFIED ASSUMPTION** |
| Investigation leads (repeated authorisation failures; repeated failures or reversals; outflow after account change) | open flags only; deliberately never change limits | IU |
| Cross-account intelligence: shared-device cluster, reciprocal transfer pair, fan concentration (30-day/7-day windows, code constants) | writes signals; context for investigators; never auto-blocks | IU (a test file exists) |
| Risk profile recomputation: `overall = max(behaviour, identity)`; 0.25/0.50/0.75 map to watch/review/restricted; sanctions match = 1.0 | **automatic**; `restricted` blocks money actions in the Rule Engine; `review` can hold withdrawals and utility payments by policy; customers get notification events | IU; this is an **automated restriction** (see 6.3) |
| Sanctions screening (mock only; production never selects mock; only a registered live provider can clear; outage is retryable, not a match); scheduled re-screening (interval not approved) | `sanctions/`, `sanctionsScreening.ts` | IV for safety behaviour; real screening EXT |
| Reconciliation (nightly, 8 checks incl. ledger, provider settlement, hash chain, MFB mirror self-consistency); financial integrity, evidence and decision monitors; ops alerts; audit logs with reliability fallback | frozen and later work | IV internally; **delivery of alerts to a person NOT VERIFIED** |
| AI Operational Layer V1: read-only sweeps (fraud/AML draft STR staleness, security correlation); never writes flags, cases or reports | `lib/ai/*` | IU (mock provider; real provider off; F9 gate) |

### 1.3 Case, report and response tooling
| Capability | Label |
|---|---|
| AML cases: list, assign, resolve (permissioned, intent-audited) | IU |
| STR records: `draft → pending_review → submitted → closed`; human review route; `mark-submitted` requires notes and records submission; **no NFIU or goAML integration**; code and notes name **CBN** as the recipient, whereas the sources read point to the **NFIU** (see 3.2) | IU; recipient wording UNRESOLVED |
| Fraud flags and risk flags: list, resolve; risk policies create/update; compliance governance view | IU |
| Customer support: tickets, SLA, fraud auto-escalation, chargeback linkage; account recovery and lost-number review | IV in parts (frozen support layer) |
| Account freeze/unfreeze, group freeze; frozen-debit authority | IU/IV in parts |

### 1.4 What is documented only or missing
- DOC: `AI_OPERATIONAL_LAYER_V1_ARCHITECTURE.md`; `archive/CROSS_ACCOUNT_INTELLIGENCE.md`; `LEGAL_COMPLIANCE_BLUEPRINT.md`; KYC B1 research; DPIA draft; breach runbook (not exercised).
- MIS (not found in inspected paths): a written **business-wide ML/TF/PF risk assessment**; an **AML/CFT/CPF programme or policy**; an appointed **compliance officer** and deputy; a written **Chiuba / VFD MFB responsibility allocation**; **NFIU registration/goAML**; **PEP or adverse-media screening** (a watchlist contract exists; no PEP-specific screening found); **beneficial-owner** treatment for associations; **periodic CDD refresh**; **pre-transaction** fraud checks (the four rules run after the fact); dedicated **mule** and **authorised-push-payment scam** controls; case SLAs, disposition taxonomy and quality review; alert-quality (false-positive/negative) measurement; training records; a tipping-off review of customer-facing restriction messages.

---

## 2. Fraud risk taxonomy and scenario matrix (THREAT MODELS; none is asserted to have occurred)
Columns: **Prevent** existing preventive control · **Detect** existing detective control · **Gap**. Owner/decider is the founder-operator today (section 6). Signals are inputs, not verdicts.

| # | Scenario: attack path (at risk) | Prevent | Detect and signals (evidence needed) | False-positive risk | Escalate to / decider; customer protection | Remaining gap | Priority |
|---|---|---|---|---|---|---|---|
| F1 | Account takeover: stolen PIN/OTP, SIM swap, lost phone (customer funds) | device binding, signatures, new-device restriction, PIN limits | repeated authorisation failures, outflow after account change, new device then transfer (events, sessions, devices) | travellers, new phones, forgetful users | support + fraud lead; founder decides hold; customer: restore access, explain | operator revocation; SIM-swap signal EXT; step-up for risky outflow | **High** |
| F2 | Identity impersonation / KYC manipulation: borrowed BVN/NIN, forged selfie | BVN/NIN lookup, one-identity claim, evidence guard, name lock | conflict cases, liveness failures | family sharing numbers, OCR errors | identity review; founder; never release a claim without review | real liveness/match thresholds (EXT); second reviewer | High |
| F3 | Device/session abuse: emulators, shared devices, token theft | signed requests, bound device | shared-device cluster, sessions | households, market kiosks sharing a phone | fraud lead | device-risk signal not wired; fail-open session rule | Medium |
| F4 | Social engineering / authorised-push-payment scam: victim pays a fraudster | recipient name resolution; transaction PIN | none dedicated | legitimate large first payments | support; founder; customer: fast report, freeze recipient where authorised, VFD recall (EXT) | **no scam detection, no scam report path, no recall procedure** | **High** |
| F5 | Transfer replay / duplicate / manipulated request | idempotency, atomic RPCs, strict keys | reconciliation, duplicate refusals | retries after network loss | engineering + founder | admin reversal idempotency noted earlier (check register); proven for most paths | Medium (strong) |
| F6 | Provider spoofing / false payment confirmation | signature verification, boot guard, Suspense, provider reconciliation | settlement mismatch | provider delay | founder + provider; never credit unproven | real VFD signature/fields and evidence EXT; provider-backed first-debit (D-S1-02) | **High** (EXT) |
| F7 | Balance / ledger manipulation (insider or bug) | RPC-only writes, immutability, revoked API privileges, hash chain | ledger invariants, unbalanced and hash-chain checks | migrations, test data | founder; freeze affected path | production inspection (KYC-19); alert delivery unverified | High |
| F8 | Contribution/payout abuse: join, collect, default; payout redirection | payout hold, eligibility rules, EF debt gating, leader rules | missed contributions, free-rider, EF reliance | genuine hardship | group leader/support; founder; frozen rules apply (automated removal exists in Group Savings) | **classify existing automated removal against the human-authority boundary** | **High** |
| F9 | Group collusion / coordinated abuse: sybil members, ghost groups, reciprocal funding | membership limits, invitations, one identity | shared device, reciprocal pairs, fan concentration | families, market associations, legitimate ROSCA reciprocity | fraud lead; founder; **never penalise a community on a pattern alone** | no cycle/network analysis; no group-level case view (known limit, EF debt) | High |
| F10 | Insider / privileged abuse: staff alters tiers, views identity, refunds | 41-permission model, MFA, audit-first, two-person erasure, ledger controls | admin action audit, access records | legitimate corrections | **founder is the only operator: no independent check** | second reviewer; periodic access review; break-glass monitoring | **High** |
| F11 | Dispute, refund, reversal abuse: false chargebacks, double reversal | reversal uniqueness, chargeback linkage, refund primitives | repeated failures/reversals lead | genuine disputes | support; founder | dispute abuse pattern; evidence checklist | Medium |
| F12 | Synthetic/duplicated/linked identities | claims, hashes | conflict cases, device clusters | legacy test data | identity review | keyed hashing dormant (KYC-01) | Medium |
| F13 | Mule accounts: rapid in-and-out through young accounts | tier limits | fan concentration, round trip | traders legitimately forwarding stock money | AML review (may become suspicion) | no age/velocity-of-funds profile; no "received then sent out quickly" rule beyond round trip | **High** |
| F14 | Operational fraud / evidence tampering: deleting logs, altering records, silencing alerts | append-only tables, delete refusals, fallback audit | evidence and fallback monitors | outages | founder; preserve, never delete | off-device custody; restore proof (D-S3-10) | High |

---

## 3. AML/CFT/CPF control and obligation matrix

### 3.1 Sources (date, status, applicability)
| Source | What it was used for | Read status | Applicability to Chiuba |
|---|---|---|---|
| Money Laundering (Prevention and Prohibition) Act 2022 (Act 14, Gazette 13 May 2022) | report to NFIU; written report within 24 h (s.7); records five years (s.8); tipping-off and record-destruction offences (s.19) | text read earlier from a third-party Gazette-layout copy (B1 research, 2026-12-01) | **UNRESOLVED** whether Chiuba is a reporting institution or relies on VFD MFB (counsel) |
| CBN AML/CFT/CPF Regulations 2022 | records (reg 35, 36), STR "without delay but not later than 24 hours", tipping-off safeguards; apply to CBN-regulated financial institutions and payment service providers (web summaries) | **OCR copy only**; the CBN's own copy not retrieved | UNRESOLVED; scope summaries are secondary |
| CBN Customer Due Diligence Regulations 2023 | CDD, reliance on third parties (ultimate responsibility stays with the relying institution, reg 20(2)), refresh cycles, retention (reg 23) | text read (B1) | likely relevant to the VFD arrangement; UNRESOLVED |
| CBN circular PSM/DIR/PUB/CIR/001/053 (1 Dec 2023) | tiers, BVN/NIN data first | original PDF read | via the VFD arrangement; scope open |
| **CBN Baseline Standards for Automated AML Solutions, BSD/DIR/PUB/LAB/019/002 (10 Mar 2026)** | requirements for automated AML systems; reported: implementation roadmap within 3 months; full compliance 18 months (banks) or 24 months (other institutions); applies to CBN-regulated FIs incl. payment service providers and new entrants | **SECONDARY ONLY** (law-firm and press summaries; one aggregator gives a different date). The circular itself was **not retrieved** | **potentially significant; applicability UNRESOLVED**; counsel and VFD |
| NFIU guidance on suspicious transaction reporting (reported Dec 2024) and goAML | 24 h reportedly runs from the time a transaction is termed suspicious after review (some summaries say from the transaction; a review window of up to 72 h is reported) | **SECONDARY ONLY**; conflicts noted | UNRESOLVED |
| NDPA 2023 and GAID 2025 | lawful basis, sensitive data, DPIA, breach, data-subject rights | text read (B1) | applies to personal data processing; interplay with AML retention is counsel |
Not obtained: the CBN tiered-KYC and 12 March 2026 instant-payments circulars' text; the CBN's own copy of the 2022 AML Regulations. **No numeric threshold is invented; the ₦50,000 assumption in `fraud.ts` is not supported by any source recorded here.**

### 3.2 Obligation and control matrix
| Lifecycle area | What must exist (as understood; unconfirmed) | Today | Label | Confirm with |
|---|---|---|---|---|
| Business risk assessment | documented ML/TF/PF risk assessment of products, customers, channels, geography | none | MIS | counsel, compliance officer, VFD |
| Customer risk assessment | risk-based profile per customer | automated risk profile (fraud-derived), not an AML rating | IU; wrong purpose to reuse | compliance officer |
| CDD and tiering | verified identity before tiering; refresh by risk | Stages 2 to 6; no refresh cycle | IV/MIS | VFD responsibility split |
| Beneficial ownership | for entities/associations acting as groups | none | MIS | counsel (are groups legal persons?) |
| Sanctions screening | onboarding and ongoing; lists; match handling | mock, fail-closed | IV safety / EXT screening | provider selection (S56-07) |
| PEP and adverse media | enhanced due diligence | none found | MIS | counsel |
| Transaction monitoring | rules fit for risk, tuned, documented | four rules, post-event, untested mostly, one assumed threshold | IU | compliance officer; automated-AML standards |
| Behaviour and relationship indicators | context, not verdicts | cross-account signals | IU | — |
| Alert generation and prioritisation | explainable, deduplicated, with reason codes | flags with evidence; severity/confidence numbers unapproved as AML policy | IU | founder, compliance |
| Alert review and disposition | documented decisions, reasons, time | flag resolve; no taxonomy | IU/MIS | compliance officer |
| Case and investigation | case file, evidence bundle, timeline, assignment | AML case assign/resolve | IU | compliance officer |
| Escalation | to an authorised compliance person | founder only | MIS role | founder (appoint) |
| STR and other reports (STR; also cash/currency and other statutory reports where applicable) | file to the NFIU within the statutory time; keep proof | draft records, manual mark-submitted; **no filing channel**; only STR modelled | IU/MIS/EXT | NFIU registration, counsel |
| Confidentiality and tipping-off | no disclosure to the subject or unauthorised staff | neutral wording and tests for sanctions; restriction notifications exist | IU | counsel: review SR-17/18/19 wording and timing |
| Recordkeeping and retention | reconstructable records, at least five years (provisional) | immutable ledger/audit; no deletion job | DOC/FD | counsel (clock, owner) |
| QA, oversight, governance | independent review, management reporting, training | none | MIS | founder; auditor |
| Rule/threshold/model governance | versioned rules, approval, back-testing | rule definitions versioned for the Rule Engine; fraud thresholds are code constants | MIS for AML | founder (existing rule: no threshold change without approval) |
| Effectiveness measurement | false positives/negatives, timeliness | none | MIS | compliance |
| External failure and degraded operation | no silent clearance; queueing | sanctions outage handling good; **fraud checks are fire-and-forget: a failure is only logged** | IV (sanctions) / gap (fraud) | — |

---

## 4. End-to-end data flow and events (proposed)
`Events → Evidence → Signals → Risk context → Alerts → Human review → Case/escalation → Authorised decision → Permitted action → Audit record → Measurement`

| Stage | Contents | Source of truth | Notes |
|---|---|---|---|
| Events | auth, device, session, transaction attempts and outcomes, ledger postings, group lifecycle, KYC decisions, provider messages, support and dispute events, admin actions | ledger, `transactions`, `events`, `audit_logs`, `provider_interactions`, `kyc_*` | emitted only after confirmed outcomes; refused attempts recorded |
| Evidence | immutable references to those records (ids, times, actor) | the owning system | **reference, never copy**, sensitive content |
| Signals | typed facts ("N outgoing in window", "shared device") with rule id and version | a signal store (today `risk_signals`, `cross_account_signals`) | a signal carries no verdict |
| Risk context | customer, account, group, counterparty context at evaluation time | derived, reproducible | **keep fraud, AML, Trust and identity context separate fields** |
| Alerts | a signal combination that needs a person, with reason codes and evidence ids | alert record (today `fraud_flags`, AML auto-case) | typed `fraud`, `aml`, `integrity`, `support` |
| Review and case | disposition, notes, evidence bundle, timeline | `aml_cases`; fraud flags; support tickets | case holds links, not copies |
| Decision | named authorised human, reason, evidence | decision record | the only source of consequential change |
| Action | existing controls only: hold, freeze, rule outcome, customer message | Rule Engine, admin routes | permitted set per decision type |
| Audit | append-only record of everything above | `audit_logs`, admin actions | failure to record blocks the action (existing pattern) |
| Measurement | outcomes fed back to rules by approved change | reports | no automatic threshold change |

**Correlation:** one `correlation_id` per user action across request, transaction, ledger, event, signal, alert, case (the KYC store already uses opaque ids); rule id + version on every signal.

**Boundaries and meaning**
| Domain | Question it answers | Owner | May consume | Must not |
|---|---|---|---|---|
| Fraud signals | is this action likely dishonest or unsafe? | fraud lead (founder) | events, devices, cross-account | create an AML suspicion by itself |
| AML monitoring | could this be laundering/TF/PF? | compliance officer | transactions, relationships, screening | be shown to the customer; auto-conclude |
| Trust/behaviour | how reliable is this participant in groups? | Trust Engine (frozen) | its own evidence | absorb fraud or AML allegations (FD-02 principle) |
| Financial integrity | do records agree? | reconciliation | ledger, provider | blame a customer |
| Support and disputes | what does the customer need? | support | tickets, history | disclose AML/fraud reasoning |
| Compliance investigation | what happened, with evidence? | compliance | everything permitted, logged | be performed by the subject |
| Regulatory reporting | what must be filed, by when? | compliance officer | case file | be automated |

## 5. Detection, alert, case and escalation lifecycle
1. **Detect:** synchronous gate (deny/hold through the Rule Engine) for approved preventive rules only; asynchronous observers for everything else, **with a recorded failure and retry** (today a failed fraud check is only logged).
2. **Triage:** deduplicate (one open item per pattern per subject per period), attach reason codes, evidence ids, data completeness ("unknown is never zero").
3. **Alert states:** `new → in_review → (closed_no_action | closed_explained | escalated)`; every close carries a reason code and reviewer.
4. **Case states:** `open → investigating → decision_pending → closed(outcome)`; AML cases add `str_considered → str_drafted → str_reviewed → filed(proof) | not_filed(reason)`.
5. **Escalation route:** fraud: support or ops alert → founder; AML: alert → compliance officer (today the founder) → counsel as needed; integrity: reconciliation alert → founder; emergencies: breach runbook.
6. **Customer handling:** neutral messages; clear complaint path for fraud holds; **no reason disclosure for AML**; every hold has an owner and a review date (no number set here).
7. **Quality:** sample closed items; compare disposition to outcomes; record missed cases found later.

## 6. Human decision rights and operating model

### 6.1 Systems may
observe, detect, correlate, explain, prioritise, escalate, recommend with traceable evidence.
### 6.2 Systems must not (proposed boundary)
submit or file any report; close or resolve an AML case; freeze, ban or restrict a customer; move money; change TrustScore, capacity, risk policy or limits; produce an AI finding without citations.
### 6.3 Where current behaviour already crosses that boundary (existing, not changed; FOUNDER DECISION REQUIRED)
| Existing automated action | Effect today |
|---|---|
| Risk profile becomes `restricted` (sanctions match, or score ≥ 0.75) | money actions blocked by the Rule Engine; customer notified |
| Risk state `review` | withdrawals and utility payments can be held by policy |
| Sanctions match on onboarding | `sanctions_review` hold (a protective hold; a person releases) |
| Severity ≥ 3 | AML case auto-opened; severity 4 auto-drafts an STR (a draft, not a submission) |
| Group Savings rules (frozen) | missed-contribution detection and automated removal, free-rider enforcement (group product rules, not fraud or AML) |
Options for each: (a) keep as an **interim protective control** with a named reviewer, deadline for review and appeal path; (b) convert to **recommend, then human confirm**; (c) keep only for sanctions matches. Recommendation (NOT APPROVED): keep sanctions-match holds as protective, convert score-based `restricted` to human confirmation or add mandatory timed human review, treat auto-opened cases and drafts as allowed (they create work, not consequences), and leave Group Savings as product rules outside this boundary but documented.

### 6.4 Founder-led operating model (now)
One operator, who is also the only reviewer: written daily queue (fraud flags, AML cases, STR drafts, risk restrictions, reconciliation alerts, support fraud tickets), the existing KYC daily report, and a log of decisions. **No four-eyes is claimed.** Compensating controls: reason required on every disposition, weekly self-review list, immutable audit, counsel for any filing decision, never decide a case about oneself.
### 6.5 Future roles
fraud analyst; compliance officer (MLRO) and deputy; second reviewer; support lead; engineering on-call; independent audit. Separation: investigator ≠ approver; filer ≠ subject; rule author ≠ rule approver.

## 7. Privacy, evidence and retention architecture
| Topic | Design rule |
|---|---|
| Required data | event ids, actor, time, amounts, counterparties (ids), device/session ids, rule id/version, reason codes, disposition |
| Source of truth | ledger and owning tables; signals and cases reference them |
| Provenance | every alert lists the evidence ids and the code/rule version that produced it |
| Minimisation | no raw BVN/NIN, selfies, document images or numbers in alerts, cases, logs or reports; identity facts as booleans and references |
| Access | AML cases and STRs restricted to the compliance role, every read recorded (extend the existing intent-first pattern to case and STR reads) |
| Confidentiality | AML material never in customer-visible data, support tickets, or AI output shown to non-compliance roles |
| Tamper resistance | append-only dispositions; no edits; corrections are new entries |
| Retention | **no schema or policy change in this phase**; delete nothing; five-year minimum provisional; clock and owner are counsel questions |
| Missing data | unknown stays unknown; a failed check is recorded and re-run, never treated as clear |
| Data subject rights | access/erasure interact with tipping-off and legal holds: counsel (see S7-L1) |

## 8. External provider and regulatory dependencies
| Dependency | Needed for | Status |
|---|---|---|
| VFD MFB: responsibility split, KYC/transaction monitoring duties, evidence of inbound/outbound, recall/freeze capability, webhook fields | scope of Chiuba's duties; F4, F6 | EXT (nothing sent) |
| Counsel: reporting-entity status; STR trigger and clock; recipient; tipping-off; retention; automated-AML standards applicability; DPIA | everything in section 3 | EXT |
| NFIU registration and goAML access (if Chiuba must file) | reporting | EXT |
| Sanctions/PEP provider | screening | EXT/FD (S56-07) |
| SIM-swap or telecom signal; device attestation | F1, F3 | EXT, optional |
| Appointed compliance officer | authority | FD |

## 9. Failure modes, abuse cases and resilience
| Failure | Required behaviour |
|---|---|
| Detection job fails or is skipped | record, alert, re-run; **never silently clear** (fraud checks today: only logged) |
| Provider screening unavailable | retryable unavailable, no clearance (built) |
| Alert cannot be delivered | visible in the daily report; escalate by a second channel (alert delivery unverified) |
| Audit write fails | consequential action refused (built for tier A) |
| Duplicate events | idempotent signals and one open item per pattern |
| Rule misconfiguration | rules versioned, tested, approved; a disable switch with audit; fail-safe defaults per rule |
| Alert flood | prioritise by harm; never auto-close by volume |
| Insider silences or deletes | append-only, delete refusal, off-device custody, periodic independent review |
| Customer wrongly held | timed human review, appeal path, reversal recorded, no Trust penalty from a mere flag |
| Fraudster probing thresholds | do not disclose thresholds; rotate review samples |
| Operator unavailable | holds must expire into review, not into silent permanence (design decision) |

## 10. Existing-control gap register
| ID | Gap | Label | Priority |
|---|---|---|---|
| FA-01 | No written AML/CFT/CPF programme, business risk assessment, or Chiuba/VFD responsibility split | MIS/EXT | P0 |
| FA-02 | Reporting entity status, STR recipient and clock, NFIU filing channel unknown; code text names CBN | EXT/FD | P0 |
| FA-03 | No appointed compliance officer / second reviewer | FD | P0 |
| FA-04 | CBN automated-AML Baseline Standards applicability unassessed (secondary sources) | EXT | P0 (assess) |
| FA-05 | Automated restriction and case creation conflict with the proposed human-authority boundary | FD | P0 |
| FA-06 | `structuring` band rests on an unsupported ₦50,000 assumption; fraud thresholds are code constants without approval record or versioning | IU/FD | P1 |
| FA-07 | Structuring, round-trip and spike rules have no test; velocity only a live test | IU | P1 |
| FA-08 | Fraud detection is post-event and fire-and-forget; failures only logged | IU | P1 |
| FA-09 | No authorised-push-payment scam and mule controls or customer scam-report path | MIS | P1 |
| FA-10 | No alert disposition taxonomy, case file, SLA, quality metrics | MIS | P1 |
| FA-11 | Case/STR read access not recorded intent-first; confidentiality review of notifications | MIS/IU | P1 |
| FA-12 | Operator revocation; alert delivery; exercised runbook; restore proof | FD/IU | P1 |
| FA-13 | No PEP/adverse media; no beneficial-owner view for groups; no CDD refresh | MIS/EXT | P2 |
| FA-14 | `deviceRiskThreshold`, `minTrustScore`, `minAccountAgeDays` evaluated with no live signal | IU | P2 |
| FA-15 | No group-level / network collusion view | MIS | P2 |
| FA-16 | App-side KYC changes and release line still uncommitted (dependency for any fraud work) | FD | prerequisite |

## 11. Phased roadmap (proposed; nothing to be implemented until reviewed)
**Phase 0: foundations (mostly not code):** release-line programme executed (separately approved); responsibility split with VFD; counsel questions (sections 3, 8); appoint compliance officer; written risk assessment and AML programme; decide section 6.3; test the existing rules as they are (evidence, no behaviour change).
**Phase 1: V1 operational architecture:** one daily queue and disposition taxonomy over existing tables; reason codes and evidence ids; intent-first reads of cases and STRs; recorded-and-retried detection runs; rule/threshold registry with approval and versions; scam report and freeze/recall procedure; operator revocation (D-S3-12); alert delivery proof; STR workflow aligned with the confirmed recipient and clock; customer-handling and tipping-off wording review.
**Phase 2: later automation and AI (separate approval and safety review):** pre-transaction risk checks, network analysis, AI read-only investigation summaries (observer only; real provider off; F9 gate), alert quality measurement driving **approved** rule changes.
**External/regulatory track (parallel):** NFIU/goAML, sanctions/PEP provider, VFD evidence and recall, automated-AML standards assessment.

## 12. Acceptance criteria and measurable outcomes (definitions only; no targets invented)
| Criterion | Evidence |
|---|---|
| Every alert has reason code, rule version, evidence ids, owner and disposition | query over the alert store |
| No consequential action without a named human decision (or an approved interim protective rule) | decision records vs actions |
| Detection failures are visible and re-run | failure log equals re-run log |
| AML material never reaches customer surfaces | tests and review of notification and support text |
| Records reconstruct any transaction and case | periodic reconstruction drill |
| STR timeliness measured from the confirmed trigger | timestamps per case |
| Metrics tracked: alerts per rule, time to first review, time to decision, share closed explained, confirmed cases found outside alerts (false negatives), wrongful holds and time to reverse, appeals | monthly review |
| Rules changed only with approval and a recorded test | change log |

## 13. Founder decisions required (none approved)
1. Appoint (or name interim) compliance officer and second reviewer.
2. Section 6.3: which existing automated actions stay as interim protective controls, and which require human confirmation.
3. Authorise counsel and VFD questions on reporting status, STR clock and recipient, automated-AML standards, retention and responsibility split (nothing is sent without your instruction).
4. Treatment of the fraud thresholds, especially the ₦45,000 to ₦49,999 "structuring" band (keep as interim, suspend, or replace after counsel); no threshold changes without your approval.
5. Whether Group Savings automated removal and free-rider enforcement sit outside the fraud/AML boundary as product rules.
6. Scope of Phase 0 and Phase 1, and sequencing against the release-line programme, S7-L1, S7-O1, D-S3-10, D-S3-12.
7. Sanctions/PEP provider direction.
8. Customer complaint and appeal path for fraud holds.
9. Data-access role definition for AML cases and STRs.

## 14. Explicit exclusions and deferred capabilities
Not in this workstream: implementation, schema or retention changes; real VFD or sanctions calls; AI implementation or activation; autonomous restriction, filing or money movement; credit scoring; machine-learning fraud models; transaction-graph engine; beneficial-ownership registry; Stage 7/8 reopening; release-line execution; production activity; external contact.

## 15. Appendix: unverified items
Database state (cases, flags, risk profiles, policies, STR rows) was not queried. Whether production exists or differs: unknown. The CBN automated-AML circular, NFIU guidance and 2022 AML Regulations were not read from authoritative originals. Existing live tests for fraud paths were not run in this workstream.


---

# Phase 1 consolidation (2026-12-03): register, customer standard, decision schedule and closure
**Documentation and analysis only. Not Phase 2.** Founder decisions are recorded only in the central register; the only approved Fraud and AML decision is **FAD-01** (FG-01). Everything else here is a proposal. **This section supersedes earlier statements in this document where they differ** (notably: `aml_cases` does have hard-delete and truncate protection; the CBN automated-AML standards were read from the official text in selected sections; failed detection reads are silent, not logged).
**Baseline:** `C:\Users\DELL\chiuba-integration` `ebb2a78` plus uncommitted work (50 modified, 33 untracked); Chiuba-dev read-only (`supabase_read_only_user`, read-only transaction), development data, much of it synthetic. **No production evidence exists.**

## P1. Corrections to the Phase 1 investigation
1. **"12 real holds" was overstated.** The 12 `rule_execution_log` rows on Chiuba-dev are rule-evaluation `flag` records (8 belong to test-named accounts; 4 have any transaction within two minutes). **No held utility transaction has ever been created there** (no `UTR-` reference, no `utility_manual_review_required` event), and only 2 `withdrawal_manual_review_required` events exist (last 2026-07-19). FG-01 stays CONFIRMED from code, active policies and the risk-state distribution; **a payment actually held because of `watch` has not been shown.**
2. **New finding FG-25** from a focused check for the customer standard (below).

## P2. Master finding register (FG-01 to FG-25)
Severity: C critical, H high, M medium, L low. Status: CONF confirmed, PART partially confirmed, UTV unable to verify. Dependencies: F founder, E engineering, Co counsel, V VFD or provider. Class (proposed): **LB** launch blocker, **FD** needs a founder decision, **DEF** can be deferred. "Impact established" is development evidence only; none is evidence of harm to a real customer.

| ID | Finding | Evidence | Status | Sev and why | Impact established | Potential customer and financial impact | Dep | Next action | Class |
|---|---|---|---|---|---|---|---|---|---|
| FG-01 | Onboarding computes `watch`; policies hold withdrawals and utilities for `watch` | `auth.ts:336,350`; `fraud.ts` identity risk 0.25; active policies; dev: 49 watch profiles (30 test-named), 39 of 49 tier-1+ | CONF | C: reaches most verified users | rule flags only; no held payment shown | verified customers cannot pay or withdraw | F, E | implement FAD-01 under an authorised scope | LB (principle APPROVED) |
| FG-02 | Round trip never checks money returned | `fraud.ts checkRoundTrip` | CONF (code) | H: false cases | no flag ever raised | wrong AML case, review holds | F, E | characterisation test; interim handling | LB, FD |
| FG-03 | AML resolve overwrites evidence; unchecked update; no state check | `admin.ts` aml resolve; dev: 3 cases, evidence intact, no resolve action | CONF (code) | C: irreversible | no loss yet | investigation and reporting evidence destroyed | F, E | decide FAD-02 | LB, FD |
| FG-04 | Weak record protection | dev: `aml_cases` delete and truncate blocked, update open; `sanctions_checks`, `admin_actions` append-only; flags, STRs, risk tables, cross-account, rule log unprotected | PART | H: tamper or accident | none observed | lost or altered records | F, E | decide scope | LB, FD |
| FG-05 | One signal can restrict all money actions, no review deadline | `fraud.ts`, `rules.ts` RESTRICTED_ACTIONS (deposit, transfer, withdraw, contribution, payout, early_payout, airtime, bill, data) | CONF (code) | H | restrictions on dev are test, sanctions-driven | traders blocked, including deposits and payouts | F, Co | decide human authority | LB, FD |
| FG-06 | No route to normal; flag resolve changes nothing; later sanctions no-match lifts identity risk with no person | `fraud.ts`, admin resolve routes | CONF (code) | H | none observed | permanent or unreviewed outcomes | F, E | decide release rules | LB, FD |
| FG-07 | Risk-state, policy and detection reads fail open; detection errors silent | `rules.ts`, `riskPolicy.ts`, `fraud.ts` | CONF (code) | H | none observed | controls vanish in a fault | F, E | per-control decision | LB, FD |
| FG-08 | Detection depends on a signal insert; no retry, run record or coverage | `signals.ts`; dev: 2,611 signals, coverage unmeasurable | CONF (code) | H | unknown | missed suspicious activity | E | coverage evidence | LB |
| FG-09 | Duplicate or mislinked cases and drafts possible | `evaluateForAml`; no unique index; dev: zero duplicates or mislinks | PART | M | none | confused investigation | E | tests | DEF until tests |
| FG-10 | SR-17 and SR-19 promise steps that do not exist; SR-18 tipping-off question | templates, `fraud.ts`; dev events 34 and 37 (test) | CONF (accuracy); tipping-off UTV | M | test accounts | confused or alerted customers | F, Co | wording decision | LB, FD |
| FG-11 | No direct alert for flags, cases or drafts | code; dev: 2 open unassigned cases, 3 open flags | CONF | H: statutory clock | unworked test items | holds and reports left unattended | F | recipient and channel | LB, FD |
| FG-12 | Re-screening: 50, unordered, no paging | `sanctionsScreening.ts`; dev: 49 eligible, 37 in 30 days, 9 stale, 3 never; job ran once | PART | M now, H at scale | stale test rows | unscreened customers | F, E | coverage proof | DEF until above 50, then LB |
| FG-13 | Unsupported, unversioned thresholds; asserted ₦50,000 "CBN" threshold | `fraud.ts`, `fraudSignalRules.ts` | CONF | H | none stored | false statement inside a report | F, Co | interim treatment | LB, FD |
| FG-14 | STR lifecycle: no channel, proof, timer, closure; names CBN | `compliance.ts`, STR routes; dev: 3 drafts unreviewed (3 to 140 days) | CONF | H | test drafts | late or misdirected report | Co, F | confirm obligation | LB |
| FG-15 | Reads unaudited; compliance role cannot review STRs; no active role holder | role catalog; dev roles | CONF | M | no holder | unlogged access; work cannot be done | F | roles | LB, FD |
| FG-16 | No evidenced programme, risk assessment, owner or VFD split | documents | CONF as not evidenced | C for launch | none | no accountable process | F, Co, V | ownership | LB, FD |
| FG-17 | Applicability of CBN automated-AML standards (plan date 10 June 2026) | official circular and letter | UTV | C if applicable | unknown | supervisory action | Co, V, F | scope opinion | LB until answered |
| FG-18 | No live sanctions, PEP or adverse-media screening | code; dev rows mock-era | CONF | C for launch | none genuine | sanctioned persons not detected | F, V | provider direction | LB |
| FG-19 | Core detection, scoring, release and STR logic untested | test inventory; 196 isolated tests pass on other behaviour | CONF | H | n/a | defects undetected | E | tests before changes | LB |
| FG-20 | Trust, account-age and device inputs unused; cross-account only annotates | `riskPolicy.ts`, `fraud.ts` | PART | L | none | false sense of coverage | F | record | DEF |
| FG-21 | AML clear and flag resolve add positive Trust signals | `admin.ts`; register I-14 | CONF | M | one resolve event each on dev | Trust moved by compliance events | F | decide | FD |
| FG-22 | Published human-review, contest and complaint-time promises; no appeal workflow found | privacy §7, terms §7 and §12; backend | CONF | H | none yet | unkept legal promise | F, Co | align | LB, FD |
| FG-23 | Support ticket escalation records flag type, including sanctions match, for staff | `supportIntelligence.ts`; admin ticket view | CONF (code) | M | none observed | confidentiality, tipping-off | F, Co | visibility decision | FD |
| FG-24 | 32 restricted accounts with a sanctions match and no AML case (test-named, no provider label) | dev | CONF as data; cause UTV | L | test rows | restriction without case trail | E | trace origin | DEF |
| **FG-25** | **A held airtime, data or bill payment has no release or reject route** (release and reject accept withdrawals only; the code comment says the resume workflow was not built). The customer is told "We'll update you shortly." The pending-transaction job pages after 4 hours and never resolves anything | `routes/utilities.ts holdUtilityPaymentForReview`; `lib/withdrawalRelease.ts` ("Not a withdrawal"); `routes/admin.ts`; `lib/pendingEscalation.ts` | **CONF (code)**; no instance on dev | **H**: with FG-01, a utility purchase could stay pending indefinitely (no money is debited) | none | purchase never completes, never closes | F, E | decide: build release and reject, or stop holding utilities | LB, FD |

### Related findings (identities kept)
| Group | Relationship |
|---|---|
| FG-01, FG-05, FG-06, FG-25 | one risk model decides who is held, how widely, and whether they ever get out |
| FG-11, FG-14, FG-15, FG-16 | alerting, reporting, access and ownership are one accountability chain |
| FG-17, FG-18 (with FG-14) | scope, screening and reporting duties depend on counsel and VFD |
| FG-21 and the Trust architecture | compliance outcomes cross into Trust; the earlier FD-02 principle removed the similar unfreeze reward |
| FG-22, FG-10, FG-06 | promises, messages and the missing review path |
| FG-23, FG-10, FG-15 | who may see that a person is under suspicion |
| FG-03, FG-04, FG-09, FG-24 | integrity of the investigation record |
| FG-07, FG-08, FG-12, FG-19 | whether monitoring can be relied on |

## P3. Customer Impact and Responsiveness Standard (PROPOSED; only FAD-01 is approved)
**Promise:** a customer can always tell where their money is, is interfered with no more than the risk justifies, and has a way out.

### A. Transaction responsiveness
| State | Meaning | Customer sees | Today |
|---|---|---|---|
| Processing | accepted, being executed | "processing", do not retry blindly | exists (idempotency; honest app wording) |
| Pending (provider) | outcome not yet known | what is known, where to check | exists; monitored, never auto-resolved |
| Held for review | stopped for a person **before** money moves | that no money has left, a reference, how to follow up | exists for withdrawals and utilities; **no owner or deadline; utilities cannot be resolved (FG-25)** |
| Failed / reversed | did not complete; money position stated | clear result | exists |
| Completed | done | receipt | exists |
Risk decisions that gate a payment are made before debit, synchronously, with no customer left without a state. **No state may be a dead end.**

### B. Proportionate intervention
| Level | Effect on money | Who may apply | Notes |
|---|---|---|---|
| 0 Monitor (includes `watch`) | **none** (FAD-01, approved) | automated | records only |
| 1 Additional verification | only the activity concerned, until the step is done | automated only if the step really exists | no message may promise a step that does not exist |
| 2 Transaction review | one payment held | automated hold allowed, **with a stated separate reason**, owner and deadline | release and reject must exist for every held type |
| 3 Activity restriction | one activity class (for example outward transfers) | proposed: human decision, or a named interim protective rule | inbound money and group payouts stay open unless specifically justified |
| 4 Account restriction | all money actions | proposed: human decision only; sanctions match may remain an immediate protective hold | highest bar, shortest review deadline |
Always the narrowest effective level. Automation may observe, flag and (levels 0 to 2) hold; it should not close cases, file reports, or impose levels 3 and 4 other than the approved protective cases.

### C. Human review and responsiveness
Every hold, restriction, case and draft has: one named owner (today the founder), created time, reason, due time, status, outcome. Overdue items escalate. **When the owner is unavailable:** no automatic adverse action and no automatic release of a sanctions or suspected-crime hold; level 2 holds must have a defined fallback (proposed: customer told of the delay and offered cancellation, since no money has moved); a deputy is required before launch volumes (none is appointed). Promise only times the operating capacity can meet.

### D. Customer communication
Say: the state of the money, whether anything left the account, a reference, how to contact, when the next update is due (only if that update will really happen). Do not say: that a screening, suspicion or report exists; internal rule names or scores; that a re-login or check is needed unless it exists. Support staff see "restricted, refer to compliance", not the flag type (proposed, FG-23). Wording for matched or investigated customers needs counsel.

### E. Release and recovery
Each restriction records reason code, evidence references, authority, time, review-by date and release record. Release options: lift fully, lift partly, keep with a new review date. A cleared basis must restore access: the cleared signal no longer counts, the profile is recomputed, and the same evidence cannot restrict again without a new reason. A restriction whose basis was a technical error is lifted as soon as the error is shown. No automatic release of a sanctions hold without a person (today a later no-match lifts the identity component: FG-06).

### F. Complaints and appeals
| Published promise | Backend today | Needed |
|---|---|---|
| be told the general reason | neutral hold text only | an approved reason vocabulary |
| ask a human to review | support ticket only; no review object linked to the restriction | a review request linked to the restriction, with owner and outcome |
| contest through support | tickets exist | an appeal route and a second look (no second person exists today) |
| reply 24 h; resolve 7 days; complex 14 days | support targets in code: high 1 h / 4 h, normal 4 h / 24 h, low 8 h / 72 h (first response / resolution) | reconcile the two sets; confirm they can be met by one person |
Either build the process or change the published wording (counsel).

### G. Reliability and failure handling (proposed fallbacks)
| Failure | Customer effect today | Proposed safe behaviour |
|---|---|---|
| risk-state read fails | allowed silently | founder decision: for known-restricted risk, do not silently allow high-risk outflows; hold the single payment with retry; alert |
| policy read fails | no hold | allow, alert, record (or hold above a decided amount) |
| detection query fails | looks clean, silent | record the failed run, retry, alert; never count as clean |
| sanctions provider outage | retryable, not cleared, paged | keep; bound retries; tell the customer to try again later |
| scheduler not running | unnoticed | heartbeat with an alert to a person |
| restriction or case write fails | partial state | treat as failed action; surface it |
No technical fault may leave an indefinite hold: every automated hold needs a deadline and a visible failure state.

## P4. Proposed measurable service standards (NOT APPROVED; none is operationally proven)
No latency, review or delivery measurement exists today. Targets marked "measure first" must not be promised.
| Measure | Proposed standard | Basis | Depends on | Class |
|---|---|---|---|---|
| Risk decision latency on a payment | measure p50 and p95 for a period, then set a ceiling; a timeout must produce a state, not silence | no measurement exists | instrumentation; production host | later target |
| Customer state shown | 100% of money requests end in a named state | existing app outcome states | E | **launch** |
| Held payment acknowledgement | immediate in-app state, reference | exists for the two held types | E | **launch** |
| Held withdrawal decision | candidate: within the existing 24 h alert, escalate at 48 h (provisional D-MF-07) | existing provisional numbers | founder capacity | **launch** (founder to confirm) |
| Held utility decision | candidate: within the existing 4 h alert, escalate at 8 h; **cannot be set until release and reject exist** | same | FG-25 | **launch** |
| Restriction review | every restriction has a review-by date at creation; none past it without a recorded extension | no number proposed until capacity and counsel | F, Co | **launch** (rule); number later |
| High-risk alert review and disposition | a documented internal limit is required by the CBN standards **if applicable** | circular §5.5 | Co, V, F | needs confirmation |
| STR | candidate ceiling: 24 hours from the confirmed trigger (earlier reading of MLPPA s.7) | secondary and third-party copies | Co, NFIU channel | needs confirmation |
| Overdue escalation | any overdue item re-alerts daily until closed | design rule | alert channel | **launch** |
| Release after clearance | restoration follows the release decision without a further manual step | design rule | E | **launch** |
| Customer status update | an update by the time promised, or a new time | design rule | capacity | **launch** |
| Complaints | the published 24 h / 7 d / 14 d | published terms | capacity, counsel | **launch** (meet or amend) |
| Detection run coverage | every qualifying event has a run record; failures retried | none today | E | **launch** |
| Alert delivery | a test alert reaches a named person; checked periodically; time recorded | never verified | channel | **launch** |
| Reduced review times, alert quality, false-positive and false-negative rates, second reviewer cover | measure, then set | none today | volume, staff | maturity |
| Screening freshness | every eligible customer screened within the approved interval | interval unapproved (S56-06) | provider | needs confirmation |
**Capacity warning:** one person cannot offer round-the-clock review. Any short target needs either stated service hours, or a deputy.

## P5. Founder decision schedule (proposals; only FAD-01 is approved)
"Before": **P2** needed before Phase 2 design; **IMPL** before implementation.

### Group 1: urgent, stop harm and protect evidence
| ID | Findings | Question for you | Recommended default and reason | Customer / financial consequence | Counsel / VFD | Before |
|---|---|---|---|---|---|---|
| **FAD-01** | FG-01 | May `watch` alone restrict money? | **APPROVED: no** | verified customers keep access; fewer holds, so real controls must rest on other reasons | no | done (implementation still needs a scope) |
| FAD-02 | FG-03 | Must original AML evidence be immutable, with resolution stored separately? | **Yes**; until built, do not resolve cases without preserving a copy. Evidence loss cannot be undone | none directly; protects defence of any decision | counsel on retention | P2 |
| FAD-03 | FG-25, FG-01 | Held utility payments: build release and reject, or stop holding utilities until built? | **Stop holding what cannot be resolved**, pending a build | avoids dead-end purchases; slightly less utility friction control | no | P2 |
| FAD-04 | FG-02, FG-13 | Interim treatment of round trip and the ₦50,000 rule? | keep as **investigation leads only** (no score, case or draft) and remove the legal-threshold statement, until corrected and sourced | fewer false holds; less automated escalation | counsel on any threshold | P2 |

### Group 2: authority, restriction and recovery
| ID | Findings | Question | Recommended default and reason | Consequence | Counsel / VFD | Before |
|---|---|---|---|---|---|---|
| FAD-05 | FG-05 | Which restrictions may be automatic? | monitoring and single-payment holds automatic; activity or account restriction needs a person, except a sanctions match as an immediate protective hold with a review date | fewer wrongful blocks; more manual load; some risk exposure while a person decides | counsel | P2 |
| FAD-06 | FG-06 | Who releases, on what conditions, with what record? | founder today; written reason and evidence; cleared signals stop counting; no automatic release of sanctions holds | faster, auditable recovery | counsel | P2 |
| FAD-07 | FG-07 | Fail-open or fail-closed, per control? | sanctions: closed (keep); restriction state: do not silently allow high-risk outflows, hold the single payment with a deadline; policy and detection: allow, record, alert, retry | balances availability against exposure | no | P2 |
| FAD-08 | FG-21 | May fraud and AML outcomes raise Trust? | **no**: neither opening nor clearing moves Trust | Trust stays about conduct, not compliance events (changes a frozen area, needs scope) | no | IMPL |

### Group 3: customers, staff and accountability
| ID | Findings | Question | Recommended default and reason | Consequence | Counsel / VFD | Before |
|---|---|---|---|---|---|---|
| FAD-09 | FG-10, FG-22 | Customer messages, human review and appeal? | only truthful messages; a review request linked to each restriction; reconcile published times or amend them | honest expectations; workload | counsel (wording, automated decisions) | P2 (principle), IMPL (wording) |
| FAD-10 | FG-11, FG-16 | Who is accountable, who gets alerts, what cover? | you are interim owner **only if you accept it**; one tested alert channel; plan for a compliance officer and deputy before launch; no one is appointed here | items stop sitting unattended | counsel, VFD on the officer requirement | P2 |
| FAD-11 | FG-15 | Roles, review permissions, read audit? | define the compliance role so it can review STRs and flags; audit case and report reads; retire leftover test roles; limit the development super-admin | accountable access (changes permissions, needs scope) | no | IMPL |
| FAD-12 | FG-23 | What may support staff see? | a neutral "refer to compliance" marker, not the flag type | lower tipping-off risk; support has less context | counsel | IMPL |
| FAD-13 | FG-17, FG-18, FG-14 | Authorise questions to counsel and VFD; screening provider direction; reporting responsibility? | **authorise the questions now** (long lead time); choose a provider after the answers | possible plan obligations and cost | both | P2 |

### Group 4: hygiene and related
| ID | Findings | Question | Recommended default | Consequence | Before |
|---|---|---|---|---|---|
| FAD-14 | FG-24 | Trace the 32 restrictions without cases? | yes, read-only, before any clean-up; delete nothing | explains a data state | P2 or IMPL |
| FAD-15 | FG-04, FG-08, FG-09, FG-12, FG-19, FG-20 | May engineering work start with tests of current behaviour, then record protection, run coverage, duplicates and re-screening? | yes, tests first, each with its own scope | defects found before change | IMPL |
| FAD-16 | S7-L1, D-S3-12 | Account closure ignoring open AML cases and STRs; operator revocation? | decide together with FAD-05, 06, 10 (recommendations unchanged from the KYC brief) | evidence and containment | P2 |

**Approved:** FAD-01 only. **Awaiting you:** FAD-02 to FAD-16. Counsel: FAD-02, 04, 05, 06, 09, 10, 12, 13. VFD: FAD-10, 13. Provider: FAD-13.

## P6. Phase 1 closure checklist
| Item | State |
|---|---|
| Six stages investigated; FG-01 to FG-24 classified | done |
| Development database evidence gathered read-only | done |
| Correction to the hold evidence; FG-25 recorded | done |
| Single register, customer standard, service standards, decision schedule | done (this section) |
| FAD-01 recorded in the central register | done |
| Your review and acceptance of the baseline | **outstanding** |
| Counsel questions (scope, reporting, tipping-off, automated decisions, published promises) | outstanding, not sent |
| VFD responsibilities | outstanding, not sent |
| CBN standards read in full | outstanding (selected sections only) |
| Evidence held outside the repository (programme, appointments) | none shown |
| Origin of FG-24 and of the one cleared case | outstanding |
| Production evidence; operational exercise; alert delivery | none exists |

## P7. Closure assessment (proposed)
**Phase 1 is ready for formal closure as a baseline, with the open items carried as named dependencies. It is not closed until you say so.** Closure would not mean the controls work, that anything is production-ready, or that any proposal here is approved.

## P8. Conditions and scope for Phase 2
**Entry conditions:** (1) you accept or amend this baseline and formally close Phase 1; (2) decide FAD-02, FAD-03, FAD-04 (containment), even if the decision is to wait; (3) decide FAD-05, FAD-06, FAD-07 in principle; (4) state who is accountable, or that you are interim owner (FAD-10); (5) authorise, or knowingly defer, the counsel and VFD questions (FAD-13); (6) name the code baseline (the release-line programme RL-1 to RL-11 is approved strategy and not executed); (7) give a written Phase 2 scope.
**Proposed Phase 2 scope (design only):** target architecture for signals, scoring, intervention levels, holds, release, cases and evidence; the customer standard turned into states and acceptance criteria; ownership and alerting design; a test plan for current behaviour; sequencing of remediation. **Excluded from Phase 2 unless separately authorised:** code, schema, migrations, policy or threshold changes, provider integration, hosted writes, production, external contact.

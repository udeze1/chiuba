# CHiUBA: Consolidated VFD Question Register and send-ready request

Prepared 14 December 2026. **DRAFT. NOTHING HAS BEEN SENT.** Sending is a separate founder instruction. VFD already provides ChiUBA's KYC infrastructure and holds customer funds; that relationship is **not** reopened. Questions about KYC below are confirmations of specifications and evidence, not questions about whether VFD provides KYC.

**Standing rule (preserved):** until answered in writing, assume VFD covers nothing beyond what is documented for ChiUBA. A capability is never assumed because we ask about it.

**Numbering.** One scheme, **VR-01 to VR-31**. Originals are kept: **kN** = the 16-question KYC VFD pack (k1–k12 in `CHIUBA_KYC_EXTERNAL_ACTION_PACKS.md`; k13–k16 are "V13–V16" of `CHIUBA_KYC_STAGE6_B1_REGULATORY_RESEARCH.md` §9.4); **Vn** = `CHIUBA_FRAUD_AML_COUNSEL_AND_VFD_QUESTIONS.md` V1–V25 (note: its V13–V16 collide in number with the KYC pack's V13–V16, which is why the KYC ones are cited as k13–k16 here); **VQ-Fnn** = the Phase 2 draft list (`CHIUBA_FRAUD_AML_PHASE_2_REPORT.md` §8, superseded).

**Gates.** **LOCAL** = not needed for local development. **TF** = before TestFlight testers use the build. **LA** = before live provider API testing. **PA** = before production activation or real-money approval. **VFD answers are not a general development blocker.** They can be requested before TestFlight, during testing or before live API integration.

**Evidence classes (never mixed):** MOCK = ChiUBA's own simulated provider; SANDBOX = VFD test environment; TESTFLIGHT = real devices against mock or sandbox; LIVE = real provider calls. Today only MOCK exists. The real provider is deliberately not wired (decision, 2 October 2026).

---
## PART 1. Cover note (send with Part 2)

> ChiUBA is a mobile wallet and rotational group-savings product for a small first release in Enugu, Nigeria. We are not launched and hold no customer money. We use VFD for identity verification and for customer funds. Please answer in writing, say which questions you cannot answer, and tell us which answers we should expect before test access, before live API access and before launch. Where a duty is yours, please say so explicitly; where it is ours, please say what you require. For each item we also ask for the supporting document or sample named.

## PART 2. The questions (text for VFD)

**A. Relationship, customer funds and responsibilities**
- **VR-01.** In what legal capacity does ChiUBA act (agent, outsourced provider, relying or relied-on party, other)? Please share the agreement and compliance schedule. *(V1, VQ-F01)*
- **VR-02.** How are customer funds held for ChiUBA customers (account structure, virtual accounts, safeguarding), who bears loss on a VFD failure, and how is a ChiUBA-side ledger balance reconciled to the bank balance? Is the phone number usable as the virtual account number? *(new; carry-forward in CLAUDE.md §17)*
- **VR-03.** Outage notices, statements for reconciliation, audit access and exit arrangements. *(V15, VQ-F14)*
- **VR-04.** Can you cover specific duties outside our hours? What responsibility remains with us? *(V17)*
- **VR-05.** What does your Baseline Standards implementation plan (due 10 June 2026) assume or require of ChiUBA's systems and records? *(V16 of the 8 December pack, VQ-F03)*

**B. API access, payments and transactions**
- **VR-06.** API access: a stable sandbox; the process, date and prerequisites for production API access; test-data and test-account rules; whether sandbox and production differ in behaviour; credential issuance and rotation. We understand you may test against production. *(k8)*
- **VR-07.** Transaction states: please define pending, successful, failed, reversed and any other state; which transitions are final; and whether a payment shown as failed or reversed can later be reported successful (and how often that happens). *(new; W26 and W29 handling)*
- **VR-08.** Confirmed-outflow evidence: on a success webhook or status query, which field carries the time the money actually left, in what time zone, and is it reliable enough to rely on? Which reference ties it to our request? *(R-CO-2, W29)*
- **VR-09.** Webhooks: the real field names, signature scheme, retry and ordering behaviour, duplicate delivery, replay window, and whether a repeated request with the same reference is idempotent. *(k6; CLAUDE.md carry-forward)*
- **VR-10.** Reversals and refunds: when a transfer fails, how and when is the customer's money returned; can a utility payment be cancelled or refunded, on what states and timing? *(V23)*
- **VR-11.** Reconciliation: statement format, frequency, cut-off times and the reference mapping to our reference; how disputes between our ledger and your statement are resolved. *(V15, new)*
- **VR-12.** Inbound credits to a virtual account: sender details provided, handling of unmatched credits, and whether NIN-only verification is permitted and sufficient for opening a virtual account. *(k7, new)*
- **VR-13.** Limits and opt-out: which limits and opt-out do you enforce on virtual accounts, which must we enforce, and what do you require for new accounts, customer-set limits and inflow monitoring? *(V8, V21, VQ-F08)*
- **VR-14.** Pricing: cost per verification attempt and retry (beyond the ₦230 onboarding package we understand applies per customer), per transaction type, and any minimums. *(k9)*

**C. KYC infrastructure: specification and evidence confirmations**
- **VR-15.** Liveness and image match: one call or two, request format and size limits, response fields, score scales and direction, recommended thresholds with expected false-accept and false-reject rates, a third inconclusive state, retries and billing, timeouts, error codes and outage behaviour. *(k1–k6)*
- **VR-16.** BVN and NIN: fields returned (name, date of birth, photo); under which licence and consent model VFD accesses the BVN and NIN databases for ChiUBA. *(k7, k13)*
- **VR-17.** Which of the 12 March 2026 CBN requirements (liveness for online account opening and reactivation, real-time BVN/NIN validation) does your service satisfy, what evidence do you keep and share, and do you or we profile customers in the NIBSS ICAD? *(k14, k15)*
- **VR-18.** Data handling: what you retain about a presented BVN, NIN or selfie, for how long, where it is processed, sub-processors and their locations, your data-processing agreement, security terms, breach-notification duty and data-localisation position from 1 January 2027. *(k10, k16, V25)*

**D. AML, sanctions and restrictions**
- **VR-19.** Who identifies and verifies customers and performs enhanced due diligence and source-of-funds checks? *(V2, VQ-F02)*
- **VR-20.** Sanctions, PEP and adverse media: who screens, at which points, against which lists, with what update times, how matches are scored and recorded, whether internal ChiUBA recipients are included, and will you tell us of every match? Sample result and reference format. *(V3, V22, k11)*
- **VR-21.** Freeze and restriction: can you place and lift a post-no-debit or freeze on a virtual account, on whose instruction, how fast, and who may lift it, including in an emergency on our instruction? Credits to frozen funds? *(V4, V19, V24, VQ-F09)*
- **VR-22.** How are designation circulars (for example 24 June 2026) and look-backs handled for ChiUBA customers, including freezes and returns? *(V5, VQ-F05)*
- **VR-23.** Monitoring: which ChiUBA data do you need (including internal transfers and group movements), how fast, and who investigates? *(V6, VQ-F06)*
- **VR-24.** Who files STRs and threshold reports about our customers, by what channel, with what acknowledgement; and who is your contact with CBN, NFIU and the Sanctions Committee? *(V7, VQ-F07, VQ-F10)*
- **VR-25.** Will your compliance team confirm false-match releases for our customers (scope and turnaround)? Can you provide a face match or identity re-check for account recovery (specification and cost)? *(V18, V20)*
- **VR-26.** BVN temporary watch-list: who maintains it, and whom do we contact? *(V9, VQ-F15)*
- **VR-27.** Restrictions you place on accounts: how and when are we told? *(V11)*

**E. Fraud, complaints, incidents and records**
- **VR-28.** Fraud reports, recalls and counterparty notice (including the 30-minute counterparty notice), contacts, times, escalation and out-of-hours route. *(V10, VQ-F12, VQ-F13)*
- **VR-29.** Complaints and disputes: procedure, times and escalation. *(V12)*
- **VR-30.** Security and data incidents: contacts and times; and how to report a failed or disputed verification to you. *(V13 of the 8 December pack, k12)*
- **VR-31.** Records: what you keep, what we must keep, and where payment data must reside from 1 January 2027 or launch; remote-support arrangements. *(V14, VQ-F11)*

---
## PART 3. INTERNAL ANNEX (remove before sending)

| ID | Why it matters | Feature / workstream affected | Gate | What ChiUBA can safely build without the answer | Stays unverified or inactive until confirmed |
|---|---|---|---|---|---|
| VR-01 | Defines who owns each duty | FG-16, FG-17 (WS6) | PA | All local work | Any claim about who is responsible |
| VR-02 | Customer money safety, reconciliation | WS3, WS4; reconciliation job | LA / PA | Ledger, reconciliation logic against mock | Real bank reconciliation; account-number parity |
| VR-03 | Operations continuity | WS4, WS6 | PA | Outage handling against mock | Real outage and statement flow |
| VR-04 | Cover while the founder is solo | FG-11, FG-16 | PA | Alert plumbing | Cover claim |
| VR-05 | May require system changes | FG-17 | PA | Existing controls | Baseline-standard compliance |
| VR-06 | Nothing live can begin without it | Live API integration, TestFlight | LA | MOCK provider; provider abstraction; sandbox adapter shape | Every live claim |
| VR-07 | Whether our status handling is right | FG-30, FG-41, WS3 (success-after-reversal, caps) | LA | Handling already built (reversed-to-success protection, evidence flag, caps) | Real frequency; completeness of our states |
| VR-08 | Which date a confirmed outflow counts for the daily and new-device caps | FG-30, FG-41 | LA | Receipt time recorded today (no provider timestamp extracted) | Provider-timestamp preference (R-CO-2) |
| VR-09 | Correct webhook parsing and replay safety | WS3, FG-07 | LA | Existing verified-signature handling, idempotency | Real field names and replay behaviour |
| VR-10 | Refund and cancellation correctness | FG-25, FG-42 | LA | Held-utility cancellation logic against mock | Real refund timing |
| VR-11 | Reconciliation correctness | WS3, WS4 | LA / PA | Reconciliation checks over our own data | Statement matching |
| VR-12 | Unmatched credits, virtual-account opening | WS3; suspense flow | LA | Suspense staging and resolution built | Real unmatched-credit behaviour; NIN-only rule |
| VR-13 | Whether VFD covers limits or we must | FG-26, FG-27 | PA | New-device cap built; no first-24-hour limit | Any limits claim; coverage statement |
| VR-14 | Unit economics | Fee and pricing | PA | Fee engine | Final pricing |
| VR-15 | Thresholds and retries | KYC stage 3 | TF (real liveness on devices) | Current mock-mode liveness and score handling | Real thresholds, marginal state |
| VR-16 | Legal access to BVN/NIN | KYC | PA | Hashes only; no numbers stored | Licence/consent claim |
| VR-17 | Satisfaction of circular duties | KYC, FG-17, CQ-03 | PA | Existing KYC evidence | Compliance claim |
| VR-18 | Data protection, localisation | WS4, CQ-40 | LA / PA | Local work | Region and sub-processor decisions |
| VR-19 | Who does EDD | FG-16 | PA | None | EDD ownership |
| VR-20 | Whether screening is live and complete | FG-12, FG-18, FG-28 | LA / PA | Fail-closed screening, duplicate-case prevention, re-screening rotation (mock provider; reports failure by design) | Live screening of any customer |
| VR-21 | Freeze capability at the bank | FG-28; ordinary and emergency freeze | PA | In-app freeze of the ledger account (route, evidence row) | Bank-side freeze; no claim until shown |
| VR-22 | Look-back duties | FG-28 | PA | None | Procedure |
| VR-23 | Monitoring split | FG-27 | PA | Behaviour rules on outgoing activity | Inflow monitoring |
| VR-24 | Reporting route and recipient | FG-14, FG-30 | PA | STR draft capture and review | Filing route |
| VR-25 | False-match release; recovery face match | FG-06, FG-28, FG-37 | PA | No release function exists | Any release; any recovery face match |
| VR-26 | BVN watch-list | FG-29 | PA | None | Support |
| VR-27 | Awareness of bank-side restrictions | WS3 | PA | Account status handling | Notification interface |
| VR-28 | Fraud report intake | FG-32 | PA | Support channel | Dedicated intake; 30-minute notice |
| VR-29 | Complaint timelines | FG-22 | PA | Support and complaint path | Published times alignment |
| VR-30 | Incident contacts | FG-32 | PA | Alert plumbing | Incident procedure |
| VR-31 | Records and location | WS4, CQ-30, CQ-40 | PA | Local work | Retention and location claims |

**What is needed when.** Before TestFlight: VR-15 (real liveness on devices, if tested against VFD), and VR-06 only if testers must reach a sandbox; otherwise TestFlight runs against MOCK. Before live API testing: VR-06 to VR-12, VR-18. Before any production activation: all remaining.

## PART 4. Send log
| Recipient | Sent on | Channel | Reply recorded |
|---|---|---|---|
| VFD (contact to be named by the founder) | NOT SENT | | |

All questions are **OPEN**. Sending is a founder action. Live API access is requested separately by the founder when the application is ready; this register records no request for it.

---
## PART 5. W51 CONSOLIDATED BRIEFING BY GROUP (internal; NOT SENT; VFD NOT CONTACTED; Parts 2 and 3 unchanged)

Rule preserved: until VFD answers in writing, assume it covers nothing beyond what is documented. "Gate" as in Part 3 (TF, LA, PA). VFD answers do not block local development.

**1. KYC and identity verification**
| Ref | CHiUBA needs from VFD | VFD owns / confirms | CHiUBA keeps | Dependency (gate) | Closing evidence |
|---|---|---|---|---|---|
| VR-15 | Liveness/image-match spec: call shape, scores, thresholds, error and outage behaviour | the service and its numbers | the decision on thresholds; fail-closed handling | real liveness on devices (TF) | written spec; a sandbox run matching it |
| VR-16 | Fields returned; licence and consent model for BVN/NIN access | its access to the databases | the consent record; hashes only | PA | written statement |
| VR-17 | Which 12 March 2026 CBN requirements the service meets; ICAD profiling | its compliance evidence | anything it does not cover | PA | evidence documents |
| VR-19 | Who does identification, EDD and source-of-funds | whoever it names | the rest | PA | written allocation |
| VR-25 (second half) | Face match or identity re-check for recovery: spec and cost | the service | the recovery decision (PRA-01) | PA | spec and price |

**2. Sanctions and screening**
| VR-20 | Who screens, when, against which lists, update times, match scoring, sample result | screening if it does it | duplicate-case, fail-closed, rotation logic | LA/PA (provider choice) | sample result and reference format |
| VR-22 | Designation circulars and look-backs, freezes and returns | what it does | ChiUBA's own duties (counsel CQ-09/10) | PA | written procedure |
| VR-25 (first half) | Will VFD compliance confirm false-match releases; scope, turnaround | releases, if it agrees | the two-person rule (no release function exists) | PA | written agreement |
| VR-26 | BVN watch-list: owner and contact | the list | none | PA | named contact |

**3. Fraud monitoring and escalation**
| VR-23 | What ChiUBA data VFD needs, how fast, who investigates | its monitoring | outgoing-behaviour rules, inflow monitoring gap (FG-27) | PA | written split |
| VR-28 | Fraud reports, recalls, 30-minute counterparty notice, out-of-hours route | intake on its side | ChiUBA intake and support | PA | named route and times |
| VR-29 | Complaints and disputes procedure and times | its procedure | published times (counsel CQ-15) | PA | written procedure |

**4. Transaction restrictions and freezes**
| VR-21 | Can VFD place and lift a bank-side freeze or no-debit, on whose instruction, how fast, including an emergency freeze | the bank-side freeze | the in-app freeze (route exists; not installed or demonstrated) | PA | a demonstrated bank-side freeze on a test account |
| VR-27 | How and when VFD tells ChiUBA of restrictions it places | the notice | account-status handling | PA | notice interface specified |
| VR-13 | Which limits and opt-out VFD enforces vs ChiUBA | its limits | the rest (FG-26/27) | PA | written coverage statement |

**5. STR responsibilities and regulatory reporting**
| VR-24 | Who files STRs and threshold reports about ChiUBA customers, channel, acknowledgement, contacts at CBN, NFIU, Sanctions Committee | filing if it files | drafting, review, human filing declaration (CHiUBA transmits nothing today) | PA | written filing allocation and contact |

**6. Data, audit records and evidence**
| VR-18 | What VFD retains about a BVN/NIN/selfie, where, sub-processors, DPA, breach duty, localisation | its processing | ChiUBA's own copies | LA/PA | DPA and written position |
| VR-31 | What each side keeps; where payment data must reside; remote-support arrangements | its records | its records (counsel CQ-30/40) | PA | written split |
| VR-08 | Which webhook/status field carries the time money actually LEFT, time zone, reliability, reference tie | the field | counting by date left (confirmed-outflow evidence rules) | LA | a sandbox sample and a field definition |

**7. Provider responsibilities, availability and failure handling**
| VR-01 | Legal capacity (agent, outsourced, relying party); the agreement | the answer | duties outside it | PA | the agreement and schedule |
| VR-02 | How customer funds are held, who bears VFD failure, reconciliation to the bank, phone number as account number | structure and safeguarding | ChiUBA ledger and reconciliation | LA/PA | written structure; reconciliation sample |
| VR-03 | Outage notices, statements, audit access, exit | notices and statements | outage handling | PA | written terms |
| VR-04 | Cover outside ChiUBA's hours; what stays with ChiUBA | any cover | alert plumbing; founder solo | PA | written scope |
| VR-05 | What the Baseline Standards plan requires of ChiUBA | the plan | any resulting system changes | PA | the plan |
| VR-06 | Stable sandbox, production-access process and date, credentials, test-data rules | access | the mock provider until then | LA (and TF if testers need a sandbox) | sandbox credentials issued |
| VR-07 | Transaction state definitions; can failed/reversed later become successful | the definitions | success-after-reversal protection already built | LA | written state table |
| VR-09 | Webhook field names, signature, retries, ordering, replay, idempotency | the behaviour | verified-signature handling, idempotency (built) | LA | sandbox sample |
| VR-10 | Reversals and refunds: when and how money returns; utility cancellation | timing | held-utility cancellation logic | LA | written timings |
| VR-11 | Statement format, frequency, cut-off, reference mapping, dispute resolution | the statement | reconciliation over its own data | LA/PA | a real statement matched |
| VR-12 | Inbound credits: sender details, unmatched handling, NIN-only account opening | the behaviour | suspense staging (built) | LA | written rules |
| VR-14 | Pricing per verification attempt, transaction type, minimums | price | unit economics | PA | price sheet |
| VR-30 | Security and data incident contacts and times; reporting a failed or disputed verification | its contacts | ChiUBA incident procedure (D-W45-4) | PA | named contacts |

**Priority for the founder:** first VR-01, 02, 20, 21, 24 (they decide ownership of customer money, screening, freezes and filing), then VR-06 to VR-09 (before any live API test), then the rest. Coverage: every VR-01 to VR-31 appears above (VR-25 split across groups 1 and 2).

# CHiUBA: Consolidated Counsel Question Register and send-ready draft

Prepared 14 December 2026. **DRAFT. NOTHING HAS BEEN SENT.** Sending is a separate founder instruction. This register replaces three overlapping numbering schemes with one: **CQ-01 to CQ-40**. No counsel answer has been received, so every question is **OPEN** and every dependent control stays inactive or interim. Nothing here is a legal conclusion and no proposed policy is presented as legally approved.

Original references are kept so nothing is lost:
- **KYC Qn** = the 29-question KYC counsel brief (`CHIUBA_KYC_STAGE3_COUNSEL_BRIEF.md` Q1–Q17, its addenda for Q18–Q24, and `CHIUBA_KYC_STAGE6_B1_REGULATORY_RESEARCH.md` §7 and §9.4 for Q18–Q29).
- **FQn** = the numbered counsel questions 1–28 of `CHIUBA_FRAUD_AML_COUNSEL_AND_VFD_QUESTIONS.md` (3 to 8 December 2026).
- **CQ-Fnn** = the older Phase 2 draft questions in `CHIUBA_FRAUD_AML_PHASE_2_REPORT.md` §7 (superseded by FQn but cited for traceability).
- **FG-nn**, **FAD-nn**, **WS** = the Phase 3 findings, decisions and workstreams.

**Corrected product assumptions (apply when sending).** (1) The **Emergency Fund and any reserve are not part of V1.** The wording of FQ2 ("emergency fund and debt recovery"), FQ9 ("Emergency Fund repayments") and FQ12 has been corrected below. NOTE FOR THE FOUNDER (not for counsel): the code still contains the Emergency Fund (a 3% skim on contributions and a debt mechanism, in the frozen baseline). If V1 excludes it, that is a product-scope decision to take separately; nothing was changed. (2) VFD already provides Chiuba's KYC infrastructure; no question treats that relationship as unknown. (3) Existing-group migration is admin-led (founder decision, 11 December 2026); no customer migration screen is part of V1.

**Release gates used below.** **TF** = needed before a TestFlight build is distributed to testers. **LA** = needed before live provider API testing. **PA** = needed before any production activation or real-money approval. **LOCAL** = does not block local development. Counsel answers block **no local development**; they gate the stated activation only.

---
## PART 1. Cover note (send with Part 2)

> We are preparing ChiUBA, a mobile wallet and rotational group-savings app for a small first release in Enugu, Nigeria. We have not launched and hold no customer money. Customer funds are held at a microfinance bank (VFD); we keep our own per-customer ledger; there is no emergency fund or reserve product in the first release. We are a sole-founder company at present. Please answer each question in writing, say which you cannot answer or which needs a regulator, and identify what we must do before launch and what can wait. Questions are grouped by topic; our references are in brackets for your convenience.

## PART 2. The questions (text for counsel)

**A. Regulatory status and licensing**
- **CQ-01.** On our actual model (company keeps a per-customer ledger; funds held at a microfinance bank), is ChiUBA a "financial institution" under MLPPA s.30, the TPPA or the CBN CDD and AML Regulations, or "under the regulatory purview of the CBN", or may it rely on VFD under CDD reg 20? Is NFIU registration, a compliance officer under MLPPA s.10, or any licence required, and who owns the five-year duties?
- **CQ-02.** Does operating rotational group savings (collecting contributions and paying members in turn, with member default handled by the organiser rules) require its own authorisation or registration, and under which law?
- **CQ-03.** Do the 12 March 2026 CBN circulars (instant payments, BVN, tiered KYC) bind ChiUBA directly, or only its partner bank, and which obligations pass to ChiUBA by contract?
- **CQ-04.** Which duties may VFD or another provider perform on our behalf, what contract terms are required, what stays with us, and what data may leave Nigeria?
- **CQ-05.** May a sole founder act as accountable owner of compliance, reporting and review for an interim period? Which independence or two-person requirements cannot be waived, and may duties be outsourced?

**B. Suspicion reporting and thresholds**
- **CQ-06.** Who files suspicious-transaction and terrorism-financing reports for ChiUBA, and when does the 24-hour period start (MLPPA s.7 versus the NFIU December 2024 guideline)? Does s.11 threshold reporting apply to us?
- **CQ-07.** Which transaction and customer-type reporting thresholds apply to us, and to which of our movements, including inbound credits and internal transfers?
- **CQ-08.** What must we keep as evidence of filing and acknowledgement, and may a report record ever be closed in our records after submission?
- **CQ-08b.** *(added on the founder's instruction, 12 December 2026; a sub-question of CQ-08, numbered so no other reference moves)* Can one AML case legitimately produce multiple STRs, including supplemental or follow-up reports? What reporting patterns must our data model and filing workflow support? Why we ask: the answer decides whether a strict one-STR-per-case database rule is appropriate or would wrongly forbid a legitimate follow-up report.

**C. Sanctions**
- **CQ-09.** Under the Targeted Financial Sanctions Regulations (regs 12–19 and 23), what must a non-bank company do itself when the bank holds the funds (freeze, report to the Sanctions Committee, file an STR)? Does CBN guidance or the 24 June 2026 circular bind us? May a recently cached list be used during an outage?
- **CQ-10.** Which sanctions lists must we screen against (including the Nigeria Sanctions List and UN lists), where is each officially published, how quickly must a new designation be applied, and what must we report and to whom?
- **CQ-11.** To release a false sanctions match: what evidence, which authority and which reports are required? May one accountable officer do it, or must a second person or an outside written confirmation be obtained, and from whom?
- **CQ-12.** What may a held, restricted or frozen customer be told (including the word "held" and a review time) without tipping off (MLPPA s.19, TFS reg 19(3)) while meeting NDPA s.37(3)? Is our interim wording acceptable: "We've paused some actions on your account while we complete a check. If you need help, please contact Chiuba support."?
- **CQ-13.** Are sanctions holds and liveness failures decisions made "solely" by automated means under NDPA s.37, and is our appeal path (support, with a person reviewing) sufficient?

**D. Restrictions and customer rights**
- **CQ-14.** What is the legal basis, maximum duration, notice and review required to hold or restrict wallet funds in non-sanctions cases? Is it acceptable to cancel an unsent held payment at a deadline?
- **CQ-15.** Which complaint time limits bind us (Consumer Protection Regulations Annexure D, FCCPA, our Terms)? Our published documents (Privacy Policy §7 and §12, Terms §7 and §12) promise human review, contest and complaint handling. We are not building a restriction-linked review route in this phase. What wording is truthful and compliant, and is such a route legally required?
- **CQ-16.** What is our liability for a group member's default or an organiser's fraud, and for account takeover?
- **CQ-17.** What are the process and time limits for customer access, correction and erasure requests, and who may approve them (the erasure function currently requires two people)?
- **CQ-18.** May the missed group contributions of a member who is locked out be excused while recovery is open?

**E. Account recovery (forgotten PIN, lost phone)**
- **CQ-19.** May a PIN be reset automatically after confirmation through a second channel and a waiting period? What is our liability if that is abused?
- **CQ-20.** For a customer who has lost both the phone and the recovery channel: what lawful way is there to give them access to their money, and what proof is needed?
- **CQ-21.** A contact is "independent" only if the customer can reach it without the primary phone. Is a previously confirmed email (verified at least seven days before the request, openable without the primary phone) plus in-person identification plus a one-use code read out at that identity check a sufficient independent confirmation? What appeal route is required where one officer decides? (The seven-day period is our proposal only.)
- **CQ-22.** For a lost phone we cannot compare the requesting phone with the signed-in one. We would refuse the case if the account's PIN has been used since the request, require the same phone to finish, in-person identity, the emailed code and two approvers. Is this adequate?
- **CQ-23.** Before completing a lost-phone recovery: (a) how long must we wait after warnings are confirmed delivered (72 hours is not our policy; please advise), and (b) may we hold outgoing money, on in-person identity evidence, when someone who still has the PIN keeps cancelling the request?
- **CQ-24.** We propose a ₦20,000 outward limit for a period after a PIN reset. Is there a regulatory basis or restriction, and how long may it last?

**F. Limits and instant payments**
- **CQ-25.** Under PSP/DIR/PUB/CIR/001/001 item 5, is the ₦20,000 limit cumulative or per transaction; does it cover internal transfers and group contributions; does it apply on first activation of an existing account; and who is bound for our app? We currently exclude group contributions from our new-device cap by a recorded policy: is that acceptable?
- **CQ-26.** Are customer-set limits, an instant-payment opt-out and first-day limits mandatory for us, and in what form? What is "effective" monitoring of inbound credits?
- **CQ-27.** Does the CBN instant-payments requirement for liveness checks prescribe a standard, and does it require matching to the BVN/NIN photograph?
- **CQ-28.** Is the customer consent required by the 2021 BVN framework s.1.7 satisfied by our consent record, and what wording is required?
- **CQ-29.** Which party must profile customers in the NIBSS ICAD within 24 hours: ChiUBA or VFD?

**G. Data protection, identity records and retention**
- **CQ-30.** Retention: the minimum period, and its start date, for KYC evidence, verification results, decision records, ledger and transaction records, AML cases, STRs, sanctions results, fraud flags and risk signals, audit and administrator logs, support attachments, and rejected or abandoned onboarding evidence. How do the five-year AML periods interact with account deletion and NDPA erasure?
- **CQ-31.** Identity claims (the keyed fingerprint plus owner link): may we keep it after closure to prevent re-registration, for how long, and does erasure override it? Our two deletion paths treat it differently: which is lawful, and must they be made consistent? How long may an identity-conflict review record be kept?
- **CQ-32.** Is the liveness selfie and the permanent record of each attempt (result, scores, thresholds; no image stored) biometric data? Which NDPA s.30 ground supports it, what consent text is required, must failed attempts be kept or deleted, and does processing in memory without storage count?
- **CQ-33.** Does a secret-keyed fingerprint of a BVN/NIN remain personal data? Is "We do not store your BVN or NIN. We keep a one-way, secret-keyed fingerprint of it, used only to check that one identity is not registered twice…" accurate and sufficient?
- **CQ-34.** How long may erased data remain in backups? Is "re-apply erasures after a restore" an acceptable control?
- **CQ-35.** Is ChiUBA a data controller of major importance? What does it owe (registration, audit returns, DPIA filing under GAID Art 28(3))? Is a DPO required, may the founder hold it, with what qualification and registration, and what contact must be published? Our Privacy Policy names the founder as DPO while our records show no role appointed; what must the published statement say?
- **CQ-36.** What do the CBN, the data-protection regulator and the partner bank require in addition, including breach-notification timelines? Are there cyber-incident reporting duties for us under the Cybercrimes Act as amended, and in what time?
- **CQ-37.** Authorised staff may correct a verified legal name or date of birth after a documented reason, keeping an append-only history: is that lawful, for how long, what must the customer be told? And money received before a customer completes identity verification (credited but not spendable): how long may it be held, what must the customer be told, and may it be returned to the sender?
- **CQ-38.** What record of staff access to identity documents and records must be kept, and for how long?
- **CQ-39.** What is the effective date of the GAID and the current status of the NDPR?

**H. Hosting and cross-border**
- **CQ-40.** Does the 1 January 2027 data-localisation rule (PSS/DIR/PUB/CIR/001/004 para 2) apply to us, to our database and backups (development is hosted in the EU; production region not yet chosen), to identity, biometric and KYC provider-evidence data, and to backups held on the founder's laptop or an off-site copy? What counts as compliance?

---
## PART 3. INTERNAL ANNEX (remove before sending): references, impact, gates, interim position

| ID | Original references | Findings / workstream | Gate | What ChiUBA can safely build or keep without the answer | Inactive or unverified until answered |
|---|---|---|---|---|---|
| CQ-01 | CQ-F01, FQ1, KYC Q18 | FG-16, FG-17 (WS6) | PA | All local engineering | Any claim of regulatory status; registration; officer appointment |
| CQ-02 | CQ-F02, FQ2 | Scope (WS6) | PA | Group savings code as is | Launch of group savings to real money |
| CQ-03 | KYC Q22, Q25 | FG-17, FG-26 | LA | Existing controls | Which circular duties are built |
| CQ-04 | FQ21 | FG-16, FG-18 | LA | Provider abstraction | Any outsourcing claim |
| CQ-05 | CQ-F06, FQ7 | FG-16, FAD-10, role architecture | PA | `responsibilityRoles` abstraction; founder as interim owner only | Any independent control stays inactive until a separate person exists |
| CQ-06 | CQ-F03, FQ5 | FG-14, FG-30 (WS5, WS6) | PA | STR draft capture, review clock design | Filing route and clocks |
| CQ-07 | FQ19 | FG-30 | PA | Outward limits at or below ₦5,000,000 | Threshold reporting |
| CQ-08 | New (from FG-14 gate) | FG-14, FG-04 | PA | `submitted` stays final (no `closed`) | A `closed` transition |
| CQ-08b | Founder instruction, 12 Dec 2026 (sub-question of CQ-08) | FG-04, STR idempotency (WS3) | PA | Lookup-based one-draft-per-case check (a draft of any status counts) | The STR idempotency index: NOT approved, NOT prepared, until counsel answers |
| CQ-09 | CQ-F04, FQ3 | FG-28 (WS5) | PA | Hold and restrict paths; fail-closed screening | Freeze, report and look-back procedure |
| CQ-10 | FQ23 | FG-18 | LA | Registry and contract mapping | Live list sources and timings |
| CQ-11 | FQ15, FQ18 | FG-06, FG-28 | PA | No release path for sanctions holds (refused) | A release function |
| CQ-12 | CQ-F05, FQ4, KYC Q4 | FG-10 | TF (wording) / PA | Interim support-only wording (SR-18, SR-19, recovery acknowledgement) | Final wording |
| CQ-13 | KYC Q21 | FG-22 | PA | Support path | Contest wording |
| CQ-14 | CQ-F07, FQ6 | FG-25, FG-42 | PA | Hold paths as built | Duration and notice rules |
| CQ-15 | CQ-F09, FQ12 | FG-22, WS6 | TF (published text) / PA | Support and complaint path | Review route NOT built (founder decision); promises to be reconciled |
| CQ-16 | FQ12 | Terms (WS6) | PA | Group rules as built | Liability wording |
| CQ-17 | KYC Q11 | Privacy rights | PA | Existing two-person erasure framework (unused) | Time limits and approvers |
| CQ-18 | FQ17 | FG-37, groups | PA | None (no policy) | Any excusing of contributions |
| CQ-19 | FQ13 | FG-37, FG-38 (WS2) | PA | Recovery code stays OFF | Automatic reset: not built |
| CQ-20 | FQ14 | FG-37 | PA | None (no policy) | Any route for customers who lost both |
| CQ-21 | FQ22, FQ24, FQ25, D4, D9 | FG-38 (WS2) | PA | Recovery review-only safeguard remains ON | Verified-email channel; seven-day period not approved |
| CQ-22 | FQ26 | FG-37 | PA | Existing evidence capture | Recovery completion |
| CQ-23 | FQ27, FQ28 | FG-38, FG-37 | PA | Nothing | Waiting period (72 h is not policy); money hold NOT approved |
| CQ-24 | D2 | FG-37 | PA | Nothing | Post-reset limit (a policy direction only) |
| CQ-25 | CQ-F08, FQ9, FQ20, P3-D6 | FG-26 | LA / PA | New-device cap built and tested | First-24-hour limits for new accounts |
| CQ-26 | FQ20 | FG-26, FG-27 | PA | None | Opt-out, own limits, inflow monitoring |
| CQ-27 | KYC Q26 | KYC stage 3 | LA | Liveness code as built | Liveness standard claim |
| CQ-28 | KYC Q27 | KYC consent | TF (consent wording) | Current consent record | Final consent text |
| CQ-29 | KYC Q29 | KYC | LA | None | Who profiles in ICAD |
| CQ-30 | KYC Q1, Q3, Q4, Q5, Q6, Q23; CQ-F11, FQ10 | FG-04, retention | PA | Retention rows remain provisional (5-year placeholder) | Any deletion or retention claim |
| CQ-31 | KYC Q2, Q12 | Identity records | PA | Claims kept as is | Deletion-path alignment |
| CQ-32 | KYC Q7, Q17, Q19 | KYC liveness | TF (consent) / PA | Evidence recorded without images | Lawful-ground claim |
| CQ-33 | KYC Q9 | Privacy wording | TF (published text) | Keyed fingerprint planned | Published statement |
| CQ-34 | KYC Q8 | Backups | PA | Backup plan (founder-controlled M1) | Erasure-after-restore rule |
| CQ-35 | KYC Q20, FQ11, FQ16 | FG-31 (WS6) | TF (privacy text) / PA | Nothing | DPO statement (founder statement of fact still needed) |
| CQ-36 | KYC Q10, CQ-F12, FQ11, FQ12 | FG-32 | PA | Alert plumbing | Incident procedure |
| CQ-37 | KYC Q15, Q16 | KYC stages 4–5 | PA | Corrections history append-only | Customer notice wording |
| CQ-38 | KYC Q14 | Audit | PA | Reads recorded with a reason | Retention of access logs |
| CQ-39 | KYC Q24 | Privacy | LOCAL | None | Law-version references |
| CQ-40 | CQ-F10, FQ8, KYC Q13, Q28 | Hosting (WS4) | LA / PA | Local work; no region chosen | Production region and backup location |

**Coverage check.** KYC Q1–Q29: Q1→CQ-30, Q2→31, Q3→30, Q4→30/12, Q5→30, Q6→30, Q7→32, Q8→34, Q9→33, Q10→36, Q11→17, Q12→31, Q13→40, Q14→38, Q15→37, Q16→37, Q17→32, Q18→01, Q19→32, Q20→35, Q21→13, Q22→03, Q23→30, Q24→39, Q25→03, Q26→27, Q27→28, Q28→40, Q29→29. FQ1–28: 1→01, 2→02, 3→09, 4→12, 5→06, 6→14, 7→05, 8→40, 9→25, 10→30, 11→35/36, 12→15/16/36, 13→19, 14→20, 15→11, 16→35, 17→18, 18→11, 19→07, 20→26, 21→04, 22→21, 23→10, 24→21, 25→21, 26→22, 27→23, 28→23. Phase 2 CQ-F01 to F12 map to CQ-01, 02, 06, 09, 12, 05/14, 25, 15, 40, 30, 36 (F08 and F09 covered by CQ-25 and CQ-15). Every original question is represented; none dropped.

## PART 4. Founder decisions that already stand (not for counsel; do not present as legal advice)
Recovery policy of 3 December 2026 (no approval without identity verification and an independent contact-channel confirmation; never on a phone number, SMS or SIM alone); directions D2 (₦20,000 post-reset limit) and D9 (email-change controls) approved as directions only, **seven-day period not approved**; 72 hours **not policy**; money hold after repeated PIN cancellation **not approved**; in-person verification supports identity only and does not replace the independent channel; new-device cap does not restrict group contributions (8 November 2026 policy); migration is admin-led; the founder is the current accountable owner and the only holder (see the decision register); no named reviewer, deputy or second approver exists.

## PART 5. Send log
| Recipient | Sent on | Channel | Reply recorded |
|---|---|---|---|
| Counsel (to be named by the founder) | NOT SENT | | |

Sources: the documents named at the top. Statuses: all questions **OPEN**; sending is a founder action.

---
## PART 6. W51 CONSOLIDATED BRIEFING BY PRACTICAL CATEGORY (internal; NOT SENT; original references preserved; Parts 2 and 3 are unchanged and remain the send-ready text)

Type: **L** = legal interpretation, **O** = operational policy the founder decides once counsel advises, **T** = technical dependency (code or data design waits on the answer). "Interim" = a temporary safe control that exists or is possible while waiting. **P1** = decide first: it blocks real money, customer safety or the regulatory position. **P2** = needed before launch. **P3** = wording or housekeeping.

**1. AML/CFT/CPF responsibilities.** *Why:* decides whether ChiUBA or VFD owns the legal duties and who must be appointed.
| Ref | Needed because / decision or build it affects | Type | Pri | Interim safe control |
|---|---|---|---|---|
| CQ-01 | Is ChiUBA itself a regulated "financial institution"? Decides registration, compliance officer, five-year duties | L | P1 | none to claim status; all local engineering continues |
| CQ-02 | Does rotational group savings need its own authorisation? Decides whether group savings may handle real money | L | P1 | none: do not launch group savings to real money |
| CQ-03 | Which CBN circulars bind ChiUBA directly vs the bank | L | P2 | existing controls (new-device cap, liveness code) |
| CQ-04 | What VFD may do for ChiUBA, contract terms, data leaving Nigeria | L/T | P2 | provider abstraction; assume VFD covers nothing undocumented |
| CQ-05 | May the sole founder be accountable owner for an interim period; which independence rules cannot be waived (FG-15, D-W45-1) | L/O | P1 | founder as interim owner only; independent controls stay inactive |

**2. Suspicious-transaction identification and escalation.** *Why:* decides what the detectors must flag and what a restriction may lawfully do.
| CQ-07 | Which reporting thresholds apply and to which movements | L/T | P2 | outward limits at or below N5,000,000 |
| CQ-14 | Legal basis, duration and notice for non-sanctions holds; cancelling an unsent held payment | L/O | P1 | existing holds as built; no new durations |
| CQ-25 | Is the N20,000 first-day limit cumulative, per transaction, and who is bound | L/T | P2 | new-device cap built; group contributions excluded by recorded policy |
| CQ-26 | Customer-set limits, instant-payment opt-out, what "effective" inbound monitoring means | L/T | P2 | none |

**3. STR preparation, filing authority and deadlines.** *Why:* the largest regulatory exposure; nothing is filed by CHiUBA today.
| CQ-06 | Who files STR/terrorism-financing reports, when the 24-hour clock starts, whether threshold reports apply (D-W45-3, D-W45-1) | L | P1 | drafts and human review exist; no clock, no deadline invented |
| CQ-08 | Evidence of filing and acknowledgement; whether a record may be closed after submission. **08b: ADDED to Part 2 on the founder's instruction (12 December 2026):** may one AML case lead to MORE THAN ONE STR over time? (decides the STR idempotency index) | L/T | P1 | `submitted` stays final; STR idempotency stays lookup-based |

**4. Two-person review and approval.** *Why:* decides which independent roles must exist before those controls may run.
| CQ-05 | (see 1) interim sole-owner and unwaivable two-person rules | L/O | P1 | as above |
| CQ-11 | Evidence and authority to release a false sanctions match; one officer or two; outside confirmation | L/O | P1 | no release path exists (refused by design) |
| CQ-17 | Time limits and approvers for access, correction, erasure (erasure currently needs two people) | L/O | P2 | two-person erasure framework unused |

**5. Record retention and evidence preservation.** *Why:* decides what may be kept, for how long and what erasure may remove.
| CQ-30 | Minimum retention and start date per record type; AML five-year vs erasure (also decides FG-04/evidence-migration retention) | L | P1 | 5-year placeholder, provisional; delete nothing |
| CQ-31 | Keep identity claims after closure; two deletion paths treat them differently | L/T | P2 | claims kept as is |
| CQ-34 | How long erased data may stay in backups; "re-apply erasures after restore" | L/O | P2 | backup plan only (M1 deferred) |
| CQ-37 | Staff correction of verified name/date of birth; money held before identity completion | L/O | P2 | corrections history append-only |
| CQ-38 | Record and retention of staff access to identity documents | L/T | P2 | reads recorded with a reason |

**6. Customer notification, confidentiality and rights.** *Why:* the published promises must be true and not tip off.
| CQ-12 | What a held customer may be told without tipping off (SR-18/19 wording) | L | P1 | interim support-only wording in use |
| CQ-13 | Are sanctions holds "solely automated" decisions under NDPA s.37; is support review enough | L | P2 | support path |
| CQ-15 | Complaint time limits; published promises of human review vs an unbuilt review route (FG-22 not built by decision) | L/O | P1 | support path; published text to be reconciled |
| CQ-16 | Liability for member default, organiser fraud, account takeover | L | P2 | group rules as built |
| CQ-18 | May a locked-out member's missed contributions be excused | O/L | P3 | none (no policy) |

**7. Sanctions screening, freezing and release.** *Why:* governs what ChiUBA itself must do when the bank holds the funds.
| CQ-09 | What a non-bank company must do on a match (freeze, report, STR); cached list in an outage | L | P1 | hold/restrict paths, fail-closed screening |
| CQ-10 | Which lists, where published, how fast to apply, what to report | L/T | P2 | registry and contract mapping |
| CQ-11 | (see 4) | | | |

**8. DPO, data protection, consent, hosting.** *Why:* the Privacy Policy names the founder as DPO while no role is appointed.
| CQ-35 | Controller of major importance; DPO required, may the founder hold it, what to publish (founder statement of fact still needed) | L | P1 | nothing published beyond truth |
| CQ-32 | Is the liveness selfie/attempt record biometric data; lawful ground; consent text | L | P2 | evidence recorded without images |
| CQ-33 | Is the keyed BVN/NIN fingerprint personal data; is the published sentence accurate | L | P3 | wording as drafted |
| CQ-28 | Is the BVN-framework consent satisfied by ChiUBA's record | L | P3 | current consent record |
| CQ-39 | Effective date of GAID; status of NDPR | L | P3 | none |
| CQ-40 | Does the 1 Jan 2027 localisation rule reach our database, backups, KYC evidence, the laptop copy | L/T | P1 | local work only; no production region chosen |
| CQ-17 | (see 4) | | | |

**9. Recovery and identity verification.** *Why:* recovery is deferred to PRA-01; these answers unlock the already-built (switched-off) channel.
| CQ-21 | Is a previously verified email (7+ days old, openable without the phone) + in-person ID + one-use code a sufficient independent confirmation; appeal route. **This is the gate for switching the built channel on** | L/O | P1 | review-only safeguard stays on; channel OFF; seven-day period not approved |
| CQ-19 | May a PIN reset be automatic after a second channel and a waiting period | L | P2 | recovery code OFF |
| CQ-20 | Lawful route for a customer who lost both phone and channel | L/O | P2 | none |
| CQ-22 | Is the lost-phone approach (refuse if PIN used, same phone, in-person, code, two approvers) adequate | L/O | P2 | evidence capture exists |
| CQ-23 | Waiting period (72h is not policy) and any money hold | L/O | P2 | nothing; hold not approved |
| CQ-24 | N20,000 post-reset limit: basis and duration | L/O | P3 | direction only |
| CQ-27 | Does the liveness requirement prescribe a standard / photo match | L/T | P2 | liveness as built (mock) |
| CQ-29 | Who profiles in NIBSS ICAD within 24 hours | L/T | P3 | none |

**10. Incident management and regulatory notifications.** *Why:* no incident procedure exists (D-W45-4).
| CQ-36 | Breach-notification and cyber-incident timelines and recipients | L | P1 | alert plumbing only |

**Practical use.** Send P1 first (CQ-01, 02, 05, 06, 08+08b, 09, 11, 12, 14, 15, 21, 30, 35, 36, 40); P2 and P3 can follow. Coverage: all of CQ-01 to CQ-40 appear above (CQ-05, 11 and 17 in two categories). Founder decisions that stand are in Part 4 and are not presented to counsel as law.

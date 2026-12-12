# CHiUBA Fraud and AML/CFT/CPF: Phase 2 Report (Risks and Obligations)

Dated 3 December 2026. Research, assessment and documentation only. Not legal advice. Phase 3 has not started.

## 1. Executive summary

- The most serious problems are confirmed weaknesses in Chiuba's own system and operating set-up: ordinary customers are placed in "watch" and held; investigation evidence is overwritten; nobody is alerted to review cases; there is no real sanctions screening; and responsibilities with VFD are not written down.
- Some duties appear to reach Chiuba **directly, whatever its licence status**: freezing and reporting designated persons' assets (all persons in Nigeria), no anonymous or fictitious accounts, and data protection duties.
- Whether Chiuba is itself a reporting "financial institution" is the single most important open legal question.
- New primary-source reading changes the picture: the CBN instant-payment circular of 12 March 2026 (in force since 1 July 2026) sets requirements Chiuba's flows only partly meet, and payment data localisation takes effect on **1 January 2027**.
- Recommendation: **Phase 2 is complete enough to close as a research baseline**, with applicability questions carried forward. Phase 3 design can start on items that do not depend on those answers, if the founder authorises it.

## 2. Methodology

Read-only review of code (integration baseline), published Terms and Privacy Policy, existing KYC, compliance and VFD documents, Phase 1 findings and read-only development database aggregates; official legal texts downloaded and read, with copy quality recorded per source; rating method in the risk assessment section 2. No provider, regulator, counsel or VFD was contacted.

## 3. The twelve questions

**1. Most significant risks.** Evidence overwritten (FR-22); suspicion not reviewed or reported (FR-18); wrongful restriction of ordinary customers (FR-26); no real sanctions screening or freeze process (FR-19); undefined Chiuba-VFD allocation (FR-24). Behind them: account takeover, social engineering, identity fraud, push-payment fraud, mule accounts and predatory groups (FR-01, 02, 03, 07, 10, 12).

**2. Specific to Chiuba's products.** Group savings: organiser taking an early position then defaulting, coordinated default (not detected), linked accounts in one group, groups used to move money. Wallet: money moving only on Chiuba's ledger may be invisible to VFD. Utilities: a held payment has no release or reject route. Device and recovery: two-staff recovery with one operator.

**3. Existing controls with evidence.** Immutable double-entry ledger and replay protection; one BVN/NIN per account; two-PIN and per-payment authorisation; device binding with N20,000 cap on replacement devices; tier limits; automatic group payouts with atomic claims; Emergency Fund debt attribution; withdrawal review hold with release/reject; maker-checker for large reversals; admin permissions and MFA; append-only sanctions checks and admin actions; webhook signature verification. Several are proven only locally or on development, and providers are mocks.

**4. Inadequately controlled.** Inbound monitoring; sanctions, PEP, adverse media; case review, alerting and reporting; evidence protection; release and recovery; fail-open reads; fraud-report intake; new-account first-day limits; instant-payment opt-out and limits; coordinated group default.

**5. Laws appearing to apply directly to Chiuba.** TFS Regulations 2022 freeze and report (all persons); MLPPA s.12 anonymous or fictitious accounts; Nigeria Data Protection Act (automated decisions, security, breach notice). Everything addressed to "financial institutions" depends on CQ-F01.

**6. Obligations belonging to VFD.** As a CBN-licensed institution: CDD, STR and terrorism reporting, threshold reports, records, AML Regulations, TFS screening and circular returns, Baseline Standards (plan due 10 June 2026; full compliance about March 2028 for non-DMB institutions), instant-payment functions, BVN watch-list, consumer complaints. How each applies to Chiuba customers is unconfirmed.

**7. Unclear responsibilities.** All twenty rows of the matrix lack a contractual allocation; most pressing: monitoring of internal movements, sanctions screening points, who files STRs and threshold reports, who may restrict and release, and who answers customers.

**8 and 9.** Question lists below.

**10. Resolve before Phase 3.** Only these need a founder answer to start design: authorise Phase 3 scope; FAD-02, 05, 06, 07 (or accept design with the recommended defaults as assumptions); FAD-13 (send questions). Separately urgent, outside design: data localisation (1 January 2027).

**11. Phase 3 design first.** See section 6.

**12. Outside Phase 3 until authorised.** Code, migrations, policy rows, thresholds, provider integration, sending questions, filings, production, scoring changes (including FG-21 and anything frozen), and AI taking any action.

## 4. Reconciliation of FG-01 to FG-25

"Same" means severity and evidence unchanged. No finding is removed.

| FG | Risk supported | Severity | Legal effect found in Phase 2 | New dependency | Launch |
|---|---|---|---|---|---|
| 01 watch holds | FR-26 | Same (Critical) | Adds OB-23 (automated decisions) | none; FAD-01 approved | Blocker |
| 02 round-trip rule never checks money returned | FR-10, FR-16 | Same (High) | OB-02, OB-18: false cases and unjustified scenarios | none | Blocker (leads only, FAD-04) |
| 03 evidence overwritten | FR-22 | Same (Critical) | Adds OB-07 (analysis results kept 5 years), OB-18 audit trail | counsel on status | Blocker |
| 04 record protection | FR-22 | Same | OB-07, OB-18 tamper-proof logs | none | Blocker (with 03) |
| 05 one signal blocks nine actions | FR-26 | Same | OB-23; OB-18 proportionate intervention | none | Blocker |
| 06 release/recovery | FR-20, 26 | Same | OB-03, OB-17 | VFD freeze powers | Blocker |
| 07 fail-open | FR-06, 25 | Same | OB-12 where screening is affected | none | Decision (FAD-07) |
| 08 missed events | FR-06, 11 | Same | OB-19 inflow and outflow monitoring | VFD | Blocker for monitoring reliance |
| 09 duplicates/mislink | FR-22 | Same | OB-07 | none | Should |
| 10 messages promise missing steps; tipping-off | FR-18 | Same | OB-05, OB-22 | counsel | Blocker (wording) |
| 11 no alerting | FR-18 | Same | OB-02 and OB-12 time limits make it more pressing | owner | Blocker |
| 12 rescreen coverage | FR-19 | **Reconsider upward** | OB-15 expects screening before transactions | VFD/provider | Blocker |
| 13 unsupported thresholds | FR-16 | Same; N20,000 verified as a transaction limit (OB-19); N50,000 stays unsupported | OB-04 real statutory thresholds differ | none | Blocker (stop asserting a CBN basis) |
| 14 STR lifecycle, names CBN | FR-18 | Same | OB-02: recipient is NFIU | VFD route | Blocker |
| 15 access, audit, roles | FR-21, 23 | Same | OB-18 segregation | none | Decision |
| 16 no programme or owners | FR-18, 24 | Same | OB-01, OB-08 | counsel | Blocker |
| 17 CBN standards applicability | FR-24 | Same; narrowed | Standards read in full; bind CBN-purview institutions; Chiuba status open | counsel, VFD | Blocker (answer) |
| 18 no live screening | FR-19 | Same (Critical) | OB-12 to OB-16 | provider | Blocker |
| 19 tests missing | all | Same | OB-18 effectiveness | none | Before implementation sign-off |
| 20 disconnected inputs | FR-15, 17 | Same | OB-06, OB-18 customer-context monitoring | VFD | Deferred candidate |
| 21 positive Trust on clear/resolve | FR-22 | Same | none found | frozen scoring: approval needed | Decision |
| 22 published promises unmet | FR-02, 26 | Same | OB-22, OB-23 | counsel | Blocker |
| 23 support sees flag type | FR-18, 23 | Same | OB-05 | counsel | Blocker if support staff are added |
| 24 restrictions without cases | FR-20 | Same | OB-12, OB-15 require record and report | trace (FAD-14) | Should |
| 25 utility holds stuck | FR-26 | Same (High) | OB-22 | none | Blocker |

The Phase 1 document stays the authority for each finding's wording and evidence; this table adds legal effect only.

New findings FG-26 to FG-32 are in the risk assessment section 6.

## 5. Founder decision schedule (nothing here is approved except FAD-01)

Owner key: C counsel, V VFD, F founder only. "Design" = needed before Phase 3 design; "Build" = before implementation.

| ID | Decision and why | Recommended default | Risk of the options | Depends | Design / Build / Blocker |
|---|---|---|---|---|---|
| FAD-02 | Immutable investigation evidence; resolution stored separately (FG-03) | Yes, immutable; until built, do not resolve a case without preserving a copy | Keeping overwrite destroys proof; separating adds small work | F | Yes / Yes / Yes |
| FAD-03 | Utility holds: build release/reject or stop holding | Stop holding what cannot be resolved, pending a build of release and reject | Stop holding raises fraud exposure; keeping strands money | F | No / Yes / Yes |
| FAD-04 | Round-trip and N50,000 rules as leads only | Investigation leads only (no score, case or draft); remove the legal-threshold statement until corrected and sourced | Keeping creates false records; removing loses a weak signal | F, C | No / Yes / Yes |
| FAD-05 | Automatic restrictions need a person, except a sanctions hold with a review date | Monitoring and single-payment holds automatic; activity or account restriction needs a person, except a sanctions match as an immediate protective hold with a review date | A solo operator may be slow; fully automatic risks lock-out and OB-23 | F, C | Yes / Yes / Yes |
| FAD-06 | Who may release | Founder today; written reason and evidence; cleared signals stop counting; no automatic release of sanctions holds | One person can err; requiring two may be impossible now | F, V | Yes / Yes / Yes |
| FAD-07 | Fail open or closed per control | Sanctions closed; restriction state: do not silently allow high-risk outflows, hold the single payment with a deadline; policy and detection: allow, record, alert, retry | Closed blocks customers in outages; open misses threats | F | Yes / Yes / Yes |
| FAD-08 | Fraud/AML outcomes give no positive Trust effect | No: neither opening nor clearing a case moves Trust | Changes frozen scoring behaviour; keeping rewards investigations | F | No / Yes / No |
| FAD-09 | Customer messages, review and appeal | Only truthful messages; a review request linked to each restriction; reconcile published times or amend them | Over-explaining risks tipping-off; silence breaches promises | F, C | Yes / Yes / Yes |
| FAD-10 | Accountable owner and alerts | Founder interim owner only if the founder accepts; one tested alert channel; plan for a compliance officer and deputy before launch; nobody appointed here | Unowned cases; a solo owner has no cover | F, C | Yes / Yes / Yes |
| FAD-11 | Roles and read audit | Compliance role can review STRs and flags; audit case and report reads; retire leftover test roles; limit the development super-admin | Over-design versus concentration | F | No / Yes / No |
| FAD-12 | What support sees | A neutral "refer to compliance" marker, not the flag type | Support less informed; tipping-off if shown | F, C | No / Yes / Before support staff |
| FAD-13 | Authorise questions to counsel and VFD; provider direction | Authorise the questions now; choose a screening provider after the answers | Delay keeps every applicability question open | F | Yes / Yes / Yes |
| FAD-14 | Trace the 32 restrictions without cases | Yes, read-only trace before any clean-up; delete nothing | Unexplained control behaviour | F | No / No / No |
| FAD-15 | Tests before fixes | Tests of current behaviour first, then record protection, run coverage, duplicates and re-screening, each with its own scope | Slower; otherwise regressions | F | No / Yes / No |
| FAD-16 | Decide S7-L1 and D-S3-12 together with 05, 06, 10 | Decide with FAD-05, 06 and 10 (KYC brief recommendations unchanged) | Separate decisions may conflict | F, C | No / Yes / Per KYC record |

**New questions for the founder (proposals, FAD numbering not extended):** P2-D1 how to meet or answer the 1 January 2027 data localisation date; P2-D2 new-account first-day limits and instant-payment opt-out (FG-26, FG-27); P2-D3 whether to correct the Data Protection Officer statement or formalise it (FG-31); P2-D4 how group-savings organiser risk is accepted or treated (FR-12).

## 6. Recommended Phase 3 entry scope (design only, if authorised)

1. Evidence immutability and case record model (FAD-02; FG-03, 04, 09).
2. Restriction, hold, release, appeal and message state model, including utility holds and FAD-01 (FG-01, 05, 06, 10, 22, 25).
3. Ownership, alerting, review clocks and reporting workflow, with the filing route left as a plug-in until VFD and counsel answer (FG-11, 14, 16, 30).
4. Sanctions screening, freeze and report design (FG-12, 18, 24, 28).
5. Failure behaviour per control and monitoring events, including inflows (FG-07, 08, 26, 27).
6. Test plan (FG-19).

Later: group-fraud typologies, profile-based monitoring, anything using AI.

## 7. Questions for counsel (DRAFT, not sent)

- CQ-F01: On our actual model (company keeps a per-customer ledger; funds held at a microfinance bank), is ChiUBA Digital Services Limited a "financial institution" under MLPPA s.30 or TPPA, or "under the regulatory purview of the CBN"? Does it need NFIU registration, a compliance officer under MLPPA s.10, or any licence?
- CQ-F02: Does operating rotational group savings (collection, automatic payout, an emergency fund and debt recovery) require a licence or registration, and under which law?
- CQ-F03: How do MLPPA s.7(1)-(2) ("immediately"; written report within 24 hours "after the transaction") and the NFIU December 2024 guideline (24 hours from being termed suspicious, examination within 72 hours) fit together? Which governs?
- CQ-F04: Under TFS Regulations reg 12-13, what must a non-bank company do itself when VFD holds the funds: freeze, report to the Sanctions Committee, file an STR? Does the OFAC part of the 24 June 2026 circular bind us?
- CQ-F05: What may a customer be told about a hold or restriction without breaching MLPPA s.19(1)(a), while meeting NDPA s.37(3)?
- CQ-F06: Can a sole founder lawfully hold the compliance, reporting and review roles for an interim period, and what independence is mandatory?
- CQ-F07: On what legal basis may we hold or restrict wallet funds, for how long, and with what notice and review?
- CQ-F08: Under PSP/DIR/PUB/CIR/001/001 item 5, is the N20,000 limit cumulative or per transaction, does it cover internal transfers and group contributions, and who is bound for our app?
- CQ-F09: Which complaint time limits bind us (Consumer Protection Regulations Annexure D, FCCPA, our Terms)?
- CQ-F10: Does the 1 January 2027 localisation rule (PSS/DIR/PUB/CIR/001/004 para 2) apply to us, to our database and backups hosted in the EU, and what counts as compliance?
- CQ-F11: Retention: how do the five-year AML periods interact with account deletion and NDPA erasure?
- CQ-F12: Are there cyber-incident reporting duties for us under the Cybercrimes Act as amended, and within what time?

## 8. Questions for VFD (DRAFT, not sent)

- VQ-F01: In what legal capacity does Chiuba act (agent, outsourced provider, relying or relied-on party, other)? Please share the agreement and compliance schedule.
- VQ-F02: Who performs enhanced due diligence and source-of-funds checks?
- VQ-F03: What does your Baseline Standards implementation plan (due 10 June 2026) require of Chiuba's systems and records?
- VQ-F04: Who screens sanctions, PEP and adverse media, at which points, with which lists, and are internal Chiuba recipients included?
- VQ-F05: How are designation circulars (for example 24 June 2026) handled for Chiuba customers, including freezes, lookbacks and returns?
- VQ-F06: Which Chiuba data do you need for monitoring, including internal transfers and group movements, how fast, and who investigates?
- VQ-F07: Who files STRs and threshold reports concerning Chiuba customers, by what channel, and what acknowledgement do we receive?
- VQ-F08: How are the instant-payment functions of PSP/DIR/PUB/CIR/001/001 met for Chiuba customers, and what must Chiuba build?
- VQ-F09: Can you place and lift a post-no-debit or freeze on a virtual account? On whose instruction, with what notice? How do you tell us of your own restrictions?
- VQ-F10: Who is the contact with CBN, NFIU and the Sanctions Committee for matters involving our customers?
- VQ-F11: What records do you keep, what must we keep, and where must payment data reside from 1 January 2027?
- VQ-F12: Complaint, dispute and fraud-recall process, times and escalation.
- VQ-F13: Fraud and security incident contacts, response times (including the 30-minute counterparty notice) and out-of-hours route.
- VQ-F14: Outage notices, statements for reconciliation, audit access and exit arrangements.
- VQ-F15: BVN temporary watch-list: who maintains it and contacts the owner?

These add to, and do not replace, the KYC research question lists (29 counsel questions, VFD V1-V16); merge before sending.

## 9. Dependencies

| Dependency | Blocks |
|---|---|
| Founder: authorise Phase 3 and the questions | All next steps |
| Counsel: CQ-F01 | Most applicability |
| Counsel: CQ-F10 | 1 January 2027 date |
| VFD agreement and answers | Allocation, live identity, payments, reporting route |
| Sanctions/PEP data provider | OB-12 to OB-16 |
| Hosted backup and restoration; transaction protection | Existing Stage 1 blockers, still open |
| A second person | Independent review, two-person recovery |

## 10. Limitations and unverified gaps

- Legal texts: the AML Regulations 2022 were read from a scanned third-party copy; the MLPPA from a civil-society gazette copy; two circulars as page images. Regulation numbers from the scanned copy should be checked.
- Not read: see the obligations register section 3. No final APP guidelines and no circular for the 30-minute fraud-response commitment were found.
- "Not located" code statements rest on searches of the integration baseline, not exhaustive traces; the app screens were not re-audited.
- No new database queries were run in Phase 2; database facts are Phase 1 aggregates from development, mostly test data.
- Ratings are judgements. No test, device run or provider call was performed.
- The founder decisions register does not yet record the 3 December 2026 acceptance and closure of Phase 1. It was not edited, because this assignment approves no new decision; recording the closure can be done on instruction.
- The Phase 2 documents and the Phase 1 consolidation are not in any preservation package.

## 11. Files and evidence

Created: `CHIUBA_FRAUD_AML_RISK_ASSESSMENT.md`, `CHIUBA_FRAUD_AML_OBLIGATIONS_REGISTER.md`, `CHIUBA_VFD_RESPONSIBILITY_MATRIX.md`, this report (all in `docs/`). No existing file was changed.
Evidence inspected: integration backend (`lib/deviceBinding.ts`, `lib/rules.ts`, `lib/fraud.ts`, `lib/identityClaims.ts`, `lib/sanctionsScreening.ts`, `lib/compliance.ts`, `lib/supportIntelligence.ts`, `routes/auth.ts`, `lostNumber.ts`, `phoneChange.ts`, `wallet.ts`, `utilities.ts`, `groups.ts`, `admin.ts`, `webhooks.ts`), published legal documents, compliance blueprint, KYC research, VFD API reference, Phase 1 findings.
Sources: register section 3, with links.

## 12. Closure recommendation and next steps

**Close Phase 2** as a documented research and assessment baseline, not as a compliance conclusion.

Next, in order: (1) look at the 1 January 2027 localisation date now; (2) decide FAD-13 and send the questions; (3) decide FAD-02, 05, 06, 07, 10; (4) authorise Phase 3 design if wanted; (5) preserve these documents.

## 13. Closure record (added 3 December 2026, founder instruction)

**Phase 2 status: CLOSED — DOCUMENTED RESEARCH BASELINE.**

- Phase 2 risk assessment completed.
- Regulatory obligations research completed, subject to the limitations in section 10 and in the obligations register.
- Chiuba-VFD responsibility questions remain unresolved.
- No legal opinion or compliance certification has been obtained.
- No production evidence, live provider testing or operational validation was performed.
- Phase 3 (control architecture design only) is the next authorised stage.

Sections 1-12 are left as delivered. Later evidence that refines them is recorded in the Phase 3 documents and in the addendum to the obligations register, not by rewriting this report.

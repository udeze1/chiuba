# CHIUBA KYC Stage 6 — Batch B2: working identity-data lifecycle record (REVISION 2, DOCUMENT ONLY, FOR REVIEW, 2026-12-01)
**This is a working record, not a final privacy policy, not a retention policy and not a legal opinion.** Documentation only: no code, migration, database change, customer-data change, provider change or deletion. Decisions live in `CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md` (entries B2-01 to B2-05); legal sources and their reliability are in `CHIUBA_KYC_STAGE6_B1_REGULATORY_RESEARCH.md`; the provider-history design is `CHIUBA_KYC_STAGE5_A3_STORAGE_PROPOSAL.md`. **Nothing here claims compliance, and counsel has confirmed nothing.** No retention maximum exists in any source read, and none is invented. Revision 2 corrects the first draft after independent review (section 12 lists the corrections).

## 1. How to read the evidence labels
Every statement about the system carries one **evidence class**. A control is described as operational only if its class says so.
| Class | Meaning |
|---|---|
| **FV** | **Freshly verified** in this review cycle (2026-12-01) by a read-only database query or by reading the primary document, with the result saved |
| **INH** | **Inherited**: stated in an earlier report or ledger and not re-verified now; treat as unconfirmed for this record |
| **CI** | **Code-inspection observation**: read in source, not run and not tested |
| **UA** | **Untested assumption** |
| **PC** | **Proposed control**: does not exist; a design or recommendation only |
Retention and legal wording uses separate labels: **LABEL** (a value in `data_retention_policies`, verified), **PROVISIONAL** (a regulatory reading not yet confirmed from primary text), **FOUNDER** (a decision still required), **COUNSEL** (a legal interpretation still required).

## 2. Verified retention labels (FV: read-only query of `data_retention_policies`, 18 rows, 2026-12-01)
**Every one of the 18 rows is `provisional = true` and `legal_review_status = unconfirmed`.** No code applies any period (INH: Stage 3 Batch 6 source guard; not re-verified now). A label is a placeholder, not a decision.
| data_type | class | retention_period_days | minimum_retention_days | action_on_expiry |
|---|---|---|---|---|
| admin_actions | audit_evidence | none | 1826 | retain_until_reviewed |
| aml_cases | financial_record | none | 1826 | retain_forever |
| application_logs | application_log | none | 90 | retain_until_reviewed |
| audit_discrepancies | audit_evidence | none | 1826 | retain_until_reviewed |
| audit_logs | audit_evidence | 2555 | 1826 | archive_to_cold_storage |
| consent_records | none | none | none | retain_forever |
| device_tokens | none | 180 | none | delete |
| events | audit_evidence | none | 1826 | retain_until_reviewed |
| identity_documents | none | 1825 | none | anonymize |
| ledger_entries | financial_record | none | 1826 | retain_forever |
| notification_deliveries | none | 365 | none | delete |
| operational_errors | operational_error | none | 365 | retain_until_reviewed |
| profiles | personal_data | none | none | anonymise_on_request |
| provider_interactions | audit_evidence | none | 1826 | retain_until_reviewed |
| security_events | security_event | none | 730 | retain_until_reviewed |
| str_reports | financial_record | none | 1826 | retain_forever |
| transactions | financial_record | none | 1826 | retain_forever |
| users | personal_data | none | none | anonymise_on_request |

**Identity-related records that have NO label at all (FV, absent from the table above):** `sanctions_checks`, `identity_liveness_evidence`, `kyc_profiles`, `identity_verification`, `identity_claims`, `bvn_checks`, `nin_checks`, `profile_corrections`, `kyc_actions`, `fraud_flags`, `erasure_operations`, `legal_holds`, support tickets and attachments, and the proposed `kyc_provider_interactions`. For these, **no retention label exists**, and any figure shown for them below is a provisional regulatory reading, not a policy.

## 3. Working inventory of identity-data categories (B2-01: inventory only, NOT a retention policy)
This table says **what exists and where**. Retention columns are kept apart so that no figure is read as an approved period. "Five years" is **not** applied to any category by this document.
| # | Category | Stored in | Purpose | Lawful-basis candidates (COUNSEL; consent not assumed) | Verified label (section 2) | Provisional regulatory reading (not policy) | Founder decision still needed | Counsel question |
|---|---|---|---|---|---|---|---|---|
| 1 | Account identity: name, date of birth, gender, address, phone, email, photo | `profiles`, `users` | operate account; regulatory verification | contract; legal obligation | `profiles`, `users`: action anonymise_on_request; no period | none stated for the profile itself | period after closure; clock start | which fields must be kept (Q3) |
| 2 | Verified identifier results: verified flags, legacy-hashed BVN/NIN, claims | `identity_verification`, `identity_claims`, `bvn_checks` (52 rows FV), `nin_checks` (3 rows FV), profile fingerprints | prove verification; stop one number on two accounts | legal obligation; legitimate interest for duplicate prevention (limited by NDPA s.25(2)) | **none** | CDD Regs 2023 reg 23: CDD records at least five years after the relationship ends (primary text read; applicability to Chiuba open) | period, clock start | who owns the duty (Q18, Q25); claim and fingerprint (Q2) |
| 3 | Verification evidence: liveness evidence, sanctions check results, KYC actions, corrections | `identity_liveness_evidence`, `sanctions_checks`, `kyc_actions`, `profile_corrections` | prove how and when identity was verified | legal obligation; sensitive-data ground for biometric-derived scores (NDPA s.30) | **none** | as row 2; CBN AML/CFT/CPF Regs 2022 regs 35 and 36 read only from an OCR copy; MLPPA s.8 only from a third-party copy | period, clock start | Q19 (biometric basis), Q18 |
| 4 | Provider call history (proposed) | `kyc_provider_interactions` (**PC**; does not exist) | audit of provider calls | legal obligation (subject to Q19 on scores) | **none** (a row would be added only by an approved migration) | as row 3 | design approval (A3) | Q19, Q28 |
| 5 | Identity documents (type, number, stored file) | `identity_documents` row; storage bucket `identity-documents` (CI) | staff identity review; evidence | consent or legal obligation (COUNSEL) | `identity_documents`: 1825 days, action anonymize | none stated | whether and when to anonymise or delete | Q5 |
| 6 | Biometric input: the selfie image | **UNVERIFIED** (section 5) | liveness | sensitive personal data (NDPA s.30, s.65); a listed ground is needed | none | none | none until facts verified | Q19 |
| 7 | Consent records | `consent_records` (469 rows FV; columns include policy_version, accepted_at, withdrawn_at) | evidence of consent (controller bears the burden, NDPA s.26(1)) | legal obligation to evidence consent | `consent_records`: retain_forever | none stated | confirm or replace the label | period (Q23) |
| 8 | Sanctions screening, AML and STR records | `sanctions_checks`, `aml_cases`, `fraud_flags`, `str_reports` | compliance | legal obligation; tipping-off limits (MLPPA s.19, unverified) | `aml_cases` 1826 min retain_forever; `str_reports` 1826 min retain_forever; **`sanctions_checks` and `fraud_flags`: none** | as row 3 | period | tipping-off scope |
| 9 | Audit trail of staff and system actions | `audit_logs`, `admin_actions`, `events` | accountability | legal obligation; legitimate interest | `audit_logs` 2555 days (archive_to_cold_storage), 1826 min; `admin_actions`, `events` 1826 min | none stated | confirm | audit anonymisation |
| 10 | Provider payment evidence | `provider_interactions` (payments only; masked account numbers FV) | payment reconciliation | legal obligation | 1826 min retain_until_reviewed | not changed by this stage | none here | none here |
| 11 | Support tickets and attachments | support tables and storage | handle requests | contract; legitimate interest | **none** | none | period | attachments (Q5) |
| 12 | Operational logs and device tokens | application, security and notification logs; `device_tokens` | operations and security | legitimate interest | application_logs 90 min; security_events 730 min; device_tokens 180 days delete; notification_deliveries 365 days delete | none | confirm; **no job applies these (INH)** | none |
**Reading rule:** a row's label does not authorise deletion, and a provisional regulatory reading does not set a period. Until the founder decides and counsel confirms, **nothing is deleted** and erasure only anonymises profile and user fields (INH).

## 4. Retention: what is known and not known
| Item | Status |
|---|---|
| Five-year minimum | **PROVISIONAL, and not automatic for every category.** Primary text read (FV): CBN CDD Regulations 2023, reg 23: CDD records, account files, correspondence and analysis results kept at least five years after the relationship ends. Guidance only (FV): CBN OFI Guidance Note, April 2022: records required by the Acts and Regulations "as a general rule" at least five years; it cites the 2013 regulations. **Not verified against primary text:** the exact five-year provisions of the **CBN AML/CFT/CPF Regulations 2022** (regs 35, 36: OCR copy hosted by a bank; the CBN's own copy not retrieved; gazette date conflict 20 May versus 20 June 2022) and the **Money Laundering (Prevention and Prohibition) Act 2022** (s.8, s.19: a third-party reproduction; Gazette not read). **COUNSEL:** which categories each provision reaches |
| Which rules bind Chiuba versus VFD MFB | **OPEN** (CDD Regs reg 20(2): ultimate responsibility stays with the institution relying on a third party): Q18, Q25 |
| Retention clock start | **OPEN** ("termination of the business relationship": account closure, deletion request, inactivity?): FOUNDER and COUNSEL |
| Maximum retention | **none found; none invented**; NDPA s.24(1)(d) requires keeping no longer than necessary: FOUNDER and COUNSEL |
| Abandoned or rejected onboarding evidence | no rule found: Q23 |
| Legal holds | `legal_holds` table exists with 0 rows (FV); its use as an erasure blocker is INH; no real hold has ever been placed |
| Interim | **delete nothing** (existing behaviour; unchanged) |

## 5. Selfie storage: UNVERIFIED
**The statement that selfie images are not stored is NOT verified and must not be relied on.** What exists: a **code-inspection observation (CI)** that the verify-liveness route passes the base64 selfie to the provider adapter and writes scores and a pass/fail to `identity_liveness_evidence`. Not inspected or tested, so unverified, and listed as the work needed before the claim can be made:
1. the mobile app (capture, local cache, device logs, crash reports, upload);
2. the request path (body parsers and size limits, request and error logging, any reverse proxy or monitoring that records bodies);
3. the provider adapter (mock today; real adapter not built) including any temporary file, queue or retry store;
4. every database column and JSON metadata field written during onboarding, and audit metadata;
5. storage buckets and any other object store (the full path, not only the `identity-documents` upload URL route seen in code);
6. support attachments that might carry a selfie;
7. backups (which hold whatever the above hold).
Until all seven are inspected and the result is recorded, the selfie row is **"storage UNVERIFIED"**, and nothing downstream (the access-request export, the DPIA, counsel's brief, B2-01) may say "no biometric data is stored".

## 6. Account deletion and identity records: existing safeguards versus proposed governance
**Existing safeguards (implemented in code or database; operational use unproven):**
| Safeguard | Class | Note |
|---|---|---|
| Erasure plan lists what would be anonymised and retained (`plan_erasure`) | FV exists as a function referring to `provider_interactions`; behaviour per Stage 3 report is INH | |
| Blockers: legal hold, balance, in-flight transaction, open AML case, any STR on file, open audit or recovery case | INH (Stage 3 Batch 6 tests, scratch database) | |
| **Two different people required to complete an erasure** | **FV that the database enforces it** (check constraint on `erasure_operations`: a completed erasure needs an approver who is not the requester); route enforcement and scratch tests are INH | **Not operational: no second approver exists; `erasure_operations` has 0 rows (FV); it has never been run with two real people.** It is a safeguard that **cannot currently be used**, not an operating control |
| Every erasure step is a required audit write | INH | |
| Reapply erasures after a restore (`reapply_erasures()`) | INH | |
**Proposed governance (PC, not in place):** naming a second approver; a data protection role; a documented erasure-request intake; a rule for documents and attachments; reconciling the two deletion paths; defining the clock start.
**Outcomes by record group (proposed treatment; no deletion is performed or authorised by this document):**
| Record group | Proposed outcome on a deletion request | Basis / open question |
|---|---|---|
| Profile and user personal fields | anonymise (existing behaviour, INH) | NDPA s.34; GAID Art 38; which fields: Q3 |
| Verification evidence, sanctions and AML records, audit, KYC actions, corrections, liveness evidence, provider history (if built) | retain, restricted | legal-obligation retention: Q18, Q19, Q23 |
| Identity claim and identifier fingerprint | erasure keeps the claim; `delete_user_account` clears the profile copy but keeps the claim (INH): **the two paths differ** | Q2 |
| Identity documents and stored files | **kept today** (INH); candidate treatments only | Q5 |
| Consent records | retained | burden of proof, s.26(1) |
| Attachments | **kept today** (INH) | Q5 |
| Backups | still hold erased data until they age out | Q8 |
| Never | delete ledger or financial records, or audit rows (CLAUDE.md) | |

## 7. Identity correction: principle (conditional) and procedure (draft)
**Existing mechanism (INH, hosted-verified in Stage 4, not re-verified now):** verified name and date of birth are read-only in ordinary profile editing (D-K3, APPROVED); a controlled correction function records reason, evidence reference and append-only history (D-K4, APPROVED as interim single-person; **four-eyes is not claimed**).
**Principle (B2-02, CONDITIONAL, NOT BINDING):** a verified name or date of birth should ordinarily be corrected **at the authoritative BVN/NIN source** by the customer, not edited by Chiuba. **This is not binding policy until the CBN circular wording is checked against the original PDF.** The circular concerned (PSM/DIR/PUB/CIR/001/053, 1 December 2023) is a **scanned image**; the wording used so far came from Windows OCR, so it **has not been verified against the original**. The wording needed is the passage that treats the retrieved BVN/NIN details as the authentic details and stops onboarding when details are inconsistent. A person must read the PDF and record the exact quotation, page and any qualifications before the principle may be called a rule.
| Step | Draft rule | State |
|---|---|---|
| 1 Request | the customer contacts support through the app (a link from the locked field exists, CI); a ticket records the request | PARTIAL (link CI; the existing "Account & Profile" topic) |
| 2 Ownership check | session, device and PIN step-up before any disclosure or change | PC as a documented procedure |
| 3 Source check | prefer correction at the BVN/NIN source; any Chiuba-side correction is an exception | PC; conditional on B2-02 verification |
| 4 Evidence | evidence reference required; no raw document in the record | INH (reference only) |
| 5 Review | one authorised administrator today (interim); independent review once a second reviewer exists; the daily per-administrator count with alert and weekly founder list are **not built** | interim; PC for the extra controls |
| 6 History and audit | append-only correction history and a required audit write | INH |
| 7 Escalation | corrections touching sanctions holds, identity conflicts or disputed outcomes go to compliance | PC |
| 8 Disputed or fraudulent requests | refuse ordinary handling and escalate when risk signals exist (for example a recent device or PIN change, or an open fraud flag); record the refusal | PC |
| 9 Customer message | neutral; never reveals sanctions status (tipping-off) | INH for sanctions holds |

## 8. Access and correction rights: framework only (B2-03)
NDPA s.34 as read (FV, third-party copy of the Act): the data subject may obtain confirmation and access (including the storage period or the criteria used), a copy in a commonly used electronic format, correction, erasure without undue delay, and restriction pending resolution.
**The applicable response deadline has not been established.** None was found in the text of s.34 or in the GAID parts read, and none is invented. **Requirement:** the founder, after legal review, must establish and document the response deadline, any extension rule, and any lawful restriction or exception, **before** the process is described to customers or offered as a commitment.
| Element | Proposed content | State |
|---|---|---|
| Intake | an in-app request through support, with a dedicated topic | PC (no "My data" topic exists) |
| Identity check before disclosure | step-up as in section 7 step 2 | PC |
| Assembly | a controlled export of the customer's own profile, consent history, verification outcomes, correction history, and the storage-period statement | PC; **depends on the retention matrix being confirmed (it is not) and on the selfie question (section 5)** |
| Lawful limits | tipping-off and other restrictions on what may be disclosed | **COUNSEL** (MLPPA s.19 read only from an unverified copy) |
| **Tracking** | a request record: received, identity-verified, completed, by whom, outcome | **MISSING: no request table, no tracking, no operational process exists** |
| Escalation | overdue or disputed requests go to the founder or the data protection role | **MISSING: no role appointed** |
| Evidence of fulfilment | the request record plus the audit entry | PC |

## 9. Consent: purposes kept separate; consent is not the basis for everything (B2-04)
**Two different things must not be merged:** (a) the **NDPA lawful basis** for a processing activity (NDPA s.25: consent, contract, legal obligation, vital interests, public interest, legitimate interests), and (b) a **separate consent requirement in the BVN framework** (2021 framework, s.1.7: access to BVN data by non-bank institutions and payment service providers "requires consent of customers"; read from the CBN PDF, text; whether and how it applies to Chiuba's access through VFD is **unresolved**: Q25, Q27).
| Activity | Lawful-basis candidates (COUNSEL; none confirmed) | Is consent the NDPA basis? | Separate requirement or note |
|---|---|---|---|
| BVN/NIN lookup for onboarding | legal obligation; contract | not assumed | BVN-framework consent condition (separate, unresolved) |
| Liveness (biometric, sensitive data) | a listed NDPA s.30 ground; explicit consent is one candidate | **possibly**: open (Q19) | |
| Sanctions screening | legal obligation | **no** | tipping-off applies |
| AML monitoring and STR | legal obligation | **no** | tipping-off applies |
| Identity-document handling | legal obligation or consent | open (Q5) | |
| Provider call history | legal obligation (scores: Q19) | not assumed | |
| Marketing | consent / right to object (s.36) | yes | outside KYC |
**Where consent is the applicable basis:** each purpose has its own consent type; the **consent version is recorded explicitly** with each record and **supplied by the client, never defaulted** (the current default of `1.0.0` is the open D-S3-08 weakness); the consent text and version identifier are kept; withdrawal is as easy as giving (s.35) and is recorded (`withdrawn_at` column exists, FV; a withdrawal flow does not, INH). NDPA s.26 conditions apply (burden of proof on the controller, affirmative, informed of withdrawal in advance, plain language, not pre-selected). **Consent is never recorded merely to satisfy a regulatory duty that rests on another basis**, and the absence of a consent row must not block a lawful non-consent processing activity.

## 10. Lifecycle events: which system records what (aligns with A3 section 7)
| Event | System of record | State |
|---|---|---|
| Collection: provider call | `kyc_provider_interactions` | **PC** (not built) |
| Collection: decision | existing domain tables and `audit_logs` | INH |
| Consent given or withdrawn | `consent_records` plus an audit event | table FV; audit event INH; withdrawal flow absent |
| Verification outcome, tier decision | `identity_verification`, `identity_liveness_evidence`, `kyc_profiles`, `audit_logs` | INH |
| Staff access to identity or provider history | `audit_logs` (required, reason-gated) | INH for existing routes; PC for the provider-history route |
| Correction | `profile_corrections` and `audit_logs` | INH |
| Restriction (sanctions hold, restricted funds) | `kyc_profiles` status and `audit_logs`; restricted funds are derived, not stored | INH |
| Retention action | none exists | none |
| Erasure | `erasure_operations` and `audit_logs` | table FV (0 rows); route behaviour INH |
| Legal hold | `legal_holds` and `audit_logs` | table FV (0 rows) |
| Breach handling | to be defined (B4) | not started |
**`identity_audit_logs`** has 0 rows (FV) and an append-only trigger, and `audit_logs` is the existing system-wide audit trail. **Keep it dormant and do not create a duplicate identity audit trail** (B2-05).

## 11. Gaps and unresolved questions
**Operational and implementation gaps**
1. No access-request tracking, intake topic, procedure or role (section 8).
2. No consent withdrawal flow; no per-purpose liveness consent type; the consent version can default (D-S3-08).
3. Identity documents and attachments untouched by erasure; the two deletion paths differ on fingerprints; backups hold erased data.
4. No second approver for erasure, no named data protection role, no independent correction reviewer; reviewer controls (daily count with alert, weekly founder list) not built.
5. Identity records with no retention label (section 2 list).
6. Selfie storage path unverified (section 5).
7. The CBN circular wording unverified against the original PDF (section 7).
8. Several "BUILT" statements are inherited from earlier reports (see classes) and were not re-tested in this cycle.
**Unresolved legal questions (all COUNSEL; none answered; the brief is not sent)**
- Which retention rules bind Chiuba and which bind VFD MFB (Q18, Q25).
- The exact five-year provisions in the primary AML/CFT regulations 2022 and the Money Laundering Act 2022 (needs Gazette or CBN copies, then counsel).
- Tipping-off restrictions and what may be disclosed to a data subject.
- Lawful basis for biometric processing (Q19).
- Retention clock start and any maximum period (Q23).
- Access-request response deadline (to be established after legal review).
- Data protection role and Data Protection Officer requirements (Q20).
- Treatment of identity documents, attachments, identifier fingerprints and backups (Q2, Q5, Q8).
- Whether the 1 January 2027 localisation circular reaches identity or provider-evidence data (Q28).

## 12. Corrections made in this revision (from the independent review)
1. Retention matrix split into **verified labels (FV)**, **provisional regulatory readings**, **founder decisions needed** and **counsel questions**; the five-year figure is **not** applied to every category; the identity records with **no label** are listed.
2. An **evidence-class legend** (FV, INH, CI, UA, PC) is applied; inherited findings are no longer written as current verified fact; proposed controls are marked PC.
3. The selfie-not-stored statement is **withdrawn as a finding** and marked UNVERIFIED with the seven-item inspection list.
4. **Two-person erasure** is described as a database-enforced safeguard that is **not operational** (no second approver; 0 rows); governance controls are separated as proposals.
5. Access requests: framework preserved; **missing tracking and process stated**; a requirement to establish and document the response deadline after legal review; no deadline invented.
6. Correction principle made **conditional** on checking the CBN circular against the original PDF; the OCR basis is stated.
7. Consent: purposes separated; consent-version recording required where consent is the basis; consent is **not** presented as the basis for KYC, sanctions, AML or identity processing generally; the NDPA basis and the BVN-framework consent condition are kept distinct.
8. All unresolved legal questions preserved (section 11).
9. The earlier overstatement that sanctions records carry a five-year label is corrected: `sanctions_checks` and `fraud_flags` have **no label**; only `aml_cases` and `str_reports` do.

## 13. Not decided here
Any retention period, maximum or clock start; who owns the duties; the biometric lawful basis; response deadlines; the data protection role; any deletion; any code or schema change.



## Closure assessment (2026-12-01): classification and corrections
Authority: the central register section "Stages 5 and 6: closure assessment (2026-12-01): NEITHER STAGE QUALIFIES FOR IC"; full evidence in `CHIUBA_KYC_STAGE5_STAGE6_CLOSURE_ASSESSMENT.md`. **Stage 5 = PARTIAL; Stage 6 = PARTIAL; no PR claimed.** Corrections recorded there: (a) Batch A1's mock handling is a **database label only**; in production a mock sanctions `no_match` still clears (finding F5-7); (b) A1 is IMPLEMENTED — NOT VERIFIED at the route and hosted level; (c) A2 is a design approval, not implemented; (d) the sanctions rows stored before A1 (54 labelled `chiuba_sanctions_gateway`, 32 with a null provider) are all mock-era; (e) the original PDF of CBN circular 001/053 was read as images and matches the OCR text, and MLPPA s.7, s.8 and s.19 were read from a Gazette-layout copy; the CBN AML/CFT/CPF Regulations 2022 remain unverified; (f) migration history: 266 is a row count, `20261203170000` the largest version, ten versions are future-dated labels; new migrations must exceed `20261203170000`. No code, migration, database, provider or production change was made.



## REVISION 3 — DECISION PACKS B2-01 TO B2-05 (2026-12-01)
**All five remain PROPOSED. Nothing below is approved, no policy is set, and no deletion, retention change, consent change or workflow was implemented, because each depends on an unresolved founder decision, a role that does not exist, or counsel.** The founder's agreement of the review principles does not approve any item (each is considered separately). Evidence classes: FV freshly verified, CI code inspection, INH inherited, PC proposed. "Blocks internal closure" refers to Stage 6 internal implementation closure.

### New evidence gathered for these packs
- **Consent as actually recorded (FV, read-only query of `consent_records`, 469 rows):** every customer has **seven** records created by **one** action at the identity step: `terms_of_service`, `privacy_policy`, `data_processing`, `financial_data_processing`, `kyc_identity_verification`, `electronic_communications` (all accepted, "required: the user cannot register without these", CI) and `marketing_communications` (recorded **not accepted**, correctly separate). **All 469 rows carry policy version `1.0.0`; the mobile app hard-codes `"1.0.0"` and the server defaults it too (CI). No row has `withdrawn_at` set (0 of 469).** There is no separate liveness or biometric consent type and no per-purpose wording evidence.
- **Audit coverage (CI):** identity correction, KYC approve/reject use intent-first audit; identity-document reads need `view_sensitive_identity`, a reason and an intent record persisted before bytes are read; erasure steps are audited (INH). **Consent recording writes `consent_records` only: no audit entry (gap).**
- **Primary-source additions (this exercise):** GAID Art 21(2): where processing rests on a pre-contract due-diligence basis and the contract does not materialise, the collected personal data **"shall be destroyed within six (6) months unless there is a justifiable ground to archive"** for legal claims (GAID text, NDPC site; whether onboarding rests on contract, whether AML retention is such a ground, and when a contract "materialises" are counsel questions); NDPA s.41(2): the controller **must record the basis for any cross-border transfer and its adequacy**; s.44: controllers of major importance **register with the Commission** (name and DPO, data categories and numbers, purposes, recipients, countries of transfer); s.32: a DPO (employee or contractor) for controllers of major importance; GAID Art 29: security monitoring schedules with training, updates, vulnerability tests, authentication checks and encryption reviews, **vetted and certified by a certified information security officer**.

### B2-01 Identity-data inventory and retention
1. **Current position:** PROPOSED. A working inventory exists (B2 section 3); 18 retention labels exist, **all provisional and unconfirmed (FV)**; twelve identity-related record types have no label.
2. **Evidence:** labels table (FV); five-year reading supported by primary text only for CBN CDD Regs 2023 reg 23 and MLPPA 2022 ss.8 (Gazette-layout copy); CBN AML Regs 2022 unverified; GAID Art 21(2) six-month rule for unmaterialised contracts (primary text, applicability open); NDPA s.24(1)(d) storage limitation.
3. **Options:** (a) adopt the inventory as a working reference only; (b) additionally add label rows (no periods) for the unlabelled identity tables via a reviewed migration; (c) wait for counsel before touching labels.
4. **Recommendation:** (a) now; (b) as a small separate reviewed migration after counsel Q18/Q23; **no universal five-year period and no deletion job**; minimise by design (provider history stores codes only; the backend persists no image).
5. **Risks:** a label read as policy; storage-limitation exposure for abandoned onboarding data (Art 21(2)); unlabelled records kept indefinitely by default.
6. **Implementable now:** nothing (label rows would touch the policy table; no period may be set).
7. **Founder approval:** adopt the inventory as a working reference; decide the clock start, maximums and treatment of abandoned onboarding data after counsel.
8. **Counsel:** which duty binds Chiuba versus VFD MFB (Q18, Q25); retention for abandoned/rejected onboarding (Q23); Art 21(2) applicability.
9. **Blocks:** not internal Stage 6 closure if recorded as pending decisions; blocks any retention job, expiry mechanism and the storage-period statement in access responses.

### B2-02 Identity correction
1. **Current position:** PROPOSED, CONDITIONAL. Mechanism built (controlled function, append-only history, name lock; hosted-verified in Stage 4); procedure drafted.
2. **Evidence:** the **original PDF** of CBN circular 001/053 (read as images): the "inconsistent details, onboarding shall cease immediately, customer may seek to update the BVN or NIN details" note concerns **new-customer onboarding by regulated institutions**; it **does not address correcting an already verified name**. Correction function and triggers (INH).
3. **Options:** (a) correction at the BVN/NIN source only; (b) Chiuba-side controlled correction as an exception with human review; (c) both, source first.
4. **Recommendation:** (c) as a **proposal**: the customer is directed to the BVN/NIN source for mismatches found at onboarding (this is what the circular supports); a post-verification correction by Chiuba is an exception that (i) records the request and the customer's evidence reference, (ii) preserves the original and corrected values (append-only history already does), (iii) needs `review_kyc` and `view_sensitive_identity`, a reason of at least 10 characters and a required audit write, (iv) is reviewed by a **second person when one exists** (none exists today; four-eyes is NOT claimed), (v) is refused and escalated when risk signals exist (recent device or PIN change, open fraud flag).
5. **Risks:** a single administrator changing a verified identity (account takeover); contradicting the partner's source of truth; no independent reviewer.
6. **Implementable now:** nothing new (the mechanism and audit exist); the risk-signal refusal step would be a code change that depends on the approved policy.
7. **Founder approval:** the principle and whether Chiuba may ever correct a verified name itself.
8. **Counsel/provider:** whether Chiuba (or only VFD MFB) may correct; what the partner requires.
9. **Blocks:** not internal closure (mechanism exists); blocks publishing the procedure to customers.

### B2-03 Customer access requests
1. **Current position:** PROPOSED. No intake, tracking, owner or deadline exists (FV: no request table).
2. **Evidence:** NDPA s.34 (access incl. storage period or criteria, copy, correction, erasure, restriction) as read; **no response deadline found** in the text read; tipping-off limits (MLPPA s.19, Gazette-layout copy).
3. **Options:** (a) manual, ticket-based process with an audit trail; (b) a built request record with timestamps and an export tool; (c) defer until counsel sets the deadline.
4. **Recommendation:** (a) as the minimum viable process now, as **documentation of a manual routine** (customer asks via support; step-up identity check; the controlled export of profile, consent, verification outcomes, correction history and a storage-period statement taken from the confirmed retention matrix; sanctions and STR information never disclosed; each step audited), moving to (b) after B2-03 is approved. **No deadline is stated to customers until legal review.**
5. **Risks:** disclosure to the wrong person; tipping-off; an undefined clock; inability to state storage periods while none is confirmed.
6. **Implementable now:** nothing (a dedicated ticket topic and request record are policy-dependent).
7. **Founder approval:** the framework; an owner; the deadline after legal review.
8. **Counsel:** deadline, extension and lawful restrictions; wording of disclosure limits.
9. **Blocks:** blocks offering access requests as a customer commitment; **blocks internal Stage 6 closure only if the founder treats an operational request process as mandatory internal scope** (recommended: classify as OV).

### B2-04 Consent versioning and withdrawal
1. **Current position:** PROPOSED. Consent is recorded as seven bundled rows at the identity step with a hard-coded version `1.0.0`; no withdrawal flow; no biometric-specific consent.
2. **Evidence:** the consent facts above (FV, CI); NDPA s.26 (controller proves consent; affirmative; informed of withdrawal; s.26(2) conditionality), s.35 (as easy to withdraw as to give), s.30 (biometric grounds); BVN Framework 2021 s.1.7 (customer consent for non-bank access to BVN data: a regulatory condition separate from the NDPA basis).
3. **Options:** (a) keep as is; (b) require a client-sent, server-validated version per purpose and add a withdrawal endpoint that records `withdrawn_at`; (c) separate evidence-of-authorisation records from consent-as-lawful-basis records.
4. **Recommendation:** (b) and (c) as a design **after** counsel states the lawful basis per purpose: consent only where it is the NDPA basis (liveness, marketing, possibly optional processing); the BVN consent recorded as a separate regulatory-authorisation record; sanctions/AML processing continues under legal obligation and is **not** conditional on or stopped by consent withdrawal; withdrawal restricts only the processing that rests on consent, and **does not delete** records that must be kept.
5. **Risks:** consent bundled with service access (s.26(2) tension); a withdrawal right that cannot be honoured for legal-obligation processing; the default version hiding what the customer actually saw.
6. **Implementable now:** nothing (policy-dependent).
7. **Founder approval:** the principle; D-S3-08 (still AWAITING).
8. **Counsel:** lawful basis per purpose, the biometric ground (Q19), BVN consent (Q27), bundling.
9. **Blocks:** blocks internal Stage 6 closure if consent controls are treated as mandatory internal scope (they are in the original scope: **recommend the founder decides B2-04 so this can be built**).

### B2-05 Identity audit records
1. **Current position:** PROPOSED. `identity_audit_logs` is empty and unused (FV); `audit_logs` is the system trail.
2. **Evidence:** audit coverage above (CI); provider-call history will be its own table (A3); consent events are **not** audited today.
3. **Options:** (a) keep `identity_audit_logs` dormant and use `audit_logs` plus the domain tables; (b) revive it as an identity-specific trail; (c) retire it.
4. **Recommendation:** (a). **Minimum evidence required, mapped to existing systems:** identity change → `profile_corrections` + required audit (exists); access request → request record + audit (needed with B2-03); consent event → `consent_records` + audit entry (**gap: add with B2-04**); erasure decision → `erasure_operations` + audit (exists); staff access → required intent audit with reason (exists for documents and corrections); provider interaction → provider-call history + audit events (in code; durable table pending A3); human review → `kyc_actions` + audit (exists).
5. **Risks:** a second trail splits evidence; the consent-audit gap.
6. **Implementable now:** nothing safe without B2-04 (the consent audit entry depends on that design).
7. **Founder approval:** keep dormant; add the consent audit with B2-04.
8. **Counsel:** none beyond retention of audit rows.
9. **Blocks:** nothing.



## REVISION 2b (2026-12-01): further GAID provisions read (primary text, NDPC site)
| Provision | What it says (short) | Effect on this record |
|---|---|---|
| **GAID Art 18(1)** | **consent is required**: (a) direct marketing; **(b) the processing of sensitive personal data**; (c) further incompatible processing; (d) a child's data; (e) transfer to a country without an adequacy decision; **(f) a decision based solely on automated processing producing legal or significantly affecting effects**. Art 18(2): a compliance audit return (CAR) must state whether the controller relies on consent for these activities | **The earlier "possibly consent" position on the liveness selfie is strengthened:** the GAID text says consent is required for processing sensitive personal data, and biometric data used to identify a person is sensitive personal data (NDPA ss.30, 65). Automated sanctions or liveness decisions with significant effect may also need consent under (f). **NDPA prevails over the GAID where they conflict (GAID Art 2); whether and how Art 18(1)(b) and (f) apply to Chiuba's activities is a counsel question (Q19, Q21), not a conclusion here.** Consent for sanctions screening and AML processing is **not** implied: those rest on legal-obligation candidates, and a customer's refusal cannot disable them |
| **GAID Art 36** | rectification is essential to accuracy; platforms must give an effective opportunity to rectify; **rectification to align with the person's NIN may not depend on an affidavit or a newspaper publication**; a data subject is not charged to correct a controller's input error; the controller must be able to evidence that the person had ample opportunity to verify data before it became permanent and must be able to audit sources of error | supports B2-02's principle that a mismatch with the NIN/BVN record is resolved against that source **without** documentary burdens, and requires Chiuba's correction path to be effective and auditable; the "ample opportunity to verify" evidence is a design requirement for the confirmation screens (not verified in the app) |
| **GAID Art 9** | controllers of major importance register per Schedule 7; categories UHL, EHL, OHL (annual CAR or annual renewal); notify significant changes within 60 days | applicability undetermined (counsel Q20) |
| **GAID Art 13** | the DPO compiles a **semi-annual data protection report** to management, forming part of the Record of Processing Activities (RoPA), including an assessment of privacy notices | there is **no RoPA and no DPO report**; applies if designated |
| **GAID Art 10** | periodic compliance audit with risk-based techniques | no compliance audit programme exists |
Still unread after this round: GAID Arts 12, 16 (remainder), 19 (remainder), 37, 41, 42, 44 and the schedules. **Mapping consequence:** add a **Record of Processing Activities** and a **privacy-notice review** to the build list (no implementation without founder and counsel direction).



## REVISION 4 — FOUNDER DISPOSITIONS FOR B2-01 TO B2-05 (2026-12-01)
**Correction first.** Revision 3 said consent recording is not audited. **That was wrong.** `recordConsents` already writes a `consents_recorded` audit entry (version, marketing flag, ip, device) and the existing withdrawal library writes `consent_withdrawn`; I misread a partial search. The real gaps are: the version is hard-coded `1.0.0` by the app and defaulted by the server; the seven consents are bundled in one action; no per-purpose version; no route for withdrawal; no biometric-specific consent. The audit statement is corrected in the decision pack below.

| ID | Disposition recorded (founder, 2026-12-01) | Status | Implemented now | Blocked |
|---|---|---|---|---|
| **B2-01** | Inventory accepted as a **working reference, not a final retention policy**. **No deletion is authorised. No universal five-year period is authorised.** Individual periods and clock starts stay unresolved where counsel or primary verification is needed. Legal holds and required records preserved | **APPROVED — working reference only** (no retention policy approved) | nothing (a label row for the new table was added with **no period**, see A3) | **BLOCKED — COUNSEL / FOUNDER**: retention periods, clock start, maximums |
| **B2-02** | **Source-first correction is the normal path.** BVN/NIN mismatches are corrected at the authoritative source where applicable; a Chiuba-side correction is an **exception** needing documented human review and evidence; verified attributes are never silently overwritten; the CBN onboarding circular is **not** presented as a complete rule for correcting an already verified name | **APPROVED — principle adopted** | nothing new (mechanism, history and audit already exist); documented below | **BLOCKED — COUNSEL**: whether Chiuba (versus the partner bank) may correct a verified name; no independent reviewer exists (four-eyes NOT claimed) |
| **B2-03** | **Interim manual, ticket-based access-request process approved** (below). **No statutory deadline invented**; the deadline is counsel-dependent; no unapproved route exposes identity records | **APPROVED — interim manual process** | documented procedure (no code) | **BLOCKED — COUNSEL**: response deadline, extension, lawful restrictions |
| **B2-04** | **Design direction approved** for per-purpose consent versioning and a withdrawal mechanism, **subject to lawful-basis and counsel review**; consent distinguished from authorisation and other bases; withdrawal does not delete records that must be retained; **no consent-dependent provider operation is activated until the basis is established**; the 469 historical rows are **never rewritten or backfilled** | **APPROVED — design direction only** | (1) the existing `consents_recorded` audit entry now also records **`version_defaulted_by_server`**, so a defaulted version is never mistaken for what the customer saw; (2) a **withdrawal route prepared and INERT** (`POST /consent/withdraw`): refuses unless `CONSENT_WITHDRAWAL_ENABLED=true` **and** the type is in `CONSENT_WITHDRAWABLE_TYPES` (default empty); it only sets `withdrawn_at`, never deletes, and the library still refuses the consents the code treats as required. Tests: `consent-records` (6), `consent-withdrawal-route` (6) | **BLOCKED — COUNSEL**: which consents are withdrawable and what continues under another basis; per-purpose versions need the lawful-basis answer (Q19, Q21, Q27); GAID Art 18(1)(b) says consent is required for sensitive personal data (counsel on its interaction with NDPA s.30) |
| **B2-05** | **`identity_audit_logs` stays dormant** unless a specific evidenced gap appears; no duplicate trail; consent audit events only as part of B2-04 | **APPROVED — keep dormant** | nothing (the consent audit events already exist) | none |

### Interim manual access-request process (B2-03; operational procedure, no code, no deadline)
1. **Intake:** the customer asks through Support (existing in-app Contact Support; use the topic "Account & Profile" until a dedicated topic is approved). The ticket is the **request record**: date received, requester, type of request (access, correction, restriction, erasure).
2. **Identity check before any disclosure:** the request must come from the signed-in account; for sensitive disclosure the customer repeats a step-up check (device and PIN). A failed or doubtful check ends in refusal and escalation; nothing is disclosed.
3. **Responsible handling:** one named staff member (the founder until roles exist) handles each request and records every step; no second person exists, so no independent review is claimed.
4. **Assembly (manual, from existing controlled routes only):** profile fields, consent records (type, version, time), verification outcomes, correction history. **Not disclosed:** sanctions screening, AML cases or STR information (tipping-off, MLPPA s.19), other people's data, secrets. **No identity document is shown through an unapproved route.**
5. **Storage-period statement:** only as far as the confirmed retention matrix allows; where no period is decided the response says the criteria used, not an invented period.
6. **Tracking and evidence:** the ticket plus an audit entry; completion date recorded; disputed or overdue cases escalated to the founder.
7. **Deadline:** **none stated to customers; counsel-dependent.** The process must not promise one.

### Decision packs: corrections to Revision 3
In the B2-05 pack and the "New evidence" list, replace "consent events are not audited (gap)" with: consent grant (`consents_recorded`) and withdrawal (`consent_withdrawn`, library only) **are** audited; the remaining audit gap is **access requests** (they need the ticket-based record above) and the absence of a withdrawal route in use.



## REVISION 5 — STAGE 6 INTERNAL-CONTROL COMPLETION (2026-12-01)
No founder disposition in Revision 4 is reopened; no contradiction and no new evidence against any of them was found. This revision completes the internal procedures and designs, verifies the implemented consent controls, and states each counsel dependency precisely.

### B2-01 Inventory and retention: counsel-dependent questions (the inventory remains a WORKING REFERENCE; no deletion; no universal five-year period)
Open retention questions, each needing counsel or primary verification, **none decided here**: (1) the period and clock start for the verified identity record and its evidence (end of relationship, closure of account, last transaction, or date of verification); (2) the reading and scope of any five-year requirement (provisional; counsel Q18, Q23); (3) the period for verification outcomes and for the new provider-call history (the retention label row has **no period**); (4) the lawful ground and period for liveness-derived outcomes (Q19); (5) the period for sanctions screening results, AML cases and STR drafts (MLPPA, tipping-off; Q22, Q25); (6) the period for consent records and for withdrawn consents; (7) the six-month destruction for a contract that does not materialise (GAID Art 21(2), now read; counsel on application to abandoned onboarding); (8) the period for support tickets that contain identity content; (9) backups: when erased data leaves them. **Preserved regardless:** the immutable ledger and audit trail, `legal_holds`, and any record a statute requires. Nothing here authorises a deletion job or a retention clock.

### B2-02 Identity correction: internal operating procedure (source-first; no legal authority claimed)
1. **Normal path: correct at the authoritative source.** If a BVN/NIN-derived name or date is wrong, the customer is directed to correct it with the issuing authority or the bank, then re-verify. The verified attribute in Chiuba is **never silently overwritten**.
2. **Exception path (Chiuba-side correction), only when the source route is genuinely unavailable or the error is demonstrably Chiuba's own (for example a transcription defect):** a support ticket records the request; the handler gathers evidence **without** asking the customer to send identity documents through an unapproved channel; the founder (the only person who exists to act) makes and records the decision with reasons; the change goes through the existing controlled correction mechanism so that the **history and an audit entry are written**; the customer is told the outcome in plain words.
3. **No independent reviewer exists, so four-eyes is NOT claimed.** The record states "single reviewer" until a second reviewer is appointed (founder).
4. **Not decided and not claimed:** whether Chiuba, as opposed to the regulated partner bank, is permitted to correct a verified name; whether GAID Art 36 (NIN-aligned rectification without an affidavit) applies to this record; the response deadline. **Counsel.** The CBN onboarding circular is not treated as a complete rule for correcting an already verified name.

### B2-03 Interim customer access-request process (manual, ticket-based; no statutory deadline stated or promised)
| Step | What happens | Record |
|---|---|---|
| 1 Intake | request arrives through Support (Contact Support, topic "Account & Profile" until a dedicated topic is approved) from the signed-in account; the ticket is the request record | ticket id, date received, request type (access, correction, restriction, erasure, objection) |
| 2 Identity verification | the request must come from the signed-in account; for disclosure of sensitive items the customer repeats a step-up check (device and PIN); a failed or doubtful check ends in refusal and escalation; **nothing is disclosed** | outcome of the check |
| 3 Logging and tracking | one ticket per request; status, owner and dates kept on the ticket; an audit entry on completion | ticket and audit entry |
| 4 Responsible handling | one named handler (the founder until roles exist); every step noted; **no independent review claimed** | handler and notes |
| 5 Assembly | manual, from existing controlled routes only: profile fields, consent records (type, version, time), verification outcomes, correction history. **Not disclosed:** sanctions screening, AML cases, STR information (tipping-off, MLPPA s.19), other people's data, secrets. **No identity document or number is displayed through an unapproved route** | list of items assembled |
| 6 Legal-review points (route to counsel before replying) | any request touching sanctions or AML content; a request that appears to come from a third party or an authority; erasure while a legal hold or a required record exists; a dispute; a request about biometric data; anything where the lawful restriction is unclear | decision note |
| 7 Escalation | doubtful identity, overdue or disputed case, or a legal-review point goes to the founder, then counsel | escalation entry |
| 8 Delivery or refusal | delivered in the app or to the verified contact on the account (the founder chooses the channel; **no new unapproved channel**); a refusal states a reason in plain words without revealing restricted information | delivery or refusal note |
| 9 Completion | ticket closed with the date and what was provided or refused; any correction or restriction logged | closure record |
**Deadline:** none is stated to customers; **counsel-dependent**. The process promises none.

### B2-04 Consent: verification and technical design
**Verified now (code, tests, hosted read-only):** `recordConsents` writes 7 rows (six required types plus marketing, marketing recorded as not accepted unless opted in) and a `consents_recorded` audit entry that now carries `version_defaulted_by_server`; `withdrawConsent` (library) refuses the consents the code treats as required, sets `withdrawn_at` only (never deletes) and writes `consent_withdrawn`; the only reference to it outside the library is the route `POST /consent/withdraw`, which returns 503 unless `CONSENT_WITHDRAWAL_ENABLED` is exactly `true` and refuses (422) every type not in `CONSENT_WITHDRAWABLE_TYPES` (default empty). 12 tests pass (6 library, 6 route). **Historical rows:** `consent_records` still has 469 rows with unchanged md5 `ad344018…ebd2e36` (not rewritten, no events fabricated).
**New primary-source reading (GAID Art 16 to 18, read from the NDPC copy):** the **controller determines the lawful basis** (Art 16(3)); where consent is relied on the controller must keep a record that guarantees accountability, make **withdrawal as easy as giving consent**, and ensure **refusal is not detrimental** (Art 17(6), (7)); where consent is required the data subject must have a **clear and explicit option to accept or to decline** (Art 17(9)); consent is required for processing sensitive personal data (Art 18(1)(b); counsel on interaction with NDPA s.30). **Consequence for Chiuba, for counsel:** the onboarding records seven consents in one action with the version supplied by the app (or defaulted by the server); whether that satisfies Art 17(7)(c) and 17(9) for the bundled items, and whether identity verification and liveness rest on consent, contract or legal obligation, is **not decided here** (counsel Q19, Q21, Q27).
**Technical design for per-purpose versioning and withdrawal (complete, NOT built beyond the inert route; waits for counsel):** one consent record per purpose carrying its own policy version; the screen presents each purpose with its own accept/decline where the lawful basis is consent; a changed text creates a **new version and a new grant event**, never an edit of an old row; withdrawal sets `withdrawn_at` on the active row and leaves history; withdrawing a consent triggers **only** the consequences counsel defines (stopping the consent-dependent processing, never deleting records that must be kept); the withdrawal route stays disabled until each type is listed by configuration **after** counsel names it withdrawable. The feature switch is **not** the decision: activation requires the written lawful-basis answer first.

### B2-05 Audit architecture
No evidenced audit gap requires `identity_audit_logs`; consent events are audited in the existing audit trail; the table stays dormant and no second audit system is introduced. The only audit gap found remains **access requests**, which the manual process records on the ticket and in an audit entry on completion.

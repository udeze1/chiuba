# Counsel brief — identity data retention, erasure and privacy (D-S3-05) — prepared 2026-11-30

**Purpose:** give qualified Nigerian counsel (data protection, anti-money-laundering and financial-services regulation) what they need to advise on retention periods and erasure for Chiuba's identity data. **Status:** prepared for the founder to send; **no legal period is stated here, nothing is implemented, and no deletion or anonymisation may occur before counsel's advice and the founder's policy approval.** Chiuba is a daily-money and group-savings platform; the launch market is Enugu; bank-account and wallet services are provided through a licensed partner (VFD); KYC uses the customer's BVN or NIN, a liveness selfie and sanctions screening.

## 1. What Chiuba holds (verified on the development database; production holds nothing yet)
| Category | Where | Form | Notes |
|---|---|---|---|
| BVN / NIN | `profiles` (36 BVN hashes now), `bvn_checks` (36), `nin_checks` (0), `identity_claims` (31), `identity_conflict_cases` (9) | a one-way fingerprint (today unkeyed SHA-256; a keyed fingerprint is planned). The number itself is never stored or logged | the fingerprint is how Chiuba stops one person registering twice |
| Verified name, date of birth, address, gender, occupation, photo URL | `profiles` | readable text; some are self-declared, not verified | |
| Provider evidence | `identity_verification` | provider reference, verified flags, liveness score | the selfie image is not stored |
| KYC decisions | `kyc_profiles`, `kyc_actions` | tier, status, who decided and why | |
| Sanctions screening results | `sanctions_checks` (67), `aml_cases` (3), STR reports | text and outcome | provider is currently a mock |
| Identity documents | `identity_documents` (44 rows), private storage bucket (0 files today) | file path and optional document number | higher tiers only; no real customer has Tier 2 or 3 (a technical switch to refuse them is planned) |
| Consent | `consent_records` (336) | policy version, device, IP, timestamps, withdrawal | the consent version defaults to 1.0.0 when the app sends none |
| Audit and administrator records | `audit_logs`, `admin_actions`, `events` | append-only | |
| Support attachments | private bucket `ticket-attachments` (21 files), `statements` (2) | files | may contain personal data |
| Backups | encrypted database and storage backups | full copies of the above | recovery value; also a retention question |

## 2. Retaining an identity claim versus retaining personal information (the central distinction)
- **Identity claim (the fingerprint plus the owner link):** its purpose is to prevent one BVN or NIN being used for two accounts. It is a derived identifier, not the number. It is kept while that purpose applies.
- **Personal information (name, date of birth, address, photo, phone, email):** needed to run the account and to evidence due diligence; subject to erasure requests when no legal obligation to keep it applies.
- **The two can need different treatment:** after a customer leaves, Chiuba may be required to keep KYC evidence, yet the customer may request deletion of personal details. If the claim is deleted, the same number could register again (a fraud and anti-money-laundering consideration); if it is kept, a derived identifier of the person remains.

## 3. What the existing erasure does today (so counsel can see the effect)
The database already contains an erasure framework (installed on the development database, never used: 0 erasures, 0 legal holds). Sequence for one customer: (1) `plan_erasure` lists what would change and what blocks it (a legal hold, open money or obligations, an open compliance case, or an unexpired retention period); (2) `execute_erasure` needs **two different people** (a requester and an approver) and a written reason, and refuses if blockers exist; (3) it calls `anonymise_personal_data`, which sets to empty the customer's **name, date of birth, gender, address, profile photo URL and occupation**, replaces the phone number with `deleted-<id>`, and clears the email; (4) it records an erasure operation (counts only, never the erased values) and an audit entry; (5) after a backup restore, `reapply_erasures` re-applies completed erasures.
**What it does NOT touch:** the BVN/NIN fingerprints on `profiles`, the **identity claim and its owner link** (so the number stays blocked from re-registration), `identity_verification`, `kyc_profiles` and `kyc_actions`, `sanctions_checks`, consent records, identity-document rows and files, the customer's account row, ledger and transactions, and audit rows. So after erasure an anonymised account still carries the fingerprint of the person's number. **Practical note:** because two different people are required, erasure cannot be executed today with a single administrator.

## 4. Existing retention policy rows (18; all provisional, none legally confirmed)
Financial records (`ledger_entries`, `transactions`, `str_reports`, `aml_cases`), audit evidence (`admin_actions`, `audit_logs`, `events`, `audit_discrepancies`, `provider_interactions`): a **placeholder baseline of five years minimum was entered as a working assumption only**; `security_events` 730 days, `operational_errors` 365 days, `application_logs` 90 days (placeholders); `profiles` and `users` classed as personal data with no period; `consent_records`, `identity_documents`, `notification_deliveries`, `device_tokens` with no class or period. **Missing rows:** `identity_claims`, `identity_conflict_cases`, `kyc_profiles`, `kyc_actions`, `identity_verification`, `bvn_checks`/`nin_checks`, `sanctions_checks`, storage objects (documents and support attachments), backups. Counsel is asked to confirm or replace every placeholder; we have not asserted any as a legal requirement.

## 5. Questions for counsel
1. **KYC and identity records:** what is the minimum retention period for KYC evidence, verification results and decision records, and from which date does it run (account opening, closure, last transaction)?
2. **Identity claims:** may Chiuba keep the owner-linked fingerprint after account closure to prevent duplicate registration; for how long; and does an erasure request override it? Alternatively should the link to the person be removed while a non-identifying block on the fingerprint remains?
3. **Personal data of closed accounts:** which fields must be kept for how long, and which must be anonymised on request; is the current anonymisation field list sufficient?
4. **Sanctions and suspicious-activity records:** statutory retention and any prohibition on telling a customer (tipping-off) that affects erasure responses.
5. **Identity documents and storage objects:** how long after approval or rejection may files be kept; may files be deleted while the decision record remains; what applies to support attachments?
6. **Audit records and administrator logs:** retention period; is anonymising personal fields inside append-only audit rows acceptable?
7. **Consent and biometrics:** is the liveness selfie biometric data under the applicable law; what consent text and record are required; is processing in memory without storage still processing; withdrawal handling.
8. **Backups:** how long may erased data remain in backups; is "re-apply erasures after a restore" an acceptable control?
9. **Keyed fingerprints:** does a keyed fingerprint of a BVN/NIN remain personal data; is the wording "we do not store your BVN" accurate and sufficient; please review the draft: "We do not store your BVN or NIN. We keep a one-way, secret-keyed fingerprint of it, used only to check that one identity is not registered twice. The secret key is stored separately from our database."
10. **Regulators and partner obligations:** what the Central Bank, the data-protection regulator and the partner bank require in addition, including breach notification timelines.
11. **Customer requests:** the process and time limits for access, correction and erasure requests, and who may approve them given that the erasure function currently needs two people.

## 6. Decision schedule the founder will complete after counsel's advice (periods intentionally blank)
| Data | Treatment (retain / anonymise / delete) | Period | Counsel confirmed | Founder approved |
|---|---|---|---|---|
| Ledger, transactions, STR, AML cases | retain | _blank_ | no | no |
| KYC decisions and verification evidence | retain | _blank_ | no | no |
| Sanctions results | retain | _blank_ | no | no |
| Identity claims (fingerprint + owner link) | _to decide_ | _blank_ | no | no |
| Name, date of birth, address, photo, phone, email | anonymise on lawful request | _blank_ | no | no |
| Identity documents (files) | _to decide_ | _blank_ | no | no |
| Consent records | retain | _blank_ | no | no |
| Audit and administrator records | retain | _blank_ | no | no |
| Support attachments | _to decide_ | _blank_ | no | no |
| Backups | _to decide_ | _blank_ | no | no |

## Addendum (2026-11-30, specification review) — corrections and added questions
**Separation of legal questions from technical recommendations.** Sections 1 to 4 are factual descriptions of the system. Section 5 and the questions below are the legal questions for counsel. Technical recommendations (the keyed fingerprint, protections for records, audit design) are the engineering team's proposals; they are **not legal advice** and counsel is not asked to approve their engineering, only their legal consequences.
**Correction to section 3: there are two deletion paths, not one.**
1. **`delete_user_account`** (the account-deletion route): sets the profile's name to "Deleted User" and clears the **BVN and NIN fingerprints**, address, date of birth, occupation and photo; clears the email, replaces the phone with a tombstone, marks the user deleted and closes the accounts. **It leaves the identity claim (fingerprint plus owner link), KYC decisions, consent, sanctions and document records.**
2. **`execute_erasure` / `anonymise_personal_data`** (the two-person erasure framework, never used): clears name, date of birth, gender, address, photo URL and occupation and replaces the phone; **it leaves the fingerprints on the profile** and everything else listed in section 3.
So after either path the identity claim remains and keeps blocking that number from registering again; after the first path the profile no longer carries the fingerprint, after the second it still does. Counsel is asked which behaviour is lawful and whether the two paths must be made consistent.
**Added questions**
12. **Identity conflict cases:** for how long may Chiuba keep the review record of two accounts disputing one identifier (it contains the fingerprint and both account identifiers), and what happens to it when one of the persons asks for erasure?
13. **Hosting location and cross-border transfer:** the development database is hosted in the European region (Ireland); production region is not yet chosen. What does Nigerian data-protection law and the regulator require for storing Nigerian customers' identity data or its derived fingerprints outside Nigeria, and for backups held on a founder's laptop and any off-site copy?
14. **Access by staff and providers:** what record of staff access to identity documents and records must be kept and for how long (Chiuba intends to record every sensitive read with a reason)?

## Addendum 2 (2026-12-01, finalised for sending) — three added questions from the Stage 4 work
These cover what Stage 4 built after the brief was first written. They are questions, not statements of what the law requires; nothing here has been decided and no retention period is proposed.
15. **Identity corrections:** Chiuba lets authorised staff correct a verified legal name or date of birth after a documented reason and evidence reference, keeping the old and new values in an append-only history that is not erased. Is keeping the before/after values lawful, for how long, and what must the customer be told? Does the history fall under an erasure request, and what applies when the correction was made by one person (a second reviewer is not yet appointed)?
16. **Money received before verification (restricted funds):** if a customer has not completed identity verification, Chiuba still records and credits money that has already arrived from the provider, but the customer cannot spend it until verification is complete. What are Chiuba's obligations and permitted options for such funds: how long may they be held, what must the customer be told and when, may they be returned to the sender or the customer's own bank account, what must be reported, and is anything different if the customer never completes verification, or if screening finds a match (tipping-off, freezing, reporting)?
17. **Liveness and image-match attempt evidence:** Chiuba keeps a permanent record of every liveness and image-match attempt (result, scores, which thresholds applied, provider mode, time) without storing the selfie. Is this biometric-related data under the applicable law; how long may or must it be kept; must failed attempts be kept or deleted; and what consent text covers each attempt (this extends question 7)?

**Delivery status: not sent.** Sending is the founder's action. Counsel's written answers are to be recorded in the central register; until then every retention, erasure, legal-hold and identity-record item stays BLOCKED on counsel and the interim behaviour in `CHIUBA_KYC_STAGE3_RETENTION_ERASURE_PRIVACY.md` applies. Total questions: 11 + 3 (addendum 1) + 3 (this addendum) = 17.


## Addendum 3 (2026-12-01): questions 18-24 from the Stage 6 B1 research — NOT SENT
Full wording and the source citations are in `CHIUBA_KYC_STAGE6_B1_REGULATORY_RESEARCH.md` section 7: (18) is Chiuba itself an FI under the CBN CDD and AML Regulations or does it rely on VFD MFB under CDD reg 20, and who owns the five-year duties; (19) which NDPA s.30 ground supports the liveness selfie and face match; (20) major-importance status, registration, audit returns, DPO and DPIA filing; (21) NDPA s.37 and sanctions or liveness holds; (22) what the CBN tiered-KYC and March 2026 instant-payments circulars require for Tier 1 and liveness; (23) retention maximum for rejected or abandoned onboarding evidence; (24) GAID effective date and NDPR status. The brief now holds 24 questions; delivery status unchanged: not sent.



## Addendum (2026-12-01, B1 round 2): new questions, NOT SENT
Counsel questions 25-29 and VFD questions V13-V16 are written out in `CHIUBA_KYC_STAGE6_B1_REGULATORY_RESEARCH.md` section 9.4. Counsel brief: 29 questions. VFD pack: 16 questions. In short: whether the 12 March 2026 CBN circulars bind Chiuba or only its partner bank (25); what the liveliness requirement demands and whether it requires matching to the BVN/NIN photograph, which no source read says (26); whether Chiuba's consent satisfies BVN framework s.1.7 (27); whether the 1 January 2027 data-localisation circular reaches identity and biometric data and the backend hosting (28); who performs NIBSS ICAD profiling within 24 hours (29); VFD's licence and consent model for BVN/NIN access (V13); which 2026 requirements VFD's service satisfies and what evidence it shares (V14); ICAD profiling responsibility (V15); server and sub-processor locations (V16). Delivery status unchanged: nothing has been sent to counsel or VFD.

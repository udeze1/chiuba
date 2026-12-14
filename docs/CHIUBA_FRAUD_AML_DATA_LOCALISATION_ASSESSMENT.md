# CHiUBA: Payment Data Localisation Gap Assessment

3 December 2026. Priority assessment 1. Research only; not legal advice. Nothing was migrated, moved or changed.

## 1. The requirement

**Official text (HIGH):** CBN circular PSS/DIR/PUB/CIR/001/004, 15 June 2026, paragraph 2: "All Financial Institutions and participants facilitating payments within Nigeria shall ensure that payments transaction data generated within Nigeria are stored and managed in Nigeria in accordance with data protection laws and regulations applicable in Nigeria", full compliance effective **1 January 2027**. Addressees include banks, microfinance banks, mobile money operators, switching and processing companies, payment solution service providers, super agents and "other licensed operators". The circular does not define "payments transaction data" or mention backups or logs. [Circular](https://www.cbn.gov.ng/Out/2026/CCD/CIRCULAR%20ON%20INTRODUCTION%20OF%20MARKET%20STRUCTURE%20REQUIREMENTS,%20DATA%20LOCALISATION,%20ULTIMATE%20BENEFICIAL%20OWNERSHIP%20DISCLOSURE,%20AND%20SYSTEMIC%20OVERSIGHT%20MEASURES%20IN%20THE%20NIGERIA%20PAYMENTS%20SYSTEM.pdf)

**Reported FAQ (LOW):** [The Sun, 17 November 2026](https://thesun.ng/cbn-sets-strict-rules-for-third-party-storage-of-payment-data/) reports an updated CBN FAQ. **The official FAQ was not located or read.** As reported:
- Covered: data generated, collected, processed or stored in connection with initiating, authorising, processing, clearing, settling or reconciling a payment, including amounts, times, references, payer and beneficiary details, account or wallet identifiers, channel, status, verification, dispute and audit records, settlement records, transaction logs, audit trails, reporting databases, backups, replicas, disaster recovery, archives, warehouses, operational telemetry, diagnostics, fraud-monitoring data and security logs.
- A local primary system is not enough; backup, DR and replicas must also be in Nigeria.
- Cloud and third parties allowed if Nigerian control is kept over the whole lifecycle; contracts must preserve regulator access and audit.
- Offshore remote support is reported to need CBN approval and must not cause offshore copies.
- The licensed or participating institution stays answerable; no grace period or grandfathering reported.

**Separate regime (HIGH):** NDPA 2023 ss.41-43 restrict transfers of **personal data** out of Nigeria (adequacy, or a listed condition such as contract necessity or informed consent), with the basis recorded. Meeting NDPA transfer conditions does not satisfy a localisation rule, and the reverse.

## 2. Is Chiuba in scope?

| Route | Assessment | Status |
|---|---|---|
| Direct, as a "participant facilitating payments" | The wording is broader than "licensed institution"; Chiuba initiates payments and keeps the per-customer ledger. The addressee list ends in "other licensed operators" | UNVERIFIED (counsel) |
| Indirect, as VFD's technology provider or outsourced party | Likely to be passed down by contract if Chiuba holds data VFD answers for | UNVERIFIED (VFD; no agreement) |
| Both | Plausible. **Design assumption recommended: treat Chiuba's payment data as in scope** until counsel and VFD say otherwise | PROPOSED |

VFD is directly addressed as a microfinance bank. It remains responsible for its own data; whether it also answers for Chiuba's ledger copy is open.

## 3. Current state

Chiuba-dev (Supabase, AWS **eu-west-1**, Ireland) is a **development** project; the founder confirmed on 22 November 2026 that no production environment exists (`INFRASTRUCTURE_ARCHITECTURE.md`). The published Privacy Policy states the database and hosting are in Ireland (line 127).

**What this means:** there is no evidenced production payment data to migrate today. The date is chiefly a **launch design gate**. This refines the urgency stated in the Phase 2 report. It becomes immediate if any real person's payment activity is in a hosted or backup copy.

| Store or service | Payment data? | Location evidence | To verify |
|---|---|---|---|
| Supabase database and Auth | Yes (ledger, transactions, cases, logs) | eu-west-1 | Whether any record is a real person's real payment (some development profiles are not test-named) |
| Storage: statements, ticket attachments | Yes or likely | same project | Contents |
| Storage: avatars, identity documents | No payment data seen; personal data | same; 0 objects at last register | NDPA transfer basis |
| Hosted Supabase backups, platform logs | Would be | Hosted backups absent (open blocker); log location not checked | Provider documentation |
| Encrypted manual dumps | Yes (development) | Founder laptop and personal OneDrive (`BACKUP_REGISTER.md`) | Physical and cloud region; not acceptable as a production pattern without confirmation |
| Backend and admin dashboard hosting | Processes payments | No host chosen; run on developer machines | Choose in-country |
| Termii (SMS, email) | Messages may carry amounts | API host `api.ng.termii.com`; storage location unverified | Contract and data location |
| Expo push | Notification text may carry amounts | Location unverified; likely offshore | Content minimisation or alternative |
| AI provider integration | Could receive payment context | Real provider off; mock | Keep off for payment data until assessed |
| Netlify website | Not expected | Static site | Confirm no payment data in links or logs |
| VFD | Yes | Unverified | VQ-F11 |
| Developer tools, local test databases | Test data | Laptop | Never load real data |

## 4. Where production would need to be (if in scope and the reported FAQ is correct)

Database primary, replicas, point-in-time and logical backups, DR site, archives, application and security logs, audit trails, fraud and AML data, statement files, support attachments containing payment details, and any warehouse or analytics copy: **all in Nigeria**, with encryption keys under Chiuba or in-country control and a written rule for vendor remote access.

## 5. Options

| Option | Description | Strengths | Weaknesses and dependencies |
|---|---|---|---|
| A. Nigerian-resident production stack | Production Postgres and the Supabase-compatible services (self-hosted) or an equivalent, in a Nigerian data centre or an in-country cloud region, two sites for DR | Clear position; keeps the existing Postgres ledger design | Operating burden for a solo founder; provider selection; cost |
| B. Split | Payment data in Nigeria, non-payment data offshore | Keeps some managed services | The reported scope (logs, telemetry, security data) leaves little to split; complex |
| C. VFD-hosted ledger of record | Move system of record to VFD | Less hosting | Contradicts the architecture; unverified capability; not recommended |
| D. Written confirmation of non-scope | Counsel or CBN position | Could keep current hosting | Not a plan; cannot be assumed |

Search of provider documentation found **no Nigerian or African Supabase project region** ([regions](https://supabase.com/docs/guides/platform/regions)); an AWS Lagos Local Zone exists but managed RDS did not appear available there ([features](https://aws.amazon.com/about-aws/global-infrastructure/localzones/features/)). Both need confirmation with the providers.

## 6. Recommended direction (not approved)

1. Do not put real customer payment data into the EU project.
2. Plan production as Option A; choose a host only after counsel and VFD answer.
3. Keep Chiuba-dev as development with synthetic data only.
4. Require data-location facts from every vendor before production.

## 7. Migration dependencies (for a later authorised programme)

A schema that can be rebuilt reproducibly (the untracked baseline risk and release-line reconciliation, RL-1..11, are prerequisites); Postgres 17 features and extensions; RPCs, triggers and row-level security; authentication users and the SMS hook; storage buckets; secrets and PIN pepper handling; hosted backup and tested restoration (open blocker); scheduled jobs; transaction protection; cutover and reconciliation evidence.

## 8. Questions

Counsel: is Chiuba a participant under paragraph 2; what is the official FAQ and does it bind; does development or test data count; does NDPA contract necessity cover any offshore copy of non-payment data.
VFD: what does VFD require of Chiuba's data location and evidence; does VFD offer or mandate hosting; what must remote-support and vendor contracts contain; what attestation does VFD give CBN about partners.

## 9. Evidence needed to close the gap

Official FAQ; counsel position; VFD written requirement; data-flow map; vendor location statements; production architecture showing every copy; restoration test in country.

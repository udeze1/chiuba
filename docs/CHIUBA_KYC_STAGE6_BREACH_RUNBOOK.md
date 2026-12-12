# CHIUBA KYC Stage 6 — Personal data breach response runbook: PROPOSED DRAFT (2026-12-01)
**Status: PROPOSED. NOT EXERCISED. No notification channel has been verified.** This is a practical working runbook, not a legal opinion. It reflects what the system can actually detect today, names the gaps, and preserves the statutory clocks as written in the sources read. **No named role holder exists** (founder to appoint); roles below are functions, not people. Evidence classes: FV freshly verified, CI code inspection, INH inherited, PC proposed (does not exist).

## 1. Statutory requirements (verified from the Act and GAID text read; applicability and interpretation are counsel questions)
| Requirement | Source | Text as read |
|---|---|---|
| Processor to controller | NDPA s.40(1) | a processor notifies the controller on becoming aware, describing the nature, categories and approximate numbers |
| **Controller to the Commission: within 72 hours** of becoming aware of a breach **likely to result in a risk** to rights and freedoms | NDPA s.40(2); GAID Art 33(1) | notify and, where feasible, describe nature, categories and approximate numbers of data subjects and records |
| **Data subjects: immediately** where the breach is likely to result in a **high risk** (fraud, identity theft, exposure of sensitive data), in plain language with advice; a public communication if direct notice is disproportionate | NDPA s.40(3); GAID Art 33(2)–(3) | "immediately" |
| Notice contents | NDPA s.40(4); GAID Art 33(5)(a)–(h) | circumstances; date or period; description of the data involved; assessment of risk of harm; estimate of individuals at real risk; steps to reduce harm; steps taken to notify individuals; a named contact |
| Earlier information to authorities where containment helps | GAID Art 33(4) | immediate information where it may help contain imminent national-scale or sectoral breaches |
| The Commission may publish a communication | NDPA s.40(5) | where it considers the steps to inform data subjects inadequate |
Other clocks that may be triggered (**counsel to confirm**): AML/CFT reporting obligations if suspicious activity is involved (the Money Laundering Act text read: reporting "immediately" and a written report within 24 hours); CBN or partner-bank notification duties under contracts (unknown; VFD MFB). Tipping-off restrictions limit what may be said to a customer about screening or reports (MLPPA s.19, Gazette-layout copy). **Awareness** (when the 72 hours begin) is an interpretation question: counsel.

## 2. What the system can detect today (honest inventory)
| Capability | State |
|---|---|
| Critical audit-write failure pages every active administrator, throttled once per 15 minutes per kind; `audit_fallback_replay` job paging | **IMPLEMENTED, unit-tested (9 focused tests re-run today: pass). Delivery to a person over a real channel is NOT verified; no recipient or channel configured.** |
| Scheduled-job failure alerting (essential jobs) | implemented; same delivery limitation |
| `kycAlert` operator alerts for KYC problems (log-level) | INH; log only |
| Sanctions re-screening job now fails visibly when nothing was genuinely screened | **IMPLEMENTED and tested (Priority 1)** |
| Provider-call unresolved/late/duplicate/interrupted audit events | **IMPLEMENTED and tested (Priority 5)**, in the audit trail; no alert routing |
| Append-only tables, RLS, privilege checks (`has_table_privilege`) | verified for key tables; **the owner and superuser can alter append-only tables** |
| Access logging of staff reads of sensitive identity data | reason-gated, audited for existing routes (INH); provider-history read route is a proposal (PC) |
| Detection of mass or abnormal export of identity data | **NOT BUILT** |
| Detection of credential or key compromise | **NOT BUILT** (no key rotation or revocation playbook; no session or device revocation exists) |
| Client-side leak detection (device) | none |
| Host/cloud platform security alerts | **unknown** (production host undecided) |

## 3. Roles (functions; no person is appointed)
Incident lead (decides, owns the clock); Engineering responder (contain, preserve evidence); Compliance/data protection function (risk assessment, notices; **DPO obligations undetermined: Q20**); Founder (approves external notices); Counsel (external, if engaged); Partner/provider contacts (VFD MFB once a contract exists). **Gap: all functions are currently the founder.**

## 4. Workflow
| Phase | Action | Output / evidence |
|---|---|---|
| 1 Detect | Any alert, report from staff, customer, partner, researcher or monitoring. **Record the time of first awareness** | incident record opened: id, time aware, reporter, source |
| 2 Triage (target: within hours) | Is personal data involved? what kind (identity numbers, names, selfie or scores, documents, credentials)? which systems? ongoing? Classify: **Level 1** no personal data / no risk; **Level 2** personal data, risk to individuals possible; **Level 3** likely **high risk** (sensitive or identity data, fraud/identity-theft potential) | classification with reasons |
| 3 Contain | stop the cause: revoke or rotate the credential or key, disable the route or feature, take the host out, block the actor, freeze affected accounts; **no deletion of evidence**; note that **session/device revocation and a key-rotation procedure do not exist today** (PC) | actions with timestamps |
| 4 Preserve evidence | snapshot logs, audit rows, database state (read-only), backups' identifiers; hash and store off-system; legal hold for affected scope using `legal_holds` (user or all_evidence) | evidence list with hashes |
| 5 Investigate | scope: which data subjects, which fields, from when to when; root cause; whether data left the system; whether provider or partner involved | scope estimate (counts), timeline |
| 6 Risk assessment | per NDPA s.40 and GAID Art 33(2): risk to rights and freedoms? **high** risk (fraud, identity theft, exposure of sensitive data)? | written assessment, decision-maker, time |
| 7 Notify the Commission | if risk is likely: **within 72 hours of awareness**; content per GAID Art 33(5)(a)–(h); channel and form as prescribed by the Commission (**not verified**: counsel/NDPC) | submitted notice, proof of submission |
| 8 Notify data subjects | if **high risk**: **immediately**, plain language, protective advice (for example be alert to phishing, check accounts, contact support); a public communication only if direct notice is disproportionate; **no tipping-off content about screening** | notice text, recipients, delivery proof (**no verified delivery channel exists**) |
| 9 Other notifications | partner bank/provider (contract), regulators or law enforcement as counsel advises; AML channel if suspicious activity is involved | records |
| 10 Recover | restore safe service, rotate secrets, verify integrity (reconciliation, hash chain, backups), monitor for recurrence | verification record |
| 11 Review | lessons learned within a stated period (founder to set), update controls and this runbook; record residual risk | post-incident report |

## 5. Notice template skeleton (for the Commission; matches GAID Art 33(5))
(a) circumstances of the loss/unauthorised access/disclosure; (b) date or period; (c) data involved; (d) risk-of-harm assessment; (e) estimate of individuals at real risk; (f) steps taken to reduce harm; (g) steps taken to notify individuals; (h) name and contact of the responsible person. **A person must complete and approve each notice; nothing is pre-filled with facts.**

## 6. What has NOT been done (do not claim otherwise)
- **No breach exercise or tabletop has been run.** The audit-paging code path is unit-tested only; **no message has been delivered to a real person**; alert recipients, channel and thresholds are undecided (founder).
- No named incident lead, DPO or deputy; no after-hours cover.
- No pre-approved contacts at the Commission or partner bank; the Commission's prescribed notification form and channel were not verified.
- No detection for mass export, key compromise or anomalous staff access; no key-rotation or revocation procedure; no incident record store (a spreadsheet or document would do; none is designated).
- Contractual breach-notification terms with VFD/processors do not exist (DPA pending).

## 7. Smallest next steps (all founder-dependent)
Name the incident lead and a deputy; supply alert recipients and a channel and run a delivery test to a real person (condition to verify the paging); decide the retention of incident records; run one tabletop using section 4 with a synthetic scenario (for example a leaked service-role key); draft processor breach terms for the DPA.



## REVISION 2 (2026-12-01): additions after further primary-source reading and inspection
**Source round 3.** Read from primary text: **NDPA ss.32, 41, 43, 44** (third-party copy of the Act) and **GAID Arts 20, 21, 29, 43, 45** (NDPC site). **Not obtained:** the CBN's own copy of the **AML/CFT/CPF Regulations 2022** (the CBN laws page loads its list by script; an attempt to call the site's undocumented data endpoint was **denied by the environment's permission control and was not retried or worked around**; search found only the CBN listing, reference FPR/DIR/PUB/CIR/001/052, dated 20/06/2022 versus a 20 May 2022 gazette date in the CBN annual report) and the **12 March 2026 circular PDFs** (repeated searches found only law-firm, news and CBN-website summaries). **Liveness remains unconfirmed from primary text; no source requires selfie-to-ID matching.** Still unread: GAID Arts 8 (partly read), 9, 12, 13, 16, 18, 19, 36, 37, 41, 42, 44 and the schedules.
**New verified provisions (primary text; applicability to Chiuba is counsel):**
| Source | What it says (short) | Meaning for Chiuba |
|---|---|---|
| NDPA s.41(1)-(2) | no transfer out of Nigeria unless the recipient is subject to a law, binding corporate rules, contractual clauses, code or certification affording adequate protection, or a s.43 condition applies; **the controller must record the basis and the adequacy** | any provider, host or backup outside Nigeria (the dev project is in an EU region) needs a recorded transfer basis; none is recorded |
| NDPA s.43(1) | alternative bases: consent after being told the risks; contract necessity; sole benefit; public interest; legal claims; vital interests | a recorded choice is needed per transfer |
| NDPA s.44 | controllers of major importance register with the Commission within six months of commencement or of becoming such: name and DPO, data categories and numbers, purposes, recipients, **countries of transfer** | undetermined whether Chiuba is of major importance (GAID Art 8 factors read; threshold set by the Commission): counsel Q20 |
| NDPA s.32 | a DPO with expert knowledge, employee or contractor, advises, monitors compliance, is the contact point for the Commission | no DPO exists; applies only if of major importance |
| GAID Art 21(2) | if a pre-contract due-diligence basis is used and the contract does not materialise, the data **"shall be destroyed within six (6) months unless there is a justifiable ground to archive"** for legal claims | abandoned or rejected onboarding data: whether this applies to Chiuba onboarding, and whether AML record-keeping is a justifiable ground, is counsel (Q23) |
| GAID Art 29 | schedules for security monitoring (training, certifications, software updates, database vulnerability tests, hardware, authentication checks, encryption reviews, QA), **vetted and certified by a certified information security officer** | no such schedule or certifying officer exists |
| GAID Art 43 | emerging technologies (AI, IoT, blockchain): respect not being subject to solely automated decisions, the right to be forgotten (consider tokenisation), safeguards for sensitive data | relevant to automated liveness/sanctions decisions and any future AI use |
| GAID Art 45 | cross-border transfer governed by NDPA Part VIII; Schedule 5 explains adequacy pending Commission instruments | as s.41 |

**Selfie and identity-image path: updates.** (1) **Device cleanup:** the liveness screen now removes the prepared photo from the app cache whenever the customer leaves the screen for any reason (it previously did so only on success or a non-retryable failure). **Implemented in the main-tree app and type-checked; NOT device-tested** (the device test checklist remains OV); a force-quit or crash cannot run the cleanup. (2) **Support attachments:** customers may attach PNG, JPG or PDF (type allowlist only; content is not inspected or classified); files go to the private `ticket-attachments` bucket, ownership is validated, signed links last 15 minutes, staff reads of private files go through the audited, reason-gated route (CI); **no retention or minimisation rule exists for attachments** (12 attachment records: 9 PNG, 3 PDF; 24 stored objects including test probes). A customer could attach an identity image, so attachments are within the identity-data scope. (3) **Hosting and proxy logs:** cannot be inspected: no production host exists. (4) **Provider retention:** unknown (no provider). The conclusion is unchanged: **backend code and database persist no image or template; end-to-end non-retention is not established.**

**S56-08 implemented (Task 3).** A provider outage is a distinct retryable state: no sanctions hold, no clearance, throttled operations alert, bounded provider retry, no refreshed screening window; a genuine (even malformed) match keeps the hold, AML case and STR. **Delivery of the alert to a person remains unverified.** This lowers DPIA risk R4 (wrongful hold) and adds the alert to the breach-runbook detection inventory.



## REVISION 3 (2026-12-01): remaining GAID reading, source status, AML role analysis, consistency review
**Source status.** Additional GAID text read from the NDPC copy: **Art 12** (DPO position: engaged in all issues, resourced, independent, reports to management, contactable by data subjects, confidentiality, no conflict of interest), **Art 37** (portability applies where the basis is consent or contract, **not** where processing rests on another legal ground, and does not override erasure limits or contract performance), **Arts 41, 42, 44** (data ethics; global best practice on data ethics; emerging-technology safeguards). **GAID is now read except** the remainder of Arts 16 and 19 and the schedules (Schedule 7 registration notice, Schedule 5 adequacy note, Schedule 1 principles), which are listed as unread. **Still not obtained:** the CBN's own copy of the **AML/CFT/CPF Regulations 2022** and the **12 March 2026 circular PDFs**: searched again through ordinary web search only (no undocumented endpoint, no permission bypass); results are the CBN's laws-page listing (script-rendered), law-firm and news summaries. **Implication:** CBN retention, tipping-off and reporting wording for FIs in the 2022 Regulations, and the circular's exact liveness wording and scope, remain **unverified**; liveness is **not confirmed mandatory** and **selfie-to-ID matching is not shown to be required by any source**.
**Primary versus secondary, this record:** primary text read: NDPA (third-party copy), GAID (NDPC), CBN CDD Regulations 2023, CBN circular 001/053 (original PDF as images), CBN BVN Framework 2021 s.1.7, CBN circular PSS/DIR/PUB/CIR/001/004, MLPPA 2022 (Gazette-layout copy hosted by a third party). Secondary: everything about the 12 March 2026 circulars and the 2022 AML Regulations.

**AML/CFT/CPF: what Chiuba's actual role means for engineering (no standalone policy).**
| Control area | What must exist | Who is responsible (open) | What Chiuba can build or already has |
|---|---|---|---|
| Customer due diligence | verified identity before tiering; consistent data; periodic refresh by risk | **Chiuba or VFD MFB: unresolved** (CDD Regs reg 20(2): ultimate responsibility stays with the relying institution) | BVN/NIN lookup, name lock, evidence guard (built); **no scheduled CDD refresh** (CDD Regs reg 23 cycles 12/18/36 months) |
| Screening and monitoring | sanctions screening at onboarding and periodically; transaction monitoring | same question | screening fail-closed, outage-safe, re-screening job (interval not approved); fraud/AML pipeline (inherited) |
| Escalation and suspicious-activity handling | AML case, STR, reporting without tipping off within the statutory time | the regulated entity; counsel on Chiuba's status | match path creates AML case and STR draft; filing workflow to the NFIU unverified; MLPPA s.7 says immediately and a written report within 24 hours (Gazette-layout copy) |
| Record keeping | keep and be able to reconstruct; never destroy required records | same | immutable ledger and audit; provider-call history table; **no deletion job** |
| Tipping-off | do not reveal reports or screening | all staff and the customer-facing layer | neutral wording and tests (no "sanction/screen" text) |
| Division of responsibility | a written allocation between Chiuba and VFD MFB | **founder and counsel; VFD contract (not signed)** | nothing can be built until it is decided |
Counsel questions remain open (Q18, Q20, Q22, Q25, Q26, Q28, Q29). **Nothing here is a legal conclusion.**

**Consistency review of the Stage 6 set (DPIA, runbook, mapping, B2, credential design).** Changes needed and made: (1) DPIA risk R4 (wrongful hold) is lowered by S56-08 and R7 (duplicates) by the applied table and store (activation pending); (2) the mapping's consent row now records that consent **is audited** and withdrawal is **prepared and inert**; (3) the runbook's detection inventory lists the sanctions-outage page and the provider-history failure audit (delivery still unverified); (4) the device checklist now includes the photo-cleanup change (not device-verified); (5) the credential design and test plan now name the durable store (`KYC_PROVIDER_HISTORY=durable`) as a precondition for paid-call reconciliation; (6) every document keeps the same status vocabulary and points to the central register.

**Applicability indicator, GAID Schedule 7 (NDPC text, read now).** The Schedule lists **"Financial"** among the sectors of data controllers and processors of major importance and classifies them into UHL, EHL and OHL by factors, **any four of which suffice**. The Ordinary-High Level factors are: (a) sensitivity of the data; (b) inherent vulnerability of data subjects; (c) high risk if processed in a systematic or automated manner; (d) processing the personal data of **over 200** data subjects through technology under its control or a service contract; (e) the need for adequate technical and organisational measures; (f) the need for standardised certifications. **On the face of these factors, a financial-sector controller that processes biometric (sensitive) data automatically for more than 200 people appears to meet at least four OHL factors.** This is an **indicator, not a conclusion**: designation is the Commission's, applicability to Chiuba's legal entity and licence position is counsel (Q20), and Chiuba-dev holds only synthetic customers today. If designated, NDPA s.44 registration, s.32 / GAID Art 11-12 DPO, GAID Art 9 annual renewal or compliance audit return, Art 13 semi-annual DPO reports and a Record of Processing Activities would follow; **none exists**. Still unread: Schedules 1 and 5 and the remainder of Arts 16 and 19.

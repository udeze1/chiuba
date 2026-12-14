# CHIUBA KYC Stage 7: operations, review and customer support (2026-12-02)

**Authority:** the founder decisions stay in `CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md` (the central register); this document is **evidence and working procedure only**. Nothing here is a new founder decision, a legal position or a regulatory claim. Wherever a number, a role or an approval is needed and none exists, this document says so instead of inventing one.
**Operating assumption (founder-led):** one person operates the system (the founder, acting as the only administrator and the only reviewer). There is **no second reviewer, no support team, no compliance officer, no data-protection officer**. Four-eyes is **not claimed anywhere** (D-K4 interim single-person policy; B2-02). Every procedure below works for one person and says where a second person would add control once one exists.
**Scope of work done:** inspected Stages 1 to 6 evidence, classified every Stage 7 requirement, wrote the procedures, and built the one missing internal tool (the daily exception report). No migration, schema change, provider call, hosted write, production change, staging, commit, push or deployment.

Code location note [CORRECTED 2026-12-02]: the KYC **source code and tests** (Stage 2 committed; Stage 3 to 8 uncommitted) live only in the worktree `C:\Users\DELL\chiuba-integration\backend`; the **Stage 3 to 6 migration files** (`20261203100000` to `20261203180000`) live only in `C:\Users\DELL\chiuba\supabase\proposed` (untracked) and are absent from the integration worktree; the **documents and the founder register** live only in `C:\Users\DELL\chiuba\docs` (untracked). The checked-out branch of `C:\Users\DELL\chiuba` (`expo-sdk-57-upgrade`) does **not** contain the Stage 2 to 8 KYC code.

---

## 1. Inspection: classification of every Stage 7 requirement

Classification codes: **A** already implemented and verified · **B** implemented, not verified · **C** partially implemented · **D** documentation or procedure required · **E** genuinely missing · **F** blocked by an external dependency.

| # | Requirement | Classification | What exists (evidence) | Gap closed in Stage 7 | What remains |
|---|---|---|---|---|---|
| 1 | Failed-verification management | **C**, **D** | Provider failure never approves (422/500, nothing granted): `onboarding-state` tests; sanctions outage is a retryable 503 with no hold (S56-08); provider history table `kyc_provider_interactions` installed on Chiuba-dev (A3), durable store implemented but **not enabled** (`KYC_PROVIDER_HISTORY=durable` unset) | Procedure P1; the daily report lists attempts that started but never finished and attempts that finished unavailable/ambiguous | enabling durable history and a hosted end-to-end write need founder approval (OV); alert delivery unverified (OV) |
| 2 | VFD escalation and follow-up | **D**, **F** | 16 VFD questions (V1–V16) and a test plan V-01–V-23 documented, **unsent**; no VFD channel or contact exists in the repo (KYC-21) | Procedure P2 (what to record, what to send, how to follow up, with a log template) | the channel, the contact, the response and any service-level terms are an external dependency (ED, X-VFD-01 to 06) |
| 3 | Duplicate identity conflict review | **A** (tooling) / **C** (cases) | `identity_conflict_cases`, `GET /admin/review/identity-conflicts`, `…/:id`, `…/:id/resolve`; assignment of a disputed identity is refused for **every** caller (`independent_review_required`, route and database function); `keep_existing` allowed; 7 legacy synthetic cases still open (D-A6 deferred: independence not confirmed) | Procedure P3 | the 7 legacy cases stay open until the founder confirms the disposition (they are mock test accounts, not customers); a genuine disputed-ownership assignment needs an independent reviewer who does not exist (OV) |
| 4 | Rejected-onboarding handling | **A** (tooling) / **D** | `POST /admin/kyc/:id/reject` needs `review_kyc`, reason required, atomic via `apply_kyc_decision`, emits `kyc_rejected` (notification IG-03 carries the reason), audited | Procedure P4; the report lists rejections with no recorded reason | wording of the customer message is the existing template (not re-reviewed here); no customer re-submission SLA exists (not invented) |
| 5 | Manual identity review | **A** (tooling) / **D** | `GET /admin/kyc/pending`; `GET /admin/kyc/:userId/documents` (needs `review_kyc` **and** `view_sensitive_identity`; access record persisted **before** any data is served, fails closed 503); `PATCH …/documents/:id/review`; approval requires a verified BVN or NIN plus a verified selfie, a reason of at least 10 characters; Tier 2 and 3 refused in route and database | Procedure P5 | single-person review (four-eyes not claimed); no pending-expiry/refresh state exists (KYC-09, see section 6) |
| 6 | Customer notification and communication | **A** (templates) / **D** | notification events for approval (IG-02), rejection (IG-03); sanctions-held customers get neutral wording (no tip-off, tested); outage messages are plain and code-free (tested) | Procedure P6 (what may and may not be said) | delivery to a real device/mailbox is OV; no support staff exist, so replies are the founder's |
| 7 | Identity correction request handling | **A** (control) / **D** | `POST /admin/kyc/:id/identity-correction` needs `review_kyc` + `view_sensitive_identity`, a supported field, a value, a reason and an evidence reference; an administrator cannot correct their own identity; append-only correction history; verified name/DOB read-only to the customer (`VERIFIED_IDENTITY_LOCKED`); B2-02 internal correction procedure already written (single reviewer) | Procedure P7 ties intake, source-first rule and the route together | whether Chiuba (rather than the BVN/NIN source) may correct a verified name is **BLOCKED — COUNSEL** (B2-02); enhanced controls (daily per-administrator count with alert, weekly founder list) are **not built (OV)** |
| 8 | Suspicious or inconsistent identity records | **C**, **D** | sanctions hold cannot be released by ordinary approval (route 409 and database guard); divergence between the verification record and the profile copy is a 409 `IDENTITY_UNDER_REVIEW`; fraud flags and AML cases exist in other layers | Procedure P8 | the sanctions provider is not chosen (S56-07); a confirmed match handling (AML/STR) is a compliance process the founder owns with counsel |
| 9 | Administrative review and approval records | **A** | `kyc_actions` (append-only), `audit_logs`/`admin_actions` intent-first records for document access and review, correction history, two-person erasure with both people named; `identity_audit_logs` kept dormant by decision (B2-05) | Procedure P9 (what record proves what, where to find it) | none for internal scope |
| 10 | Daily exception monitoring | **E** (was missing) | no read-only operator view across sanctions holds, pending items, open conflicts, unfinished provider attempts, unreplayed audit records existed | **Built:** `backend/src/lib/kycDailyExceptions.ts` + `backend/scripts/kyc_daily_exceptions.ts` (read-only, no personal data, unreadable sections reported as unknown not zero); tests in `tests/auth/kyc-stage7-8-integrated.isolated.test.ts` | the script has not been run against a hosted database (credentials are not in this worktree); first hosted run is an OV step for the founder |
| 11 | Incident response and complaint handling | **C**, **D** | breach runbook (`CHIUBA_KYC_STAGE6_BREACH_RUNBOOK.md`, proposed, **not exercised**); support tickets, SLA engine and Feedback Centre exist (Layer 17, frozen) | Procedure P10 (identity-specific incident and complaint routing) | runbook tabletop (OV); regulator/NDPC contact decisions are counsel/founder (DPIA not filed) |
| 12 | Practical procedures for the initial team | **D** | — | this document: one operator, one daily routine (section 3), one weekly routine, an escalation ladder that ends at the founder and counsel | roles and a second reviewer need appointing (OV) |

**Counts:** A 5 (fully in place for tooling) · B 0 · C 4 · D 11 (procedure required, now written) · E 1 (daily monitoring, now built) · F 2 (VFD channel; counsel/regulator answers).

---

## 2. Principles that bind every procedure

1. **Never look at more identity data than the decision needs.** Open documents only when a decision cannot be made otherwise; the system records every document view before showing it, so opening a document is itself an act you will have to be able to explain.
2. **Never overwrite, never delete.** Corrections are new records with a reason and evidence; nothing in the identity tables is edited in place or removed (append-only triggers; hard-delete refusal). Do not ask engineering to "fix" a verified record directly.
3. **A provider outage is not a customer failure and not a sanctions match.** An unavailable provider means "try again later" with no hold; a genuine sanctions match keeps the hold and is never downgraded.
4. **Do not tip off.** A customer under sanctions review gets the normal neutral answer. Never tell a customer why a hold exists or that a screening occurred.
5. **No invented numbers.** No response-time target, retry limit, retention period or review deadline is approved. Where this document says "decide", the founder decides and the register is amended.
6. **Never put an identity number, name, document or hash into a ticket, message, spreadsheet, chat or this repository.** Refer to a customer by the first eight characters of the record id (the daily report does the same).
7. **Delete nothing for retention reasons.** The interim position (B2-01) is delete nothing and hold everything until counsel states periods; the self-service account closure keeps every evidence row (section 8, finding S7-L1).

---

## 3. Founder routine (the practical operating model)

**Daily (about the time of a first coffee; no numeric deadline is approved):**
1. Run the exception report: `cd backend && npx tsx scripts/kyc_daily_exceptions.ts` (against Chiuba-dev or another approved test target; it refuses any other). Exit code 0 nothing to review · 1 items to review · 2 a section could not be read (treat as unknown).
2. For each line, follow the matching procedure: sanctions holds → P8; pending → P5; conflicts → P3; provider attempts that did not complete → P1; rejections with no reason → P4; audit records waiting in the fallback → P9.
3. Write one line in the operations log (section 9 template) only if you acted.

**Weekly:** review the open conflict cases and the age of the oldest pending/sanctions item; list every identity correction made in the week and the reason (this is the "weekly founder list" of D-K4, done by hand until it is built); check the audit-alert recipient list still reaches you (OV until a real alert has been delivered once).

**Monthly:** confirm the backup register shows a verified encrypted copy (BKP-xx) and that no restore has been claimed without being performed (BKP-07 to BKP-12 are integrity-verified, **restore-not-verified**).

---

## 4. Procedures

Each procedure lists: **trigger · who · steps · record · never**. "You" is the founder-operator.

### P1. Failed verification (identity lookup, liveness, image match)
- **Trigger:** a customer reports failure, or the daily report shows an attempt with `unavailable`, `ambiguous` or "started, no finished record".
- **Steps:** (1) classify using the coded reason: *timeout / network / provider_error / auth_or_config / rate_limited* are **provider-side**, never the customer's fault; *negative decision* (provider answered "no match") is a **customer-side** result. (2) Provider-side: do nothing to the customer's record; the app lets them retry and a completed outcome is never re-called (no double charge); if the same code recurs for several customers, treat as a provider incident (P2). An `ambiguous`/timeout attempt may have been billed by the provider (₦230 package) and is **never retried automatically**: record it for the provider follow-up. (3) Negative decision: let the customer retry through the app; after repeated negative results move to manual review (P5) rather than raising limits. (4) Never grant a tier by hand to get around a failed check.
- **Record:** the provider history row (when durable history is enabled) or, until then, a line in the operations log with the 8-character reference, the operation and the coded reason.
- **Never:** ask the customer to send an identity number or photo by chat or email.
- **Limit:** in mock mode (today) none of these provider outcomes occurs for real customers; the procedure is rehearsed only with synthetic data (Stage 8).

### P2. VFD escalation and follow-up
- **Trigger:** repeated provider-side failures, an ambiguous outcome that may have been billed, a duplicate or missing provider response, or any question in V1–V16 becoming operational.
- **Steps:** (1) assemble the **escalation record** (template in section 9): provider operation, UTC time window, count, coded failure class, provider reference(s) where recorded, and the 8-character customer refs: **no names, numbers or images**. (2) Send it to the VFD contact **once one exists** (none is recorded: the VFD pack and counsel brief are unsent by decision). (3) Log the date, the channel and the person; follow up using the date you set, because **no response time is agreed**. (4) Keep the unresolved attempts listed on the daily report until the provider confirms their outcome; then record the confirmation (a new log line; no database edit).
- **Never:** assume the provider's behaviour, thresholds or retry policy (X-VFD-01 to 04); never send production customer data to test a hypothesis; never call VFD live without founder approval and production API access (Stage 5.8 gates G1 to G7).
- **Blocked:** channel, contact, contractual terms, provider DPA (X-VFD-05) → **ED**.

### P3. Duplicate identity conflict review
- **Trigger:** `GET /admin/review/identity-conflicts` shows an open case, or the daily report counts one.
- **Steps:** (1) open the case (`…/identity-conflicts/:id`): the view is masked and shows timing and the facts that separate test data from a genuine customer. (2) Decide among the allowed outcomes: **keep_existing** (nobody gains the disputed identity; the first verified owner keeps it) is available to you alone; **assignment of the identity to the claimant is refused for every caller** by design until an independent reviewer exists. (3) A genuine customer who says the identity is theirs: do **not** release it. Record the claim as an identity correction/recovery request (P7) and, if the other holder may be a fraudster, apply P8.
- **Record:** the resolution (route writes the resolver and reason); the 7 historical `held_legacy_duplicate` cases are synthetic and remain open under the founder's keep-existing direction until the founder confirms execution (D-A6).
- **Never:** reveal to the claimant who holds the identity (the system does not; do not do it by message).

### P4. Rejected onboarding
- **Steps:** reject only through `POST /admin/kyc/:id/reject` with a reason a customer could be told in plain words ("document unreadable", "details do not match"). The reason is sent to the customer via IG-03. A rejection is **more restrictive** and is permitted even for a sanctions-held customer. Never reject because a provider was unavailable (P1). A customer asking "why" gets the recorded reason and nothing more about screening or conflicts.
- **Record:** `kyc_actions`, the audit row, the notification. The daily report flags a rejection with no reason.

### P5. Manual identity review
- **Steps:** (1) pick the oldest item from `GET /admin/kyc/pending`. (2) Check the evidence the system already holds first: a verified BVN **or** NIN and a verified selfie must exist, or the approval is refused. (3) Open documents only if still undecided (this is logged first). (4) Approve (Tier 1 only; Tier 2 and 3 are disabled by decision D-K7) with a reason of at least 10 characters, or reject (P4). (5) Never approve a customer under sanctions review: it is refused, and a hold appearing mid-decision wins.
- **Record:** `kyc_actions` (actor, tier, notes, stable key), audit rows, the notification.
- **Single-person caveat:** the approval, the document review and the correction authority all sit with you; this is the interim policy, not four-eyes. Appoint a second reviewer before launch volumes (founder action, OV).

### P6. Customer communication
- **May say:** that verification could not be completed and to try again; the recorded rejection reason; that a correction request was received and what evidence is needed.
- **Must not say:** that a sanctions check occurred or its result; who else holds an identity; that a hold exists; internal codes or database text; any legal claim ("required by CBN", "we must keep your data N years") not approved in the register.
- **Channel:** in-app notification (existing templates) and the existing support ticket. Replies are the founder's. No response-time promise is approved; do not make one.

### P7. Identity correction requests
- **Intake:** a support ticket from the verified owner (they must be authenticated in the app). Note the field (name or date of birth), the value they say is correct, and the evidence reference (a document or authoritative-source reference, never the content).
- **Principle (B2-02, approved):** the **normal path is correction at the authoritative BVN/NIN source**; Chiuba-side correction is an **exception** with documented human review and evidence; no silent overwrite. Whether Chiuba may correct a verified name at all is **BLOCKED — COUNSEL**: until counsel answers, prefer asking the customer to correct the source and re-verify.
- **If you make the exception:** `POST /admin/kyc/:id/identity-correction` with the field, value, reason and evidence reference; it writes an immutable history row and an audit record, and you cannot correct your own identity.
- **Record:** the history row; one line in the weekly correction list (section 3).
- **Never:** edit `profiles` or `kyc_profiles` directly (triggers refuse it; the function is the only path).

### P8. Suspicious or inconsistent identity records
- **Triggers:** a sanctions hold; a divergence 409 (`IDENTITY_UNDER_REVIEW`); the same identity claimed by two accounts; a verified customer whose details contradict a document; a record in the daily report you cannot explain.
- **Steps:** (1) **freeze nothing by guesswork**: use the existing controls (sanctions hold is automatic; account freeze is a separate admin action with its own audit). (2) Do not release a sanctions hold by approval (refused). (3) Preserve evidence: do not delete, do not edit; add a legal hold if a regulator, court or police request exists (`POST /admin/retention/holds`; a hold cannot be released by the person who placed it, so a second person is needed to release). (4) If a **confirmed** sanctions match or suspected financial crime exists, the AML/STR process applies: this is a legal decision for the founder with counsel; this document does not state a filing duty or deadline.
- **Never:** tip off the customer; contact the other account holder.

### P9. Administrative review and approval records
- **Where each proof lives:** decision and actor → `kyc_actions` and `audit_logs`; document access → intent-first access rows (recorded before data is served); correction → correction history; conflict resolution → resolver and reason on the case; erasure/hold → two named people on the audit entry; provider calls → `kyc_provider_interactions` (once durable history is enabled).
- **Rule:** if an action is not in these records it did not happen through the system. If an audit write fails the system refuses the action (503 `AUDIT_UNAVAILABLE`); do not work around it: check the audit-ops page and the daily report's "audit records waiting in the fallback" line.

### P10. Incident response and complaints (identity-specific)
- **Complaint** (customer says verification is wrong, a stranger holds their identity, their data was exposed): open or use the support ticket; classify as P1 (verification), P3 (conflict), P7 (correction), or **incident** (exposure). Acknowledge in the app; do not promise a deadline.
- **Incident** (suspected exposure of identity data, key or credential loss, unexplained access to documents): follow `CHIUBA_KYC_STAGE6_BREACH_RUNBOOK.md` (proposed, not exercised). Immediate actions available today: stop using the affected credential; check document-access records for the window; take or confirm a verified encrypted backup before any repair. **Session and device revocation does not exist (D-S3-12, open).** Notification to the regulator and to data subjects is a legal decision (counsel); the runbook records the 72-hour reading as research, not as approved policy.
- **Customer-harm check for provider outages:** if a provider outage lasted long enough that customers could not onboard, record it (P2) and consider a customer message; there is no hold to undo (S56-08).

---

## 5. Where this stands against founder-set constraints

| Constraint | How the procedures respect it |
|---|---|
| Privacy, security | no identity data in logs or tickets; refs are 8-character prefixes; the report is read-only and prints no personal data (tested) |
| Identity correction (B2-02, D-K3/K4) | source-first; exception with reason and evidence; single reviewer, four-eyes **not claimed** |
| Consent (B2-04, D-S3-08) | no consent redesign; withdrawal route stays inert; the 469 historical consent rows untouched |
| Retention (B2-01) | delete nothing; no period invented; the deletion path keeps every evidence row |
| Audit | every sensitive action leaves a record before it runs; no workaround procedure is offered |
| No unsupported regulatory or approval claims | counsel-dependent steps are marked BLOCKED — COUNSEL; no deadline, retention period or filing duty is asserted |

---

## 6. Findings made during Stage 7 (new; recorded, not silently fixed)

| ID | Finding | Evidence | Disposition |
|---|---|---|---|
| **S7-G1** | No daily operator view of KYC exceptions existed | inspection of admin routes, scheduler and scripts | **CLOSED — IMPLEMENTATION**: report built and tested (35 tests in the new file); hosted first run is OV |
| **S7-L1** | Customer self-service closure (`DELETE /auth/account` → `delete_user_account`) does not consult `legal_holds` (nor open AML cases, STR reports on file, or group-scoped holds; see Corrections), still answers success if the profile scrub fails, and clears the profile copy of name, date of birth, address and BVN/NIN fingerprints, while the governed erasure path (`plan_erasure`/`execute_erasure`) does consult holds and needs two people | `routes/auth.ts` DELETE `/account`; `20260716_account_deletion.sql`; `20261110130000_evidence_retention.sql` (hold check lives in `plan_erasure` only). **Mitigations present:** no row is removed anywhere (tested), claims, checks, sanctions rows, documents, consents and ledger remain; the guard blocks closure while money or obligations are unsettled | **OPEN, not changed.** Frozen KYC/retention logic; a change needs a written impact analysis and founder approval. Recommendation R-KYC-S7-1 (the route should refuse or defer closure when an active legal hold covers the user). This is already half-recorded as a counsel question (two deletion paths differ on the profile fingerprint) |
| **S7-O1** | `documentNumber` is still stored raw if the client supplies one | `routes/auth.ts` line ~1396 (`KYC-13`); 44 rows, 0 numbers at Stage 1; document access is now permission-gated and logged | **OPEN, founder decision** (D-S3-04 field encryption). Recommendation R-KYC-S7-2: until decided, reject a supplied document number (no caller was found in either frontend tree, which does not prove no client sends it; see Corrections) |
| **S7-O2** | KYC-09: no expiry/refresh state exists; `pending` and `sanctions_review` are the only waiting states | status vocabulary inspected | **PARTIAL**, depends on D-K10 and on what VFD returns; not invented |

---

## 7. What was built in Stage 7

| File (worktree `chiuba-integration/backend`) | Purpose |
|---|---|
| `src/lib/kycDailyExceptions.ts` | read-only collector and formatter: sanctions holds, pending submissions, open conflicts, rejections without a reason, provider attempts that did not complete (7-day window), unreplayed audit-fallback records; ages, 8-character refs, oldest first; unreadable section = `unavailable`, never zero; no thresholds |
| `scripts/kyc_daily_exceptions.ts` | the runner; guarded by `assertScriptTarget`; exit codes 0/1/2 |
| `tests/auth/kyc-stage7-8-integrated.isolated.test.ts` | report tests, deletion-guard tests, scenario traceability (35 tests) |
| `tests/isolation-manifest.json` | the new test registered as isolated |

No database object, migration, route, scheduler job or customer-facing behaviour changed.

---

## 8. Dependencies that cannot be closed internally

- **VFD:** channel and contact; the specification for scores, retries, failure codes (X-VFD-01 to 04); DPA (X-VFD-05); production access (X-VFD-06).
- **Counsel (brief of 29 questions, unsent):** lawful basis for liveness/biometrics; retention periods and clock start; who owns AML records (Chiuba or VFD MFB); whether Chiuba may correct a verified name; access-request deadline; tipping-off scope; DPIA filing; breach notification.
- **Founder/people:** a second reviewer (and second erasure approver); alert recipients and channel; a data-protection role; custodians.

---

## 9. Templates (copy into a private log; never put identity data in them)

**Operations log line:** `UTC date · 8-char ref · procedure P# · action taken · result · follow-up date`
**VFD escalation record:** `escalation id · UTC window · operation · count · coded failure class · provider reference(s) · 8-char refs · sent (date, channel, person) · answer (date) · outcome`
**Weekly correction list:** `week · 8-char ref · field · reason (one phrase) · evidence reference id · source-correction advised first? (yes/no)`


---

## Corrections (2026-12-02, post-Stage 8 preservation audit and stabilisation programme)
Historical text above is kept; statements that were wrong are marked inline and corrected here. Status vocabulary: IMPLEMENTED, TESTED, NOT TESTED, DOCUMENTED ONLY, FOUNDER DECISION REQUIRED, PRODUCTION DEPENDENCY.

**C1. Where the work lives (verified 2026-12-02).** Source code and tests for Stages 2 to 8: only `C:\Users\DELL\chiuba-integration\backend` (Stage 2 committed at `ebb2a78`; Stages 3 to 8 are uncommitted: 78 backend entries). Stage 3 to 6 migrations: only `C:\Users\DELL\chiuba\supabase\proposed` (untracked). All KYC documents including the founder register: only `C:\Users\DELL\chiuba\docs` (untracked; the integration copies of seven KYC documents are strict subsets of the main copies). The main checkout contains none of the Stage 2 to 8 KYC source files. The earlier phrase "the Stage 2 to 6 lineage" for the integration worktree was incomplete.

**C2. S7-L1 additions (verified by reading code and migrations; NOT TESTED against a database).**
- `DELETE /auth/account` (`routes/auth.ts`) checks only balance, in-flight transactions, Suspense, active group membership, Emergency Fund debt and open chargebacks. It does not consult `legal_holds`.
- The governed path's planning function (`plan_erasure`, `20261110130000_evidence_retention.sql`) additionally blocks on an open AML case and on an STR report on file; self-service checks neither. Its legal-hold test covers scope `all_evidence`, `user` and `transaction` (transactions the user initiated). The `legal_holds` table also allows scope `group`; `plan_erasure` has no group branch, so a group-scoped hold blocks neither path.
- If `delete_user_account` fails after the login has been banned, the route logs `[AUDIT FAILURE]`, records `piiScrubFailed` in the audit metadata and still answers `200 "Account deleted"`. The customer cannot log in, but the profile copy of name, date of birth, address and fingerprints may remain un-scrubbed. IMPLEMENTED that way; FOUNDER DECISION REQUIRED whether it is acceptable.
- The function body installed from `20261203140000_identity_hash_versioning` is the original with a writer declaration; it removes no row. The Stage 8 test that asserts "no DELETE" read the original `20260716_account_deletion.sql`, not the replacement.
- R-KYC-S7-1 remains NOT APPROVED.

**C3. S7-O1 additions.**
- Route: `POST /auth/identity-documents` reads `documentNumber` and inserts `document_number: documentNumber ?? null` (raw). Column `identity_documents.document_number`, text, nullable.
- Client: no reference to `identity-documents`, `documentNumber` or `document_number` was found in `src/` or `App.tsx` of either tree. This is absence of evidence in two trees; it does not prove that no client (another build, a script, a test) submits the field. The earlier statement "the app does not send one" was unsupported and is withdrawn.
- Stored values: documented only ("44 rows, 0 numbers", Stage 1 read-only inspection). NOT VERIFIED now: no database access in this programme.
- Admin read contract differs between the trees. **Integration (intended, Stage 3 Batch 2 to 4):** `GET /admin/kyc/:userId/documents` needs `review_kyc` and `view_sensitive_identity`, records access first (fail closed 503), and returns `document_number_masked` and `has_file` only; the file is released only by `POST /admin/kyc/documents/:id/content` with a reason. **Main checkout (older):** needs `review_kyc` only and returns the raw `document_number` and the raw `document_url`.
- Operations dashboard: the integration copy of `ops-dashboard/src/pages/RiskCompliancePage.tsx` already reads `document_number_masked` / `has_file` and prompts for a reason; the main copy reads `document_number` / `document_url`. Each tree's dashboard matches its own backend, so **there is no mismatch inside either lineage**. An earlier audit statement that the dashboard would show a dash against the integration backend was wrong (it read the main dashboard) and is withdrawn. The real exposure is that the main checkout still carries the older, weaker contract.
- R-KYC-S7-2 remains NOT APPROVED; D-S3-04 remains AWAITING FOUNDER.

**C4. Migration divergence (verified).** The three migration files that differ between the trees (`20261122090000_staff_identity_pilot`, `20261126130000_frozen_debit_authority_identity`, `20261120110000_audit_failure_writer_restricted`, each `.sql` and `.down.sql`) are identical after normalising line endings. The main copies use LF; the integration copies use CRLF (byte-count differences 129, 41 and 18 equal the CRLF counts). No content divergence. The earlier audit wording "different content" was wrong.

# CHiUBA — STR, sanctions escalation and intervention operating procedure (W45, 11 December 2026)

**Standing alert (#1):** CHiUBA has not launched and is not approved to hold real money. The backup password exists only on the founder's laptop. A forgotten PIN or lost phone has no working way back. The ordinary freeze has never been demonstrated and the emergency freeze is not installed. There are no real customers or money. M1 is incomplete.

**Status of this document: DOCUMENTED ONLY.** It describes what the system does today and what is missing. It invents no deadline, name, filing responsibility or two-person rule. Nothing here has been operated by a real person, on a real database, or against a regulator. Authorities: the founder decision register, the closure register (W43 to W45), `CHIUBA_COUNSEL_QUESTION_REGISTER.md`. Do not copy these facts into other files; update here only.

## 1. STR pathway

| Step | What happens today (code) | Evidence class | What is unresolved |
|---|---|---|---|
| 1. Eligibility | An AML case is opened automatically from fraud detection (severity >= 3) or a sanctions match. A DRAFT is created automatically only for priority >= 4 (critical fraud pattern; every sanctions match). Lower-priority cases never get an automatic draft. | IMPLEMENTED, TESTED LOCALLY | Whether lower-priority cases, or human judgement, should ever start an STR is a counsel/founder question (CQ register) |
| 2. Draft | `generateStr` writes one `str_reports` row, status `draft`, linked by `risk_reference_id` to that case. One draft per case (W44). Failure: audit `str_generation_failed` + operations alert (page not delivered is audited). | IMPLEMENTED, TESTED LOCALLY | Alert delivery unverified |
| 3. Missed drafts | `reconcileMissingStrDrafts()` finds undecided critical auto-escalated cases with no draft and re-drafts them. Cases a person has decided are never re-drafted. NOT SCHEDULED, not run by anyone. | IMPLEMENTED, TESTED LOCALLY | D-W44-1: how often, who is paged |
| 4. Review | A holder of `review_str` reviews: `escalate` (to `pending_review`) or `dismiss` (terminal), with notes. Concurrent decisions cannot overwrite each other. Original draft details are kept. | IMPLEMENTED, TESTED LOCALLY | Who is the reviewer: no named holder; founder is the only possible person |
| 5. Authorising submission | A holder of `review_str` marks `submitted` only from `pending_review`, with notes (for example the regulator reference). CHiUBA does NOT transmit anything: "submitted" records that a person says they filed. | IMPLEMENTED, TESTED LOCALLY | Where and how to file, who authorises: counsel (FG-15) |
| 6. Two-person rule | NOT ENFORCED. The same person can review, escalate and mark submitted (pinned as a known limit). | KNOWN LIMIT | FG-15: whether two people are required; none exist |
| 7. Deadlines and escalation | NONE implemented. No timer, age alert or overdue state on drafts or pending reviews. | GENUINELY MISSING | Filing deadline and escalation steps are counsel-dependent; no timing is invented |
| 8. Submission evidence and retention | The regulator reference entered at step 5 is kept in the AUDIT TRAIL only, not on the `str_reports` row (the table has no column for it; a test pins this). Retention period for STR records is unresolved. | PARTIAL | Proposal G-W45-1 below; retention: counsel |
| 9. Closing the case | A person can clear or close an AML case without any STR disposition being recorded; the draft stays where it is. | PARTIAL | Decision D-W45-2 below |

## 2. Sanctions escalation

A sanctions match opens one flag, one case, and one STR draft (duplicates recognised; W32/W36), restricts the account through the risk profile, and cannot be released by AML clearance alone (existing sanctions-release rule). Provider outage is NOT a match: it pages operations and returns a retryable answer. No live provider exists (BLOCKED — EXTERNAL); sanctions release and frozen-debit approval need two independent holders, none exist (independent controls inactive).

## 3. Intervention and evidence

- **Cases:** assign (to investigating), resolve (cleared / escalated / closed) are guarded by `manage_aml_cases`, compare-and-set against concurrent change, decisions APPENDED to `decision_history` (original evidence never replaced), audited. A decided case cannot be silently reopened or reassigned.
- **Restrictions and release:** per the existing restriction and release design; release requires authorised holders; never by AML clearance alone for sanctions.
- **Evidence preservation:** database-level protection (`20261204100000_aml_case_evidence`) is PROPOSED, UNAPPLIED; until applied, protection is application-level only and a service-role holder can still alter rows.
- **Detector failure:** each failure is an audit row and a throttled operations page; an undelivered page is itself audited and does not start the quiet window.
- **Complaints and appeals:** customers reach staff through the support ticket system. A dedicated appeal/review route (FG-22) is NOT built by founder decision.
- **Incident management:** no incident procedure exists beyond the above alert and the audit trail. A written incident process (who declares, who preserves evidence, who informs the regulator and customers) is UNRESOLVED and counsel-dependent.

## 4. Responsibilities: assigned vs permitted vs demonstrated

"Assigned" = a named accountable person in the register. "Permission" = what the software enforces. "Demonstrated" = shown working with a real person and a real environment. Nothing below is demonstrated.

| Responsibility | Assigned | Software permission / role | Demonstrated |
|---|---|---|---|
| Detection-failure monitoring | Founder, interim, as `alert_owner` (and AML/compliance owner) | Existing active-admin list receives pages; no distinct permission | NO (delivery unverified) |
| AML case review | Founder, interim, as `aml_compliance_owner` | `manage_aml_cases` | NO |
| Restriction and release handling | NOT ASSIGNED (needs independent holders for sanctions release / frozen-debit approval) | `freeze_user`, release routes, `frozen_debit_approval`, `sanctions_release` roles (inactive) | NO |
| STR preparation and approval | Founder, interim, only because no one else exists | `review_str` (one permission covers review AND submission; no STR role in the responsibility abstraction) | NO |
| Sanctions escalation | Founder, interim | sanctions routes; release two-person, inactive | NO |
| Incident management and evidence preservation | NOT ASSIGNED | audit trail only | NO |
| Data protection officer | NOT ASSIGNED (needs a founder statement of fact) | none | NO |

The founder is the accountable interim owner of AML/compliance and alerts only. No other person is named, appointed or implied. Independent roles stay inactive until genuinely separate authorised people exist; no self-approval.

## 5. Gaps and decisions (exact)

- **G-W45-1 (proposal, not built):** add one nullable column `submission_reference` to `str_reports` and write the regulator reference there in `mark-submitted`, so submission evidence lives on the record. Needs a migration (M1/M2/M3, fg04 area) and a route change that must ship only AFTER the column exists. Not built.
- **D-W45-1:** a role for STR filing approval in the responsibility abstraction, separate from `review_str`, and whether FG-15 requires two people (counsel).
- **D-W45-2:** whether closing or clearing a critical AML case must record an explicit STR disposition (draft dismissed, submitted, or none required), so no draft is orphaned.
- **D-W45-3:** deadline, age alert and escalation for unreviewed drafts (needs counsel's deadline first).
- **D-W45-4:** written incident procedure and its owner (counsel for regulator and customer notification duties).
- Open from W44: reconciliation cadence and recipient; detector-failure recipient and the 15-minute throttle; M1, M2, M3; the AML unique-index migration; STR idempotency index; counsel FG-15; live sanctions provider; independent approvers.

## 6. W46 update (what changed in the system; the procedure above is otherwise unchanged)

- Step 3 (missed drafts): a scheduled job and a missed-run watchdog now exist on the existing scheduler. They are OFF (status "skipped") until the founder enables `STR_RECONCILIATION_ENABLED`; cadence and who is paged are placeholders pending D-W44-1. NOT demonstrated.
- Step 9 (closing a case): deciding a critical case now returns and audits any STR still in draft or pending_review. Nothing is blocked. Whether closure must REQUIRE a disposition is still D-W45-2.
- Step 8 (submission evidence): a migration to hold the filing reference on the record is prepared, unapplied, and cannot be used until the proposed FG-04 record protection is revised (it would otherwise refuse the new column). The route does not write it yet.
- Alerting: a page that reaches nobody does not start a quiet window and leaves an audit trace.

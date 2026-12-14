# CHiUBA: Holds, Restrictions, Releases and Sanctions Freezes (design)

3 December 2026. **Design only; no hold or release policy is approved.** All time limits are proposals unless marked LAW or CIRCULAR. Replaces the restriction parts of the first control architecture and answers review points DC-1 to DC-7.

## 1. One restriction record
Mandatory: id; subject; class; scope (named movement paths, payment id, amount); specific reason; evidence references; basis (rule version, person, authority, law); accountable owner; created time; review deadline; status; deadline behaviour; customer message variant; review requests; every continuation, release, cancellation or escalation as a new event (the evidence design's append-only pattern). The existing Rule Engine reads it; no second engine.

Statuses: active → continued → released | cancelled | refused | escalated | lifted_by_authority.

## 2. Classes

| Class | What | Imposed by | Deadline | At deadline | Lifted by |
|---|---|---|---|---|---|
| R1 single-payment fraud hold | one payment, not sent | rule or founder | 24h | **cancel**: not sent, money available; never auto-release | founder release with fresh re-check; customer may cancel any time |
| R2 activity restriction | e.g. external outflows | founder decision | 72h | escalate; continuation needs **new** evidence; at most 3 continuations or 21 days, then lift or move to a documented legal basis | founder, reason and evidence |
| R3 whole-account (non-sanctions) | all outflows | founder decision | 72h | as R2 | same; counsel on basis |
| S sanctions possible match | the transaction and movements it needs | system, then founder reports | report promptly | **stays** until the Committee answers | Committee response, or proven false positive before reporting |
| F sanctions confirmed freeze | all funds and assets | system or founder | freeze and report within 24h (LAW) | never lapses | competent authority only |
| X authority order | per order | NFIU stop notice, court, VFD instruction | per order (NFIU stop up to 72h) | per order | the authority |

Not a restriction: **watch** (monitoring only, FAD-01); a system outage refusal (section 5).

Repeat rule: after an R1 cancellation, a second attempt with the same unresolved cause is **refused** with a review route, not queued again.

## 3. Customer experience
Show: pending, processing, held, completed, failed or cancelled, reversed, each with where the money is. For R1 to R3: reason class, next review time, how to request review. For S and F: neutral wording approved by counsel; no mention of a match, report or authority; whether even a "held" state or review time may be shown is a counsel question. A review request is a tracked item with an owner.

## 4. Utility holds (FG-25)
Today: a pending transaction, no debit, no release or reject route; pending amounts count in outflow sums.

| Need | Design |
|---|---|
| Reject / cancel | transition the pending row to the existing failed state with a cancel reason, in one step with the restriction event; allowance restored because failed rows do not count |
| Release | mirror the withdrawal release path: re-run rules, claim once, debit, call provider, reverse on failure; ask the customer to confirm again if older than 24h (price or need may have changed) |
| Retry | new request, new idempotency key, re-evaluated |
| Customer resolution | cancel button and review request |
| Until built | do not create utility holds; choose **allow with alert** or **refuse** for matching payments (your decision) |

Touches the frozen Transaction Engine: impact analysis required.

## 5. System outage

| Situation | Behaviour |
|---|---|
| A check required by law cannot run (sanctions list or state) | refuse the movement; nothing queued; record outage |
| Restriction state unreadable | refuse outward movement; nothing queued |
| Advisory score or policy unreadable | allow ordinary amounts, record and re-check; above your threshold refuse politely rather than queue |
| Provider status unknown | processing; no duplicate send; reconcile |
| Alerts down | **protective controls continue**; no new human-dependent holds are accepted for payments that can instead be refused |
| Recovery | replay monitoring over the outage window; list refused and processing items; tell affected customers what happened |

## 6. Movement coverage the record must reach

| Movement | Enforcement point today | Gap |
|---|---|---|
| Withdraw, transfer (sender) | Rule Engine, active-account filter | |
| Transfer (recipient side) | active-account filter | recipient screening absent |
| Airtime, data, bill, scheduled airtime | Rule Engine at request and execution | |
| Contribution, EF repayment | Rule Engine for contribution; EF repayment NOT VERIFIED | |
| Automatic payout | restricted-recipient payout hold exists | no deadline or review route |
| EF disbursement, referral reward, refund, reversal, admin adjustments | NOT VERIFIED | must be listed and covered |
| Withdrawal release by admin, suspense resolve | admin paths | must re-check restriction |
| Inbound bank credit | credits only active accounts; otherwise suspense | sanctions handling of credits to frozen funds not built |

## 7. Sanctions

- Screen before any transaction, service or relationship (TFS Regulations reg 13(1), all persons).
- Possible match: suspend, resolve or report; proven false positive recorded.
- Confirmed: freeze without notice within 24h; report to the Sanctions Committee within 24h including attempts; STR to NFIU; no dealing; later credits held as frozen funds and reported.
- Lookback on each designation; nil returns where a circular requires them.
- No warning or disclosure (reg 19(3)).
- Release only as in class F.
- List unavailable: refuse new relationships and movements to unscreened parties; whether a recent cached list may be used is a counsel question.

### 7.1 If the restriction register fails
A legal freeze must not depend on it. Contingency, in order:
1. use the **existing account freeze** (`accounts.account_status`, admin freeze route), which is separate from the new register;
2. if scope cannot be assured, stop all money movement (maintenance mode) **and** pause scheduled money jobs, because maintenance mode guards customer routes only;
3. instruct VFD to freeze or restrict the virtual account (VQ-F09);
4. keep a dated written record with evidence outside the application; report within the legal time;
5. enter it into the register afterwards, marked as recorded late.

**Limits (DESIGN GAP):** freeze coverage across contributions, payouts, Emergency Fund and system credits is NOT VERIFIED; the ledger functions in the schema baseline examined do not themselves check account status; a database-level frozen-debit guard exists only as an unapplied proposal needing two authorised people. If the database itself is down, no money moves in Chiuba, and VFD is the only live rail.

## 8. Review points answered

| DC | Answer |
|---|---|
| 1 alerts down | protection stays; refuse rather than queue |
| 2 sanctions report while founder away | system suspends; reporting remains an unmet duty without cover: launch condition |
| 3 endless renewals | fresh evidence, maximum, then lift or legal basis |
| 4 screening scope | all movements, section 6 |
| 5 register reach | section 6 list |
| 6 register failure | section 7.1 |
| 7 outage queues | section 5 |

## 9. Work package and tests
Prerequisites: evidence design built; FAD-01, 03, 05, 06, 07, deadline decision; counsel on S/F wording.
Tests: watch never blocks; no record without mandatory fields; expiry cancels and never sends; second attempt refused not queued; release re-checks; sanctions classes cannot be released by deadline or ordinary action; utility release, cancel, retry exactly once; outage cases; every movement in section 6.
Files: `lib/rules.ts`, `lib/riskPolicy.ts`, `routes/utilities.ts`, `lib/withdrawalRelease.ts`, `lib/payoutEngine.ts`, `lib/scheduledPayments.ts`, `routes/webhooks.ts`, `routes/admin.ts`, app status screens, migrations.

Status: **DESIGN COMPLETE for ordinary holds and utility holds; DESIGN GAP for sanctions coverage; FOUNDER DECISION REQUIRED; EXTERNAL DEPENDENCY REQUIRED (counsel, VFD).**

## 10. Minimum release for one operator (8 December 2026; proposal, nothing approved or built)
**Only a proven false match or an ordinary restriction can be released.** A confirmed sanctions match (class F) is lifted by the competent authority alone.

| Step | Rule |
|---|---|
| 1 Open | the match or restriction creates a record; **if the flag or case cannot be written, the restriction still applies and an operator is paged** (today it is only logged) |
| 2 Sticky | the restriction is stored as its own state: no recalculation or later "no match" lifts it; only a recorded release does |
| 3 Review | founder records identifiers compared (list entry against verified identity, without storing numbers in notes), evidence reference and reason |
| 4 Second confirmation | no second staff member exists: a written confirmation from VFD compliance or counsel attached as evidence. **Needs their agreement** |
| 5 Wait | 24 hours; then release, re-screen once, and append the event. Reuses the existing KYC decision function and AML case |
| 6 Customer | neutral message and a way to ask for review; wording from counsel |

Needs: an append-only restriction record and a release function (migration). Screening is widened only after this passes tests. Alternative: appoint a second person (cleanest). Not recommended: release by the founder alone with no outside confirmation.

## 11. Three kinds of release (8 December 2026; design. Supersedes the "outside written confirmation" idea in section 10 for sanctions)

| | Fraud or risk flag | Sanctions match | Utility hold |
|---|---|---|---|
| Today | restriction from score; AML case clear lowers to review | **stays; no release of any kind** (since wave 7) | refused before debit; no new holds |
| Who may release | founder, recorded reason and evidence | only on an established legal basis: competent authority for a confirmed match; for a false match the procedure and authority counsel confirms. **Informal confirmation from anyone is not enough** | nothing to release |
| Evidence | what was checked, outcome | list entry and version, identifiers compared, decision basis, any report filed and its reference | refusal reason (rule log) |
| Reporting duty | STR if suspicion remains | freeze, report and STR timings as in section 7 | none |
| Deadline | proposals in section 2 | none that releases | none |
| Customer | reason class, how to ask for review | neutral wording from counsel | refusal message and support |
| Needs | restriction record (database) | counsel answers first, then record (database) | cancel route for old pending rows |

**Solo founder.** Open question for counsel: whether one accountable officer may resolve a false match with documented evidence, or a second competent person is required. Until answered, no sanctions release is built.

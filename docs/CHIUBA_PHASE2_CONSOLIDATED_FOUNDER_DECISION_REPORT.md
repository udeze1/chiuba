# Chiuba Phase 2: consolidated founder decision report (2026-11-29)

One document so that the decisions can be made once. Everything here is evidence-based from the existing reports (decision packet, six-pillar report, integration map, financial roadmap, master roadmap, registers) plus read-only checks made today on Chiuba-dev (development data, not production). Nothing in this report was implemented. No hosted write, migration, provider call, push, merge or deployment occurred, and the 36-payout file was not run and the 18 and 2 records were not closed.

**Status of Phase 2: READY for founder decisions.** Phase 3 does not start until you answer. A decision here is not an execution approval: every install, terminal status change or push still needs its own exact-file approval in its own phase.

## How to answer
For each decision reply with the ID and one of: **APPROVE** (the recommended default), **CHANGE** (with your choice or numbers), or **DEFER**. Order of importance: Group 1 first (member harm), then Group 2 and 3, then the Treasury and support decisions, then launch infrastructure.

## Decision index
| ID | Finding | Subject | Recommended default |
|---|---|---|---|
| P2-01 | FI-045, FI-050 | What happens to a removed member's payout slot and to cycles already pointing at them | C, with the hold limited to one contribution period of that group (never longer), visible to every member, not |
| P2-02 | FI-046 | Does a recovered miss stop counting against payout order | A, in this order: observation mode for a defined period on Chiuba-dev data, then switch on. |
| P2-03 | FI-047 | Who may excuse a missed contribution, and on what evidence | A plus B, with C as the member's route. |
| P2-04 | FI-047 | Should the grace period pause when the platform could not take the payment | A, using the platform's own records; manual handling (P2-03) covers everything else. |
| P2-05 | FI-051, FI-049 | What a removed member is told, and the documented removal sequence | Approve the message and option 1. |
| P2-06 | FI-048 | Install the atomic non-leader removal function on Chiuba-dev | Approve for the single Chiuba-dev session in Phase 6 (with the other approved installs), after a fresh verifie |
| P2-07 | FI-039 | What happens to a contribution record when its transaction is refunded or charged back | Option 4: before the cycle's payout, reopen the obligation and return the money from the pool; after the payou |
| P2-08 | FI-038 | Should opening a cycle again leave an existing contribution row untouched | 1: a bounded caller analysis, then 'do nothing on conflict'. |
| P2-09 | FI-040 | Receipt and payment status: server cycle field, deployment and device verification | 2, plus a physical device session before any launch decision. |
| P2-10 | Guard | Install the paid-contribution guard (migration 20261130100000) on Chiuba-dev | Approve for Phase 6 after the integrated build, fresh backup and a rolled-back probe. |
| P2-11 | FI-042 | The 36 payouts whose money moved but whose status says pending (NGN 36,000) | Approve the exact file for the Phase 6 session, uninterrupted, after a fresh verified backup, with the before  |
| P2-12 | FI-042 | The 18 superseded payout attempts (NGN 170,720) and the 2 fixture payouts (NGN 2,000) | 18: close as failed with the reason 'superseded duplicate attempt; recipient already paid', as a separate boun |
| P2-13 | FI-041, FI-043, FI-044 | Held-payout behaviour: deploy the FI-041 fix, new wording, resume-lease order | Include FI-041; approve this wording: 'Your {group} payout is on hold because your account is restricted. |
| P2-14 | OW-70, OW-85, OW-81, OW-93, OW-97 | Verified Treasury status (the founder reports OW-70 and OW-85 as completed) | Accept the table. |
| P2-15 | OW-70, OW-85, OW-97 | Approve the Treasury installation sequence on Chiuba-dev | Approve the first three for the Phase 6 session; approve the fourth step (phase 2) only after the integrated b |
| P2-16 | Older proposals | Which of the still-valid older migration proposals do you want reviewed | Defer all three to Phase 7 preparation, because each needs a policy conversation (operating floor and budget,  |
| P2-17 | New finding | Verify that the installed success guard does not refuse the referral-reward reopen path | Authorise the disposable test. |
| P2-18 | FI-052, FI-056 | Let a customer tie a ticket to a transaction or group, and merge repeat complaints | 3, and merge duplicates once linking works. |
| P2-19 | FI-053 | A route to dispute a missed contribution, removal or debt, and who may reinstate | B, built after P2-01 to P2-05 are decided, with reinstatement restricted to the founder or an administrator ho |
| P2-20 | FI-054 | Show a customer their refund or chargeback case | On the ticket detail (smallest, existing data). |
| P2-21 | FI-055 | The founder-operated support routine and the promise to customers | Owner: you, with a named deputy. |
| P2-22 | D-MF-57/58 | Publication, merge strategy and the founder's main-tree work | Approve creating integration/release-candidate-1 from 1315b29 in a new worktree and merging in the Phase 1 ord |
| P2-23 | D-MF-61, OW-50 | Backup custody, hosted backups and recovery before launch | Do all of it before launch; nothing is needed to continue development (D-MF-61). |
| P2-24 | OW-91, OW-01..06 | Runtime, scheduler and provider verification | Choose the runtime next (the installs in Phase 6 and the device work in Phase 7 depend on it) and send the VFD |

---

## Group 1: Default handling (member harm; decide these first because Pillar 6 depends on them)

### P2-01: What happens to a removed member's payout slot and to cycles already pointing at them
**1. Finding and pillar:** FI-045, FI-050 (Pillar 5)

**2. What is wrong:** When a member is removed, they keep their place in the rotation. If their turn comes and no better-ranked substitute exists, nobody is paid, the cycle never advances, the system retries forever, and the 'payout delayed' message goes to the REMOVED member while the remaining members are told nothing.

**3. Evidence and status:** Reproduced on a disposable database (7 tests, committed 531f5b3): control with a substitute pays the substitute; without one nothing is paid, the cycle stays at 1 and the notice goes only to the removed member. Real data: 23 cycles name a removed recipient, 7 of them in active groups (1 active group stuck on its current cycle); 94 removed members hold pending rows. All development data.

**4. Impact (customer, financial, operational, launch):** Customer: members wait indefinitely for money they are owed. Financial: pool money sits idle; no loss but a liability that never clears. Operational: the founder cannot see why. Launch: a stuck rotation is a trust-destroying failure.

**5. Available approaches:** A) Shrink: give the cycle to the next unpaid member by position and shorten the rotation. B) Replace: hold until the leader brings in a replacement. C) Hybrid: hold for a bounded time, then shrink.

**6. Recommended approach:** C, with the hold limited to one contribution period of that group (never longer), visible to every member, notice to the group and not to the removed member, and an automatic shrink afterwards.

**7. Why (first principles):** The remaining members are owed money and must not wait on someone who may never arrive; a replacement preserves the pot size, so it is worth a short, bounded wait; the system must decide automatically because a solo founder cannot watch every group.

**8. Risks and trade-offs:** Shrinking reduces the pot paid in later cycles (the removed member's contribution stops); this must be stated to the group. A member removed AFTER collecting leaves the group one contributor short; the Emergency Fund and the debt rules absorb it. A cycle already paid cannot be undone.

**9. Exact decision required:** Approve the hybrid rule as the default (hold for one contribution period, then shrink; group-wide notice; never pay a removed member), or choose A or B.

**10. What becomes possible:** Phase 3 implements deterministic re-assignment with audit evidence and converts the FI-045 characterisation test.

- Consequence of approving: Rotations stop stalling; members get a dated, truthful message.
- Consequence of deferring: FI-045 stays reproducible; the dispute and reinstatement route (P2-12) cannot be designed.

### P2-02: Does a recovered miss stop counting against payout order
**1. Finding and pillar:** FI-046 (Pillar 5)

**2. What is wrong:** A lifetime 'missed' counter only ever goes up. A member who missed once and fully caught up still loses their scheduled payout turn to a later member when any promotion happens.

**3. Evidence and status:** Reproduced (committed): the clean-record member is paid in their own turn, the recovered member is passed over although no unrecovered miss exists. 117 active members carry a lifetime miss. The fair rule already exists in the code (evidence resolver: a recovered or excused miss is history) but its switches are OFF by default.

**4. Impact (customer, financial, operational, launch):** Customer: unfair, unexplainable payout order. Financial: payout timing, not amounts. Launch: fairness complaints with no remedy.

**5. Available approaches:** A) Switch the resolver on for promotion, ranking and removal, first in observation mode. B) Change the old counter to count only current unrecovered misses. C) Keep and tell members.

**6. Recommended approach:** A, in this order: observation mode for a defined period on Chiuba-dev data, then switch on. Rule: an unrecovered, unexcused personal miss counts; a recovered or excused miss is history.

**7. Why (first principles):** It is already built and tested, uses the append-only history so every decision can be explained, and observation shows how many real decisions would change before anything changes; B reinvents it.

**8. Risks and trade-offs:** Payout order changes for some members; the switches are reversible. Needs the excuse path (P2-03) so 'excused' means something.

**9. Exact decision required:** Approve switching the resolver consumers on after an observation period, with the rule stated above.

**10. What becomes possible:** Phase 3 runs observation, then the switch.

- Consequence of approving: Recovered members are no longer penalised in order.
- Consequence of deferring: Lifetime penalty continues; FI-046 stays open.

### P2-03: Who may excuse a missed contribution, and on what evidence
**1. Finding and pillar:** FI-047 (Pillar 5 and 6)

**2. What is wrong:** There is no way to excuse a miss that was not the member's fault. The excuse record and function exist, are append-only, and have never been called (0 rows). With the shipped switches an excused first miss does not stop removal at the second.

**3. Evidence and status:** Reproduced (committed): excuse recorded, second miss still removes the member; with the removal switch on the same member stays. The platform can refuse a contribution (503) and maintenance mode blocks money routes, yet the miss job ignores both.

**4. Impact (customer, financial, operational, launch):** Customer: a member can lose their place, trust score and group for the platform's failure, with no remedy. Financial: debt and forfeiture follow removal. Launch: high member-harm risk.

**5. Available approaches:** A) Founder or an administrator with an explicit permission only. B) Automatic for causes the platform itself recorded. C) The member asks through a support ticket and staff decide.

**6. Recommended approach:** A plus B, with C as the member's route. Leaders can never excuse their own members. Acceptable evidence: a platform-recorded cause (refused contribution attempt, maintenance or freeze window, provider failure record) or a founder-reviewed written claim; every excuse needs a written note and is append-only.

**7. Why (first principles):** The platform is the only reliable witness of its own failures, so those excuses should be automatic and cheap; anything else needs a human accountable decision and an audit trail; a leader has a conflict of interest.

**8. Risks and trade-offs:** Wrong windows would excuse real misses (visible in the log and reversible by a later record). Founder workload for manual cases.

**9. Exact decision required:** Approve A plus B plus C, the evidence list and the leader prohibition.

**10. What becomes possible:** Phase 3 wires the recorder, the automatic cases and the staff action.

- Consequence of approving: A remedy exists; FI-053 can be built.
- Consequence of deferring: No remedy for platform-caused misses; do not launch with real members.

### P2-04: Should the grace period pause when the platform could not take the payment
**1. Finding and pillar:** FI-047 (Pillar 5)

**2. What is wrong:** The missed-contribution job has no check for maintenance, group freeze or provider failure; the grace clock keeps running.

**3. Evidence and status:** Code search of the job; contribution route can answer 503; maintenance mode blocks money routes. No such window is consulted.

**4. Impact (customer, financial, operational, launch):** Same as P2-03; this is the preventive half.

**5. Available approaches:** A) Automatic exemption for any miss whose grace window overlaps a recorded maintenance or freeze window or a refused attempt. B) Manual only. C) A fixed extra grace after any maintenance.

**6. Recommended approach:** A, using the platform's own records; manual handling (P2-03) covers everything else.

**7. Why (first principles):** Prevention is cheaper and fairer than a dispute; the evidence already exists in the platform's own records.

**8. Risks and trade-offs:** Needs reliable recording of windows and attempts; any gap means a member could still be missed, which P2-03 then covers.

**9. Exact decision required:** Approve automatic exemption for platform-recorded causes.

**10. What becomes possible:** Phase 3 adds the check and tests.

- Consequence of approving: Fewer unfair misses, fewer tickets.
- Consequence of deferring: Every outage creates avoidable disputes.

### P2-05: What a removed member is told, and the documented removal sequence
**1. Finding and pillar:** FI-051, FI-049 (Pillar 5)

**2. What is wrong:** A removed member receives no explanation of why, what was forfeited, what they owe or how to contest. Separately, the document says removal follows a reminder and escalation, but the code removes at the second consecutive miss without proof the member was ever reminded.

**3. Evidence and status:** Removal event exists with no explanatory text; 168 removed members owe NGN 259,000 on development data with no reminder; the documented sequence (GROUP_MANAGEMENT_MODEL section 2) is not enforced by the code.

**4. Impact (customer, financial, operational, launch):** Customer: confusion and complaints; a possible unfair removal. Financial: debt unseen. Legal: removal and forfeiture should be communicated clearly.

**5. Available approaches:** Message: approve the content below or edit it. Sequence: 1) require and record a delivered reminder before removal (if none, delay removal one cycle and alert you); 2) correct the document.

**6. Recommended approach:** Approve the message and option 1. Message content: why (two consecutive missed contributions, with the dates); contributions already made stay in the group pool; any Emergency Fund debt and how to repay it; that the debt blocks joining or creating groups; how to contest (a support ticket within 14 days); that a mistaken removal can be reversed.

**7. Why (first principles):** A person must be able to understand what happened and what they can do; proof of a warning is the minimum fairness a removal rests on.

**8. Risks and trade-offs:** Delaying removal when a reminder failed prolongs a defaulting member's place by one cycle; new notification wording needs a registry addition (the voice layer is frozen).

**9. Exact decision required:** Approve the content and the reminder-before-removal rule; confirm the 14-day contest period.

**10. What becomes possible:** Phase 3 adds the template, the reminder evidence and the sequence check.

- Consequence of approving: Removal becomes explainable and contestable.
- Consequence of deferring: Removals stay unexplained.

### P2-06: Install the atomic non-leader removal function on Chiuba-dev
**1. Finding and pillar:** FI-048 (Pillar 5)

**2. What is wrong:** Removing two members at once lost a group-count update in 6 of 6 attempts; overlapping runs announced twice.

**3. Evidence and status:** Fixed locally (commit 531f5b3), migration 20261201100000 prepared (up 0ef50a15...7fd1, down 965e2bea...9fb3), 5 tests with the function installed; NOT installed anywhere.

**4. Impact (customer, financial, operational, launch):** Group member and default counts (used by group health) can be wrong. No money.

**5. Available approaches:** Approve the exact file for a later session, or hold.

**6. Recommended approach:** Approve for the single Chiuba-dev session in Phase 6 (with the other approved installs), after a fresh verified backup; the application falls back safely until then.

**7. Why (first principles):** A defect fix with no policy content, one function, reversible by the down file.

**8. Risks and trade-offs:** The API schema cache must refresh or the old path silently runs; verify by calling the function once.

**9. Exact decision required:** Approve the exact migration file for Phase 6.

**10. What becomes possible:** It joins the installation manifest.

- Consequence of approving: Counts become correct.
- Consequence of deferring: Defect stays live on Chiuba-dev.

---

## Group 2: Contribution records

### P2-07: What happens to a contribution record when its transaction is refunded or charged back
**1. Finding and pillar:** FI-039 (Pillar 3)

**2. What is wrong:** No refund or reversal function touches the contribution record, so a refunded contribution still reads 'paid' and the group keeps the money.

**3. Evidence and status:** Catalog test: none of the refund, reversal or ledger functions reference the contribution table. Real refunded contribution never run (OW-84 hosted end to end is blocked).

**4. Impact (customer, financial, operational, launch):** Customer: a refunded member still shows as having paid. Financial: if the pool is clawed back after a payout used it, another member's payout breaks; if not, the company bears the cost (a liability that must be explicit).

**5. Available approaches:** 1) Keep paid, annotate, refund from the operating account. 2) Reopen the obligation and claw back from the pool. 3) Forbid refunding a contribution whose cycle has paid out. 4) 3 plus 2 before the payout.

**6. Recommended approach:** Option 4: before the cycle's payout, reopen the obligation and return the money from the pool; after the payout, do not refund a contribution through the normal route (route it to a founder decision case, refunded from the company account with an explicit annotation).

**7. Why (first principles):** Pool money belongs to the group; once a payout used it, clawing it back would break another member's payout, so the company must carry the exception visibly.

**8. Risks and trade-offs:** Touches group money rules (frozen layer); a posted refund cannot be undone.

**9. Exact decision required:** Approve option 4 and authorise the frozen-layer change.

**10. What becomes possible:** Phase 3 builds and tests both branches on disposable.

- Consequence of approving: Records and money stay consistent after a refund.
- Consequence of deferring: Refunded contributions keep reading paid; no automatic refund of contributions.

### P2-08: Should opening a cycle again leave an existing contribution row untouched
**1. Finding and pillar:** FI-038 (Pillar 3)

**2. What is wrong:** Opening a cycle upserts pending rows and can set an existing paid row back to pending; a claimed row self-heals, a legacy paid row would be marked missed.

**3. Evidence and status:** Code (groupCycles upsert, default ON CONFLICT DO UPDATE); the evidence layer records 'paid to pending' as anomalous; whether a real caller reopens a paid cycle is NOT established.

**4. Impact (customer, financial, operational, launch):** Record state only; no money moves.

**5. Available approaches:** 1) Prove a real caller exists, then change the call to do nothing on conflict. 2) Leave and document.

**6. Recommended approach:** 1: a bounded caller analysis, then 'do nothing on conflict'.

**7. Why (first principles):** A paid record must never be rewritten by a bookkeeping call; the fix is one option on one call.

**8. Risks and trade-offs:** Frozen cycle path; a regression test must prove untouched rows.

**9. Exact decision required:** Approve the analysis and the fix if confirmed.

**10. What becomes possible:** Phase 3.

- Consequence of approving: Paid stays paid.
- Consequence of deferring: Latent record-reset risk.

### P2-09: Receipt and payment status: server cycle field, deployment and device verification
**1. Finding and pillar:** FI-040 (Pillar 3)

**2. What is wrong:** The old screen announced success for a processing or failed answer; it is corrected locally. The server does not return the cycle, so the receipt shows the cycle the customer confirmed.

**3. Evidence and status:** Corrected (commit 1315b29), 11/11 logic tests, mutation control; not rendered or device-tested.

**4. Impact (customer, financial, operational, launch):** Customer trust at the most important moment.

**5. Available approaches:** 1) Keep client-only. 2) Also return the cycle in the 201 and 202 answers (additive).

**6. Recommended approach:** 2, plus a physical device session before any launch decision.

**7. Why (first principles):** It removes the one place a receipt could name the wrong cycle; an added field cannot break clients.

**8. Risks and trade-offs:** Touches a frozen route additively.

**9. Exact decision required:** Approve the additive field; schedule a device and test account session.

**10. What becomes possible:** Phase 3 and Phase 7.

- Consequence of approving: Receipts are exact.
- Consequence of deferring: Minor mismatch risk; device proof still required.

### P2-10: Install the paid-contribution guard (migration 20261130100000) on Chiuba-dev
**1. Finding and pillar:** Guard (Pillar 3)

**2. What is wrong:** The database lets a paid contribution exist without its own matching transaction (1,287 legacy test rows prove it happened).

**3. Evidence and status:** Committed (e0330f0): trigger checks existence, type, same member, group and cycle, and that no other row claims the transaction; legacy rows never touched; all 2,362 linked paid rows on Chiuba-dev already conform; tested on disposable (matrix, journeys, crash windows, atomic refund).

**4. Impact (customer, financial, operational, launch):** A future buggy writer fails loudly instead of recording an unbacked payment.

**5. Available approaches:** Approve the exact file for Phase 6, or hold.

**6. Recommended approach:** Approve for Phase 6 after the integrated build, fresh backup and a rolled-back probe.

**7. Why (first principles):** Bounded (one trigger, no data change), reversible by the down file.

**8. Risks and trade-offs:** A writer outside the tested set would fail; frozen Group Savings.

**9. Exact decision required:** Approve the exact migration (up 67d5edb4...e321, down 9bd1db3a...) for Phase 6.

**10. What becomes possible:** Joins the manifest.

- Consequence of approving: Database-level protection of contribution records.
- Consequence of deferring: Only application code protects the records.

---

## Group 3: Payout management

### P2-11: The 36 payouts whose money moved but whose status says pending (NGN 36,000)
**1. Finding and pillar:** FI-042 (Pillar 4)

**2. What is wrong:** 36 payout records show 'pending' although their ledger shows exactly one pool debit and equal credits: the status is untrue.

**3. Evidence and status:** Package v2 (SQL sha256 b3213d92...513b) verified on disposable restores: writes 36 statuses and 36 history rows, replay no-op, eight negative cases, client-kill and concurrency tests; the real file has not run through the hosted CLI path; NOT executed.

**4. Impact (customer, financial, operational, launch):** No customer or money effect (test pools); it removes a false alarm and an untrue record.

**5. Available approaches:** Approve the exact file now, approve it for the single Chiuba-dev session, or hold.

**6. Recommended approach:** Approve the exact file for the Phase 6 session, uninterrupted, after a fresh verified backup, with the before and after snapshots.

**7. Why (first principles):** There is no urgency (nothing is lost by waiting) and one backup session can cover every approved install; it must not be interrupted because an interrupted run can still commit.

**8. Risks and trade-offs:** Statuses are terminal; only a whole-project restore recovers; backup custody is deferred (D-MF-61) but a fresh verified backup is mandatory.

**9. Exact decision required:** Approve exactly pillar4_36_payout_reconciliation.sql (b3213d92...513b) for Phase 6.

**10. What becomes possible:** Phase 6 executes and verifies.

- Consequence of approving: 36 records become true.
- Consequence of deferring: They stay pending and keep alarming the monitor.

### P2-12: The 18 superseded payout attempts (NGN 170,720) and the 2 fixture payouts (NGN 2,000)
**1. Finding and pillar:** FI-042 (Pillar 4)

**2. What is wrong:** 18 pending payouts have no ledger entry and their recipients were already paid by a successful sibling; 2 more have no reliable member or group link. No process owns any of them.

**3. Evidence and status:** Classified by evidence (read-only classifier, 36 / 18 / 2): each of the 18 recipients has successful payouts at least equal to completed cycles; the 2 are a ZZPAY fixture and an empty-metadata record. Candidates only; terminal if closed.

**4. Impact (customer, financial, operational, launch):** No money owed (all test groups).

**5. Available approaches:** 18: close as failed with a recorded reason, leave, or classify as fixtures. 2: close as fixtures, keep for investigation, or leave.

**6. Recommended approach:** 18: close as failed with the reason 'superseded duplicate attempt; recipient already paid', as a separate bounded package after the 36. 2: close as fixtures only if you confirm they are test data; otherwise keep.

**7. Why (first principles):** The evidence is complete for the 18, and a permanent pending row is a standing false alert; the 2 lack evidence so your confirmation is the evidence.

**8. Risks and trade-offs:** Terminal statuses.

**9. Exact decision required:** Two separate answers: (a) the 18, (b) the 2.

**10. What becomes possible:** A bounded package for each approved set (like P2-11).

- Consequence of approving: Pending payouts reach 0 owned-by-nobody.
- Consequence of deferring: Residual alerts; FI-042 stays open.

### P2-13: Held-payout behaviour: deploy the FI-041 fix, new wording, resume-lease order
**1. Finding and pillar:** FI-041, FI-043, FI-044 (Pillar 4)

**2. What is wrong:** FI-041: a recipient frozen between two checks was answered 'wallet not found' with no hold. FI-043: the held-payout message reads 'taking a bit longer... Expect it by soon' and never says the account is restricted. FI-044: a held attempt delays the post-release payout by up to 5 minutes.

**3. Evidence and status:** FI-041 fixed and committed (ed99a27), 4/4 and regressions, not deployed. FI-043 and FI-044 unchanged.

**4. Impact (customer, financial, operational, launch):** Customer clarity at a sensitive moment; no money loss.

**5. Available approaches:** FI-041: include in the release. FI-043: approve new wording or keep. FI-044: change order or leave.

**6. Recommended approach:** Include FI-041; approve this wording: 'Your {group} payout is on hold because your account is restricted. Nothing is lost: it will be paid automatically once the restriction is lifted. If you think this is a mistake, contact support.'; leave FI-044 (a delay of minutes).

**7. Why (first principles):** The current text is untrue by omission; FI-044 is cosmetic.

**8. Risks and trade-offs:** New notification wording needs a registry addition (frozen voice layer).

**9. Exact decision required:** Approve the three answers separately.

**10. What becomes possible:** Phase 3.

- Consequence of approving: A held member is told the truth.
- Consequence of deferring: Misleading message remains.

---

## Group 4: Treasury and financial integrity

### P2-14: Verified Treasury status (the founder reports OW-70 and OW-85 as completed)
**1. Finding and pillar:** OW-70, OW-85, OW-81, OW-93, OW-97 (Treasury)

**2. What is wrong:** Nothing is wrong; this entry records what the evidence actually supports, because 'completed' can mean four different things.

**3. Evidence and status:** Re-read from Chiuba-dev on 2026-11-29: history 249 (latest 20261129100000); none of 20261117130000, 20261118110000, 20261118110500, 20261129110000 installed; service_role can STILL update and delete liquidity_events and update the treasury counter; the file 8 columns are absent; only apply_treasury_event and treasury_event_gaps exist; counter -578,579, derived -563,079 (difference -15,500), 1,313 events, 0 opening events, 1 known duplicate reversal pair. On disposable restores all four files and the code verified (57/57, 12/12, 27/27, 47/47).

**4. Impact (customer, financial, operational, launch):** OW-70 and OW-85: investigated, locally implemented, verified on disposable, committed locally (c221379); NOT installed, NOT deployed, NOT verified hosted: status PARTIAL (IMPLEMENTED - NOT VERIFIED), not CLOSED. OW-81: DEFERRED (mechanism verified, no opening event needed for development). OW-93: CLOSED as an accepted historical exception (difference static, cause unproven, monitored, not repaired). OW-97: PARTIAL (read-only detector prepared as 20261129110000; hosted not installed; suspense refund has no writer). OW-90: PARTIAL (no approved runtime).

**5. Available approaches:** Accept this status table as the record, or supply evidence that a hosted install I cannot see occurred.

**6. Recommended approach:** Accept the table. If 'completed' meant 'engineering finished and verified on disposable', that is true and recorded; closure needs the hosted install, deployment and verification.

**7. Why (first principles):** Closing on disposable evidence alone would repeat the mistake the registers exist to prevent.

**8. Risks and trade-offs:** None.

**9. Exact decision required:** Confirm that completion means engineering completion, not hosted closure.

**10. What becomes possible:** Phase 6 plans the installs.

- Consequence of approving: One honest record.
- Consequence of deferring: Ambiguity persists.

### P2-15: Approve the Treasury installation sequence on Chiuba-dev
**1. Finding and pillar:** OW-70, OW-85, OW-97 (Treasury)

**2. What is wrong:** Hosted service_role can still edit and delete treasury events and edit the counter.

**3. Evidence and status:** Sequence verified in order on a full restore of the hosted backup: 20261117130000, then 20261118110000, then 20261129110000, then a backend release containing c221379, then 20261118110500 (with a rolled-back probe). Each: apply then repair, counter and event totals unchanged, difference -15,500 unchanged, drift check exit 0.

**4. Impact (customer, financial, operational, launch):** Closes the privilege gap and makes the counter a projection of events; no customer effect.

**5. Available approaches:** Approve the order stepwise; approve only the first three; hold.

**6. Recommended approach:** Approve the first three for the Phase 6 session; approve the fourth step (phase 2) only after the integrated backend is deployed against Chiuba-dev.

**7. Why (first principles):** The first three are privilege narrowing, additive constraints and one read-only function; phase 2 must not precede the single-writer release.

**8. Risks and trade-offs:** Applying phase 2 first would make the old writer fail after inserting an event; rollback files exist.

**9. Exact decision required:** Approve each file separately (four approvals), plus retiring the pre-phase-2 guard in the durability suite (recommended: replace it by the ownership test P0).

**10. What becomes possible:** Phase 6 executes one file at a time.

- Consequence of approving: Treasury hardening installed.
- Consequence of deferring: Privilege gap stays.

### P2-16: Which of the still-valid older migration proposals do you want reviewed
**1. Finding and pillar:** Older proposals (Money movement)

**2. What is wrong:** Three older proposals remain valid and uninstalled; two are already in effect; one is superseded; one data seed needs a new version.

**3. Evidence and status:** Phase 1 report section 1.5: 20261113120000 operating-account controls (528 lines, adds the operating_funding type, creates the operating policy), 20261113100000 notification priority rank (frozen notification platform), the KYC pair (deferred by D-MF-42). 20261117100000 and 20261118130000 already in effect; 20261119120000 superseded.

**4. Impact (customer, financial, operational, launch):** Operating controls and KYC atomicity are real-money and identity protections.

**5. Available approaches:** Review now; defer to the pre-launch phase; drop.

**6. Recommended approach:** Defer all three to Phase 7 preparation, because each needs a policy conversation (operating floor and budget, KYC scope, notification priority) that is not on the critical path; drop the two already in effect.

**7. Why (first principles):** They do not block the pillar work, and approving old files from the old inventory is exactly the risk the re-validation found.

**8. Risks and trade-offs:** KYC writes stay non-atomic (silent divergence possible) until handled.

**9. Exact decision required:** Confirm the deferral and the two drops.

**10. What becomes possible:** The manifest is clean.

- Consequence of approving: Clear plan.
- Consequence of deferring: Old proposals linger.

### P2-17: Verify that the installed success guard does not refuse the referral-reward reopen path
**1. Finding and pillar:** New finding (Pillar 1)

**2. What is wrong:** The installed guard also covers 'reward', which the reviewed design excluded because referrals.ts reopens a failed reward by update before posting; that path may be refused.

**3. Evidence and status:** Hosted guard body lists reward; proposal 20261119120000 excluded it on purpose (Phase 1 section 1.5). Not tested.

**4. Impact (customer, financial, operational, launch):** A referral reward could fail to be paid.

**5. Available approaches:** Authorise a disposable test and, if confirmed, a fix.

**6. Recommended approach:** Authorise the disposable test.

**7. Why (first principles):** Cheap and decisive.

**8. Risks and trade-offs:** None.

**9. Exact decision required:** Authorise the test.

**10. What becomes possible:** Phase 3.

- Consequence of approving: Known behaviour.
- Consequence of deferring: Possible silent referral failures.

---

## Group 5: Customer support and disputes

### P2-18: Let a customer tie a ticket to a transaction or group, and merge repeat complaints
**1. Finding and pillar:** FI-052, FI-056 (Pillar 6)

**2. What is wrong:** The form invites a reference-style value but the route accepts only a UUID; no screen prefills it; 0 of 432 tickets are linked, so staff get no evidence. A repeat complaint after 2 minutes creates a second ticket.

**3. Evidence and status:** ContactSupportScreen placeholder 'TXN1234567890'; customerTransactionAccess requires a UUID (asserted by an existing test); hosted ticket counts.

**4. Impact (customer, financial, operational, launch):** Staff must ask for details; automatic refund cases can never open from the app.

**5. Available approaches:** 1) Prefill from receipts and group screens. 2) Also accept the printed reference under the same ownership check. 3) Both. Duplicates: merge into the open ticket for the same transaction, or leave.

**6. Recommended approach:** 3, and merge duplicates once linking works.

**7. Why (first principles):** Prefilled links remove typing; accepting references helps a customer who phones you; merging keeps one thread per problem.

**8. Risks and trade-offs:** Frozen support and screen code touched.

**9. Exact decision required:** Approve both answers.

**10. What becomes possible:** Phase 3.

- Consequence of approving: Every ticket arrives with evidence.
- Consequence of deferring: Tickets stay unlinked.

### P2-19: A route to dispute a missed contribution, removal or debt, and who may reinstate
**1. Finding and pillar:** FI-053 (Pillar 6)

**2. What is wrong:** There is no category for these disputes, no group link, and no reinstatement function anywhere.

**3. Evidence and status:** Screen issue list; code search for reinstatement: none; excuses never recorded.

**4. Impact (customer, financial, operational, launch):** A wrongly removed member has no remedy.

**5. Available approaches:** A) Issues plus a staff excuse action. B) Also a staff reinstatement action. C) Categories only.

**6. Recommended approach:** B, built after P2-01 to P2-05 are decided, with reinstatement restricted to the founder or an administrator holding the disputes permission, restoring the member's place and counters from the audit history and never the cycles already paid.

**7. Why (first principles):** A remedy that cannot restore is not a remedy; the rules for slots and counters must exist first.

**8. Risks and trade-offs:** Restoring affects rotation and counts; every action audited.

**9. Exact decision required:** Approve B and the authority.

**10. What becomes possible:** Phase 3 after Group 1.

- Consequence of approving: A real appeal.
- Consequence of deferring: Do not launch with real members.

### P2-20: Show a customer their refund or chargeback case
**1. Finding and pillar:** FI-054 (Pillar 6)

**2. What is wrong:** The route exists; no screen calls it.

**3. Evidence and status:** Source search.

**4. Impact (customer, financial, operational, launch):** A customer waiting for a refund sees only the ticket thread.

**5. Available approaches:** On the ticket detail; a separate view; leave.

**6. Recommended approach:** On the ticket detail (smallest, existing data).

**7. Why (first principles):** Least new surface.

**8. Risks and trade-offs:** Low.

**9. Exact decision required:** Approve.

**10. What becomes possible:** Phase 3.

- Consequence of approving: Visible status.
- Consequence of deferring: Opaque refunds.

### P2-21: The founder-operated support routine and the promise to customers
**1. Finding and pillar:** FI-055 (Pillar 6)

**2. What is wrong:** 369 open and 12 in progress tickets are over 7 days old, 363 unassigned; nothing runs the SLA, notices or escalation; no owner or playbook; the duplicate-ticket reply promises '2-24 hours' that nothing measures.

**3. Evidence and status:** Hosted counts (development data); scheduler runs only when a developer starts the API; OW-51.

**4. Impact (customer, financial, operational, launch):** At launch a customer hears nothing.

**5. Available approaches:** Define owner, hours, triage routine, promise and escalation.

**6. Recommended approach:** Owner: you, with a named deputy. A fixed 15-minute daily triage of the attention queue. Promise: 'We usually reply within one working day', 'taking longer' notice at 24 hours, resolution target 5 working days, provider problems escalated the same day, weekly review of open tickets. Replace the '2-24 hours' text. The SLA job runs on the approved runtime.

**7. Why (first principles):** A small promise you can keep builds more trust than a fast one you cannot.

**8. Risks and trade-offs:** Your time is the constraint; the promise must match it.

**9. Exact decision required:** Approve the routine and the wording, or give your own numbers.

**10. What becomes possible:** Phase 3 drafts the wording; Phase 7 rehearses.

- Consequence of approving: A defined operation.
- Consequence of deferring: No guaranteed reply.

---

## Group 6: Launch infrastructure and publication (decide in parallel; none blocks Groups 1 to 5)

### P2-22: Publication, merge strategy and the founder's main-tree work
**1. Finding and pillar:** D-MF-57/58 (All)

**2. What is wrong:** Nothing is integrated; the lineage is 98 commits ahead of origin/master; the main tree holds the founder's own identity and email-change work (adminStaff.ts, auth.ts, forwardedUserRpc.ts, emailChange.ts, two security tests) that the lineage lacks.

**3. Evidence and status:** Phase 1 sections 1.3 and 1.4 (three-way table).

**4. Impact (customer, financial, operational, launch):** Without integration there is no deployable build.

**5. Available approaches:** Integration branch (planned) then push after a secret scan; keep local.

**6. Recommended approach:** Approve creating integration/release-candidate-1 from 1315b29 in a new worktree and merging in the Phase 1 order; no push until a separate approval after a secret scan.

**7. Why (first principles):** It protects every original branch and the main tree.

**8. Risks and trade-offs:** The main-tree identity work needs your review as its own commits.

**9. Exact decision required:** Approve the integration branch creation (Phase 5) and, separately later, any push.

**10. What becomes possible:** Phase 5.

- Consequence of approving: One coherent codebase.
- Consequence of deferring: No release candidate.

### P2-23: Backup custody, hosted backups and recovery before launch
**1. Finding and pillar:** D-MF-61, OW-50 (All)

**2. What is wrong:** Recovery depends on one laptop and one passphrase; hosted backups and PITR are absent.

**3. Evidence and status:** Custody document and its correction: three older encrypted backups are already in OneDrive (approved earlier), the newest is not; passphrase held on one laptop; no round-trip decryption test.

**4. Impact (customer, financial, operational, launch):** Total data loss on laptop failure.

**5. Available approaches:** Copy the newest encrypted backup to OneDrive and/or a USB drive; password-manager passphrase plus a second custodian; enable hosted backups and PITR before production.

**6. Recommended approach:** Do all of it before launch; nothing is needed to continue development (D-MF-61). Decide the storage and custodian when convenient.

**7. Why (first principles):** Independent copy and independently held passphrase are the minimum for recovery.

**8. Risks and trade-offs:** Passphrase and backup must never be together.

**9. Exact decision required:** Choose storage and custodian (can wait); approve the plaintext-dump cleanup separately.

**10. What becomes possible:** Phase 8 gate.

- Consequence of approving: Recovery survives this laptop.
- Consequence of deferring: Mandatory before launch; no effect on development.

### P2-24: Runtime, scheduler and provider verification
**1. Finding and pillar:** OW-91, OW-01..06 (All)

**2. What is wrong:** No hosted backend exists so no job runs continuously; no real provider flow has run.

**3. Evidence and status:** OW-91, OW-01 to OW-06, OW-11, OW-12.

**4. Impact (customer, financial, operational, launch):** Reconciliation, missed-contribution detection, payout retries and SLA timers do not run.

**5. Available approaches:** Choose hosting and runtime; send VFD the written questions and arrange the webhook tunnel.

**6. Recommended approach:** Choose the runtime next (the installs in Phase 6 and the device work in Phase 7 depend on it) and send the VFD package now (longest lead time).

**7. Why (first principles):** These two have the longest lead times and gate Phases 6 to 8.

**8. Risks and trade-offs:** Cost and provider response time.

**9. Exact decision required:** Choose the runtime; authorise sending the provider questions.

**10. What becomes possible:** Phases 6 to 8.

- Consequence of approving: Path to a running system.
- Consequence of deferring: Phases 6 to 8 cannot complete.

---

## Remaining coverage notes
- **FI-049 (documented removal sequence)** is decided inside P2-05. **FI-050 (cycles pointing at removed recipients)** is decided inside P2-01. **FI-051 (removal communication)** is P2-05. Forfeited contributions: the member's earlier contributions stay in the pool (stated in the P2-05 message). Outstanding debt: unchanged frozen Emergency Fund debt rules apply; the message explains repayment. Appeal: the 14-day support route (P2-05, P2-19).
- **Duplicate complaint handling (FI-056)** is in P2-18. **Ticket ownership, ageing and escalation (FI-055)** is P2-21.
- **Pillar 3, remaining contribution-integrity decisions:** none beyond P2-07 to P2-10. FI-038 and FI-039 stay recorded and unfixed until approved.
- **Not a decision:** 20261104110000 stays held; 20261120100000 is never applied; opfund_verify_p5 and p4w are already dropped (Phase 1 closeout).

## Treasury evidence table (re-read on 2026-11-29)
| Item | Investigated | Local code | Disposable verified | Committed | Hosted installed | Hosted verified | Status |
|---|---|---|---|---|---|---|---|
| OW-70 event model | yes | yes | yes | c221379 | no | no | PARTIAL (IMPLEMENTED - NOT VERIFIED) |
| OW-85 reversal credits | yes | yes | yes | c221379 | no | no | PARTIAL (IMPLEMENTED - NOT VERIFIED) |
| OW-81 opening balance | yes | mechanism only | yes | yes | no | no | DEFERRED (no opening event on Chiuba-dev: 0 opening events) |
| OW-93 counter drift (-15,500) | yes | n/a | n/a | n/a | n/a | n/a | CLOSED as accepted historical exception (counter -578,579, derived -563,079, static) |
| OW-97 gap detector | yes | yes | yes | c221379 | no | no | PARTIAL (read-only detector prepared; suspense refund has no writer) |
Hosted facts today: history 249 rows, latest 20261129100000; none of the Treasury, Pillar 3 or Pillar 5 proposals installed; service_role can still UPDATE and DELETE liquidity_events and UPDATE the counter; 1,313 events, 1 known duplicate reversal pair, 1 outbox row. **Remaining financial-integrity blockers:** the hosted installs (P2-15), the single-writer deployment, and OW-90's runtime.

# Chiuba founder decision packet (2026-11-29)

Baseline: `CHIUBA_SIX_PILLAR_CONSOLIDATED_READINESS_REPORT_2026-11-29.md` and the underlying pillar reports, packages, registers and worktrees (state in `CHIUBA_ENGINEERING_INTEGRATION_MAP_2026-11-29.md`). **42 decisions in six groups. None is taken here: every recommendation is advice, and no approval is assumed.** Each decision is separate: approving one approves nothing else. Hosted installs additionally need their own fresh verified backup and exact-file approval (standing rule D-MF-55 and D-MF-58); backup custody is deferred for development under D-MF-61 and mandatory before launch, and that deferral authorises no hosted financial write or material migration.

## How to read each decision
Question, why it matters, what the system does today, options, recommendation with first-principles reasoning, financial and customer consequences, risk and reversibility, evidence needed, and what it blocks (LOCAL implementation, HOSTED installation, or LAUNCH).

## Priority by dependency (take them in this order; later tiers depend on earlier ones)
1. **Tier 0, housekeeping that unblocks integration:** DP-F8 (which worktrees may commit locally), DP-F7 (publication and merge strategy), DP-E5 (authorise the read-only re-validation of the older proposed migrations), DP-F9 (drop opfund_verify_p5).
2. **Tier 1, policy decisions that unlock local implementation:** DP-C1 slot policy, DP-C2 recovered misses, DP-C3 who may excuse, DP-C4 grace pause, DP-C5 removal explanation, then DP-C6; DP-A3 refund of a contribution, DP-A2, DP-A4; DP-B4, DP-B5; DP-D1, DP-D3, DP-D5; DP-D2 only after DP-C1 to DP-C4.
3. **Tier 2, hosted installation approvals (each needs a fresh verified backup):** DP-E1 treasury sequence, DP-A1 contribution guard, DP-C8 atomic removal, DP-B1 the 36-payout reconciliation, then DP-B2 and DP-B3 closures. Suggested single session order is in the master roadmap.
4. **Tier 3, launch infrastructure and operations:** DP-F4 runtime, DP-F5 provider verification (start early: longest external lead), DP-F3 hosted backups and PITR, DP-F1 independent custody, DP-F2 plaintext dumps, DP-F6 production project, DP-D4 support operating model, DP-A5 device session, DP-E3, DP-E4, DP-E6, DP-E7, DP-B6, DP-B7, DP-C7, DP-D6.

## Corrections found while preparing this packet (conflicts between records, evidence is authoritative)
- **Backup copies:** the Pillar 4 custody document said no off-laptop copy exists and treated OneDrive as unauthorised. The files actually present in `OneDrive\ChiubaBackups` show three older encrypted backups already stored there under the earlier approval (D-MF-59). What is still true: the newest backup (BKP-2026-11-28-02) is not there; passphrase custody is incomplete; no cloud round-trip decryption test exists. DP-F1 states the corrected position.
- **Migration inventory:** its first table still marks as proposed several migrations that the hosted history shows installed (20261116130000, 20261117110000, 20261117120000, 20261117140000, 20261117150000, 20261117160000). The hosted history (249 rows, read-only, 2026-11-29) is authoritative; the integration map lists the real state.

## A. Pillar 3: contribution integrity

### DP-A1: Install the paid-contribution guard (migration 20261130100000) on Chiuba-dev?
- **Why it matters:** It stops a paid contribution from existing without its own matching transaction (today the database allows it; 1,287 legacy test rows prove it happened).
- **Current behaviour or state:** Implemented and tested on disposable (commit e0330f0, up sha256 67d5edb4...e321, down 9bd1db3a...). Not installed. Every current writer already conforms; all 2,362 linked paid rows on Chiuba-dev conform; legacy rows are never rewritten. Touches frozen Group Savings.
- **Options:** 1) Approve the exact file. 2) Approve after the integrated build and fixture updates are merged. 3) Hold.
- **Recommendation (advice only):** Option 2 for sequencing, approval of the exact file now. Reason: the guard is a database wall that protects records regardless of the application, it is bounded (one trigger, no data change) and fully reversible by the down file; installing it before the rest only matters once a runtime writes contributions, so it can wait for the integration but should not be dropped.
- **Financial and customer consequences:** Financial: none to balances. Customer: a future buggy writer fails loudly instead of recording a payment with no transaction.
- **Risk and reversibility:** A writer outside the tested set (a script) would fail; rollback is one command and loses nothing. Schema cache: a trigger needs no reload.
- **Evidence needed:** Fresh backup, hash recomputed, hosted catalog check, rolled-back probe, snapshot before and after (package PILLAR3_HOSTED_INSTALLATION_PACKAGE.md).
- **Blocks:** blocks HOSTED installation

### DP-A2: Fix FI-038: should a cycle that is opened again leave an existing contribution row untouched?
- **Why it matters:** Opening a cycle upserts pending rows and can reset a paid row to pending; a claimed one self-heals, a legacy paid one would be marked missed.
- **Current behaviour or state:** lib/groupCycles.ts upsert with the default ON CONFLICT DO UPDATE. Whether a real caller re-opens a cycle that already has paid rows (for example a payout retry after early payments) is NOT established.
- **Options:** 1) Do nothing on conflict (ignore duplicates). 2) Leave as is and document. 3) First prove a real caller exists, then decide.
- **Recommendation (advice only):** Option 3 then 1: a bounded disposable investigation of the callers first, because the fix touches a frozen cycle path; the change itself is one option on the call and cannot move money. Reason: a paid record must never be rewritten by a bookkeeping call.
- **Financial and customer consequences:** Financial: none directly (record state). Customer: a paid member never reads pending again.
- **Risk and reversibility:** Low; reversible code change; a test must prove an existing row is untouched.
- **Evidence needed:** Caller analysis plus a regression test on disposable.
- **Blocks:** blocks LOCAL implementation

### DP-A3: FI-039: what must happen to the contribution record when its transaction is refunded or charged back?
- **Why it matters:** No refund or reversal function touches the contribution row, so a refunded contribution still reads paid and the pool keeps the money.
- **Current behaviour or state:** Chargeback refund is atomic by transaction (installed); the obligation stays paid; no rule for a contribution that already funded a payout.
- **Options:** 1) Keep paid, annotate the obligation and refund from the operating account. 2) Reopen the obligation and claw back from the pool. 3) Forbid refunding a contribution whose cycle has paid out. 4) Combination: 3, and 2 only before the payout.
- **Recommendation (advice only):** Option 4. First principles: the pool money belongs to the group; once a payout used it, clawing back would break another member's payout, so refund from the company account and keep the record paid with an explicit annotation; before payout, reopening the obligation is honest and safe.
- **Financial and customer consequences:** Financial: option 1 and 4 cost the company; option 2 changes pool and payout maths. Customer: the member sees a refund that matches their record.
- **Risk and reversibility:** Medium: touches group money rules; irreversible once a refund posts.
- **Evidence needed:** Disposable scenario tests of both before-payout and after-payout refunds; OW-84 hosted end-to-end is still blocked.
- **Blocks:** blocks LOCAL implementation

### DP-A4: FI-040 receipt: client-only fix as built, or also return the cycle from the server?
- **Why it matters:** The server does not return the cycle; the screen shows the cycle the customer confirmed, which could differ if the cycle rolled during the request.
- **Current behaviour or state:** Screen corrected locally (commit 1315b29): success only when confirmed, 202 shown as being verified, cycle shown from the client, reference when available.
- **Options:** 1) Keep client-only. 2) Add the cycle to the 201 and 202 bodies (additive).
- **Recommendation (advice only):** Option 2: it removes the one place the receipt could state the wrong cycle, and an added field cannot break existing clients.
- **Financial and customer consequences:** Customer clarity only.
- **Risk and reversibility:** Low; touches a frozen route additively.
- **Evidence needed:** Route test plus device check.
- **Blocks:** blocks LOCAL implementation

### DP-A5: Provide a physical device and a test account for the receipt, held-payout and support checks?
- **Why it matters:** Pillar 3 cannot close without a device check of success, processing, failure and retry.
- **Current behaviour or state:** No device has been used; screen logic tested at 11 of 11 without rendering.
- **Options:** 1) A scheduled device session. 2) An emulator session first.
- **Recommendation (advice only):** Option 1 once an integrated build exists; an emulator can precede it.
- **Financial and customer consequences:** None financial (test funds only).
- **Risk and reversibility:** None.
- **Evidence needed:** Recorded screens, references and ledger rows for each state.
- **Blocks:** blocks LAUNCH (not local development)

## B. Pillar 4: payout management and the outstanding reconciliation

### DP-B1: Approve the exact 36-payout reconciliation (pillar4_36_payout_reconciliation.sql, sha256 b3213d92...513b)?
- **Why it matters:** 36 payouts (NGN 36,000) show pending although their ledger shows the money moved; the status is untrue.
- **Current behaviour or state:** Package v2 verified on disposable restores (positive, replay, eight negative cases, kill and concurrency tests); writes 36 statuses and 36 history rows; not executed. The real file has not run through the hosted CLI path.
- **Options:** 1) Approve the file, run once after a fresh verified backup. 2) Approve later with the other Chiuba-dev operations in one session. 3) Hold.
- **Recommendation (advice only):** Option 2: it is data on development fixtures with no customer effect, so nothing is lost by waiting, and one backup session can cover the treasury and guard installs. It must not run unattended or be interrupted (an interrupted run can still commit).
- **Financial and customer consequences:** Financial: none (no money moves). Customer: none (test pools).
- **Risk and reversibility:** Terminal statuses cannot be rolled back; only whole-project restore, never rehearsed on hosted.
- **Evidence needed:** Execution checklist PILLAR4_36_PAYOUT_EXECUTION_CHECKLIST.md: backup, hashes, before and after snapshots.
- **Blocks:** blocks HOSTED installation

### DP-B2: Close the 18 superseded payout attempts (NGN 170,720) as failed with a recorded reason?
- **Why it matters:** They have no ledger entry, their recipients were already paid, and no automatic process owns them.
- **Current behaviour or state:** Candidates only; classified by evidence; no approval; terminal.
- **Options:** 1) Close as failed with reason. 2) Leave pending and exclude from monitors. 3) Classify as fixtures.
- **Recommendation (advice only):** Option 1, separately from B1 and after it, because the evidence is complete (every recipient has completed cycles at least equal to successful payouts) and a perpetual pending row keeps alarming the payout monitor.
- **Financial and customer consequences:** Financial: none. Customer: none (test groups).
- **Risk and reversibility:** Terminal.
- **Evidence needed:** Per-id evidence listing and a bounded SQL package like B1 (to be prepared on approval).
- **Blocks:** blocks HOSTED installation

### DP-B3: Classify and close the 2 fixture payouts (NGN 2,000)?
- **Why it matters:** One is a ZZPAY fixture, one has empty metadata; no reliable member or group association.
- **Current behaviour or state:** Unresolved; separate from the 18.
- **Options:** 1) Accept as fixtures and close. 2) Keep for investigation. 3) Leave.
- **Recommendation (advice only):** Option 1 only if you accept the fixture classification on the evidence; otherwise Option 2. They carry no money.
- **Financial and customer consequences:** None financial.
- **Risk and reversibility:** Terminal.
- **Evidence needed:** The two ids and their creation context.
- **Blocks:** blocks HOSTED installation

### DP-B4: Deploy the FI-041 fix (re-check the hold when the wallet lookup finds no active wallet)?
- **Why it matters:** Without it a recipient frozen between two checks is answered 'wallet not found' with no hold record or notice.
- **Current behaviour or state:** 7-line local change plus tests (4/4 and regressions); uncommitted in the Pillar 4 worktree.
- **Options:** 1) Include in the integrated release. 2) Hold.
- **Recommendation (advice only):** Option 1: a defect with no policy content; it only makes the existing accepted hold policy apply at a second moment.
- **Financial and customer consequences:** Customer: the held member is told. No money effect.
- **Risk and reversibility:** Low.
- **Evidence needed:** Existing tests plus the integrated regression.
- **Blocks:** blocks LOCAL implementation

### DP-B5: Approve new wording for a held payout (FI-043)?
- **Why it matters:** The hold reuses a delay notice that says 'Expect it by soon' and never says the account is restricted.
- **Current behaviour or state:** Notification templates are frozen; no change made.
- **Options:** 1) New template: your payout is on hold because your account is restricted; it is paid automatically when the restriction ends; contact support. 2) Keep.
- **Recommendation (advice only):** Option 1: the current text is untrue by omission.
- **Financial and customer consequences:** Customer clarity.
- **Risk and reversibility:** Low; needs a registry addition.
- **Evidence needed:** Rendered text on a device.
- **Blocks:** blocks LOCAL implementation

### DP-B6: FI-044: should a held attempt stop refreshing the payout resume lease?
- **Why it matters:** A held attempt delays the post-release payout by up to 5 minutes.
- **Current behaviour or state:** Observation only.
- **Options:** 1) Check the hold first. 2) Leave.
- **Recommendation (advice only):** Option 2 for now (cosmetic delay), revisit with the integrated build.
- **Financial and customer consequences:** Delay of minutes after a restriction ends.
- **Risk and reversibility:** Low.
- **Evidence needed:** n/a
- **Blocks:** blocks LOCAL implementation

### DP-B7: FI-042: who owns pending payouts that have no idempotency key and fall outside the reconciliation window?
- **Why it matters:** No automatic process owns them.
- **Current behaviour or state:** Read-only classifier exists; resolution is a manual, approved operation.
- **Options:** 1) Founder-run periodic classifier review. 2) A scheduled read-only alert only.
- **Recommendation (advice only):** Option 2 on an approved runtime, with Option 1 as the action path.
- **Financial and customer consequences:** None.
- **Risk and reversibility:** Low.
- **Evidence needed:** Classifier output in the daily routine.
- **Blocks:** blocks LAUNCH (not local development)

## C. Pillar 5: default handling

### DP-C1: What happens to a removed member's payout slot, and to cycles already pointing at them (FI-045, FI-050)?
- **Why it matters:** Today a removed recipient with no eligible substitute stalls the rotation and the notice goes to the removed member; 23 cycles name removed recipients.
- **Current behaviour or state:** Removed members keep their position; the engine refuses to pay them; promotion happens only to an eligible later member.
- **Options:** A) Shrink: reassign the cycle to the next unpaid member and shorten the rotation. B) Replace: hold until the leader brings in a replacement. C) Hybrid: hold for a stated period, then shrink.
- **Recommendation (advice only):** Option C. First principles: the remaining members are owed money and must not wait indefinitely; a replacement keeps the pot size but may never arrive, so a bounded wait then shrink protects them. The hold must be visible and announced to the group, never to the removed member.
- **Financial and customer consequences:** Financial: shrinking reduces the pot per cycle by one contribution; a member removed after collecting leaves the group one contributor short (Emergency Fund and debt rules apply). Customer: members see a clear state and date.
- **Risk and reversibility:** Medium-high: changes rotation structure; not reversible for a cycle already paid.
- **Evidence needed:** Disposable tests of both branches; no payout ever to a removed member.
- **Blocks:** blocks LOCAL implementation

### DP-C2: Should a recovered miss stop counting against payout order (FI-046)?
- **Why it matters:** The lifetime miss counter never decreases and drives promotion and ranking; the built evidence resolver would treat recovered or excused misses as history but is off by default.
- **Current behaviour or state:** Legacy counter decides (117 active members carry a lifetime miss).
- **Options:** A) Switch the resolver consumers on, first in observation mode. B) Change the legacy counter to a current-miss count. C) Keep and tell members.
- **Recommendation (advice only):** Option A after an observation period: it is already built and tested, uses the append-only history, and the observation mode shows how many real decisions would change before anything changes.
- **Financial and customer consequences:** Financial: payout order changes for recovered members. Customer: fairer and explainable.
- **Risk and reversibility:** Medium; reversible by the switch.
- **Evidence needed:** Observation-mode counts on real data; disposable differences test.
- **Blocks:** blocks LOCAL implementation

### DP-C3: Who may excuse a missed contribution and on what evidence (FI-047)?
- **Why it matters:** No application code records an exemption; a platform failure can turn into a personal default and removal.
- **Current behaviour or state:** The append-only exemption table and function exist (0 rows); nothing calls them.
- **Options:** A) Founder or an administrator with an explicit permission only. B) Automatic for causes the platform itself recorded. C) The member asks through support and staff decide.
- **Recommendation (advice only):** A plus B, with C as the member's route. Leaders must not excuse their own members. Reason: the evidence for a platform cause is the platform's own record.
- **Financial and customer consequences:** Financial: none directly. Customer: a remedy exists.
- **Risk and reversibility:** Medium: authority and evidence rules; exemptions are append-only (reversible by a later record, never edited).
- **Evidence needed:** Defined causes list, audit trail, disposable end-to-end test.
- **Blocks:** blocks LOCAL implementation

### DP-C4: Should the grace period pause or the miss be excused automatically when the platform could not take the payment?
- **Why it matters:** The miss job has no maintenance, freeze or provider-failure check.
- **Current behaviour or state:** Two missed cycles remove the member regardless.
- **Options:** A) Automatic exemption for recorded maintenance or freeze windows and refused attempts. B) Manual only. C) A fixed extra grace after any maintenance.
- **Recommendation (advice only):** Option A, using recorded windows and refused-attempt evidence; it protects members at the moment the platform is at fault.
- **Financial and customer consequences:** Customer: no removal for the platform's failure. Financial: none.
- **Risk and reversibility:** Needs reliable records of windows; wrong windows excuse real misses (visible in the evidence log).
- **Evidence needed:** Recorded windows and attempts exist and can be queried; test.
- **Blocks:** blocks LOCAL implementation

### DP-C5: What must a removed member be told (FI-051)?
- **Why it matters:** Removal forfeits contributions and leaves debt; today there is no statement.
- **Current behaviour or state:** A removal event exists; no explanation text.
- **Options:** Approve a message covering: why (two consecutive missed contributions with dates), contributions stay in the group pool, any Emergency Fund debt and how to repay, that debt blocks joining or creating groups, and how to contest through support.
- **Recommendation (advice only):** Approve that content; wording needs a registry addition.
- **Financial and customer consequences:** Customer clarity and fairness.
- **Risk and reversibility:** Low.
- **Evidence needed:** Rendered text on a device.
- **Blocks:** blocks LOCAL implementation

### DP-C6: FI-049: enforce the documented removal sequence (reminder and escalation before removal) or correct the document?
- **Why it matters:** Code removes at the second consecutive miss without proof the member was reminded.
- **Current behaviour or state:** Reminders are separate scheduled jobs; removal does not check them.
- **Options:** 1) Record the reminders sent on the removal and require them. 2) Correct the document.
- **Recommendation (advice only):** Option 1 (at minimum record the evidence): a removal should be able to prove the member was warned.
- **Financial and customer consequences:** Customer fairness.
- **Risk and reversibility:** Medium: changes removal timing if reminders fail.
- **Evidence needed:** Disposable sequence tests.
- **Blocks:** blocks LOCAL implementation

### DP-C7: FI-051: should a removed member's Emergency Fund debt be reminded or collected beyond voluntary repayment?
- **Why it matters:** 168 removed members owe NGN 259,000 on development data with no reminder.
- **Current behaviour or state:** Debt persists and blocks joining; repayment is voluntary.
- **Options:** 1) Reminders only. 2) Reminders plus deduction from any future payout (already so within the same group). 3) Leave.
- **Recommendation (advice only):** Option 1; escalation beyond that is a business and legal question.
- **Financial and customer consequences:** Financial: recovery of debt.
- **Risk and reversibility:** Low.
- **Evidence needed:** Reminder job test.
- **Blocks:** blocks LOCAL implementation

### DP-C8: Install the atomic non-leader removal (migration 20261201100000) on Chiuba-dev?
- **Why it matters:** FI-048: concurrent removals lose a group-count update (6 of 6) and announce twice.
- **Current behaviour or state:** Local fix with fallback; 10 disposable tests; uncommitted; up sha256 0ef50a15...7fd1 (down 965e2bea...9fb3).
- **Options:** 1) Approve the exact file. 2) Hold with the rest.
- **Recommendation (advice only):** Option 1 in the same session as other approved installs; it is a defect fix with no policy content, bounded to one function, reversible by the down file.
- **Financial and customer consequences:** Group counts stay correct.
- **Risk and reversibility:** The API schema cache must be reloaded or the old path silently runs.
- **Evidence needed:** Fresh backup, hash, catalog check, cache reload, a rolled-back probe.
- **Blocks:** blocks HOSTED installation

## D. Pillar 6: support and disputes

### DP-D1: How does a customer tie a ticket to a transaction or group (FI-052)?
- **Why it matters:** The form invites a reference, the route needs a UUID, no screen prefills it; 0 of 432 tickets are linked.
- **Current behaviour or state:** Free-text field; malformed id is a generic 404 by design.
- **Options:** 1) Add Report a problem to transaction and group screens with the id filled in. 2) Also accept the printed reference under the same ownership check. 3) Both.
- **Recommendation (advice only):** Option 3: prefilled links remove the typing, and accepting the reference helps a customer who contacts you by phone.
- **Financial and customer consequences:** Customer: staff receive evidence. No money effect.
- **Risk and reversibility:** Low; touches frozen support and screen code.
- **Evidence needed:** Route tests (own reference links, foreign reference is the same 404) and a device check.
- **Blocks:** blocks LOCAL implementation

### DP-D2: Give members a dispute route and a remedy for a missed contribution, removal or debt (FI-053)?
- **Why it matters:** No category exists, no group link, and no reinstatement function anywhere.
- **Current behaviour or state:** Only a generic group issue ticket.
- **Options:** A) Dispute issues with the group linked, and a staff action to record an exemption. B) Also a staff reinstatement action. C) Only ticket categories.
- **Recommendation (advice only):** Option B, built only after DP-C1 to DP-C4 are decided, because a reinstatement must know what happens to the slot and the counters.
- **Financial and customer consequences:** Customer: a wrongly removed member can be restored. Financial: restoring affects rotation and counts.
- **Risk and reversibility:** Medium-high; each action must be audited and permissioned.
- **Evidence needed:** Disposable end-to-end test including audit rows.
- **Blocks:** blocks LOCAL implementation

### DP-D3: Should the customer see a refund or chargeback case in the app (FI-054)?
- **Why it matters:** The route exists; no screen calls it.
- **Current behaviour or state:** Refund status is known only from the ticket thread.
- **Options:** 1) Show on the ticket detail. 2) A separate view. 3) Leave.
- **Recommendation (advice only):** Option 1 (smallest, uses existing data).
- **Financial and customer consequences:** Customer trust.
- **Risk and reversibility:** Low.
- **Evidence needed:** Screen test and device check.
- **Blocks:** blocks LOCAL implementation

### DP-D4: What is the founder-operated support routine and what is promised (FI-055)?
- **Why it matters:** 369 open and 12 in progress tickets are all over 7 days old, 363 unassigned; nothing runs the SLA or notices; the duplicate-ticket reply promises 2 to 24 hours.
- **Current behaviour or state:** No owner, hours, playbook or scheduler.
- **Options:** Define: owner and deputy, hours, a daily triage of the attention queue, what is promised and when, how a provider problem is escalated, and align the wording to it.
- **Recommendation (advice only):** A small, honest promise you can keep (for example a first reply within one working day) and a daily 15-minute triage, with the SLA job on the approved runtime enforcing it.
- **Financial and customer consequences:** Customer trust; no financial effect.
- **Risk and reversibility:** Founder time is the constraint; the promise must match it.
- **Evidence needed:** A rehearsal on disposable data once a runtime exists.
- **Blocks:** blocks LAUNCH (not local development)

### DP-D5: Should a repeat complaint about the same transaction merge into the open ticket (FI-056)?
- **Why it matters:** Only a 2-minute window merges duplicates.
- **Current behaviour or state:** A later repeat creates a second ticket.
- **Options:** 1) Merge with a visible 'already open' answer. 2) Leave.
- **Recommendation (advice only):** Option 1 once DP-D1 makes transactions linkable.
- **Financial and customer consequences:** Less duplicate work.
- **Risk and reversibility:** Low.
- **Evidence needed:** Route test.
- **Blocks:** blocks LOCAL implementation

### DP-D6: Is the admin-only dispute tracker enough, or should customers file formal disputes (FI-057)?
- **Why it matters:** It was a deliberate decision that customers use tickets.
- **Current behaviour or state:** Admin-only create, assign, resolve, close.
- **Options:** 1) Keep. 2) Add customer filing later.
- **Recommendation (advice only):** Option 1 for launch.
- **Financial and customer consequences:** None.
- **Risk and reversibility:** Low.
- **Evidence needed:** n/a
- **Blocks:** blocks LOCAL implementation

## E. Treasury and money movement

### DP-E1: Approve the Treasury installation sequence on Chiuba-dev, one file at a time, each apply-then-repair?
- **Why it matters:** Hosted service_role can still edit and delete treasury events and edit the counter; the files close that and make the counter a projection of the events.
- **Current behaviour or state:** Verified on disposable restores (privilege script 57/57, compat 12/12, atomicity 27/27 and more); nothing installed. Order: 20261117130000, 20261118110000, 20261129110000, then a backend release containing commit c221379, then 20261118110500 with a rolled-back probe.
- **Options:** 1) Approve the order step by step. 2) Approve only the first two. 3) Hold.
- **Recommendation (advice only):** Option 1 stepwise: the first three are low-risk (privilege narrowing, additive constraints, one read-only function); phase 2 must not be applied until a backend containing the single-writer change is the only writer.
- **Financial and customer consequences:** Financial: counter and event total must be unchanged at every step (difference -15,500 stays). Customer: none.
- **Risk and reversibility:** Phase 2 applied before the backend release would make the legacy writer fail after inserting an event; rollback files exist; counter rows are not rewritten.
- **Evidence needed:** Fresh backup, hashes, drift check exit 0 after each step.
- **Blocks:** blocks HOSTED installation

### DP-E2: Retire or replace the durability suite's pre-phase-2 guard (test 0) at phase-2 time?
- **Why it matters:** It fails by design once the projection trigger exists.
- **Current behaviour or state:** Left unchanged; the ownership suite's P0 replaces it.
- **Options:** 1) Retire it. 2) Replace by P0 in the suite.
- **Recommendation (advice only):** Option 2 (keep a guard, flip its meaning).
- **Financial and customer consequences:** None.
- **Risk and reversibility:** Low.
- **Evidence needed:** Suite result after phase 2 on disposable.
- **Blocks:** blocks LOCAL implementation

### DP-E3: Opening balances for the treasury float and the mirror (OW-81, OW-13, OW-65)?
- **Why it matters:** The float is negative and the mirror unfunded; an opening event needs provider-statement evidence.
- **Current behaviour or state:** DEFERRED by you; the mechanism is verified; no opening event is needed for development.
- **Options:** Decide only when real provider balances exist or at a launch or fresh-start decision.
- **Recommendation (advice only):** Keep deferred; do not invent an opening amount.
- **Financial and customer consequences:** Treasury reporting stays visibly negative.
- **Risk and reversibility:** None while deferred.
- **Evidence needed:** Provider statement.
- **Blocks:** blocks LAUNCH (not local development)

### DP-E4: Keep OW-93 (the NGN 15,500 float difference) as an accepted historical exception?
- **Why it matters:** Cause unproven; static; monitored.
- **Current behaviour or state:** Accepted exception; monitor reports it on its own line; no adjustment made.
- **Options:** Keep, or choose a fresh opening at launch.
- **Recommendation (advice only):** Keep until launch preparation.
- **Financial and customer consequences:** Reporting difference remains.
- **Risk and reversibility:** Low.
- **Evidence needed:** Monitor run before and after every change.
- **Blocks:** blocks LAUNCH (not local development)

### DP-E5: Which of the older proposed migrations still stand and in what order (20261117100000, 20261119120000, 20261113120000, 20261118130000, 20261113100000, the KYC pair)?
- **Why it matters:** The inventory predates later installs; some may be superseded; none has been re-validated against the current hosted schema.
- **Current behaviour or state:** Not installed; the inventory table still marks several INSTALLED migrations as proposed (see the integration map).
- **Options:** 1) Authorise a read-only re-validation of each against the current schema before any approval. 2) Drop superseded ones.
- **Recommendation (advice only):** Option 1: do not approve any of them from the old inventory.
- **Financial and customer consequences:** None until installed.
- **Risk and reversibility:** Installing a stale file over a changed schema.
- **Evidence needed:** A refreshed manifest (integration map section 4).
- **Blocks:** blocks HOSTED installation

### DP-E6: When to enable the guarded features that are OFF: external suspense refund and outward fee retry?
- **Why it matters:** They involve provider calls and customer money outside the ledger.
- **Current behaviour or state:** OFF by default behind switches; real provider behaviour never exercised.
- **Options:** Enable only with a provider capability and written answers.
- **Recommendation (advice only):** Keep OFF until provider verification exists.
- **Financial and customer consequences:** Suspense refunds stay manual.
- **Risk and reversibility:** Money loss if enabled without provider evidence.
- **Evidence needed:** Provider sandbox and answers.
- **Blocks:** blocks LAUNCH (not local development)

### DP-E7: Operating-account buffer and mirror funding policy (OW-14, OW-13)?
- **Why it matters:** The operating account is NGN -86,076 on development data; no capital is defined.
- **Current behaviour or state:** Unset by decision.
- **Options:** Define after real accounts and settlement timing are known.
- **Recommendation (advice only):** Defer.
- **Financial and customer consequences:** n/a
- **Risk and reversibility:** n/a
- **Evidence needed:** Provider terms.
- **Blocks:** blocks LAUNCH (not local development)

## F. Backup, recovery, integration and production readiness

### DP-F1: Independent backup custody before launch (D-MF-61): which arrangement?
- **Why it matters:** Recovery today depends on one laptop and one passphrase file.
- **Current behaviour or state:** Deferred for development. Correction to earlier records: three older encrypted backups (2026-11-27 bundle and storage, 2026-11-28 pre-OW94 dump) already sit in your OneDrive ChiubaBackups folder (cloud placeholders, approved under D-MF-59); the newest backup (BKP-2026-11-28-02, pre-Pillar-3) is not there; passphrase custody and a cloud round-trip decryption test are not complete.
- **Options:** 1) Copy the newest encrypted backup to the same OneDrive folder and test decryption from another device. 2) A USB drive stored elsewhere. 3) Both.
- **Recommendation (advice only):** Option 3 before launch, with the passphrase held separately (password manager plus a second custodian) and a decryption test by that person.
- **Financial and customer consequences:** Recovery survives loss of this laptop.
- **Risk and reversibility:** Passphrase and backup must never sit together.
- **Evidence needed:** verify_independent_backup_copy.sh result from the independent copy using the independently held passphrase.
- **Blocks:** blocks LAUNCH (not local development)

### DP-F2: Remove or encrypt the old plaintext dump files in the backup root?
- **Why it matters:** They contradict the encrypted-only rule.
- **Current behaviour or state:** Present; not touched.
- **Options:** 1) Delete after confirming an encrypted equivalent. 2) Encrypt then delete. 3) Keep.
- **Recommendation (advice only):** Option 1 or 2 with your explicit approval.
- **Financial and customer consequences:** Smaller exposure.
- **Risk and reversibility:** Irreversible deletion.
- **Evidence needed:** Encrypted equivalent verified.
- **Blocks:** blocks LAUNCH (not local development)

### DP-F3: Hosted backups and point-in-time recovery: pay for and enable?
- **Why it matters:** Chiuba-dev has none; production must.
- **Current behaviour or state:** Absent.
- **Options:** Choose the plan before production.
- **Recommendation (advice only):** Required before real money.
- **Financial and customer consequences:** Cost.
- **Risk and reversibility:** Loss of all financial data on failure.
- **Evidence needed:** A tested restore into a separate project.
- **Blocks:** blocks LAUNCH (not local development)

### DP-F4: Choose the hosting and runtime for the backend and scheduler.
- **Why it matters:** No hosted backend exists, so no scheduled control runs (OW-91).
- **Current behaviour or state:** The API runs only on a developer machine.
- **Options:** Decide host, environment, secrets handling and monitoring.
- **Recommendation (advice only):** Decide before further pillar work depends on it.
- **Financial and customer consequences:** n/a
- **Risk and reversibility:** n/a
- **Evidence needed:** A deployed, monitored build against Chiuba-dev first.
- **Blocks:** blocks LAUNCH (not local development)

### DP-F5: Provider verification: send VFD the written questions and arrange the webhook tunnel test?
- **Why it matters:** No real provider flow has ever run.
- **Current behaviour or state:** Sandbox only; documents prepared.
- **Options:** Send the package; run OW-01 to OW-04.
- **Recommendation (advice only):** Start now; it has the longest external lead time.
- **Financial and customer consequences:** n/a
- **Risk and reversibility:** n/a
- **Evidence needed:** Written answers and a real webhook receipt.
- **Blocks:** blocks LAUNCH (not local development)

### DP-F6: Create or open a production project for inspection?
- **Why it matters:** Production is not inspectable (OW-52).
- **Current behaviour or state:** None.
- **Options:** Decide when.
- **Recommendation (advice only):** After DP-F4.
- **Financial and customer consequences:** n/a
- **Risk and reversibility:** n/a
- **Evidence needed:** Read-only inspection checklist.
- **Blocks:** blocks LAUNCH (not local development)

### DP-F7: Publication and merge strategy for the code (D-MF-57 and D-MF-58).
- **Why it matters:** The release lineage is 98 commits ahead of origin/master; pushing publishes all of it; the main working tree holds about 1,124 uncommitted files, 8 of which differ from the lineage (two in both directions).
- **Current behaviour or state:** Nothing pushed; five local pillar worktrees.
- **Options:** 1) Push the whole lineage after a history secret scan. 2) Rebase and split. 3) Keep local.
- **Recommendation (advice only):** Option 1 after a secret scan, then merge the pillar branches onto it in the order in the integration map.
- **Financial and customer consequences:** n/a
- **Risk and reversibility:** Publishing history with a secret; a wrong merge of the two diverging files.
- **Evidence needed:** Scan result and a three-way merge review.
- **Blocks:** blocks LAUNCH (not local development)

### DP-F8: Commit approvals: which worktrees may commit now?
- **Why it matters:** Pillar 4 and 5 hold uncommitted work.
- **Current behaviour or state:** Pillar 3 and Treasury committed locally; Pillar 4, 5, 6 not.
- **Options:** Approve commits per worktree with a file list.
- **Recommendation (advice only):** Approve Pillar 4 and 5 commits locally (no push).
- **Financial and customer consequences:** n/a
- **Risk and reversibility:** Low.
- **Evidence needed:** Exact staged lists.
- **Blocks:** blocks LOCAL implementation

### DP-F9: Drop the disposable database opfund_verify_p5?
- **Why it matters:** Left from Pillar 5.
- **Current behaviour or state:** Exists; protected databases untouched.
- **Options:** Approve the exact name.
- **Recommendation (advice only):** Approve.
- **Financial and customer consequences:** Disk.
- **Risk and reversibility:** None.
- **Evidence needed:** Name and owner check.
- **Blocks:** blocks LOCAL implementation

## Not decided here
Anything not listed above, including the production go or no-go. No decision in this packet has been taken, and none of the work behind it has been installed, merged, committed (beyond the local commits already reported) or deployed.

## Phase 1 update to DP-E5 (2026-11-29)
The read-only re-validation is done (`CHIUBA_PHASE1_TIER0_VERIFICATION_REPORT.md` section 1.5): 20261117100000 and 20261118130000 are already in effect; 20261119120000 is superseded; 20261113120000, 20261113100000 and the KYC pair remain valid and uninstalled; the role seed needs a new version. DP-E5 therefore becomes: decide which of the three still-valid proposals you want reviewed for installation.

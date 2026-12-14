# Initial Risk Assessment

**Date:** 2026-10-28 · **Status:** first version, for founder review · **Scope:** member defaults, fraud, operations, customer trust · **Not in scope:** reconciliation discrepancies, missing ledger entries, failed transfers/payments, balance mismatches. Those belong to the separately deferred reconciliation workstream (see `docs/RECONCILIATION_TRIAGE_AND_OPERATIONS.md` and the "Deferred Reconciliation Before Beta" project note) and are not investigated here.

This is a risk-management document, not a code audit. It read existing documentation and only the code needed to confirm that a safeguard really exists. **Nothing was run, no live service was called, no code, data or configuration was changed.** `VFD_MOCK_MODE` is unchanged.

## How to read the evidence labels

| Label | Meaning |
|---|---|
| **Confirmed weakness** | Seen in the code or documents: a gap exists whether or not anyone exploits it. |
| **Hypothetical** | A plausible scenario that nothing in the repository proves or disproves. |
| **Safeguard verified** | The mechanism exists in code **and** a document records it being observed working (live test or restore test). |
| **Safeguard unverified** | The mechanism exists in code, but no record shows it working under real conditions. Treated as **not effective yet**. |
| **Derived** | A figure calculated here from configuration values; not measured. |

Likelihood is judged for the first months after launch with a few vetted groups in Enugu. It is a judgement, not a measurement: there is no production data.

---

## 1. Executive summary

Chiuba has unusually thorough *mechanisms* for group-savings risk: an automatic Emergency Fund, per-member debt attribution, automatic removal, a rules engine, device binding, maker-checker for large reversals, and a support ticket system with service-level timers. The weakness is not missing features. It is that **the most important protections have either never run on real data, or depend on providers that are still mocked.**

The five risks that matter most:

1. **A member takes the payout and stops paying (D1).** Nothing holds back or recovers a recipient's money. The one recovery route (deduct from the member's *next payout in the same group*) does not help when each member is paid once per rotation. The remaining members carry the loss.
2. **The Emergency Fund is too small to cover early defaults (D2).** At a 3% rate (**derived**) a group of 10 needs about 3.3 cycles of contributions to build enough for *one* missed contribution; a group of 5 needs about 6.7, which is longer than its own 5-cycle rotation. Until then a default blocks the next payout.
3. **Identity checks are mock-only and no duplicate-identity control was found (F1).** While VFD verification is mocked, every user is "MOCK VERIFIED USER". Even with VFD live, no code was found that rejects the same BVN/NIN on two accounts.
4. **Automatic removal is unproven and has no appeal (D3).** The code that removes a member after two missed cycles has only ever been observed up to the first miss, and the project's own notes flag it as unsafe to trust against real traders without product validation.
5. **Operating dependencies are not in place (O1, O2, O4).** No production host, no monitoring that alerts a person, no real SMS provider for sign-in, and no named person responsible for out-of-hours incidents.

**Overall position:** not ready for open launch. A closed beta with a few hand-vetted groups, low contribution amounts, and a named human watching daily is a defensible way to take these risks while the safeguards are proven.

---

## 2. Risk register

Format: scenario · impact · likelihood · existing safeguards (with evidence label) · gaps · action and whether it **must be resolved before launch (MUST)**, **should be (SHOULD)**, or **can wait (LATER)**.

### A. Member defaults

#### D1. A member receives a payout, then stops contributing
- **Impact:** The other members lose real money. Chiuba loses trust and may face complaints and regulatory questions. Worst for the member paid first, because they have contributed once and received the whole pool.
- **Likelihood: High.** This is the inherent weakness of any rotating savings group, and Chiuba holds no collateral or guarantee. Joining a group has no trust requirement (see F2), so a new account can be in the first payout slot.
- **Safeguards:**
  - Payout order ranks members by group behaviour, contribution consistency, completed history, trust band, then **earliest position/time as the final tie-break** (`payoutRanking.ts`). **Safeguard unverified** as a protection: in a brand-new group all history is tied, so by the code comment the earliest joiner is paid first. That reading was not tested.
  - Missed contributions are detected nightly and counted (**verified live** up to a count of 1, per `WHAT_NOT_DONE_YET.md`, 2026-07-18).
  - A shortfall creates a recorded Emergency Fund debt against the defaulter, a permanent trust penalty, and blocks them from creating or joining another group while it stands (`rules.ts`, `emergencyFundDebt.ts`; verified in the 2026-08-01 10-member simulation).
  - Maximum 2 active groups per user.
- **Gaps (confirmed weaknesses):**
  - Automatic recovery is *deduction from the member's next payout in the same group* (`BACKEND_REVIEW_EMERGENCY_FUND_DEBT.md`). Within a single rotation a member is paid once, so a member who defaults after being paid has no next payout to deduct from. I found no mechanism that takes a defaulter's wallet balance. Repayment is voluntary, and the only pressure is the block on other groups plus a trust penalty.
  - No minimum membership age, trust band or contribution history to be paid early in the rotation.
  - The debt is a fixed one contribution per missed cycle, so a defaulter who stops completely leaves several cycles uncollected.
- **Action:** Decide the policy for the *first* payout slots (founder decision 1). Options include paying new or unproven members last, a minimum joined-for period, a payout cap relative to what the member has contributed, or a leader/guarantor. **MUST (decision and a minimal safeguard before any real-money group).**

#### D2. The Emergency Fund runs out
- **Impact:** A default leaves the pool short. The next recipient's payout is delayed or blocked through no fault of their own; they become angry at Chiuba, not at the defaulter.
- **Likelihood: High in the first cycles, falling as the fund grows.**
- **Safeguards:**
  - 3% of every contribution goes to the group's Emergency Fund automatically (`EMERGENCY_FUND_CONTRIBUTION_RATE = 0.03`). **Safeguard verified** (to the naira across 5 real contributions, 2026-07-18).
  - When the fund cannot cover a shortfall the payout is blocked, not overdrawn. **Safeguard verified** (live, 2026-07-18).
  - Debts, reminders, a low-reserve warning to the leader (GS-48) and a repeated-reliance flag at 3 events. **Safeguard unverified** for the reminder and warning timing; the debt creation and repayment paths were verified in the simulation.
- **Gaps:**
  - **Derived:** the fund gains `0.03 × members` contributions per cycle, so it can first cover one missed contribution after about `33 ÷ members` cycles: roughly 6.7 cycles for 5 members, 3.3 for 10, 1.7 for 20. A default in the first few cycles of a small group cannot be covered at all.
  - What the blocked recipient sees and is told is not recorded anywhere I read.
  - Whether the Emergency Fund counts as a regulated product (consumer-protection "DEON" rules) is an open legal question (`LEGAL_COMPLIANCE_BLUEPRINT.md` §1.3; `legal/IMPLEMENTATION_AND_VERIFICATION_GUIDE.md` §3.4).
- **Action:** (a) Tell members plainly, before they join, that the fund cannot cover an early default. (b) Founder decision 2: a higher early-cycle rate, a minimum group size for monetary groups, or a short payout hold-back. (c) Get a lawyer to confirm the framing. **MUST for (a) and (c); SHOULD for (b).**

#### D3. Automatic removal is unfair, mistimed or never works
- **Impact:** A genuine trader (illness, travel, late bank transfer) is removed with no warning and no appeal. Or the removal fails to fire and a defaulter stays in.
- **Likelihood: Medium.** Real traders will miss payments for ordinary reasons.
- **Safeguards:** 3-day grace period; reminders and an overdue nudge (**unverified**, "never live-verified"); removal after **2 consecutive** missed cycles; `removed_by = NULL` marks it system-driven. The removal has been **observed only as far as the counter reaching 1** (`WHAT_NOT_DONE_YET.md`, 2026-07-18 HIGH FLAG).
- **Gaps (confirmed):** the same threshold applies to daily and monthly groups; no warning between "missed" and "removed"; no appeal or leader override; a leader removed this way can leave a leaderless group with no automatic successor (`KNOWN_TECHNICAL_DEBT.md`). Because the rule counts *consecutive* misses, a member who alternates paying and missing is never removed (**hypothetical**; see D5).
- **Action:** Exercise the removal end to end in a test project; decide a warning step and a leader/ops hold (founder decision 3). **MUST (test and a human-reviewable step for the beta).**

#### D4. A leader defaults or leaves, leaving the group leaderless
- **Impact:** Nobody manages invitations, follow-ups or disputes; members are stranded.
- **Likelihood: Medium.**
- **Safeguards:** succession by the same ranking used for payout order; the Group Savings Terms disclose the leaderless case (matches the recorded gap). **Safeguard verified** as documentation.
- **Gaps:** no successor if none is eligible; no support procedure for leaderless groups.
- **Action:** Write the support procedure for a leaderless group (who steps in, how members are told). **SHOULD.**

#### D5. Repeated lateness or alternating misses never reach the threshold
- **Impact:** A habitual late payer slows every payout and wears out the Emergency Fund without ever being removed.
- **Likelihood: Medium** (**hypothetical**: follows from the "consecutive" rule and the 3-event reliance flag, not observed).
- **Safeguards:** Emergency Fund debt reliance flag at 3 lifetime events, which only notifies the leader (`checkAndFlagEfReliantMembers`, **unverified**); trust and behaviour scores fall.
- **Gaps:** the flag is a notification, not an action; no staff review queue is documented for it.
- **Action:** Decide who reviews flagged members during the beta. **SHOULD** (monitor manually at first); automation **LATER**.

### B. Fraud

#### F1. Fake identities and duplicate accounts
- **Impact:** One person with several accounts can fill a group, take a payout with each, or farm rewards. Unverifiable members undermine the trust model.
- **Likelihood: High while identity verification is mocked; Medium once VFD is live.**
- **Safeguards:**
  - Phone verification through Supabase Auth OTP (architecture correct, but the SMS provider is **disabled** today, `PRODUCTION_READINESS.md` §13).
  - BVN/NIN verification, liveness, and sanctions screening are all in the onboarding flow, but the VFD provider is **mock-only**: it returns "MOCK VERIFIED USER" (`lib/kyc/vfdProvider.ts`). **Safeguard unverified, not effective yet.**
  - Device binding limits an account to one device and caps new-device outflow at ₦20,000 for 24 hours; **safeguard unverified on a physical phone** (`CBN_DEVICE_BINDING_IMPLEMENTATION.md`).
  - Shared-device clusters are detected as evidence for investigators (`CROSS_ACCOUNT_INTELLIGENCE.md`), **unverified on real traffic**.
- **Gaps (confirmed):**
  - I found **no application check that rejects a BVN/NIN already used by another account** in `POST /auth/verify-identity`. A database unique constraint may exist, but the live schema is not tracked in migrations and I did not query it: **unverified**.
  - The identity hash is a plain SHA-256 of the 11-digit number (`auth.ts`). Such a short number can be recovered by trying every value if the table is ever leaked, which weakens the "never recoverable" statement in `CLAUDE.md` §17 (**confirmed design weakness; exploitable only after a data leak**).
- **Action:** Get real VFD verification live (already the top external blocker). Add a duplicate-identity control and check it in a test project. Use a keyed hash (HMAC) for identity numbers. **MUST** for the first two, **SHOULD** for the keyed hash (it needs a careful migration, so plan it rather than rush it).

#### F2. Collusion and fake groups
- **Impact:** A group of five (the minimum) made of fake or colluding accounts takes payouts and leaves. The Emergency Fund and any honest members absorb the loss.
- **Likelihood: Medium.** Creating a group needs the Trusted band or above, which is a real barrier; **joining has no trust requirement** (only outstanding Emergency Fund debt and the 2-group cap, `rules.ts` `group_join`).
- **Safeguards:** create-group trust gate and contribution caps per band (₦300,000 / ₦650,000 / ₦1,000,000, `groupSavingsConfig.ts`); beta groups are meant to be **manually vetted** (`PRODUCT_DECISIONS.md`, a process, not code); three collusion signals (shared device, reciprocal transfers, fan concentration) written as investigator evidence only; free-rider and reliance flags. Group Health is informational only, by decision.
- **Gaps (confirmed):** the collusion signals do not block or freeze anything and have not run on real traffic; longer circular transfer chains are explicitly not detected; the vetting process is not described anywhere I read.
- **Action:** Write down the beta vetting checklist and who performs it; start with groups where Chiuba knows the leader. **MUST (the written process and a named owner).** Automated blocking **LATER**.

#### F3. False claims of payment
- **Impact:** A customer claims they paid or were not credited to obtain a manual credit; a bad actor impersonates staff or a customer.
- **Likelihood: Low for groups, Medium for deposits.** Group contributions are wallet-to-pool ledger movements, so there is no self-reported "I paid". Deposits depend on a signed provider webhook.
- **Safeguards:** webhook signature verification is real and production boot refuses to run with it disabled (**verified in code and tests**, but only against mock data); unmatched credits go to a Suspense account and need an admin to resolve; reversals and Suspense refunds at or above ₦100,000 need a **second admin to approve** (`adminApprovals.ts`, default threshold in production); admin actions are audited.
- **Gaps:** nothing is proven against real VFD behaviour; the support script for "I paid but wasn't credited" is not written; below ₦100,000 a single admin can act.
- **Action:** Write the support procedure and the evidence staff must see before crediting. **SHOULD.** Reconciliation of the underlying discrepancies is the separate workstream.

#### F4. Exploiting group and reward rules
- **Impact:** Chiuba pays out incentives for fake activity, or members gain unfair payout order.
- **Likelihood: Medium** for reward abuse once rewards are on; **Low** for payout-order gaming.
- **Safeguards:** referral rewards are policy-driven (`referralRewardPolicy.ts`, trigger and amount still undecided with VFD) and paid through the idempotent platform-expense path; early payout needs Trusted band plus 2 on-time contributions in that group and a healthy group score (`groupSavingsConfig.ts`, `rules.ts`).
- **Gaps:** referral abuse controls depend on F1; the policy is not final.
- **Action:** Keep referral rewards off, or capped, until identity checks are live. **SHOULD.**

#### F5. Account takeover (SIM swap, stolen phone, PIN guessing)
- **Impact:** Direct loss of a member's wallet and group position.
- **Likelihood: Medium.**
- **Safeguards:** device binding with signed requests on money routes (fails closed once a device was bound), new-device and new-location notifications, and a 24-hour outflow cap after a device replacement. **Safeguard unverified on a physical phone** (the implementation record says so itself).
- **Gaps:** the PIN doubles as the Supabase password; this review did not confirm PIN-attempt lockout (not investigated); real SMS OTP is not enabled.
- **Action:** Test the device-binding flow on a real phone and confirm lockout behaviour. **MUST (real-device test is already an open blocker in `docs/testing/MOCK_MODE_TESTING_BLOCKERS.md`).**

### C. Operations

#### O1. Downtime or an unwatched failure
- **Impact:** Members cannot contribute on the due date and are then penalised for missing; payouts are delayed; nobody notices until customers complain.
- **Likelihood: Medium to High at launch** because the safeguards below are not yet in place.
- **Safeguards:** `/health` and `/health/live` exist; graceful shutdown and a restart policy in code; in-process scheduler with distributed locks (**verified in code**). The production boot gate refuses to start without attestations including `uptime-monitor-configured`.
- **Gaps (confirmed):** no production host chosen; no production Supabase project; no uptime monitor or error tracker running (`PRODUCTION_READINESS.md` §2, §5, §7, §17); no one is documented as on call. Nightly jobs (missed-contribution detection, reminders) are "better tested by manual trigger than observed unattended".
- **Action:** Choose the host, set up the monitor with a named recipient, and make missed-contribution detection tolerant of known downtime (founder decision 4: do members get a pass for a day of Chiuba downtime?). **MUST.**

#### O2. Sign-in and verification depend on providers that are not live
- **Impact:** No one can sign up or recover access; no real identity or payment checks.
- **Likelihood: High until configured.** SMS provider disabled in Supabase; Termii sender ID pending; VFD sandbox not received.
- **Safeguards:** provider abstractions are ready; mock mode cannot be left on in a production boot.
- **Gaps:** these are external blockers, tracked as the top items in `PRODUCTION_READINESS.md` §22. Each needs a contingency owner and date.
- **Action:** Track as launch gates; do not announce a date before VFD and SMS are proven. **MUST.**

#### O3. Delayed payouts caused by stuck or failed jobs
- **Impact:** A recipient does not get paid on the due day.
- **Likelihood: Medium.**
- **Safeguards:** payout jobs are idempotent with ledger-existence checks on replay and a recovery job for stranded transactions (**verified live, 15/15 and 40/40 checks**, per the frozen entries); job-failure alerts page on-call admins for essential jobs (`RECONCILIATION_TRIAGE_AND_OPERATIONS.md`). **Detection-only, not self-healing**, for some payout failures: "a genuinely stuck payout still needs manual completion" (frozen entry, Final Launch-Readiness Audit).
- **Gaps:** who the "on-call admins" actually are is not recorded; no target time to fix a stuck payout.
- **Action:** Name the on-call people and set a target response time. **MUST.**

#### O4. Support cannot keep up, or loses a complaint
- **Impact:** Unresolved complaints turn into public trust damage, especially around money.
- **Likelihood: Medium.**
- **Safeguards:** full ticket lifecycle with service-level timers and priority scoring, fraud auto-escalation, chargeback linking, encrypted ticket content, admin attention queue (`routes/support.ts`; frozen 2026-07-21). **Safeguard verified** as built and tested; not tested with real volume.
- **Gaps:** no staffing, hours, or response targets documented; ticket text is unreadable without `SUPPORT_CONTENT_ENCRYPTION_KEY`, which must be in the password manager (see `HOSTED_SETTINGS_CHECKLIST.md`); real SMS/email/push channels for replies are not live.
- **Action:** Decide support hours and who answers, and publish them in the app. **MUST (a named person and hours); channels with VFD/SMS.**

#### O5. Human error by staff
- **Impact:** A wrong reversal, freeze or approval harms a member.
- **Likelihood: Medium.**
- **Safeguards:** 16-permission admin model; maker-checker for large reversals and Suspense refunds (≥ ₦100,000 in production); admin TOTP; audit log of every admin action; ledger corrections are reversing entries, never edits.
- **Gaps:** sub-threshold actions need one person only; no staff training or written playbooks; admin MFA factors would be lost without the Auth backup (see the backup runbook).
- **Action:** Write short playbooks for the five most common admin actions. **SHOULD.**

#### O6. Loss of data or recovery capability
- **Impact:** Losing the database or Auth users would be unrecoverable harm to trust.
- **Likelihood: Low to Medium.**
- **Safeguards:** public database and Storage backups taken and verified; Git bundle verified. **Auth backup, Storage restore test and a full recovery test are not done**, and managed backups need the planned Pro plan (`BACKUP_AND_RECOVERY_RUNBOOK.md` §7).
- **Action:** Follow the runbook's pre-launch checklist. **MUST** (already scheduled).

### D. Customer trust

#### T1. Unclear fees or rules
- **Impact:** Members feel cheated by a fee or a rule they did not expect, especially removal and the Emergency Fund.
- **Likelihood: Medium.**
- **Safeguards:** the contribution screen shows the ₦100 platform fee and the total before confirmation (`AddMoneyGroupScreen.tsx`, uses the same fee calculation the backend charges); fees are configured in one place; Group Savings Terms and Consumer Rights documents are drafted and match the code (verification report).
- **Gaps:** the legal documents are drafts with placeholders (company name, address, DPO, region, deposit-insurance wording); the ₦50,000 liability cap is a drafting default; no confirmation that the removal rule and the "fund cannot cover early defaults" fact are shown in plain words at joining; fees for other actions were not reviewed.
- **Action:** Show a one-screen plain summary of the rules (fee, grace, removal, Emergency Fund) at join time; lawyer to review the documents and fill the placeholders. **MUST for the lawyer review and placeholders; SHOULD for the join-time summary.**

#### T2. Disputes and complaints mishandled
- **Impact:** Loss of trust, regulatory complaints.
- **Likelihood: Medium.**
- **Safeguards:** ticket pipeline, chargeback cases that now move money through the idempotent platform path (`WHAT_NOT_DONE_YET.md` MM-24), in-app Feedback Centre.
- **Gaps:** no published dispute policy with timelines; no escalation path to a person with authority; the Terms deliberately do not promise automated refunds, so staff need a policy for when to refund.
- **Action:** Write a one-page dispute and refund policy. **MUST.**

#### T3. Privacy concerns and data handling
- **Impact:** Regulatory exposure under the Nigeria Data Protection Act; loss of confidence if a leak occurs.
- **Likelihood: Low to Medium.**
- **Safeguards:** row-level security on all tables (re-verified 2026-08-13; must be re-checked on a new production project); encrypted ticket content and statements; log redaction; PIN-gated account deletion with deletion guards; consent-screen placement designed (`legal/IMPLEMENTATION_AND_VERIFICATION_GUIDE.md` §1).
- **Gaps:** no Data Protection Officer appointed yet (an open action in the Legal Blueprint); consent wording appears in `VerifyIdentityScreen.tsx` and `JoinGroupScreen.tsx` and a legal-document viewer exists, but I did not check that every consent in `CONSENT_LANGUAGE.md` is captured and recorded (**unverified**); the identity-hash weakness (F1); behavioural scoring is a stated product feature, so how it is disclosed matters; the Auth backup contains password hashes and needs strict handling.
- **Action:** Appoint a DPO contact, check each required consent is captured and stored, and fix the identity hash plan. **MUST for DPO and consent; SHOULD for the hash.**

#### T4. Poor communication during problems
- **Impact:** Members assume money is lost when a payout is merely delayed.
- **Likelihood: Medium to High** at launch, since real SMS/email/push are not live.
- **Safeguards:** a large notification system and templates exist (123 events), including payout-delayed and manual-review messages (**built; many never observed with real delivery**, per `WHAT_NOT_DONE_YET.md`).
- **Gaps:** an outage banner or status message route is not documented; leaders have no scripted way to explain a blocked payout.
- **Action:** Prepare three ready-to-send messages (outage, delayed payout, blocked payout) and a status banner decision. **SHOULD.**

#### T5. Regulatory or licensing exposure
- **Impact:** A regulator could object to the structure of the Emergency Fund, deposit-insurance wording, or consumer-protection duties; this could stop the product.
- **Likelihood: Low to Medium; impact severe.**
- **Safeguards:** a full legal blueprint exists; documents avoid "loan", "insurance" and "investment".
- **Gaps:** the blueprint itself states conclusions need a licensed Nigerian lawyer; none is recorded as engaged.
- **Action:** Engage counsel for a focused review before launch. **MUST.**

---

## 3. Priority actions before launch

In order of how much each reduces risk.

1. **Decide the first-payout policy and the Emergency Fund shortfall policy** (D1, D2): founder decisions 1 and 2.
2. **Put real identity verification live, with a duplicate-identity control** (F1). Test both in a non-production project.
3. **Run the automatic removal end to end in a test project and add a human-reviewable step** for the beta (D3).
4. **Write the beta vetting process and name its owner** (F2).
5. **Name the people** for on-call response, support hours, and dispute decisions (O3, O4, T2). Write the one-page dispute and refund policy.
6. **Stand up hosting, a separate production project and an uptime monitor with a real recipient** (O1); decide the "downtime grace" rule.
7. **Enable the real SMS provider and test sign-in on a real phone, including device binding** (O2, F5).
8. **Engage a Nigerian lawyer** to review the Terms, Privacy Policy, Group Savings Terms and the Emergency Fund framing; fill the placeholders; appoint a DPO contact; confirm consent screens exist (T1, T3, T5).
9. **Show members a plain summary of the rules at join time**, including that the fund cannot cover an early default (D2, T1).
10. **Complete the backup runbook's pre-launch checklist** (O6).
11. **Limit the beta:** a handful of vetted groups, low contribution amounts, rewards off.
12. **Finish the separately deferred reconciliation workstream before real money moves.** It is a financial-control prerequisite, outside this document.

## 4. Items that can wait until after launch

- Automatic blocking or freezing on collusion signals; multi-hop cycle detection (F2).
- Automated review of alternating-miss behaviour and reliance flags (D5).
- Keyed hash migration for stored identity numbers, if scheduled safely (F1; do before launch if time allows).
- Referral reward policy and its abuse controls (F4), if rewards stay off.
- Admin playbooks beyond the five most common actions (O5).
- Turning on Group Health enforcement at activation (`GROUP_HEALTH_CONFIG.ENFORCE_ON_ACTIVATION`).
- An appeal workflow beyond a manual hold (D3).
- Support analytics, status page, richer monitoring and APM (O1, O4).

## 5. Decisions needing founder approval

1. **First-payout protection:** which of these (or another) applies to unproven members: paid last; minimum time in the group; payout capped to what they have contributed; leader or guarantor.
2. **Emergency Fund shortfall policy:** raise the early-cycle rate, set a minimum group size for monetary groups, hold payouts for a short period, or accept the exposure and disclose it.
3. **Removal policy:** keep 2 consecutive misses for every frequency? Add a warning step and a leader or ops hold before removal?
4. **Downtime grace:** will members be excused if the missed contribution coincided with a Chiuba outage?
5. **Beta limits:** number of groups, maximum contribution, and whether rewards stay off.
6. **Staffing:** who is on call, who answers support and in what hours, who decides disputes and refunds.
7. **Lawyer and DPO:** budget and the person appointed.
8. **Identity hash:** approve a planned migration to a keyed hash, and when.

## 6. Limits of this assessment

- Evidence is documentation and targeted code reading. Where a safeguard exists only in code, it is labelled **unverified** and treated as not yet effective.
- No production data exists, so every likelihood is a judgement. Revisit after the first month of beta data.
- The live database schema is untracked in migrations, so database-level constraints (for example a unique identity hash) could not be confirmed without a live query; none was run.
- Reconciliation, ledger integrity, failed-payment handling and balance mismatches were deliberately not assessed.

# CHiUBA Fraud and AML/CFT/CPF: Financial-Crime Risk Assessment (Phase 2)

Dated 3 December 2026. Research and documentation only: no code, database, policy or configuration was changed.
Companion documents: `CHIUBA_FRAUD_AML_OBLIGATIONS_REGISTER.md` (OB- ids), `CHIUBA_VFD_RESPONSIBILITY_MATRIX.md`, `CHIUBA_FRAUD_AML_PHASE_2_REPORT.md`, and the Phase 1 findings FG-01 to FG-25 in `CHIUBA_FRAUD_AML_ARCHITECTURE_DISCOVERY.md`.

## 1. Evidence base and its limits

- Code: `chiuba-integration/backend/src` (commit ebb2a78 plus uncommitted work, treated as the approved backend baseline). Paths below are relative to it.
- Database: Chiuba-dev, read-only, Phase 1 aggregates. Most review/restricted accounts there are test-named. No production environment is evidenced.
- Providers: VFD is mock mode only; no live sanctions, PEP or adverse-media provider; no signed VFD agreement is in the repository.
- No incident is claimed. Nothing here shows that any of these threats has happened to a real customer.

## 2. Method

**Likelihood** (judgement, assuming real customers and live money, before controls):
- High: a common, low-skill threat against Nigerian digital-money products, with a direct path in Chiuba's flows.
- Medium: needs some preparation, access or coordination, or a narrower path.
- Low: needs unusual access or skill, or the path is limited.

**Impact** (worst credible outcome):
- High: loss or lock-out of customer money, a breach of a statutory duty, or loss of the ability to prove what happened.
- Medium: limited or recoverable money or customer harm, or a supervisory/contract finding.
- Low: operational inconvenience.

**Inherent rating:** High x High = **Critical**; High x Medium or Medium x High = **High**; Medium x Medium, High x Low, Low x High = **Medium**; otherwise **Low**.
**Residual rating** is given only where code or database evidence shows how well a control works. Otherwise "Unable to determine" (UTD).

**Exposure status:** CONFIRMED (the weakness is shown in code, data or a document), PLAUSIBLE (path exists, weakness not demonstrated), THEORETICAL (needs conditions not shown to exist), UNVERIFIED (cannot be assessed on available evidence).

**Launch relevance:** MUST (should be resolved, or explicitly accepted by the founder, before real money), SHOULD, LATER. These are recommendations. Nothing is founder-accepted or deferred.

No numerical probabilities, loss estimates or effectiveness percentages are used.

## 3. Activity and exposure map

| Activity | How money or control moves | Main threat groups |
|---|---|---|
| Onboarding and identity | Phone OTP, BVN/NIN lookup, sanctions screen, liveness (provider mock), one BVN/NIN per account (`lib/identityClaims.ts`), Tier 1 after liveness | A, D, E |
| Wallet funding and inbound | VFD virtual account, signed webhook, unmatched credits to Suspense | B, D, E, G |
| Transfers and withdrawals | Internal ledger transfer; external via provider abstraction; tier limits; risk-policy review hold; new-device cap | A, B, D, E |
| Airtime, data, electricity, TV | Debit, provider call, automatic reversal and recovery job; review hold without release route (FG-25) | B, D |
| Group savings | Create, invite/join, contribute, automatic rotation payout, early-payout request, Emergency Fund and debt recovery, leadership transfer | C, D |
| Account access and recovery | Login PIN, Transaction PIN, device binding, phone change, lost-number recovery with two staff approvals (not wired for real SMS) | A, F |
| Support and admin | Support tickets, admin routes with permission keys and MFA, Suspense resolve/refund, reversals with maker-checker for large amounts | F |
| Restrictions, cases, records | fraud flags, risk profile, Rule Engine blocks, AML cases, STR drafts, audit logs | D, E, F |
| Providers | VFD (money and identity), Termii (SMS/email), Supabase, Expo push, sanctions gateway (mock) | G |

## 4. Risk register

Each entry gives: scenario; how; process; source; vulnerability; customer / financial / legal impact; existing controls with evidence; weaknesses; likelihood, impact, inherent, residual, exposure; treatment; launch; dependencies.

### A. Identity and account access

**FR-01 Account takeover through SIM swap or intercepted code**
- Scenario / how: attacker obtains the customer's number, receives the phone code, signs in on a new phone.
- Process / source: sign-in, device activation / external criminal.
- Vulnerability: phone number is the sign-in root; no SIM-swap signal located in code.
- Impact: customer loses funds / direct wallet loss / possible APP-fraud and consumer-protection exposure (OB-19, OB-22).
- Controls: device binding one device at a time; N20,000 cumulative 24-hour cap on replacement devices (`lib/deviceBinding.ts`, `lib/rules.ts` rule 1.1, database trigger); separate Transaction PIN and per-payment authorisation; "OTP alone is not enough" PIN recovery (`routes/authPin.ts`).
- Weaknesses: biometric not device-verified; real SMS and device behaviour not proven on a device; group contributions excluded from the cap by founder policy of 8 Nov 2026.
- Likelihood High; impact High; inherent **Critical**; residual UTD (controls exist in code, not proven live). Exposure PLAUSIBLE.
- Treatment: device testing; confirm cap scope against OB-19; consider SIM-change signal from provider. Launch MUST (testing). Dependencies: founder, Termii, VFD.

**FR-02 Social engineering and credential theft (customer authorises or discloses)**
- Scenario / how: fraudster poses as Chiuba, a group leader or a support agent and obtains PINs or induces a payment.
- Process / source: any outflow / external, or insider of a group.
- Vulnerability: no customer fraud-report channel with a 24-hour acknowledgement or counterparty notification was located; no instant-payment opt-out or self-set limit.
- Impact: customer loss / reimbursement exposure if the draft APP guidelines are finalised / OB-20, OB-22.
- Controls: recipient name preview before internal and bank transfer (`routes/wallet.ts`); Transaction PIN; support tickets with SLA hours (`lib/supportIntelligence.ts`).
- Weaknesses: FG-22, FG-27, FG-32.
- Likelihood High; impact High; inherent **Critical**; residual UTD. Exposure CONFIRMED (missing functions).
- Treatment: fraud-report intake, response procedure, opt-out and limits. Launch MUST. Dependencies: founder, VFD, counsel.

**FR-03 Stolen or fabricated BVN/NIN, impersonation at onboarding**
- Scenario / how: another person's BVN/NIN used to open an account.
- Process / source: onboarding / identity fraudster.
- Vulnerability: real provider identity and liveness checks are not live (mock).
- Impact: victim identity misused / mule account / CDD breach (OB-08, OB-19).
- Controls: one verified BVN and NIN per account (`lib/identityClaims.ts`, migration 20261108140000); liveness step ordered after identity (`routes/auth.ts` /verify-liveness); no tier before liveness.
- Weaknesses: nothing proven against a real provider; KYC external items remain open.
- Likelihood High; impact High; inherent **Critical**; residual UTD. Exposure UNVERIFIED until VFD is live.
- Treatment: VFD identity and liveness contract and live evidence. Launch MUST. Dependencies: VFD.

**FR-04 Synthetic or duplicate identities; under-age users**
- Scenario / how: several accounts controlled by one person using family or bought identities; a minor onboards.
- Process / source: onboarding / opportunist or organised.
- Vulnerability: uniqueness works per identity number, not per controlling person. Terms require age 18; no age check was located in onboarding code (provisional, not exhaustively traced).
- Impact: group and referral abuse / mule supply / OB-19 (BVN now 18+).
- Controls: identity claims; shared-device and cross-account signals (`cross_account_signals`).
- Weaknesses: signals have no owner or action path (FG-11, FG-16, FG-20).
- Likelihood Medium; impact Medium; inherent **Medium**; residual UTD. Exposure PLAUSIBLE.
- Treatment: confirm age rule; route cross-account signals to review. Launch SHOULD. Dependencies: founder.

**FR-05 Abuse of recovery and device replacement**
- Scenario / how: attacker uses lost-number or PIN recovery to move an account to their phone.
- Process / source: recovery / external, possibly with staff help.
- Vulnerability: needs two staff approvals, but only the founder operates; real SMS not wired.
- Impact: full takeover / loss / consumer protection.
- Controls: uniform answers, BVN/NIN hash match, two approvals, 24-hour restriction, old number notified (`routes/lostNumber.ts`, `routes/phoneChange.ts`).
- Weaknesses: with one operator the two-person step cannot be performed, so genuine customers may be stuck; do not weaken it to unblock them.
- Likelihood Medium; impact High; inherent **High**; residual UTD. Exposure PLAUSIBLE.
- Treatment: second approver decision or keep journey closed with a published alternative. Launch MUST (decide). Dependencies: founder.

### B. Payment fraud

**FR-06 Unauthorised transfer or withdrawal**
- Scenario / how: a payment made without the owner's consent using a stolen session or phone.
- Process / source: transfer, withdrawal, utilities / external or household.
- Vulnerability: fraud monitoring runs after success and ignores query errors (FG-07, FG-08).
- Impact: customer loss / company exposure / OB-20, OB-22.
- Controls: per-payment authorisation; tier limits; ledger integrity RPCs; idempotency.
- Weaknesses: FG-07, FG-08, FG-11.
- Likelihood Medium; impact High; inherent **High**; residual UTD. Exposure PLAUSIBLE.
- Treatment: pre-payment risk checks with a decided failure behaviour. Launch MUST. Dependencies: founder.

**FR-07 Authorised push payment fraud and beneficiary substitution**
- Scenario / how: customer is induced to pay a fraudster, or a saved or shared account number is swapped.
- Process / source: bank and internal transfer / external.
- Vulnerability: no new-beneficiary or first-large-payment control located; no recall or notify-receiving-institution process.
- Impact: usually unrecoverable loss / OB-20, OB-22.
- Controls: name preview.
- Weaknesses: FG-32.
- Likelihood High; impact High; inherent **Critical**; residual UTD. Exposure CONFIRMED (no process).
- Treatment: fraud intake, 30-minute counterparty notification path with VFD, warnings. Launch MUST. Dependencies: VFD, founder.

**FR-08 Duplicate credit or debit, replay, webhook spoofing**
- Scenario / how: repeated request or forged provider message creates money.
- Process / source: all money movement / external or provider fault.
- Vulnerability: real VFD signature scheme and field names unconfirmed.
- Impact: financial loss, ledger doubt / records duty (OB-07).
- Controls: idempotency, replay-safety closure (frozen 5 Aug), webhook signature verification required in production, minimal record of failed signatures, reconciliation checks.
- Weaknesses: provider-side behaviour unproven.
- Likelihood Medium; impact High; inherent **High**; residual **Medium** (internal replay controls were live-verified; provider side untested). Exposure UNVERIFIED for provider.
- Treatment: VFD sandbox proof. Launch MUST. Dependencies: VFD.

**FR-09 Refund, reversal, chargeback and referral abuse**
- Scenario / how: false failed-payment claims, double refund, farming referral rewards.
- Process / source: support, admin reversal, referrals / customer or insider.
- Vulnerability: utility holds and some recoveries need manual work; one operator limits maker-checker.
- Impact: company loss / integrity.
- Controls: unique reversal claim; maker-checker for large reversals (`lib/adminApprovals.ts`); reward funded and recorded from the operating account.
- Weaknesses: FG-06, FG-25.
- Likelihood Medium; impact Medium; inherent **Medium**; residual UTD. Exposure PLAUSIBLE.
- Treatment: written refund evidence rule. Launch SHOULD. Dependencies: founder, VFD.

**FR-10 Mule accounts (receive and pass on stolen money)**
- Scenario / how: account receives fraud proceeds and empties quickly.
- Process / source: inbound credit then transfer or withdrawal / organised.
- Vulnerability: behaviour rules look at outgoing activity; no inbound monitoring rule located (`lib/fraud.ts`); round-trip rule is wrong (FG-02).
- Impact: victims' money lost / MLPPA reporting and APP exposure (OB-02, OB-18, OB-20).
- Controls: tier limits; new-device cap on replacement; cross-account fan signals.
- Weaknesses: FG-02, FG-13, FG-20, FG-26, FG-27.
- Likelihood High; impact High; inherent **Critical**; residual UTD. Exposure CONFIRMED (inbound not monitored).
- Treatment: inflow monitoring and new-account limits. Launch MUST. Dependencies: VFD, founder.

**FR-11 Rapid or automated transaction abuse**
- Scenario / how: scripted bursts before any review.
- Process / source: all outflows / external.
- Vulnerability: detection after success; thresholds without recorded justification.
- Impact: loss / OB-18.
- Controls: rate limits; velocity flag (more than 10 outgoing in 1 hour).
- Weaknesses: FG-08, FG-13.
- Likelihood Medium; impact Medium; inherent **Medium**; residual UTD. Exposure CONFIRMED (timing).
- Treatment: document thresholds, pre-transaction option. Launch SHOULD. Dependencies: founder.

### C. Group savings (specific to Chiuba)

**FR-12 Fake or predatory group; organiser abuse of trust**
- Scenario / how: organiser recruits strangers or neighbours, takes an early rotation position and stops contributing.
- Process / source: create, invite, join, payout order / organiser.
- Vulnerability: trust is social; discovery and invitation links widen reach; automatic payout pays the scheduled member.
- Impact: other members lose or wait / pool shortfall, Emergency Fund drain / consumer protection; whether the product needs its own licence is a counsel question (CQ-F02).
- Controls: Rule-Engine payout ranking; trust gates on create, activate, early payout; join approval; follow-up and reputation screens; Emergency Fund debt attribution and cross-group blocks (frozen 1 Aug).
- Weaknesses: a new organiser's real-world trustworthiness cannot be verified; customer help and dispute process unproven (FG-22).
- Likelihood High; impact High; inherent **Critical**; residual UTD (default handling was simulation-tested; fraud intent was not). Exposure PLAUSIBLE.
- Treatment: founder review of early-position risk and member warnings; no change to frozen logic without approval. Launch MUST (decide or accept). Dependencies: founder.

**FR-13 Colluding members, coordinated default or withdrawal, multiple accounts in one group**
- Scenario / how: linked accounts occupy early positions and default together.
- Process / source: join, contribute, payout / organised.
- Vulnerability: no coordinated-default detection (stated carry-forward of the frozen debt feature; `lib/rules.ts` comment).
- Impact: honest members lose / Emergency Fund exhausted.
- Controls: one BVN/NIN per account; shared-device signals; permanent trust penalty; cross-group eligibility blocks.
- Weaknesses: signals not connected to group decisions.
- Likelihood Medium; impact High; inherent **High**; residual UTD. Exposure CONFIRMED (no detection).
- Treatment: leads for human review only. Launch SHOULD. Dependencies: founder.

**FR-14 Payout diversion or manipulation of contribution records**
- Scenario / how: payout sent to the wrong member, or a contribution shown as paid when it was not.
- Process / source: schedule, payout engine, migration confirmation / insider or defect.
- Vulnerability: migration checkpoints rely on member confirm or dispute.
- Impact: member loss / records duty.
- Controls: payouts fully automatic (manual payout route refuses); atomic database claim per cycle; immutable ledger; reconciliation of group pool.
- Weaknesses: a stuck payout is detected but needs manual completion (frozen audit carry-forward).
- Likelihood Low; impact High; inherent **Medium**; residual **Medium** (ledger and duplicate controls were live-verified). Exposure THEORETICAL for diversion.
- Treatment: keep; define manual completion procedure. Launch SHOULD. Dependencies: founder.

**FR-15 Group used to move or disguise money**
- Scenario / how: contributions and payouts used as layering, or third parties fund members.
- Process / source: contribute, payout / launderer.
- Vulnerability: contributions count in velocity but have no group-pattern or source-of-funds rule; contributions and payouts are outside the new-device cap.
- Impact: Chiuba and VFD used for laundering / OB-02, OB-08.
- Controls: fixed cycle amounts; membership records.
- Weaknesses: no group typology; FG-20.
- Likelihood Low; impact High; inherent **Medium**; residual UTD. Exposure THEORETICAL.
- Treatment: include groups in the documented risk assessment and monitoring typologies. Launch SHOULD. Dependencies: counsel, VFD.

### D. Money laundering

**FR-16 Structuring, circular movement, rapid pass-through, third-party funding**
- Scenario / how: amounts split or cycled to hide origin.
- Process / source: all flows / launderer.
- Vulnerability: structuring rule is built on a "CBN reporting threshold" of N50,000 for which no primary source was found; round-trip rule does not check that money returns; no inbound rule.
- Impact: missed suspicion; wrong customers flagged / OB-02, OB-03, OB-18.
- Controls: fraud rules, AML escalation at 3 or more, STR draft.
- Weaknesses: FG-02, FG-13, FG-14, FG-30.
- Likelihood Medium; impact High; inherent **High**; residual **High** (rule defect confirmed). Exposure CONFIRMED.
- Treatment: treat these rules as leads only; redesign from a documented risk assessment. Launch MUST. Dependencies: founder, counsel.

**FR-17 Activity inconsistent with the customer profile goes unnoticed**
- Scenario / how: a low-profile customer moves large sums.
- Process / source: all / any.
- Vulnerability: no expected-activity or source-of-funds data; no PEP flag; spike rule only.
- Impact: missed suspicion / OB-02, OB-08, OB-18.
- Controls: tier limits; 3x spike rule.
- Weaknesses: FG-18, FG-20.
- Likelihood Medium; impact Medium; inherent **Medium**; residual UTD. Exposure CONFIRMED (data absent).
- Treatment: decide with VFD who holds the profile. Launch SHOULD. Dependencies: VFD.

**FR-18 Suspicion not reported in time, or customer tipped off**
- Scenario / how: nobody reviews a case; a message or support view reveals a report.
- Process / source: cases, STR drafts, support, notifications / internal failure.
- Vulnerability: no alerting; 3 development STR drafts never reviewed; no filing route decided; support staff can see flag type (FG-23).
- Impact: statutory breach (OB-02, OB-05) / penalties on the institution and officers.
- Controls: draft generation; review and mark-submitted routes.
- Weaknesses: FG-10, FG-11, FG-14, FG-16, FG-23.
- Likelihood High; impact High; inherent **Critical**; residual **Critical** (evidence shows no review occurring). Exposure CONFIRMED.
- Treatment: named owner, alerting, filing route. Launch MUST. Dependencies: founder, VFD, counsel.

### E. Sanctions, terrorism and proliferation financing

**FR-19 A designated person holds or receives money through Chiuba**
- Scenario / how: onboarding or payment involves a listed person.
- Process / source: onboarding, any payment / designated person or associate.
- Vulnerability: no live list or provider; screening at onboarding and a 30-day batch of 50, not before each transaction; recipients not screened; no freeze-and-report procedure.
- Impact: serious statutory breach (OB-12 to OB-16) / frozen or forfeited funds / reputational.
- Controls: screening call at onboarding; match sets identity risk 1.0 and a sanctions hold; rescreen job (`lib/sanctionsScreening.ts`).
- Weaknesses: FG-12, FG-18, FG-24, FG-28.
- Likelihood Low; impact High; inherent **Medium** by the matrix, **treated as Critical for launch** because the duty is absolute and no real screening exists. Residual: same. Exposure CONFIRMED (control absent).
- Treatment: real list source, screening points, freeze and report procedure, lookback. Launch MUST. Dependencies: VFD, counsel, provider.

**FR-20 False or outdated match wrongly freezes an innocent customer**
- Scenario / how: name-only or test-provider match restricts a person with no case or review.
- Process / source: screening / system.
- Vulnerability: 32 development restrictions with no AML case (cause undetermined); no triage record or review date.
- Impact: customer locked out of money / consumer protection, OB-17, OB-23.
- Controls: sanctions checks are append-only.
- Weaknesses: FG-06, FG-24.
- Likelihood Medium; impact High; inherent **High**; residual UTD. Exposure CONFIRMED (no path), development data only.
- Treatment: potential-match procedure (suspend, report, answer awaited), customer contact. Launch MUST. Dependencies: founder, counsel.

### F. Insider and internal control

**FR-21 Misuse of admin power: restrictions, releases, adjustments, account changes**
- Scenario / how: an administrator or anyone holding the credential restricts, releases or moves money improperly.
- Process / source: admin routes / insider or stolen admin credential.
- Vulnerability: only wildcard holders are active; one person; no independent reviewer.
- Impact: loss, wrongful restriction / OB-06, OB-18.
- Controls: permission keys, admin MFA, append-only admin actions, maker-checker for large reversals, identity pilot and authority protection migrations (local or development only).
- Weaknesses: FG-15, FG-16.
- Likelihood Medium; impact High; inherent **High**; residual UTD. Exposure CONFIRMED (concentration).
- Treatment: interim founder-only operating rule with exported evidence; independent review when available. Launch MUST (decide). Dependencies: founder.

**FR-22 Alteration or loss of investigation evidence**
- Scenario / how: resolving a case overwrites its evidence; records changed without trace.
- Process / source: AML resolve and flag tables / insider or defect.
- Vulnerability: resolve overwrites metadata; weak protection on several tables.
- Impact: cannot prove or defend a decision / OB-07, OB-18.
- Controls: no-hard-delete and no-truncate triggers on AML cases; append-only sanctions checks and admin actions.
- Weaknesses: FG-03, FG-04.
- Likelihood High; impact High; inherent **Critical**; residual **Critical** (overwrite confirmed in code). Exposure CONFIRMED.
- Treatment: FAD-02. Launch MUST. Dependencies: founder approval.

**FR-23 Information misuse or unaudited viewing**
- Scenario / how: staff read cases, identity or flags without need or trace.
- Process / source: admin and support views / insider.
- Vulnerability: read access not shown to be audited.
- Impact: privacy harm, tipping-off / OB-05, OB-24.
- Controls: permissions; row-level security for customer roles.
- Weaknesses: FG-15, FG-23.
- Likelihood Medium; impact Medium; inherent **Medium**; residual UTD. Exposure PLAUSIBLE.
- Treatment: role split and read audit. Launch SHOULD. Dependencies: founder.

### G. Providers and external dependencies

**FR-24 Gap in responsibility between Chiuba and VFD**
- Scenario / how: each side assumes the other monitors, screens or reports.
- Process / source: all / structural.
- Vulnerability: no signed agreement or written allocation is available.
- Impact: unreported crime, duplicate or no action / OB-01, OB-10.
- Controls: none documented.
- Weaknesses: FG-16, FG-17.
- Likelihood High; impact High; inherent **Critical**; residual **Critical**. Exposure CONFIRMED (allocation absent).
- Treatment: written allocation. Launch MUST. Dependencies: VFD, counsel.

**FR-25 Provider outage, wrong status, settlement or screening failure**
- Scenario / how: provider times out or reports wrongly; screening gateway fails.
- Process / source: payments, identity, screening / provider.
- Vulnerability: several risk checks fail open on read error (FG-07).
- Impact: stuck or lost money, unscreened customers / OB-12, OB-18.
- Controls: pending states, recovery job, reconciliation, mirror check (internal only), escalation monitoring.
- Weaknesses: FG-07, FG-11; external statement comparison blocked.
- Likelihood Medium; impact High; inherent **High**; residual UTD. Exposure CONFIRMED (fail-open).
- Treatment: per-control failure decision (FAD-07). Launch MUST. Dependencies: founder, VFD.

### H. Cross-cutting

**FR-26 Wrongful restriction of ordinary customers**
- Scenario / how: "watch" from onboarding alone, or one signal, blocks or holds payments.
- Process / source: Rule Engine, risk policies / system design.
- Vulnerability: FG-01, FG-05.
- Impact: customers cannot use their money / consumer protection, OB-17, OB-23.
- Controls: none that corrects it.
- Weaknesses: FG-01 (FAD-01 approved, not implemented), FG-05, FG-06, FG-25.
- Likelihood High; impact High; inherent **Critical**; residual **Critical** (confirmed in code and policy rows). Exposure CONFIRMED.
- Treatment: implement FAD-01 under its own authorisation. Launch MUST. Dependencies: founder.

**FR-27 Cyber incident or data loss affecting financial-crime controls**
- Scenario / how: breach, compromised key or database loss.
- Process / source: all / external.
- Vulnerability: hosted backup and restore remain an open Stage 1 launch blocker.
- Impact: money records and evidence lost / OB-07, OB-24, OB-25.
- Controls: row-level security, hashing of identity numbers, local encrypted dumps.
- Weaknesses: no incident reporting procedure for financial-crime or data events located.
- Likelihood Medium; impact High; inherent **High**; residual UTD. Exposure CONFIRMED (blocker open).
- Treatment: existing launch blocker plus incident procedure. Launch MUST. Dependencies: founder.

## 5. Priority summary

| Priority | Risks | Why |
|---|---|---|
| Critical, launch MUST | FR-18, FR-19, FR-22, FR-24, FR-26 | Confirmed absence or defect touching statutory duty, evidence or customer money |
| Critical inherent, launch MUST | FR-01, FR-02, FR-03, FR-07, FR-10, FR-12 | Common threats; controls missing or not proven live |
| High, launch MUST | FR-05 (decide), FR-06, FR-08, FR-16, FR-20, FR-21, FR-25, FR-27 | Material but narrower, or partly controlled |
| High, SHOULD | FR-13 | Detection can follow, if the founder accepts the exposure |
| Medium | FR-04, FR-09, FR-11, FR-14, FR-15, FR-17, FR-23 | Not individually launch blockers |
| Deferred or accepted by the founder | none | No acceptance has been recorded |

"MUST" means resolve or consciously accept. It does not mean build everything: several MUST items are a decision, a written allocation or a procedure. A statutory duty cannot be removed by founder acceptance.

## 6. New findings from Phase 2 (Phase 1 FG-01 to FG-25 unchanged)

| ID | Finding | Evidence | Severity / confidence |
|---|---|---|---|
| FG-26 | CBN requires inflow and outflow limits (maximum N20,000) for new accounts in the first 24 hours of app activation. Chiuba restricts only **replacement** devices, and never inflows | Circular PSP/DIR/PUB/CIR/001/001 item 5(iii); `lib/deviceBinding.ts:242` | High / confirmed code gap; route of applicability through VFD unverified |
| FG-27 | Other instant-payment functions not found: customer opt-out/opt-in with MFA; self-adjusted limits; enterprise fraud monitoring of inflows as well as outflows | Same circular items 1 to 3; code search; `lib/fraud.ts` | High / confirmed not located |
| FG-28 | Targeted financial sanctions duty applies to all persons in Nigeria; no freeze-and-report-in-24-hours procedure, pre-transaction screening, or lookback for the 24 June 2026 designations | TFS Regulations 2022 reg 12; CBN TFS guidance; CMD/FCS/PUB/CIR/002/011 | Critical / confirmed (extends FG-12, FG-18) |
| FG-29 | No support for the BVN temporary watch-list (maximum 24 hours, owner contacted) | PSP/DIR/PUB/CIR/001/002 item a | Medium / confirmed not located; likely VFD-led |
| FG-30 | Statutory transaction report (single transaction over N5,000,000 individual, N10,000,000 corporate, within seven days) has no located mechanism or allocated owner, while code cites an unsupported N50,000 "reporting threshold" | MLPPA s.11(1); code search; `lib/fraud.ts` | High / confirmed not located; who files is unverified |
| FG-31 | Public policy names the founder as Data Protection Officer while internal KYC records state none is appointed | `docs/legal/PRIVACY_POLICY.md` lines 29, 231 | Medium / confirmed document conflict |
| FG-32 | No dedicated customer fraud-report intake with 24-hour acknowledgement, emergency channel or counterparty notification located | CBN Consumer Protection Regulations 2019 6.2 and 6.3.2 (bind CBN-regulated institutions); APP exposure draft; code and Terms search | High / provisional (search-based) |

**Thresholds resolved.** The assignment required that neither N50,000 nor N20,000 be presented as a CBN requirement unless verified. N20,000 is now verified from the primary circular as a first-24-hour **transaction limit** (effective 1 July 2026), not a reporting threshold. The N50,000 structuring "threshold" remains unsupported.

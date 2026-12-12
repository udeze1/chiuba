# CHiUBA: FG-26 to FG-32 Reconciliation and Prioritised Founder Decision Schedule

3 December 2026. The authoritative decision record is `CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md`. **Only FAD-01 is approved there.** This schedule decides nothing.

## 1. Findings (kept distinct)

| FG | 1. Confirmed | 2. Unverified | 3. Obligation / risk | 4. Responsible party | 5. Evidence needed | 6. Founder decision |
|---|---|---|---|---|---|---|
| **26** New-account first-24h limits | Only `replacement` activations are capped; `first` never is; no inflow limit exists | Whether Chiuba's app is bound; cumulative or per transaction; method for inbound bank credits | OB-19; FR-01, FR-10 | VFD bound for its service; Chiuba's part open | Counsel and VFD answers; tests; device test | Yes: P2-D2, P3-D6 |
| **27** Opt-out, own limits, inflow monitoring | No opt-out or customer limit setting located; behaviour rules watch outgoing activity | "Effective" monitoring standard; VFD coverage; searches not exhaustive | OB-19, OB-18; FR-02, FR-06, FR-10 | Same | VFD coverage statement; design; coverage records | Yes: P2-D2 |
| **28** Sanctions freeze, report, lookback | No live list; no pre-transaction or recipient screening; no freeze, NSC report, STR route or lookback procedure evidenced | Chiuba's position on FI-only guidance and circulars; what VFD does | OB-12 to OB-17 (13(1) screening now confirmed direct); FR-19, FR-20 | Chiuba direct (S3); VFD | List source; procedure; rehearsal; VFD allocation | Yes: P3-D2, P3-D3, FAD-13 |
| **29** BVN temporary watch-list | No support located in Chiuba | Whether maintained by VFD or required of Chiuba | OB-21; FR-10 | VFD (institution); Chiuba open | VQ-F15 answer | Not yet; after VFD answers |
| **30** Large-transaction report | Source **verified**: MLPPA s.11(1), single transaction, lodgment or transfer above N5m individual / N10m corporate, in writing within seven days (gazette-layout copy). No mechanism located in Chiuba. Tier 3 daily limit is N5m | **Applicability** to Chiuba; whether VFD files for Chiuba customers; "in excess of" reached by Chiuba products; later regulations changing amounts | OB-04; FR-18 | VFD for itself; Chiuba open | Counsel; VQ-F07; certified gazette text | Not yet; confirm no product allows a reportable amount unowned |
| **31** DPO statement | Privacy Policy lines 29 and 231 name the founder as DPO; KYC closure assessment line 94 records "no role appointed" | Which is true in fact; whether a DPO is required; qualification | OB-26; NDPA | Founder | Founder statement of fact; counsel (KYC Q20) | Yes: P2-D3 |
| **32** Fraud-report channel | No dedicated intake, 24h acknowledgement, emergency route or counterparty notice located | Whether general support meets VFD's duties; app screens not re-audited | OB-22; OB-20 (draft only); FR-02, FR-07 | VFD (bound); Chiuba open | VQ-F12, VQ-F13; design; test | Yes: P3-D4 |

Reconciliation: 26 and 27 extend FG-08 (missed events) and the device control; 28 extends FG-12 and FG-18 and does not replace them; 29 is new; 30 is distinct from FG-13 (a real statutory amount versus an unsupported one) and FG-14 (suspicion reporting); 31 is a document conflict; 32 relates to FG-22.

### New in Phase 3

| ID | Finding | Evidence | Severity | Status |
|---|---|---|---|---|
| **FG-33** | Accounts that never bound a device are allowed through the bound-device money checks, so one-device and first-day rules do not reach them | `middleware/requireBoundDevice.ts` lines 10-33; `CBN_DEVICE_BINDING_IMPLEMENTATION.md` closure fix | High | Confirmed in code; number of such accounts and whether new ones can stay unbound are unverified |

Also reconsidered, not renumbered: **FG-23** is more serious for sanctions, because S3 reg 19(3) makes disclosure an offence for anyone.

## 2. Prioritised decision schedule

Priority 1 blocks the first implementation work; 2 blocks later work or launch; 3 can wait.

| Pri | ID | Decision | Recommended default (not approved) | Needs |
|---|---|---|---|---|
| done | FAD-01 | "Watch" alone must not restrict withdrawals or utilities | **APPROVED**, not implemented | build authority |
| 1 | FAD-02 | Immutable investigation evidence | Yes; until built, do not resolve a case without preserving a copy | founder |
| 1 | FAD-15 | Tests of current behaviour first | Yes | founder |
| 1 | FAD-10 | Accountable owner and alerts | Founder interim owner only if accepted; one tested alert channel; plan officer and deputy | founder; counsel |
| 1 | FAD-05 | What may be automatic | Monitoring and single-payment holds; wider restriction needs a person, except sanctions protective hold with review date | founder; counsel |
| 1 | FAD-06 | Who releases | Founder, with reason and evidence; no automatic release of sanctions holds | founder; counsel |
| 1 | FAD-07 | Failure behaviour | Per control (architecture section 6) | founder |
| 1 | FAD-03 | Utility holds | Stop holding what cannot be resolved until release and reject exist | founder |
| 1 | P3-D1 | What happens when a hold's deadline passes | Non-legal single-payment holds: cancel safely, money stays or returns, customer told; never auto-send. Legal and sanctions holds: never auto-release | founder; counsel |
| 1 | FAD-13 | Send questions to counsel and VFD | Authorise | founder |
| 2 | FAD-09 | Messages, review, appeal | Truthful messages; review request per restriction; reconcile published times | counsel |
| 2 | FAD-16 | Account closure with open cases; operator revocation | Decide with 05, 06, 10 | counsel |
| 2 | P3-D2 | Sanctions posture before a live list exists | **No real customer or real money** until list, screening, freeze and report procedure are proven | founder; VFD |
| 2 | P3-D3 | Potential match handling | Suspend and report to NSC | counsel |
| 2 | P2-D2 | Instant-payment functions | Plan IP-1, 2, 3, 7 before real money | VFD; counsel |
| 2 | P3-D6 | Cap exclusion of contributions and repayments | Keep until counsel answers; confirm the 8 November 2026 policy into the register or correct the code comment | founder; counsel |
| 2 | P3-D7 | Device binding mandatory for all money movement | Yes, with a safe path for older accounts | founder |
| 2 | P3-D4 | Fraud-report channel | In-app report plus a monitored out-of-hours route; state honest cover hours | founder; VFD |
| 2 | P2-D1 | Localisation direction | Plan Nigerian-resident production; no real payment data offshore | counsel; VFD |
| 2 | P2-D3 | DPO statement | State the fact; correct the policy or formalise the role | founder; counsel |
| 2 | FAD-04 | Round-trip and N50,000 rules | Leads only; remove threshold claim | founder |
| 2 | FAD-12 | Support visibility | Neutral "refer to compliance" | counsel |
| 3 | FAD-08 | Trust effect of AML outcomes | None either way (frozen area: needs impact analysis) | founder |
| 3 | FAD-11 | Roles and read audit | Define now, assign when people exist | founder |
| 3 | FAD-14 | Trace 32 restrictions | Read-only trace | founder |
| 3 | P2-D4 | Group organiser risk | Member warnings and early-position review; no change to frozen logic without approval | founder |
| 3 | P3-D5 | Review time targets | Architecture section 5 values as starting proposals | founder |

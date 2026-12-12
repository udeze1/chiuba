# CHiUBA: Fraud and AML Phase 3 Architecture Review, FG-33 Verification and Preservation

3 December 2026. Read-only verification and review. **Implementation authority: not granted.** Nothing here is implemented, tested end to end, compliant or production-ready. Code baseline: `C:\Users\DELL\chiuba-integration` (commit ebb2a78 plus uncommitted work).

Labels: VERIFIED, NOT VERIFIED, DESIGN GAP, FOUNDER DECISION REQUIRED, EXTERNAL DEPENDENCY REQUIRED, BLOCKED, DEFERRED.

## 1. Overall result

**The architecture is NOT ready to enter controlled implementation planning as a whole.** It is a sound outline, but it (a) missed a more serious authentication weakness than the one it recorded (FG-34), (b) overstated FG-33, (c) contains contradictions in its failure and deadline rules, and (d) relies on cover the founder cannot provide alone. Narrow planning for authentication closure and evidence protection can proceed once the decisions in section 10 are taken.

## 2. FG-33 and related device findings

### 2.1 Answers

1. **Exact condition (VERIFIED).** `requireBoundDevice` and `requireDeviceSignature` call `next()` when the account has no bound device **and** `hasEverBoundDevice` finds no device row with `activated_at`. `requirePinVerified` then accepts a Login-PIN proof whose device id is empty, matching "no bound device".
2. **Where the issue is.** In the two guard middlewares (a deliberate pass-through for older accounts). The binding service is not at fault. Individual payment routes differ: those that also require per-payment authorisation are protected, because that gate refuses when there is no bound device (`DEVICE_NOT_BOUND`).
3. **Never-bound versus revoked (VERIFIED).** Distinguished. Removing a bound device keeps the row (`is_bound=false`, `activated_at` retained; `lib/deviceTracking.ts`), and such an account is refused until re-verified. Only unbound rows that were never activated are hard-deleted.
4. **Bypass through another path (VERIFIED).** Yes, but fewer than reported: group contribution and Emergency Fund repayment (and mock-only deposit).

**Correction to the Phase 3 report and FG-33 wording:** a never-bound account **cannot** make external withdrawals, internal transfers, airtime, data, bill or scheduled-airtime payments while per-payment authorisation is enforced. Switching it off is a development-only setting that the production start-up gate refuses.

**How an account stays never-bound (VERIFIED in code):** a new sign-up's phone-code step skips binding (no user row yet); onboarding's set-PIN step does not bind; the app then calls `ensureDeviceBound`, which swallows failures ("skipped"). Later code or password sign-ins require a device proof and bind. So the state is an interval after sign-up, a failed bind, or an older account that has not signed in again.

Also: `/auth/device/bind` lets a signed-in session claim the **first** binding with no fresh phone code. The Login PIN must then be proven again.

### 2.2 Path-by-path evidence (static reading)

| Path | Bound device guard | Device signature | Login PIN | Per-payment authorisation (needs bound device) | First-day cap | Never-bound can use? |
|---|---|---|---|---|---|---|
| `POST /wallet/withdraw` | yes (passes never-bound) | yes (same) | yes | yes | replacement only | **No** |
| `POST /wallet/transfer` | yes | yes | yes | yes | replacement only | **No** |
| `POST /utilities/airtime`, `/data`, `/bill` | yes | yes | yes | yes | replacement only | **No** |
| `POST /utilities/airtime/schedule` (creation) | yes | yes | yes | yes | at execution | **No** |
| Scheduled airtime execution (system) | no (system) | no | no | stored approval | rules and trigger apply | n/a; behaviour after device replacement NOT VERIFIED |
| `POST /groups/contribute` | yes | yes | yes | **no (by design)** | excluded | **Yes** |
| `POST /groups/:id/emergency-fund/repay` | yes | yes | yes | **no (by design)** | excluded | **Yes** |
| `POST /wallet/deposit` | yes | yes | yes | no | excluded | Yes, mock funding only |
| Group create, join, accept invite, approve join, activate, leave, dissolve, renew, transfer leadership, early-payout request | **no, for anyone** | no | no | no | none | Session alone (FG-35) |
| Automatic group payouts, Emergency Fund recovery | system | n/a | n/a | n/a | n/a | Inflow; Rule Engine applies |
| Login PIN verify, change, reset, enrol; Transaction PIN create and change | guard passes never-bound; enrol, change and tx-PIN changes also signature | mixed | mixed | n/a | n/a | Reset treats "no bound device" as new and opens a recovery case (fails closed) |
| Admin reversal, suspense resolve | admin guard chain | n/a | n/a | n/a | n/a | Not customer paths |
| Inbound webhook | provider signature | n/a | n/a | n/a | n/a | Inflow |

### 2.3 Population (NOT VERIFIED; no count invented)

No hosted query was run. A safe count needs your authority for read-only aggregate queries on Chiuba-dev: (A) completed-onboarding accounts with no device row having `activated_at`; (B) of those, with a positive balance; (C) accounts with `profiles.pin_set` true and no `account_pins` row; (D) of C, with a balance; (E) split by test-named versus other. A new production database starts at zero unless data is copied into it.

### 2.4 Exposure

FG-33 alone: someone holding a stolen session and the Login PIN could make contributions or repayments from a never-bound account. Money goes to the group pool or Emergency Fund, not straight to the attacker. Impact Medium.

### 2.5 Smallest safe correction (not authorised)

Remove the never-bound pass-through for money routes in both guards (refuse with `DEVICE_NOT_VERIFIED` and let the app bind), and require a fresh phone code for a first binding on an account that already finished onboarding.

### 2.6 What could break

Customers whose silent bind failed would be stopped until the app binds and the PIN is re-proven; old app versions; phones without a usable key store; test helpers and Developer Edition simulation; contributions near a due date (could cause missed-contribution penalties, so roll out with a bind prompt first and monitoring). It touches frozen Security Architecture and group-contribution routes: impact analysis required.

## 2A. FG-34: first-time Login PIN enrolment needs no proof of the old PIN (new, more serious)

**VERIFIED (static reading plus an existing isolated test).** `POST /auth/pin/enroll` (`routes/authPin.ts`) requires a bound device, its signature, `pin_set` true and no server PIN record. It accepts **whatever PIN is sent** and marks the session verified. It does not apply the rule the reset route applies (a device established by this same phone code needs a recovery approval).

- For an account that has no server PIN yet, someone controlling the phone number can sign in on their own phone, which becomes the bound device, choose a Login PIN, then create the not-yet-existing Transaction PIN, and reach payments. If the account was **never** bound before, the new phone counts as a "first" activation and **no first-day cap applies**; otherwise the N20,000 replacement cap applies for 24 hours only.
- Evidence: `tests/auth/pin-routes.isolated.test.ts` passed 45 of 45 today (worktree unchanged); it shows enrolment of an arbitrary PIN followed by an allowed money check. Its device guards are mocked, and the full chain was **not executed**.
- This conflicts with your instruction of 7 November 2026: "If an existing PIN cannot be recovered or verified on a new device, use an explicitly authorised recovery process. Never silently accept an unverified PIN or allow financial access without completing the required verification."
- **Population NOT VERIFIED** (query C above). Only accounts that predate server PINs qualify; the current onboarding creates the server PIN before `pin_set`. No production exists, so no live customer exposure is evidenced.
- **Severity:** Critical if any such account holds real money; High as a design defect.
- **Smallest safe correction (options, none authorised):** refuse enrolment outright wherever no legacy accounts exist (any new production database); where they do exist, send enrolment from a newly established device into the existing recovery-approval path.
- **What could break:** genuine older customers could not migrate without approval; a simple copy of the reset rule would catch nearly all of them, including their own trusted phone binding for the first time. Existing tests and the app's handling of a "recovery pending" answer would need work. Decide after count C.

## 2B. FG-35: group actions that commit money rely on the session alone

**VERIFIED (guard absence).** The group lifecycle routes listed above carry only sign-in and rules; no device, signature or PIN. A stolen session could create obligations or change group arrangements. It cannot send money straight to a stranger; per-route outcomes were **not** traced. Group Savings is frozen: DESIGN GAP, FOUNDER DECISION REQUIRED.

## 3. Coverage of FG-01 to FG-35

No finding is resolved. FG-34 and FG-35 have **no control** in the architecture.

### 3.1 Risk, detection, evidence, authority

| FG | Control | Risk | Detection | Evidence captured | Authority and action |
|---|---|---|---|---|---|
| 01 | CTL-10, 03 | Lawful customers held | Rule Engine reads risk state | rule log; restriction record | A2; watch only monitors (FAD-01) |
| 02 | CTL-04 | False cases | Rule must prove return | rule version, inputs | A0 lead only |
| 03 | CTL-09 | Evidence destroyed | Write protection | original plus resolution rows | A2 resolve |
| 04 | CTL-09, 16 | Records altered | Privilege and trigger checks | append-only rows | no actor may edit |
| 05 | CTL-10, 11 | One signal blocks all | Rule Engine | reason, scope | A1 narrow, A2 wider |
| 06 | CTL-10, 11 | No way back | Ageing of restrictions | release record | A2; A3 sanctions |
| 07 | CTL-18, 03 | Silent pass on error | Read-failure counter | failure record | per control |
| 08 | CTL-18, 04 | Missed events | Coverage run over transactions | coverage record | A0 |
| 09 | CTL-09 | Duplicate or mislinked cases | Unique keys | linkage | A0 |
| 10 | CTL-15, 19 | False promises; tipping off | Template review | template version | A2 wording |
| 11 | CTL-14 | Nobody knows | Queue ageing | delivery result | A0 alert |
| 12 | CTL-06, 18 | Unscreened customers | Rescreen coverage | run record | A0 |
| 13 | CTL-19, 04 | Unsupported thresholds | Threshold register | source per rule | A2 change |
| 14 | CTL-13, 20 | Reports never filed | Report clocks | filing proof or reason | A2 file |
| 15 | CTL-16 | Unaccountable access | Read audit | access log | A2 grant |
| 16 | CTL-19, 14 | No owner or programme | Governance review | appointment, assessment | founder only if accepted |
| 17 | CTL-19, 20 | Unknown standard applies | none (legal question) | plan or advice | n/a |
| 18 | CTL-06 | No sanctions or PEP screening | Provider screening | list version, result | A1 then A3 |
| 19 | CTL-19 | Untested controls | Test inventory | test results | n/a |
| 20 | CTL-04, 05 | Unused signals | Purpose list | input record | A0 |
| 21 | CTL-17 | Rewarding investigations | Signal audit | signal history | none |
| 22 | CTL-15, 07 | Published rights unmet | Complaint ageing | case timeline | A2 answer |
| 23 | CTL-16, 15 | Disclosure to support or customer | Access log | view record | A2 |
| 24 | CTL-10, 09 | Restrictions without case | Consistency check | trace | A2 |
| 25 | CTL-11 | Held utility payment stuck | Held ageing | release or reject row | A2 |
| 26 | CTL-02, 20 | New accounts uncapped | Activation record | window | A0 rule |
| 27 | CTL-03, 02, 04 | No opt-out, own limits, inflow monitoring | Setting and monitoring | change audit | customer with MFA; A0 |
| 28 | CTL-12, 06, 13 | Sanctions breach | Screening | freeze and report record | A1 then A3 |
| 29 | CTL-08, 20 | BVN watch-list unmet | VFD notice | time-boxed lead | per VFD |
| 30 | CTL-13, 20 | Large transaction unreported | Amount detection | filing proof | A2 or VFD |
| 31 | CTL-21 | False public statement | Document check | corrected policy | founder |
| 32 | CTL-07, 14 | Victims cannot reach help | Intake | acknowledgement | A2 |
| 33 | CTL-02 | Never-bound account moves group money | Binding state | activation record | A0 refuse |
| 34 | none in architecture | Takeover through first Login PIN enrolment | Enrolment audit only | audit row | should need recovery approval |
| 35 | none in architecture | Session alone commits group obligations | none | route audit | should need device and PIN |

### 3.2 Impact, failure, resolution, dependencies, priority

Owner for every row is the founder, and **only nominally**: FAD-10 (interim ownership) is not approved. P0 fix first, P1 first stage, P2 before real money, P3 later.

| FG | Customer impact | If the control fails | Review / resolution | Dependencies | Priority | Label |
|---|---|---|---|---|---|---|
| 01 | Restores access | Keep money usable; alert | Review request | Frozen Rule Engine; policy rows | P1 | VERIFIED; DESIGN GAP (no build authority) |
| 02 | Fewer false holds | No escalation | Founder triage | FAD-04 | P2 | FOUNDER DECISION REQUIRED |
| 03 | none direct | Refuse resolve | Reopen by new row | FAD-02; migration | P1 | FOUNDER DECISION REQUIRED |
| 04 | none | Block write | Correction row | FAD-15; migration | P1 | DESIGN GAP |
| 05 | Proportionate | Hold only the risky payment | Deadline; renewals need a cap | FAD-05 | P1 | DESIGN GAP (no maximum duration) |
| 06 | Access restored | Escalate | Release rules | FAD-06 | P1 | FOUNDER DECISION REQUIRED |
| 07 | Possible temporary hold | Table in architecture 7 | Re-check | FAD-07 | P1 | DESIGN GAP (see review 4) |
| 08 | none | Replay backlog | Gap alert | scheduler | P2 | DESIGN GAP |
| 09 | Avoids double action | Reject duplicate | Merge by new row | migration | P2 | DESIGN GAP |
| 10 | Truthful messages | Send neutral text | Counsel review | counsel; frozen notifications | P2 | EXTERNAL DEPENDENCY REQUIRED |
| 11 | Delay if missed | Queue is truth; second route | Daily summary | tested channel; providers | P1 | DESIGN GAP; EXTERNAL DEPENDENCY REQUIRED |
| 12 | none | Alert; restrict new outflows (legal view) | Complete run | provider | P2 | EXTERNAL DEPENDENCY REQUIRED |
| 13 | Fewer wrong holds | Rule cannot escalate | Yearly review | FAD-04 | P2 | FOUNDER DECISION REQUIRED |
| 14 | none visible | Alternative channel | Dismissal reasons | counsel; VFD; NFIU access | P1 | EXTERNAL DEPENDENCY REQUIRED; BLOCKED |
| 15 | Privacy | Deny | Periodic self review | FAD-11 | P3 | DESIGN GAP; BLOCKED (one person) |
| 16 | Slow response | none possible | none | FAD-10; counsel | P1 | FOUNDER DECISION REQUIRED |
| 17 | none | n/a | Counsel answer | counsel; VFD | P1 | EXTERNAL DEPENDENCY REQUIRED |
| 18 | Delay on matches | Closed for new relationships | Potential-match route | provider; contract | P1 before money | EXTERNAL DEPENDENCY REQUIRED; BLOCKED |
| 19 | Regressions | Block release | Per stage | FAD-15; release line | P1 | FOUNDER DECISION REQUIRED |
| 20 | none | ignore input | periodic | VFD data | P3 | DEFERRED (recommended; not accepted) |
| 21 | Score fairness | no effect | none | frozen Trust; FAD-08 | P3 | FOUNDER DECISION REQUIRED |
| 22 | Real review route | Miss recorded, escalate | Customer review request | counsel; FAD-09 | P2 | DESIGN GAP; BLOCKED (independent review) |
| 23 | Less detail to support | Hide by default | n/a | counsel; FAD-12 | P2 (before support staff) | FOUNDER DECISION REQUIRED |
| 24 | Possible wrongful lock | Escalate; no auto release for matches | Trace then decide | FAD-14; hosted read | P3 | NOT VERIFIED (cause) |
| 25 | Money not debited but limits consumed | Cancel safely (pending P3-D1) | Release and reject | FAD-03; frozen engine | P1 | VERIFIED; DESIGN GAP |
| 26 | Day-one limit | Closed | Expires 24h | VFD inflow method; counsel | P2 before money | EXTERNAL DEPENDENCY REQUIRED |
| 27 | More control | Closed for limit reads | Customer re-enables | VFD; counsel | P2 before money | EXTERNAL DEPENDENCY REQUIRED |
| 28 | Funds frozen lawfully | Suspension stays | External authority only | provider; counsel; VFD; NFIU/NSC route | P1 before money | BLOCKED |
| 29 | 24h check | Escalate to VFD | Owner contact | VFD | P3 | EXTERNAL DEPENDENCY REQUIRED |
| 30 | none | Keep clock | Nil or filed record | counsel; VFD | P2 | EXTERNAL DEPENDENCY REQUIRED |
| 31 | Accurate rights contact | n/a | n/a | FAD P2-D3; counsel | P2 | FOUNDER DECISION REQUIRED |
| 32 | Faster help | Out-of-hours gap | 24h acknowledgement | VFD; channel | P2 | DESIGN GAP; BLOCKED (cover) |
| 33 | Re-verify once | Closed | Bind then PIN | P3-D7 | P1 | VERIFIED (narrower than first reported) |
| 34 | Account theft or lock | must be closed | Recovery case | P3-D8; legacy count | P0 | VERIFIED (static); DESIGN GAP |
| 35 | Unwanted obligations | n/a | dispute | frozen Group Savings | P2 | VERIFIED (guard absence); DESIGN GAP |

### 3.3 Cross-checks

| Question | Result |
|---|---|
| Findings with no control | FG-34, FG-35 |
| Overlap to merge or bound | CTL-12 and CTL-13 both run sanctions report clocks (keep one clock in CTL-13). CTL-07 must reuse the existing support tickets, not add a second intake store. CTL-14 and CTL-18 must reuse the existing job-failure alert (`lib/jobAlerting.ts`, `alertOpsAdmins`) and notification platform |
| Contradictions | See DC-1 to DC-7 below |
| Depends on unavailable providers or infrastructure | CTL-01, 06, 07 (counterparty notice), 08, 12, 13, 14 (delivery), 20, 21 |
| Cannot operate solo | Independent review, maker-checker where required, two-approval recovery, out-of-hours response, guaranteed 24-hour legal clocks |
| Legal basis unconfirmed | Non-sanctions restrictions (CTL-10, 11), sanctions mechanics for a non-licensed company (CTL-12), reporting (CTL-13), localisation (CTL-21), instant-payment reach (CTL-02, 03) |

### 3.4 Design corrections needed (DESIGN GAP)

| ID | Problem in the architecture | Correction to consider |
|---|---|---|
| DC-1 | "If no alert route works, pause new single-payment holds that need a person" would let risky payments through | Never weaken a protective hold because alerting failed; instead stop accepting the holdable payment, or decide it at request time |
| DC-2 | Sanctions potential match is "system suspends; founder reports". The system can hold but cannot meet the report clock if the founder is away | State this as an unmet duty; no real money without cover |
| DC-3 | Broad fraud restrictions renew every 7 days without limit | Set a maximum, after which lift or escalate to a documented legal basis |
| DC-4 | Pre-transaction sanctions screening is a direct duty (reg 13(1)), but the failure table closes only new relationships and external outflows | Cover internal transfers, contributions, payouts and inbound credits, or record counsel's contrary view |
| DC-5 | Restriction register read by the Rule Engine does not cover automatic payouts, scheduled jobs and inbound credits | List every movement path the register must reach |
| DC-6 | "A restriction missing a field cannot be created" and "register unreadable closes" leave no way to freeze a confirmed match if the register fails | Define an emergency sanctions freeze that is recorded afterwards |
| DC-7 | Holds triggered only because a system could not be read have no customer-specific reason, and in an outage would swamp one person | Separate "system unavailable" outcome: refuse politely with no queued hold, unless law requires holding |

## 4. Restrictions, holds and customer access

| Test | Ordinary fraud restriction | Sanctions restriction |
|---|---|---|
| Watch label alone | Correctly excluded by design (FAD-01). **Current code still holds** (FG-01) | n/a |
| Reason, owner, time, deadline | In design; no maximum (DC-3) | In design |
| Missed deadline | Proposed safe cancel (P3-D1, not approved) | No auto release: correct |
| Reviewer unavailable | Cancel protects access; wider restriction has no safe automatic answer | Hold stays; report clock may be missed (DC-2) |
| False positive | Review request; release with reason | Before reporting: record and continue. After a freeze: only the Committee (reg 23, up to 15 working days) |
| Inconclusive match | n/a | Suspend and report; indefinite until answered: tell the customer honestly within disclosure limits (counsel) |
| Provider outage | DC-7 | DC-4 |
| Tipping off | Neutral wording | A "held, next review" display may itself disclose: counsel before use |

**Utility holds (FG-25, VERIFIED).** A held airtime, data or bill payment is written as pending with no debit and has no release or reject route. Pending items also count in outflow sums, so a stuck hold can consume a new-device allowance. The proposed correction (stop holding what cannot be resolved, then build release and reject) is coherent, but stopping the hold removes a fraud brake: you must choose between allowing and refusing those payments meanwhile. Cancelling an expired hold needs a status change inside the frozen Transaction Engine. Withdrawal holds do have release and reject.

**Payouts.** A restricted recipient's payout is already held (`lib/payoutEngine.ts`); the design gives that hold no deadline or review route. DESIGN GAP.

No hold or release policy is approved or implemented.

## 5. Solo-founder feasibility

An ops-admin alert function exists for failed essential jobs and reports whether anyone was reached. Delivery over real channels is **NOT VERIFIED**; flags, cases, drafts and holds do not use it.

| Control(s) | Alert to | Delivery confirmed by | Founder away | Deadline | If missed | Safe to launch solo? | Outside help |
|---|---|---|---|---|---|---|---|
| 01 identity | none unless failure | n/a | refuses new users | none | n/a | Yes, once provider live | VFD |
| 02, 03 device and payment gate | automatic | n/a | works | 24h first day (circular) | automatic | Yes, after FG-33/34 and FG-26/27 | counsel, VFD |
| 04 monitoring | founder queue | not built | leads pile up | proposed 1 day / 4 hours | breach recorded | Only if no lead depends on a person to stop money | VFD data |
| 05 group signals | founder | not built | waits | none | none | Yes (advisory) | none |
| 06, 12 sanctions | founder | not built | automatic suspension only | **24h freeze and report (law)** | **statutory breach** | **No** | provider, counsel, VFD |
| 07 fraud intake | founder | not built | customer unanswered | 24h acknowledgement (VFD duty); 30-minute notice in a draft or industry commitment | consumer harm | **No**, without out-of-hours cover or VFD handling | VFD |
| 08 BVN watch | VFD | unknown | unknown | 24h (circular) | breach by institution | Unknown | VFD |
| 09, 17, 19 evidence, scoring, governance | none urgent | n/a | works | yearly reviews | recorded | Yes | none |
| 10, 11 restrictions and holds | founder | not built | holds reach deadline | proposed 24h / 72h | P3-D1 | Narrow single-payment holds only, with safe cancel | counsel |
| 13 reporting | founder | filing receipt | not filed | **immediately / 24h; 7 days (law)** | **offence** | **No** | counsel, VFD, NFIU access |
| 14, 18 alerts and health | founder | partial | nobody acts | per item | cascade | **No** as sole safeguard | channel provider |
| 15 customer communication | founder for reviews | not built | reviews wait | published terms | broken promise | Only if terms state real hours | counsel |
| 16 access and read audit | n/a | n/a | n/a | n/a | n/a | Records yes; independence **no** | second person |
| 20 VFD interface | founder | acknowledgement | notices missed | unknown | unknown | **No** until allocation | VFD |
| 21 data and incidents | founder | n/a | notice missed | 72h breach (law) | offence | **No** without cover | counsel, hosts |
| Recovery approvals (existing) | founder | admin queue | customers locked | none set | lock-out | Lost-number two approvals: **no** | second person |

Automation does not provide independent human review.

## 6. Founder decision provenance

Search covered the authoritative register, the superseded register, project documents, code, migrations, git history and the 7 November 2026 session record.

| Item | Class | Evidence |
|---|---|---|
| FAD-01 | Previously approved, evidence located | Register, entry of 3 December 2026 |
| FAD-02 | Recommendation only / pending | Register lists it as awaiting approval |
| FAD-03, 04, 05, 06, 07 | Recommendation only / pending (05, 06 also need counsel) | Phase 1 schedule |
| FAD-08, 09, 11, 12, 14, 15 | Recommendation only / pending | same |
| FAD-10 | Pending; counsel and VFD on the officer requirement | same |
| FAD-13 | Pending. **No authority to contact anyone** | same |
| FAD-16 (S7-L1, D-S3-12) | Pending | KYC brief |
| P2-D1 to P2-D4 | Pending; D1, D2 need external input | Phase 2/3 documents |
| P3-D1 expired ordinary hold | Recommendation only | this workstream |
| P3-D2 sanctions launch gate | Recommendation only | this workstream |
| P3-D3 potential match | External legal confirmation required | |
| P3-D4, D5 | Recommendation only | |
| P3-D6 cap exclusions | Partly approved (below) | |
| P3-D7 mandatory binding | Recommendation only | |
| **P3-D8 (new)** close or gate Login PIN enrolment (FG-34) | Pending; recommend urgent | |
| **P3-D9 (new)** device and PIN on group lifecycle actions (FG-35) | Pending | |

### 6.1 The "8 November" first-day cap approval

**Previously approved, evidence located, NOT in the authoritative register.**
Source: your message in session record `a9035ef1-ceb0-4ce6-ae01-7cd417b7d23e.jsonl`, message `7520f1ab-b496-4624-adf6-eb962b4124d9`, 2026-11-07 21:02:48 UTC (the code and migration are dated 8 November), section "3. New-device financial restrictions — exact approved policy".

What you wrote: for 24 hours after sign-in "on a replacement **or newly trusted** device", external withdrawals/transfers remain restricted; "Chiuba-to-Chiuba internal transfers must also be restricted"; group contributions, participation and commitments "must remain available"; payouts and withdrawals keep their existing rules.

| Point | Approved? |
|---|---|
| Internal transfers restricted | Yes |
| Contributions stay available | Yes |
| Payout rules unchanged | Yes |
| N20,000 amount shared **cumulatively** across external and internal | Not stated in the instruction; the engineer reported this as "interpretation to confirm"; **no confirmation located (NOT VERIFIED)** |
| Excluding Emergency Fund repayments | Not named; engineer's reading of "existing group commitments" (NOT VERIFIED) |
| Excluding **first** activations | Not approved by this text, which says "or newly trusted". The code caps replacements only. **Possible divergence** |

I have not recorded it in the register. **Please confirm** whether to record it, and the three unconfirmed points. The 7 November 16:37 UTC legacy-migration instruction (section 2A) is likewise in the session record and was not found in the register.

## 7. Regulatory and external dependencies

| Topic | Confirmed from a source read | Interpretation or open | External |
|---|---|---|---|
| Data localisation | Circular para 2; effective 1 January 2027 | Chiuba's scope; data categories (FAQ only press-reported) | counsel, VFD |
| Instant payments | PSP/DIR/PUB/CIR/001/001 text; 1 July 2026 | Whether it reaches Chiuba; cumulative; contributions | counsel, VFD |
| Sanctions | S3 regs 12, 13, 16-19, 23 (all persons where so worded) | Reach of CBN FI guidance and circulars; mechanics with VFD | counsel, VFD, provider |
| BVN watch-list | PSP/DIR/PUB/CIR/001/002 item a | Chiuba's part | VFD |
| Large transactions | MLPPA s.11(1) amounts and seven days | Applicability; filer | counsel, VFD |
| VFD screening and monitoring | **Nothing confirmed**: no agreement | All | VFD |
| Legal classification | MLPPA and TPPA definitions read | Whether Chiuba is covered | counsel |
| DPO | Policy names the founder; KYC record says none appointed | Fact and requirement | founder, counsel |

A proposed control satisfies no obligation.

## 8. Backup and preservation evidence

Followed the existing preservation pattern (new dated delta folder, hash manifest, separate GnuPG AES-256 package with the existing passphrase file, hash-only decrypt check). Nothing overwritten, moved or deleted; the five earlier packages re-checked against their recorded hashes.

| Document (docs/) | State before this review |
|---|---|
| Discovery (Phase 1), founder register, backup register | Modified since last copy |
| Risk assessment, obligations register, Phase 2 report, VFD matrix, six Phase 3 documents | New, never copied |

Sizes, timestamps and hashes of each file are in `BACKUP_REGISTER.md` and the delta manifest. Delta 6 also holds the downloaded public legal sources. This review and the updated backup register are in a further delta 7, recorded in the backup register after creation.

**Limits:** unencrypted copies are on the same drive; encrypted copies are on the same laptop; the passphrase exists only on that laptop. **Not off-device, not custody, no restore test.** Not proof of independent recovery.

## 9. Critical gaps

1. FG-34: Login PIN enrolment without proof (VERIFIED static; population NOT VERIFIED).
2. Evidence overwrite on AML resolution (FG-03, VERIFIED earlier).
3. No real sanctions screening or freeze process; legal clocks cannot be guaranteed solo (BLOCKED).
4. Ordinary customers still held on "watch" and held utility payments stuck (FG-01, FG-25).
5. No reviewed case or tested alert route (FG-11).
6. No written VFD allocation or counsel position (EXTERNAL DEPENDENCY REQUIRED).
7. Backend baseline uncommitted; release-line execution not authorised (BLOCKED).
8. All preservation is on one laptop (BLOCKED, founder action).

## 10. Recommended implementation sequence (not authorised)

| Step | Content | Needs first |
|---|---|---|
| 0 | You: confirm decisions below; copy delta packages and passphrase off the laptop (two places); revise architecture for DC-1 to DC-7, FG-34, FG-35 | |
| 0b | Authorised read-only counts (section 2.3) | your authority |
| 1 | Authentication closure: FG-34, then FG-33, with characterisation tests | P3-D8, P3-D7, FAD-15, release-line authority, impact analysis |
| 2 | Evidence protection | FAD-02, FAD-15, migration protocol |
| 3 | Fair holds: FAD-01 and utility holds | FAD-03, 05, 06, 07, P3-D1; frozen-area analysis |
| 4 | Ownership, alerts, reporting, fraud intake | FAD-10, P3-D4, VFD |
| 5 | Sanctions | provider, counsel, VFD, cover |
| 6 | Instant payments, monitoring, group signals | counsel, VFD |
| Gate | No real money until steps 1-6 are evidenced, plus localisation, hosted backup and restoration, transaction protection | founder |

**Decisions requested now:** FAD-15, FAD-02, P3-D8, P3-D7, authority for the read-only counts, confirmation of the 7-8 November items, FAD-13.

**Recommendation:** revise the architecture, then begin controlled implementation **planning** for steps 1 and 2 only. Do not plan steps 3 onward as ready.

## Limitations

Static reading of the integration baseline; one existing isolated test file run (45 passed); no new test written, no device test, no database query, no provider call, no contact. The mobile app's behaviour for older accounts was not traced. "Not found" means searches, not proof of absence.

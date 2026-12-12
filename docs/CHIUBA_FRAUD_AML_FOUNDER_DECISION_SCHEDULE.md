# CHiUBA: Fraud and AML Founder Decision Schedule (one consolidated review)

3 December 2026. The authoritative record is `CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md`. Recommendations below are **not** decisions.

## 1. Approvals recovered from original messages

| Source (session record `a9035ef1…`) | Exact wording | Explicitly approved | Engineering interpretation (not approved) | Ambiguous | Please confirm |
|---|---|---|---|---|---|
| 7 Nov 2026 21:02:48 UTC, msg `7520f1ab…`, section 3 | "on a replacement or newly trusted device, the existing 24-hour new-device restriction must protect sensitive outward movement of funds" | a 24-hour protection after the new-device binding event | code applies it to **replacement** only | "newly trusted": does it include a first activation (new sign-up, or older account)? | C1 |
| same | "External bank withdrawals/transfers remain subject to the existing new-device restriction. Chiuba-to-Chiuba internal transfers must also be restricted." | both restricted | one **cumulative** N20,000 shared by both (and airtime, data, bills) | whether shared, separate or total block | C2 |
| same | "The following must remain available: Group savings contributions. Group participation. Existing group commitments. Normal group savings activities that do not constitute an unrestricted withdrawal of customer funds." | contributions and participation stay available | Emergency Fund repayment excluded as a "commitment" | repayments not named | C3 |
| same | "Group payouts and withdrawals must retain their existing financial rules. Do not change their behaviour without separate approval." | unchanged | deposits and payouts uncapped | none for payouts | |
| 7 Nov 16:37:51 UTC, msg `4919a407…`, section C | "Preserve existing PINs where they can be safely migrated from a trusted device. If an existing PIN cannot be recovered or verified on a new device, use an explicitly authorised recovery process. Never silently accept an unverified PIN or allow financial access without completing the required verification." | all of it | enrolment from **any** bound device treated as "trusted" | what makes a device trusted | C4 |
| 9 Nov 11:20:31 UTC, msg `ff375d2d…`, Part 1 | "Do not ask the customer to re-enter their six-digit Login PIN solely because they are creating their Transaction PIN for the first time. The existing authenticated session, device binding, backend checks and other established security controls must remain in force." | no Login PIN retype at first Transaction PIN creation | | none | |

## 2. Decisions

Reply with ids, for example "approve D-set 1" or per item.

### Set 1: needed before the first code package
| ID | Question | Recommendation | Trade-off |
|---|---|---|---|
| P3-D8 (FG-34) | How is Login PIN enrolment closed? | off everywhere without older accounts; otherwise trusted-before-sign-in plus legacy proof, else reviewed recovery | older customers slower |
| C4 | What is a "trusted device" for migration? | bound before this sign-in session | some genuine users need recovery |
| P3-D7 (FG-33) | Device binding required for all money movement? | yes, after binding is built into onboarding | one extra step |
| C1 | First-day cap on first activation? | apply to first activations (also required by the instant-payment circular for new accounts) | new users limited a day |
| C2 | Cap shared across external and internal? | shared cumulative (current) | stricter |
| C3 | Emergency Fund repayments excluded? | excluded (members can settle debts) | small outflow path |
| FAD-15 | Test current behaviour before fixing? | yes | slower |
| P3-D15 | Read-only counts on Chiuba-dev (aggregates only)? | authorise | none material |
| P3-D16 | Release-line authority for the first package? | decide separately under RL | none can start without it |

### Set 2: evidence, groups, holds
| ID | Question | Recommendation |
|---|---|---|
| FAD-02 | Immutable AML evidence, resolution separate? | yes; do not resolve cases until built |
| P3-D11 | If the case read log fails, refuse the view? | yes |
| P3-D9 (FG-35) | Adopt levels L1 to L3? | yes |
| P3-D10 | Block leadership transfer and leader departure for 24h on a replaced device? | yes; note it limits group activity |
| FAD-03 | Utility holds without a route? | stop creating them; build cancel and release |
| P3-D12 | Meanwhile, allow-with-alert or refuse matching utility payments? | refuse above your threshold, allow below |
| P3-D1 | Expired single-payment hold? | cancel safely; refuse repeats; never auto-send |
| FAD-05 | Restrictions needing a person? | anything beyond one payment, except sanctions protection |
| FAD-06 | Who releases? | you, with reason and evidence; never sanctions on your own authority |
| FAD-07 | Failure behaviour per control? | adopt the restriction design table |
| FAD-09 | Truthful messages and review route? | yes |

### Set 3: ownership and operations
| ID | Question | Recommendation |
|---|---|---|
| FAD-10 | Are you interim owner? | only if you accept it; nobody is appointed by this document |
| P3-D14 | Arrange cover (second person or written external service)? | required before real money |
| P3-D5 | Review time targets? | adopt proposals, publish only what you can meet |
| P3-D4 | Fraud-report channel and honest hours? | in-app plus out-of-hours route |
| FAD-11, FAD-12 | Roles, read audit; neutral support marker? | yes |
| FAD-16 | Account closure with open cases; operator revocation? | block closure while open; decide with 05, 06, 10 |
| FAD-04 | Round-trip and N50,000 rules? | leads only; remove threshold claim |
| FAD-08 | Trust effect of AML outcomes? | none (frozen area) |
| FAD-14 | Trace restrictions without cases? | yes, read-only |

### Set 4: external and launch
| ID | Question | Recommendation |
|---|---|---|
| FAD-13 | Authorise sending counsel and VFD questions? | yes, after you review them |
| P3-D2 | Sanctions launch condition? | no real customer or money until proven and covered |
| P3-D3 | Possible match: suspend and report? | yes, subject to counsel |
| P2-D1 | Localisation direction? | Nigerian-resident production; no real payment data offshore |
| P2-D2 | Instant-payment functions before money? | yes |
| P2-D3 | Data Protection Officer statement? | state the fact; correct or formalise |
| P2-D4 | Group organiser risk? | warnings and review; no frozen change without approval |
| P3-D6 | Revisit cap exclusions after counsel? | yes |
| P3-D17 | Off-device destinations and passphrase custody? | name two destinations and a custodian |

**Approved in the register:** FAD-01, and the three recovered instructions in section 1 as to their explicit wording only. Everything else is pending.

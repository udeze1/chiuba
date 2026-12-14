# CHiUBA: Instant-Payment Requirements Gap Assessment

3 December 2026. Priority assessment 2. No limit or payment behaviour was changed.
Source: CBN circular **PSP/DIR/PUB/CIR/001/001**, "Additional Functionalities for Instant Payment", 12 March 2026, to all banks, other financial institutions and payment service providers; effective **1 July 2026**; stated as minimum requirements. Read as page images of the official PDF: https://www.cbn.gov.ng/Out/2026/CCD/IP%20Circular.pdf (HIGH).

**Who is bound:** "All Financial Institutions offering Instant Payment". VFD: bound for its service. Chiuba: not established (counsel CQ-F01, CQ-F08; VFD VQ-F08). "Gap" below means a difference between the circular and Chiuba's behaviour, not a finding of breach.

Code evidence is from the integration baseline. Nothing was tested on a device.

| ID | The circular expressly requires | Current state | Gap | Needs legal or VFD confirmation | Evidence needed to close |
|---|---|---|---|---|---|
| IP-1 (item 1) | Customer may opt out of and into instant payment at any time and for any period, under MFA; default opted in; while out, no online instant transfer "intra or inter" to another customer | No setting located | Absent | Whether contributions and bill payments count; what replaces "physically visit" for an app with no branch; which factors satisfy MFA | Design, tests including scheduled and automatic debits, device test |
| IP-2 (item 2) | Customer may adjust limits, up to N25m individual / N250m corporate; with enhanced due diligence and risk assessment; effective on MFA | Tier limits only (daily N50,000 / N200,000 / N5,000,000, `lib/rules.ts`); no customer setting located | Absent | Meaning of EDD for an adjustment, especially a reduction; interaction with tier limits | Design, audit record of each change |
| IP-3 (item 3) | Enterprise fraud monitoring for **inflows and outflows**, to detect and restrict suspicious transactions | Outgoing-behaviour rules after success (`lib/fraud.ts`); unmatched credits go to Suspense; no inbound behaviour rule located | Inflows not monitored; detection late and silent on failure (FG-07, FG-08) | What VFD monitors; what Chiuba must monitor on ledger-only movements | Coverage record per transaction, alert evidence |
| IP-4 (item 4) | Liveness for accounts opened online; real-time BVN/NIN validation for online opening and reactivation; enhanced authentication for reactivation | Liveness step and identity lookup built; provider is mock | Not proven live; reactivation path not traced | VFD capability; what counts as reactivation | Live provider evidence |
| IP-5 (item 5.i) | App enabled on one device at a time; no concurrent use | One bound device; money routes require it (`requireBoundDevice`). Users who have **never** bound a device pass those checks (by design for older accounts) | Never-bound accounts are not held to one device (FG-33) | none for the text | Count of never-bound accounts; whether a new account can stay unbound |
| IP-6 (item 5.ii) | Migration to another device triggers re-activation and authentication | Replacement needs verification; biometric keys and authorisations revoked | None seen in code; not device-verified | none | Device test |
| IP-7 (item 5.iii) | **New accounts:** limits on **inflow and outflow** on a newly activated app for first 24 hours, set by the institution, maximum N20,000 | A first activation is recorded as `first` and is never capped (`activate_user_device`, trigger applies to `replacement` only) | **Absent, both directions** | Cumulative or per transaction; how to treat an inbound bank credit already received by VFD | Design with VFD for inflows; tests |
| IP-8 (item 5.iv) | **Existing accounts:** **outflow** limits on a newly activated app, maximum N20,000 | Replacement devices capped at N20,000 **cumulative** across withdrawal, airtime, data, bill and internal transfer; enforced in rules and a database trigger | Largely present for replacements. Gaps: an existing account activating for the first time is `first`, so uncapped; contributions and Emergency Fund repayments excluded | Whether contributions and repayments are "outflow" | Counsel answer; device test |
| IP-9 (item 5.v) | Additional MFA on first internet-banking login on a new device | No customer internet banking | Not applicable today | Admin dashboard is not customer banking (confirm) | none |

## Movement types

| Movement | Direction for a customer | First-24h cap today (replacement) | Opt-out (not built) should cover? | Monitoring today |
|---|---|---|---|---|
| External transfer / withdrawal | Out | Yes | Yes | Outgoing rules |
| Internal wallet transfer | Out and in | Out: yes. In: no | Yes ("intra") | Outgoing only |
| Airtime, data, bill (including scheduled) | Out | Yes | Unconfirmed | Outgoing rules (data partly outside some rules) |
| Group contribution | Out to group pool | **No** (policy of 8 November 2026 as cited in code; not located in the founder register) | Unconfirmed | Velocity only |
| Emergency Fund repayment | Out | No (same) | Unconfirmed | None located |
| Group payout | In | n/a | n/a | None located |
| Inbound bank credit | In | No | n/a | Suspense for unmatched only |
| Refund, reversal, reward | In | No | n/a | None located |

## Chiuba and VFD

VFD operates the bank account and rail; Chiuba operates the app, the device binding and the ledger. Internal movements are visible only to Chiuba. Chiuba cannot refuse a bank credit VFD has already accepted; an inflow limit therefore needs an agreed method (reject at VFD, or hold on Chiuba's side with a stated deadline and return route). Do not design that alone.

## Unresolved decisions

- P2-D2: plan for IP-1, IP-2, IP-3 and IP-7 before real money (recommended).
- P3-D6: confirm or revisit the exclusion of contributions and repayments from the cap after counsel answers. It protects customers' group commitments; widening it without thought could cause defaults.
- P3-D7: whether every account must bind a device before any money movement (recommended).

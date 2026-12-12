# 02. Decision and Assumption Ledger (P0)

This is **not** a second decision register. Approvals live only in `docs/CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md`. This ledger adds what the register does not: the assumption behind a decision, what happened, and which signals predicted it.

## How to log
A decision is not complete until it has an assumption that could turn out false, a way to tell, and a review date.

| ID | Date | Decision (register ref) | Assumption behind it | How we will know it is wrong | Review date | What actually happened | Assumption held? | Signals that predicted it |
|---|---|---|---|---|---|---|---|---|

## Ledger

| ID | Date | Decision (register ref) | Assumption behind it | How we will know it is wrong | Review date | What actually happened | Assumption held? | Signals that predicted it |
|---|---|---|---|---|---|---|---|---|
| L-001 | 2026-12-03 | Recovery needs genuine verification and a separate contact channel (recovery policy, D4, D5) | **NOT STATED** | | | built in local code; no channel accepted, so nothing can be approved | not yet testable | |
| L-002 | 2026-12-03 | PIN reset option (b) as a conditional direction, with a N20,000 limit direction (D1, D2) | **NOT STATED** | | | not built | | |
| L-003 | 2026-12-03 | Retain all backups; evidence database change deferred (D10, D11) | **NOT STATED** | | | no change made | | |
| L-004 | 2026-12-03 | PROPOSED: recovery confirmation through an email verified and registered before the request (not enabled) | **NOT STATED** | | | review found new accounts get generated addresses and none is asked for | | |
| L-005 | 2026-12-03 | Mandatory independently verified recovery channel before financial features (policy direction; register entry awaiting review) | **NOT STATED** | | | not built | | |

### Draft assumptions for you to accept, change or reject (written by Claude, not yours yet)
- L-001: "Few genuine customers will need recovery before an acceptable separate channel exists." Wrong if: any genuine customer waits more than an agreed number of days.
- L-002: "A customer who forgets the Login PIN usually still remembers the Transaction PIN." Wrong if: most reset requests end in manual review.
- L-003: "Keeping every backup costs less risk than deleting one by mistake." Wrong if: disk space blocks work, or unencrypted copies are accessed.
- L-004: "Enough customers will already hold a verified personal email when they need recovery." Wrong if: most accounts have only generated addresses. Early evidence from source reading points that way; no customer data was read.
- L-005: "Most target customers can set up, unaided or with help, a channel they control that is not on their main phone." Wrong if: many people stop onboarding at that step, or the channel turns out to sit on the same phone.

## Failed assumptions
| Ledger ID | Assumption | What disproved it | Date | Rule or decision that changed |
|---|---|---|---|---|
| | | | | |

## Predictive signals worth keeping
| Signal | Predicted | How early | Seen how many times |
|---|---|---|---|
| | | | |

## FOUNDER END-TO-END ACCEPTANCE ENVIRONMENT (founder, 7 December 2026; DEFERRED, mandatory before release approval)
Decision: the founder personally tests the full journey on their own phone before release approval (register entry of the same name).
Assumption: **none stated by the founder.** Proposed, awaiting confirmation: "Using the whole journey by hand will expose failures that automated tests miss." Wrong if: the founder test finds nothing and customers then hit journey failures.

## Education as a Growth and Conversion Principle (founder, 7 December 2026, post-launch)
Decision: contextual education at the point of hesitation, after launch (register entry of the same name).
Assumption (from the founder's wording): customers already understand ajo/esusu; what they lack is how Chiuba differs. Wrong if: after launch, customers hesitate or drop off because they do not understand group saving itself.

## Fraud and AML implementation directive (founder, 4 December 2026)
Decision: strengthen the existing architecture, do not rebuild it; work in sequential waves, FG-37 first (register entry of the same date).
Assumption: **none stated by the founder.** Proposed, awaiting confirmation: "The security gaps can be closed by small corrections to existing systems." Wrong if: closing FG-37 or the recovery channel needs a new credential or trust mechanism.

## Fraud and AML six decisions (founder, 7 December 2026)
Decision: temporary review-only PIN resets before launch; FG-40 threshold and FG-41 correction to be assessed first; FG-36, FG-39 and PIN limits retained provisionally (register entry of the same date).
Assumption: **none stated by the founder.** Proposed, awaiting confirmation: "No real customer needs a forgotten-PIN reset before a recovery channel exists." Wrong if: any real person is onboarded while resets are review-only.

## 15-minute PIN window and new-phone limit (founder, 7 December 2026)
Decision: implement the 15-minute window with return-to-screen, and the trailing 24-hour new-phone limit (register entry of the same date).
Assumption: **none stated by the founder.** Proposed, awaiting confirmation: "One extra PIN entry after 15 minutes will not stop customers contributing." Wrong if: contributions are abandoned at the PIN screen, or late contributions rise.

## Phase 3 execution directive (founder, 7 December 2026)
Decision: move in risk-ordered waves, defer what is not launch-critical, protect money and security (register entry of the same date).
Assumption (from the founder’s wording): non-launch-critical findings can safely wait until after a controlled launch. Wrong if: a deferred finding causes customer loss, a blocked customer with no route back, or a regulatory finding during the controlled launch.

## Wave 5 decisions (founder, 8 December 2026)
Decision: treat unreadable screening as not clean, refuse production start while recovery is unusable, and refuse unlogged report and case views (register entry of the same date).
Assumption: **none stated by the founder.** Proposed, awaiting confirmation: "Refusing to show a report or case during a logging outage will not stop a fraud being acted on in time, because flag views stay available." Wrong if: an operator needs a case during an outage and money is lost while waiting.

## Wave 6 direction (founder, 8 December 2026)
Decision: recovery first; approved work proceeds; no real customers or funds while recovery is unusable (register entry of the same date).
Assumption (from the founder's wording): CHiUBA can reach its first customers safely without every capability being perfect. Wrong if: a "can wait" item causes loss or lockout while its interim control is being operated.
Edge case without a system rule: a locked-out customer cannot contribute and would be treated as defaulting.

## Wave 7 direction (founder, 8 December 2026)
Decision: keep the 3 December recovery rule; no automatic reset; correct the round-trip rule narrowly; refuse unsafe utility payments; no penalty for lockout caused by Chiuba (register entry of the same date).
Assumption (from the founder's wording): a small first release can be safe without every capability, if deferred items have working controls. Wrong if: a deferred item causes loss or lockout while its control is being run.
Rule still missing: no system rule yet protects a locked-out member's contributions.

## Wave 8 direction (founder, 8 December 2026)
Decision: second recovery contact before money features; in-person identity check in Enugu; emergency freeze; lockout without penalty (register entry of the same date).
Assumption (from the founder's wording): customers in the first cohort can hold a second contact they can reach without their main phone, and can meet in person. Wrong if: sign-ups or recoveries fail for want of either.
Rule still missing: payment after a lockout is still labelled late.

## Wave 8 follow-through decisions (founder, 8 December 2026)
Decision: email as potential recovery channel (counsel first); assess a second approver; lockout payments on time; backup proof on conditions; sanctions alert pending.
Assumption: **none logged by the founder for W1 or W3.** Working assumption to confirm or correct: first customers have an email they can open without their main phone and can come in person. Wrong if: recoveries fail for want of either.

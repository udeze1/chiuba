# CHiUBA: Group-Action Authorisation Design (FG-35)

3 December 2026. **Design only.** Source: `routes/groups.ts` and its libraries, integration baseline. Static reading; per-route outcomes with a stolen session were not executed. Group Savings is **frozen**: any change needs an impact analysis and your approval.

## 1. Verified current protection

Every route requires a signed-in session (`router.use(authMiddleware)`). Only **contribute** and **Emergency Fund repay** add bound device, device signature and Login PIN. No lifecycle route requires any of them. Business rules do apply: `group_create` (create), `group_join` (join, join request, admission, link redemption), `group_activate`, `group_lead_transfer`; leader checks on leader actions.

**Correction to the earlier review:** the early-payout request route changes nothing; it only reports eligibility. Payout order is decided by the system.

Levels proposed: **L0** session. **L1** + bound device and signature. **L2** + Login PIN verified in this session. **L3** + per-action Transaction PIN authorisation.

## 2. Authorisation matrix

| Action (route) | With a stolen session an attacker can | Changes | Login PIN enough? | Tx PIN? | Bound device? | Extra step | Proposed | Recovery if fraudulent |
|---|---|---|---|---|---|---|---|---|
| Create group | create a group led by the victim (trust rule applies) | membership, reputation | yes | no | yes | none | **L2** | dissolve while forming |
| Join / join request | enrol the victim in a group | membership; obligation once active | yes | no | yes | show terms | **L2** | leave or decline while forming |
| Accept invitation / redeem link | commit the victim to an attacker's group | membership, future obligation | yes | no | yes | show amount and schedule | **L2** | leave while forming |
| Approve join request (leader) | admit an accomplice | membership, exposure of others | yes | no | yes | notify members | **L2** | no removal route for leaders found: **gap** |
| Reject / decline / cancel invitation | block or remove pending people | pending membership | session acceptable | no | recommended | none | **L1** | re-invite |
| Create or regenerate invite link | spread joining access | exposure | yes | no | yes | none | **L2** | revoke |
| Revoke link | reduce access | protective | session acceptable | no | yes | none | **L1** | create new |
| Edit name or location | cosmetic | none financial | session acceptable | no | yes | none | **L1** | edit back |
| Edit amount, frequency, size, order (forming only) | change terms before start | **obligations of invitees** | yes | no | yes | notify; require re-acceptance (not verified to exist) | **L2** | edit back before activation |
| Activate | start obligations for every member; fixes payout order | **money obligations, payout rights** | no | **yes** | yes | confirmation summary | **L3** | no self-service undo; support or admin dissolution: **hard to reverse** |
| Leave (member, forming) | drop the victim | membership | yes | no | yes | confirm | **L2** | rejoin |
| Leave (leader, active) | remove the victim from a running rotation; hands control to a successor | **payout turn lost**; contributions returned only at rotation end per Terms | no | **yes** | yes | confirm; 24h block after a device replacement | **L3** | no self-service reversal: **gap** |
| Dissolve (forming only) | destroy a forming group | membership | yes | no | yes | confirm | **L2** | recreate |
| Transfer leadership | give control to a chosen member | control of group | no | **yes** | yes | notify members; 24h block after device replacement | **L3** | only the new leader can transfer back: **gap** |
| Renew | reopen a completed group; asks members to confirm | future membership | yes | no | yes | none (no auto-enrolment) | **L2** | dissolve while forming |
| Early access mark-paid | record a request (feature switch can block it) | request record | yes | if it ever charges | yes | none | **L2**, L3 once it charges | cancel |
| Early-payout eligibility | read | nothing | n/a | no | no | none | **L0** | n/a |
| Migration claim confirm | attest historical contributions as correct | **recorded balances and history** | no | **yes** (or L2 plus explicit confirmation) | yes | show the claim | **L3** | dispute before finalisation; later reversal NOT VERIFIED |
| Migration claim dispute | stop an incorrect record | protective | yes | no | yes | none | **L1** | withdraw dispute |
| Contribute | pay from wallet into the pool | money | today L2 | your approval keeps contributions easy | yes | none | **keep L2** | compensating entry by admin |
| Emergency Fund repay | pay debt | money | today L2 | no | yes | none | **keep L2** | compensating entry |
| Automatic payouts, removals, missed marking | not user-initiated | money | n/a | n/a | n/a | restriction and sanctions checks | system | admin and reconciliation |

Adding or removing members directly: removal is automatic only; no leader removal route was found. Changing payout recipient: no user route; system only.

## 3. Design notes

- Reuse the existing guards for L1 and L2. L3 needs new authorisation purposes bound to the group id and action, in the same way payments bind amount and recipient.
- Never make protective actions (revoke, dispute, decline) harder than harmful ones.
- Notify affected members of activation, leadership change, admission and leader departure (existing notification platform; frozen: new events need approval).
- Do not block contributions or participation because of a new device (your 7 November instruction). The 24-hour block proposed for leadership transfer and leader departure on a newly replaced device is a **new restriction on group activity and needs your decision**, since your instruction also says group participation must remain available.
- Recovery gaps to decide: leader removal of a wrongly admitted member; restoring a forced leader departure; reversing an unwanted leadership transfer.

## 4. Order, risk, tests

Order: L1 and L2 on all state-changing routes first (no new concepts), then L3 for activation, leadership transfer, leader departure and migration confirm.
Risks: older app versions refused; invitation-link journey for brand-new users (joining right after sign-up needs binding and PIN first); never-bound members (FG-33); more PIN prompts.
Tests: route-by-route refusal without each factor; unchanged business rules; invite journey end to end; protective actions still work; frozen group suites re-run.
Files likely affected: `routes/groups.ts`, `lib/transactionAuth.ts`, app group screens and invite flow, tests.

Status: FG-35 **VERIFIED (guard absence); DESIGN COMPLETE (proposal); FOUNDER DECISION REQUIRED**.

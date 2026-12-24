# Group Health after renewal: impact analysis (INTEGRATED 2026-10-29, uncommitted)

Status: **integrated into `src/lib/groupHealth.ts` on 2026-10-29 (uncommitted, not deployed, no database touched).** The patch
(`docs/proposed-patches/04-groupHealthRotation.patch`) is kept as a record; it is already applied and will no longer apply again.
Tests now run the REAL integrated function (`backend/tests/groupSavings/group-health-renewal.isolated.test.ts`, 14 tests) and check "unchanged"
against an independent hand-written copy of the original formula. Verified: first-rotation scores equal the original formula in 6 cases;
a failed count query keeps the lifetime figure and raises no false GS-14 alert (reverting the fallback makes that test fail); a control test shows
a legitimately lower renewed score DOES alert. The proposed-copy file was deleted. `ENABLE_GROUP_RENEWAL` remains off.

Update 2026-10-29: the patch gained one hardening line. If the current-rotation count query errors, the lifetime figure is kept instead of scoring the payout term as 0 (which would have dropped the score and could have fired a false GS-14 alert on a read failure). Two tests added (failure path, per-group isolation); the failure test was confirmed failing against the previous proposal. Precedent: `analytics.ts` already scopes payouts to the current rotation the same way.

## The flaw
`computeGroupHealth` scores the payout part of performance as `total_payouts_completed / total_cycles_planned`. The numerator is a
**lifetime** counter on `groups`; the denominator is **one rotation's** length. Renewal (not yet enabled) reopens the same group, so
the old rotation's payouts count toward the new one:

| Moment (5-member group, all members weak on trust) | Payout term now | Score now | Payout term fixed | Score fixed |
|---|---|---|---|---|
| Just renewed, before its first cycle | 5/5 = 100% | 65 (stable) | 0/5 = 0% | 44 (fragile) |
| Rotation 2 finished | 10/5 = **200%** | 88 (resilient) | 5/5 = 100% | 67 (stable) |

So a renewed group is overstated by up to **21 points** (the full 0.35 weight x 0.6), and the term can exceed its own maximum.

## The minimal fix
For a group whose current rotation is 2 or later, count completed `group_cycles` with `cycle_number >= start_cycle` instead of the
lifetime counter. A group in its first rotation (every group today) takes the unchanged path. If the rotation cannot be read, it
behaves exactly as today. Nothing else changes: not the weights, not composition, not the Emergency Fund penalty, not the bands.
`cycleMaturity` (current cycle / 12) is deliberately left alone: cycles keep counting across rotations, and a group that has run 10
real cycles has earned that experience.

## Impact
- **Groups affected today: none.** `ENABLE_GROUP_RENEWAL` is off; no `group_rotations` rows exist anywhere. For every group that has
  never renewed the proposed and current code produce identical scores (5 cases tested, including a first-rotation record row).
- **After renewal is enabled:** a renewed group's health starts where a brand-new group's does (low payout term, by design) and rises
  as the rotation pays out, instead of starting inflated.
- **Notification side effect (needs your awareness):** the existing "group health degraded" alert (GS-14) fires when a group first
  crosses into fragile/unhealthy. A renewed group with weak composition would now cross into fragile at renewal start (65 -> 44 in
  the example) and the leader would be notified. Brand-new groups already behave this way, so it is consistent, but it is a visible
  change. Groups with strong composition stay above the line.
- **Reads/writes:** one extra read (current rotation; a count over `group_cycles`) only for renewed groups. No new writes, no schema
  change, no change to the lifetime counter, no financial record touched (tested).
- **What could break:** anything that assumed a renewed group's score continues from its old value. Nothing in the code does.

## Decision needed
Approve applying the patch (`patch -p1 < docs/proposed-patches/04-groupHealthRotation.patch`), or leave Group Health as is and keep
renewal disabled. The fix should land **before** `ENABLE_GROUP_RENEWAL` is turned on. If approved, the 14 tests run against the
real file by changing one import.

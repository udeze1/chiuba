# Leadership limit (max 2 LIVE groups led): impact analysis (fix 2 and the application rule INTEGRATED; trigger migration APPLIED to Chiuba-dev 2026-10-30)

> **Status 2026-10-30:** the trigger migration is `supabase/migrations/20261028150000_leadership_cap_guard.sql` (authoritative), applied to and verified on Chiuba-dev (`pjvspgmciblnmmulkena`) only; production untouched. Its rollback stays at `supabase/proposed/20261028150000_leadership_cap_guard.down.sql`. The rest of this document is the analysis as written before that, and its wording ("prepared, NOT applied", "stays in `supabase/proposed/`") describes that earlier moment. See `GROUP_ADMISSION_MIGRATION_RENEWAL_IMPLEMENTATION.md` section 18.

## Confirmed defect
The limit (`GROUP_LIMITS.MAX_GROUPS_LED_BY_USER = 2`) is enforced by the application as read-then-write (`countGroupsLed` in
`rules.ts` `group_lead_transfer`, then the RPC). `transfer_group_leadership_atomic` and the other routes take no lock on the person
being made leader, so two simultaneous hand-overs of different groups to the same person both read "leads 1" and both land.
Reproduced on a real PostgreSQL in the previous session (`leadership-cap.live.test.ts`); not re-run in this pass (no engine started).
Routes into leadership: create group, hand-over, leader leaves (succession), leader removed (succession), migration activation
(role update, and invited->active status change), and a direct insert. The membership limit has no such gap (`admit_member_atomic` locks).

## Proposed fix 1: database trigger (already drafted)
`supabase/migrations/20261028150000_leadership_cap_guard.sql` (+ `supabase/proposed/...down.sql`; both were in `supabase/proposed/` when this was written): a BEFORE trigger on `group_members` that fires when a
row becomes leader+active, takes a per-person advisory lock, counts the person's other active leader rows and refuses at the limit.
No existing function or data is edited; rollback drops the trigger and function. Reviewed this pass: lock key (seed 1) cannot
collide with admission's (seed 0); fires on INSERT and UPDATE OF role,status; existing leaders are untouched. Added a test for the
status-flip route (invited/left leader becoming active), which was not covered. PGlite suite: 18/18.
Minor risk: advisory lock is taken after row locks; a deadlock needs two operations on the same group rows plus the same person, and
Postgres aborts one cleanly (rolled back, no corruption).

## Proposed fix 2: removal must choose an eligible successor (new finding)
`removeDefaultingMember` (`src/lib/groupMembership.ts`) picks `ranked.find(r => r.memberId !== memberId)` with NO eligibility check,
unlike voluntary leave (`routes/groups.ts:1246`) which uses `enforceRules(..., "group_lead_transfer")`. Today that silently pushes the
top-ranked member past the limit (or past an Emergency Fund debt block). WITH fix 1 it would make the RPC raise, so the removal of a
defaulting leader would fail every run, contradicting the documented rule that removal always proceeds. Patch:
`docs/proposed-patches/05-leadershipRemovalSuccessor.patch` (proposed copy `backend/proposed/groupMembership.proposed.ts`): take the
first ranked member allowed to lead, else leaderless (already supported by the RPC). Fix 2 should land WITH or BEFORE fix 1.
Tests: `leader-removal-successor.isolated.test.ts` (6): current behaviour pinned, skip-ineligible, none-eligible leaderless, never
the removed leader, identical to today when all eligible, ordinary members untouched.

## Other effects of fix 1 (decisions)
- Hand-over / leave: the race loser gets a generic 500 ("Failed to transfer leadership" / "Failed to leave group"); nothing changes
  (atomic rollback) and a retry then hits the friendly app-level message. A friendlier mapping of `leadership_limit` is optional.
- Migration activation (`groupMigration.ts:257/752`) ignores update errors' meaning only as before; a capped designated leader now
  fails activation instead of silently becoming a third-group leader. Not changed here.
- Nobody currently leads more than 2 (7 lead 2), so the trigger blocks no existing leader.

## Not verified in this pass
Concurrency itself (the lock) needs a multi-connection engine; it was proved earlier on local PostgreSQL (two and six simultaneous
hand-overs: limit exceeded without the trigger, exactly 2 with it). No engine was started now. If you want it re-proved after any
change to the migration, I need approval to start the local database (about 400 MB free is tight).

## Status (2026-10-29)
- **Fix 2 (removal successor): integrated** into `src/lib/groupMembership.ts` (uncommitted). A removed leader's successor is the first ranked
  member allowed to lead (`enforceRules(..., "group_lead_transfer")`, the same gate as voluntary leave); if none is, the group is left leaderless
  and the removal proceeds. Tests run the REAL function (`leader-removal-successor.isolated.test.ts`, 6; 4 of them fail against the original code).
  Patch `05` is kept as a record; the proposed-copy file was deleted.
- **Fix 1 (trigger migration): prepared, NOT applied, NOT moved.** It stays in `supabase/proposed/` per the repository convention (reviewed
  migrations stay there until explicitly adopted; the earlier ef_debt_integrity migration did the same). Not run against any database. The
  ordering requirement (fix 2 before or with fix 1) is now satisfied in code. Checked: cap 2 equals `GROUP_LIMITS.MAX_GROUPS_LED_BY_USER`
  (a test asserts it); fires on insert and on role or status change; the separate membership limit of 2 (`admit_member_atomic`, lock seed 0) is untouched.
  `leadership-cap.trigger.isolated.test.ts` 18/18 (in-process PostgreSQL, nothing on disk or network).
- **Not re-proved this pass:** true concurrency (the per-person lock). It was proved earlier on the local engine; it needs a multi-connection
  database, and none was started (memory). Re-prove before adoption.

## RESOLVED 2026-10-29: dissolved groups no longer count (live-group rule, approved)
Dissolving a group does not change member rows, so a dissolved group's leader still counts toward the limit of 2 in the application check and in this trigger. Existing behaviour; the trigger would make it a hard refusal. Decision and sizing query: `docs/GROUP_ADMISSION_MIGRATION_RENEWAL_IMPLEMENTATION.md` section 14.3. The unproven concurrency cases (L1-L5) and the order of the database-backed session are in section 14.

## Status after the live-group rule (2026-10-29)
- **Rule:** at most 2 LIVE groups led; a dissolved group does not consume a slot; forming, active, paused and completed count as before; the membership limit of 2 is separate and unchanged.
- **Integrated (uncommitted):** `groupLimits.ts` (`countGroupsLed` counts live groups; `checkGroupReactivationCap`), `routes/admin.ts` (unfreeze of a dissolved group is refused at the limit), plus the earlier `groupMembership.ts` removal fix, which inherits the rule.
- **Prepared, NOT applied** (still in `supabase/proposed/`): the revised trigger migration and rollback. The member-row trigger counts live groups only; a second trigger on `groups` stops a revival from bypassing the limit. The earlier concurrency proof was for the previous version of the trigger and no longer covers it.
- **Verification:** in-process trigger tests 27/27, route/helper tests 12/12 plus 4 new route cases, full isolated regression 66 files / 1,157 passed / 6 expected-fail / 0 failed, typecheck clean. **Multi-connection concurrency of the revised trigger is NOT yet verified**: tests L1-L3 and D1a-c are written (`leadership-cap.live.test.ts`) and unrun, pending memory and your approval of a database session. Full record: `docs/GROUP_ADMISSION_MIGRATION_RENEWAL_IMPLEMENTATION.md` section 15.

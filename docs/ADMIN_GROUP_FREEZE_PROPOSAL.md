# Admin group freeze / unfreeze: defects and proposed fix (PROPOSAL, routes NOT modified)

Date: 2026-10-29. **Status: DECIDED, Option A (founder, 2026-10-29).** `POST /admin/groups/:groupId/freeze` and `/unfreeze` now check the
`freeze_group` permission (403 without it) and then answer **HTTP 501** `{"error":"Group freeze and unfreeze are not available yet; no change was made","code":"not_implemented"}`
BEFORE any read or write: no status change, no `group_admin_state` or `group_admin_actions` row, no admin-action log, no notification, no stability signal.
The proposed module `backend/src/lib/groupFreeze.ts` stays **unused** (19 isolated tests) and `docs/proposed-patches/06-adminGroupFreeze.patch` is **not applied**
(do not apply it until the policy in section 7 is approved). Pinned by `tests/groupSavings/group-freeze-unavailable.isolated.test.ts` (16 tests; 14 fail against the old route)
and a real-database test in `leadership-cap.live.test.ts` (prepared, not yet run: the database session is blocked on memory). Unfreeze was the only route that could revive a
dissolved group and it no longer does; the database trigger `trg_enforce_leadership_cap_on_group_revival` remains the guard for any other revival.

The rest of this document is the original analysis, kept as the decision record. Where it says "routes NOT modified" it predates the Option A decision.

## 1. What is wrong today (evidence)

Evidence sources: the route code (`routes/admin.ts`, `POST /admin/groups/:groupId/freeze` and `/unfreeze`) and the restore-tested backup of the
live schema (2026-10-26, checksum verified), read with `pg_restore -s`. **Not yet reproduced against a running database**; the characterization
tests that will do so are written and wait for the database session (section 5).

| # | Defect | Evidence | Effect |
|---|---|---|---|
| F1 | `/freeze` writes `groups.status = 'frozen'`, which is not a `group_status` value | enum is `forming, active, paused, completed, dissolved` | PostgreSQL rejects it (invalid enum value). The error is never read |
| F2 | `/freeze` upserts `group_admin_state` with `onConflict: "group_id"` | the table's only constraint is its primary key on `id`; there is no unique constraint on `group_id` | PostgreSQL rejects it (no matching ON CONFLICT constraint). The error is never read |
| F3 | The three writes run in `Promise.all` and no result is checked | `routes/admin.ts` freeze and unfreeze handlers | Only the `group_admin_actions` audit insert can succeed, and the route returns `success: true` |
| F4 | After that, every active member is sent "group frozen" (GS-17) and gets a negative stability signal (-0.2) | same handler, after the writes | Members are told, and scored, for a freeze that did nothing |
| F5 | A frozen group is not frozen | contributions (`routes/groups.ts:303, 944`), the payout job (`payoutEngine.ts:408`) and missed-contribution detection (`groupCycles.ts:254`) act only on `status = 'active'`, and the status never changed | Contributions and payouts carry on while the dashboard and members believe otherwise |
| U1 | `/unfreeze` sets `groups.status = 'active'` for ANY group, with no check of its current status | handler | A **forming** group becomes active with no schedule, positions or cycles; a **completed** group reopens; a **dissolved** group is revived (the reactivation path that the live-group rule had to guard) |
| U2 | `/unfreeze` does not check the group was frozen | handler | It can be run on any group; the same F2 upsert failure is ignored |
| U3 | A paused group nobody froze would also be activated | handler | Same as U1 |

`group_admin_state` is read in exactly one place (the ops group-detail view, `admin.ts:1160`); nothing enforces it.

## 2. Proposed behaviour (uses only existing statuses; no new state)

- **Freeze:** only an `active` group can be frozen. It becomes `paused` (an existing `group_status` value; today nothing writes it), the freeze is recorded in `group_admin_state`, and an audit row is written. Contributions and payouts then stop on their own, because they require `active`.
- **Unfreeze:** only a group that is `paused` **and** recorded as frozen by an admin returns to `active`. A forming, active, completed or dissolved group, or a paused group nobody froze, is refused with 409 and nothing is changed.
- **Integrity:** every write is checked; the status change is a compare-and-set (`paused`/`active` must still be what was read); a failure part-way puts the earlier writes back; the route tells members a group is frozen **only after** the freeze really happened.
- **Effect on the live-group rule:** a frozen group is `paused`, which is live, so freezing and unfreezing never change anyone's leadership count. Because unfreeze can no longer activate a dissolved group, the extra reactivation guard added to unfreeze earlier today becomes unreachable; the patch removes that call (the helper `checkGroupReactivationCap` stays, tested, for any future reactivation route). The database trigger still protects any other path that revives a dissolved group.

## 3. Decision needed: this is a behaviour change, not only a bug fix

Making a freeze real means a frozen group stops accepting contributions and paying out, which it has never actually done. Two consequences you should accept or change:

1. **Overdue cycles after an unfreeze.** Cycle due dates keep passing while a group is paused. Missed-contribution detection skips paused groups, but after unfreeze a cycle may already be overdue, and members who could not contribute (the app says "Group is not active") may be flagged as missed. There is no due-date extension on unfreeze today; building one is a new feature. Options: accept for now (freezes are rare and admin-initiated), or require ops to handle it, or approve a follow-up that shifts the open cycle's due date on unfreeze.
2. **Member communication** (GS-17 / GS-18) becomes truthful, and the -0.2 stability signal on freeze now applies to a freeze that happened. Whether freezing a group should penalise its members at all is a scoring-policy question that this proposal does not change.

**Alternatives**
- **A (interim, fail closed):** make `/freeze` and `/unfreeze` return 501 "not available" until you decide the policy above. No false notifications, no accidental activation. Smallest change, removes the harm, delivers no freeze.
- **B (recommended, the patch):** the behaviour in section 2.
- **C (record-only):** not recommended; it would keep telling members the group is frozen while it keeps operating.

## 4. What exists now

| Item | State |
|---|---|
| `backend/src/lib/groupFreeze.ts` | New, additive, called by nothing. `freezeGroup` / `unfreezeGroup` |
| `backend/tests/groupSavings/group-freeze.isolated.test.ts` | 19/19 pass. Covers: active freezes to `paused`; forming/paused/completed/dissolved refused untouched; unknown group 404; no duplicate admin-state row; group changing between read and write; each write failing (admin state, audit row, status) restores the earlier writes and reports failure; unfreeze only from paused+frozen; can never activate forming, active, completed or dissolved; a paused-but-not-frozen group is left alone; a frozen-then-dissolved group stays dissolved. Mutation-checked (removing both unfreeze defences fails 6 tests) |
| `docs/proposed-patches/06-adminGroupFreeze.patch` | Route change, dry-run applies, **not applied** |
| Characterization against a real database | Written (section 5), **not run** |

## 5. Still to verify on a real database (local rehearsal copy only, in the database session)
In `leadership-cap.live.test.ts`: (a) the three current statements, run directly, fail exactly as F1 and F2 predict (`22P02` and `42P10`); (b) `freezeGroup` then `unfreezeGroup` on a real active group end to end, including the `paused` status and the single admin-state row; (c) unfreeze of a forming and of a dissolved group is refused and leaves them unchanged.

## 6. To apply (after your approval)
`git apply docs/proposed-patches/06-adminGroupFreeze.patch`, run the freeze tests and the full isolated regression, then the database characterization above. No migration is required (the patch deliberately avoids needing a unique constraint on `group_admin_state.group_id`; adding one is optional hardening).

## 7. Outstanding policy decision (deferred; nothing implemented)
Freeze/unfreeze stays unavailable until paused time has an approved policy. Undecided, therefore not built:
1. Whether the open cycle's contribution deadline is extended by the paused time, and by how much.
2. Whether a contribution missed because the group was paused can ever count as missed (missed-detection skips paused groups, but a cycle can already be overdue the moment the group resumes).
3. Whether members take any trust or stability penalty for an admin-initiated freeze (the old route applied -0.2 stability to every member).
4. How a cycle resumes: same cycle number, shifted schedule, or ops-managed.
5. Whether a paused group's payout turn is held or skipped.

Cycle schedules, due dates, member scoring and group statuses were not touched in this phase.

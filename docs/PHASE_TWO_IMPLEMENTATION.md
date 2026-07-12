# Phase Two Implementation — Open Invite & Self-Serve Groups

Status: **Design only, not built, not scheduled.** This is the deferred
"network referral" phase referenced in `docs/GROUP_MANAGEMENT_MODEL.md`.
Phase 1 (leader-only invite, admin-vetted groups) ships first and must be
working before any of this is touched. Do not build against this doc until
the user explicitly says Phase 2 starts.

## Why this phase exists

Phase 1 deliberately restricts CHiUBA to a small, vetted cohort: CHiUBA
onboards groups, and only a group's leader can invite a specific person into
it. That's a trust-building constraint, not a permanent one. Once the vetted
cohort is established and behaving well, the product opens up — members
gain the ability to invite people and create their own groups. This doc
defines what that opening-up looks like, so it doesn't get built ad hoc
when the time comes.

## What changes from Phase 1

| Capability | Phase 1 | Phase 2 |
|---|---|---|
| Who can create a group | Nobody (admin-only, onboarded/vetted) | Any user meeting the existing trust-band rule (`enforceRules(userId, "group_create")` — already in code) |
| Who can invite into a group | Group leader only | Any active member of that group |
| How joining works | Leader invites a specific person → invitee accepts/declines | Two paths: (a) same as Phase 1 for private groups, (b) browse public groups → request to join → leader approves |
| Group visibility | Effectively always private | Creator chooses `private` or `public` (the `group_visibility` enum already supports both — only `private` is used today) |

## 1. Self-serve group creation, reopened

`POST /groups/create` already has everything it needs — it's gated behind
`enforceRules(userId, "group_create")`, which today requires the "Known"
trust band or higher. Phase 1 moves this behind admin-only as a temporary
restriction. **Phase 2 is simply reverting that restriction** — reopen the
endpoint to any user who clears the existing trust-band check. No new logic
required here; this is a permissions rollback, not a new feature.

The one real addition: the creator picks `visibility: "private" | "public"`
at creation time (the column and enum already exist; `/groups/create`
already accepts a `visibility` field, just needs the frontend to expose the
choice).

## 2. Member-to-member invite (private groups)

Any **active** member of a private group — not just the leader — can invite
someone into it. Mechanically identical to the Phase 1 leader-invite flow:

1. Inviting member enters a phone number → creates a `group_members` row
   with `status = "invited"`, `role = "member"`.
2. `GS-25` (Invited to join a group) fires to the invitee.
3. Invitee accepts (→ `active`, `joined_at` set, fires `group_joined`) or
   declines (row deleted).

The reasoning that let Phase 1 skip a separate approval step still holds
here: the person doing the inviting is already a trusted, vetted member of
the group, so their invite is the vouching/approval. No leader sign-off
needed on a member-issued invite — same trust logic, just extended from
"only the leader vouches" to "any existing member vouches."

**Guardrail worth having before this ships:** a per-member invite rate
limit (e.g. capped per week), so this can't be used to spam. Reuse the
existing rate-limiter pattern already used elsewhere (`groupPayoutLimiter`
is the precedent in `backend/src/middleware/rateLimiter.ts`).

**Optional, not required for Phase 2 to work:** a per-group leader setting
("only I can invite" vs. "any member can invite"), so a leader who wants to
keep tighter control over their specific group still can. This is a small
addition on top of the "edit group settings" feature from Phase 1, not a
separate system.

## 3. Public groups & join-approval workflow (reactivates GS-39)

This is the part that Phase 1 explicitly deferred, and the reason this
needs its own real design rather than a one-line mention.

For a `public` group, there is no invite at all — instead:

1. User browses public groups. **This requires a real backend endpoint**
   (`GET /groups/public` or similar, returning groups with
   `visibility = 'public'`) — today "Available Groups" is 100% frontend
   mock data (`AVAILABLE_GROUPS` in `groupSavingsData.ts`); nothing real
   backs it yet.
2. User submits a join request against a specific group.
3. `GS-39` (Group join request pending approval) fires to the leader —
   this canonical event already exists in the frozen registry, declared but
   never emitted, exactly like GS-25/GS-32/GS-15 were before Phase 1.
4. Leader approves → member becomes `active` (same as accepting an invite,
   just the other direction) or declines → request is dropped.

**A real schema gap this surfaces, not solved here:** `group_members.status`
currently has `invited` for "someone was invited and needs to accept/decline"
— that's a pending action that belongs to the *invitee*. A join *request*
is a pending action that belongs to the *leader* (they're the one who must
act). Reusing `invited` for both directions would make it ambiguous, in
code, whose turn it is to act. This will likely need a new status value
(e.g. `requested`) added via migration when Phase 2 is actually built. Not
a blocker for writing this doc, just flagged so it isn't rediscovered as a
surprise later.

## What does NOT change in Phase 2

- Leave-group rule (only before cycle starts), the system-driven
  removal/default sequence, edit-settings locking once active, leadership
  transfer, and dissolve-while-active-requires-admin — all unchanged from
  `docs/GROUP_MANAGEMENT_MODEL.md`. Phase 2 only touches who can create
  groups and who can get members into them.
- The notification vocabulary — no new canonical events needed beyond
  `GS-39`, which already exists in the frozen registry.

## Build order, when this phase is actually greenlit

1. Reopen `/groups/create` to trust-qualified users (permissions change).
2. Real `GET /groups/public` endpoint, replacing the `AVAILABLE_GROUPS` mock.
3. Member-to-member invite (reuse Phase 1's leader-invite code path, widen
   who's allowed to call it).
4. Join-request + leader-approval flow, including the `requested` status
   migration.

-- Group Join Request workflow (GS-39/GS-40), per explicit instruction —
-- Group Management Phase 2 was previously confirmed still gated by
-- docs/PHASE_TWO_IMPLEMENTATION.md's own "do not build" clause; this
-- instruction is that explicit green light, scoped specifically to the
-- join-request/approval mechanism (not the full Phase 2 doc — no
-- self-serve group creation reopening, no public-group directory built
-- here).
--
-- group_members.status (a real enum, member_status) already had 'invited'
-- for "someone was invited and needs to accept/decline" — a pending action
-- belonging to the INVITEE. A join REQUEST is a pending action belonging to
-- the LEADER (they're the one who must act) — reusing 'invited' for both
-- would make "whose turn is it" ambiguous in code. This is exactly the
-- schema gap PHASE_TWO_IMPLEMENTATION.md flagged in advance.

ALTER TYPE member_status ADD VALUE IF NOT EXISTS 'requested';

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'group_join_requested';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'group_join_request_resolved';

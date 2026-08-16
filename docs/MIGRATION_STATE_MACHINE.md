# CHiUBA Migration — State Machine

**Status: draft, pending approval.** See `MIGRATION_ARCHITECTURE.md` for the
full survey this is grounded in.

There are two state machines: the **checkpoint** (group-level) and the
**member claim** (one per migrating person, child of the checkpoint). The
checkpoint cannot advance past `pending_member_confirmation` while any
member claim is not `confirmed`.

---

## 1. Checkpoint state machine

```
                 ┌──────────────────────────┐
                 │          DRAFT            │  admin fills group info,
                 │                            │  leader designation, members,
                 └─────────────┬──────────────┘  historical claims
                                │ admin submits (idempotency_key)
                                ▼
                 ┌──────────────────────────┐
                 │ PENDING_MEMBER_CONFIRMATION│  invites issued; members
                 │                            │  register/KYC/confirm or
                 └───┬─────────────┬──────────┘  dispute independently
        all confirmed│             │ any dispute open
        no disputes  │             ▼
                      │   ┌─────────────────┐
                      │   │    DISPUTED      │  (checkpoint-level reflection
                      │   │ (blocks CONFIRMED)│  of ≥1 member dispute)
                      │   └────────┬─────────┘
                      │            │ admin resolves every open dispute
                      │◀───────────┘ (correct-and-re-ask, or exclude member)
                      ▼
                 ┌──────────────────────────┐
                 │        CONFIRMED          │  admin final review screen
                 └─────────────┬──────────────┘
                                │ admin activates (one-way)
                                ▼
                 ┌──────────────────────────┐
                 │         ACTIVATED         │  terminal. Migration layer
                 │                            │  becomes read-only history.
                 └──────────────────────────┘  CHiUBA observes normally
                                                 from here forward.

  Alternate terminal states, reachable from DRAFT or PENDING_MEMBER_CONFIRMATION only:

  REJECTED   — admin abandons before activation (explicit action, audited)
  EXPIRED    — expires_at passed while still PENDING_MEMBER_CONFIRMATION;
               NEVER auto-activates. Silence is never treated as consent.
```

### Guards (preconditions enforced server-side, not just UI-side)

| Transition | Guard |
|---|---|
| `DRAFT → PENDING_MEMBER_CONFIRMATION` | Every member row has a phone number; every `assigned_payout_position` is unique within the checkpoint (`UNIQUE(checkpoint_id, assigned_payout_position)`, DB-enforced — not app-level only); `designated_leader_user_id` may still be `NULL` at this point (leader may not have registered yet) |
| `PENDING_MEMBER_CONFIRMATION → CONFIRMED` | Every member claim is `confirmed`; zero `dispute_flag=true` rows remain; `designated_leader_user_id` is non-`NULL` and resolves to a real, KYC-verified `auth.users` row that is itself one of the confirmed members |
| `CONFIRMED → ACTIVATED` | Re-checks the same guard as above (state can theoretically drift between screens if a session is long-lived) + `migrate_group` permission check + one-way, idempotent on `checkpoint_id` |
| `* → EXPIRED` | `now() > expires_at` AND status is still `pending_member_confirmation` — scheduled check, not activation-time |
| `* → REJECTED` | Explicit admin action only, any pre-activation state |

**No transition ever moves backward out of `ACTIVATED`.** A mistake found
post-activation is corrected via new, separate compensating admin actions
(e.g. standard member removal, standard EF debt correction) — never by
mutating the checkpoint.

---

## 2. Member claim state machine (`group_migration_members`, one row per person)

```
   claim created (checkpoint DRAFT)
         │
         ▼
   ┌───────────────┐   user_id still NULL — placeholder keyed by phone
   │  unlinked      │
   └───────┬────────┘
           │ real person registers (auth.ts:122) + completes KYC (auth.ts:201)
           │ admin (or automated phone match) links user_id
           ▼
   ┌───────────────┐   group_members row inserted, status='invited'
   │   linked       │   (Correction 3 — reused enum value)
   └───────┬────────┘
           │ member opens the app, sees ONLY this row
     ┌─────┴─────┐
     ▼           ▼
 confirm      dispute
     │           │
     ▼           ▼
┌─────────┐  ┌──────────────┐
│confirmed │  │  disputed     │  dispute_flag=true, dispute_note set
│(group_   │  │ (group_members│  group_members.status stays 'invited'
│members.  │  │  stays        │  admin sees this in the Disputes panel
│status=   │  │ 'invited')    │
│'active') │  └──────┬────────┘
└─────────┘         │ admin resolves
                     ▼
              ┌───────────────────┐
              │ re-ask (back to    │  claim corrected, member re-confirms
              │ "linked", cleared) │
              └───────────────────┘
                     or
              ┌───────────────────┐
              │  excluded          │  terminal for this member only —
              │ (checkpoint-level  │  does not block the rest of the group;
              │  marker, audited)  │  this member's historical position is
              └───────────────────┘  simply not represented in CHiUBA
```

### Guards

- A member can only confirm/dispute **their own** row — every member-facing
  endpoint scopes its query by `req.userId`, never accepts another user's
  claim id as a readable target.
- `confirmed` is the only state that counts toward the checkpoint's
  `PENDING_MEMBER_CONFIRMATION → CONFIRMED` guard.
- `excluded` removes that person from the checkpoint's completion
  requirement but is itself an explicit, audited admin action, not a default.

---

## 3. Why no state ever needs a new enum/CHECK value

Every state above maps onto an **existing** value plus new, additive
metadata:

- Checkpoint `status` — its own new table, new column, free to define (no
  frozen constraint conflict — this is genuinely new state, not an overlay
  on a frozen table).
- Member claim linkage → `group_members.status='invited'` (Correction 3).
- Historical cycle rows → `group_cycles.status='completed'` (Correction 1).
- No historical `group_cycle_contributions` rows are ever created
  (Correction 2) — nothing to constrain.

This is deliberate: the state machine is expressed almost entirely in the
**new** tables, touching existing frozen tables only through values they
already support.

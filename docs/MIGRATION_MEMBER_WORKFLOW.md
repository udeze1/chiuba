# CHiUBA Migration — Member & Leader Workflow

**Status: draft, pending approval.** For the mobile-app team. See
`MIGRATION_STATE_MACHINE.md` §2 for the formal state machine this document
narrates.

**Non-negotiable premise, verified against `auth.ts:122,201`:** registration
and KYC are completely unmodified. No admin-assisted registration or
identity-verification path exists anywhere in this codebase, and migration
introduces none. Every migrated member — including the designated leader —
goes through exactly the same `POST /auth/register` → `POST
/auth/verify-identity` flow as any other CHiUBA user.

---

## 1. The full lifecycle

```
Migration checkpoint created (admin, ops-dashboard)
   │
   ▼
Member invited (admin generates/links an invite tied to the checkpoint)
   │
   ▼
Member registers  ──▶  POST /auth/register (unmodified)
   │
   ▼
Member completes KYC  ──▶  POST /auth/verify-identity (unmodified)
   │
   ▼
Member (or an automated phone-number match) is linked to their placeholder
row → group_members inserted with status='invited' (Correction 3),
migration_checkpoint_id set
   │
   ▼
Member opens the app → sees ONLY their own group_migration_members row
(a new GET endpoint scoped strictly by req.userId — never another
member's claim, never the leader's claim, never the group's aggregate claim)
   │
   ├── Confirms  ──▶  group_members.status 'invited'→'active'
   │
   └── Disputes  ──▶  group_migration_members.dispute_flag=true,
                       dispute_note recorded, status stays 'invited',
                       surfaced to admin in Step 11 of the ops-dashboard wizard
   │
   ▼
Admin reviews (resolves any disputes)
   │
   ▼
Migration activated (admin, one-way)
   │
   ▼
Member's group_members.status is now indistinguishable from any organic
member's — the migration layer has nothing further to do with them.
```

---

## 2. What each member sees, precisely

A new, member-facing endpoint (e.g. `GET
/groups/migration-confirmation/:checkpointId`) returns **only** the caller's
own `group_migration_members` row: their claimed contribution count, their
claimed payout status, their assigned historical position, and the group's
basic info (name, contribution amount, frequency) for context. It never
returns any other member's row, the leader's row (unless the caller *is* the
leader), or the group's future CHiUBA schedule (that doesn't exist yet at
confirmation time — the schedule is only generated at activation).

The confirm action (`POST .../confirm`) and dispute action (`POST
.../dispute`) both require the caller's own `req.userId` to match the
`user_id` on the claim row being acted on — enforced server-side, not
trusted from the request body.

---

## 3. Explicit failure-path handling

| Scenario | What happens | Why |
|---|---|---|
| **A member never registers** | Their claim stays `unlinked` indefinitely. The checkpoint cannot leave `PENDING_MEMBER_CONFIRMATION` while any non-excluded member is unconfirmed. Eventually the checkpoint hits `expires_at` and moves to `EXPIRED` (never silently activates without them). | Silence is never consent (see `MIGRATION_FAILURE_RETRY_MODEL.md`) |
| **A member fails KYC** | Identical handling to "never registers" — KYC failure is between the member and the existing, unmodified KYC provider flow; migration has no visibility into *why* they're stuck, only *that* they are. | Migration does not touch KYC logic or outcomes |
| **A member disputes their history** | Only *that member's* slot is blocked (`dispute_flag=true`). The other members can keep confirming independently — one dispute does not stall the whole group's progress, only the checkpoint's final `CONFIRMED` transition. | Isolates the blast radius of a single disagreement |
| **A member is excluded** | Admin marks their claim `excluded` (audited, `group_admin_actions`) rather than deleting it. They are simply not part of the activated group — their historical payout position is not represented in CHiUBA at all. This does not unblock or reassign their `assigned_payout_position` to anyone else automatically — that would be a real business decision requiring separate, explicit admin judgment, out of this workflow's scope. | Preserves the audit trail; avoids silently reassigning a real person's history to someone else |
| **The leader does not register** | The checkpoint's `CONFIRMED` guard explicitly requires `designated_leader_user_id` to resolve to a real, KYC-verified user (`MIGRATION_STATE_MACHINE.md` §1). Without it, activation is structurally blocked — not a soft warning, a hard gate. | A group cannot exist in CHiUBA without a real leader (`create_group_with_pool`'s own invariant, unmodified) |
| **Someone registers but never confirms** | Identical outcome to "never registers" from the checkpoint's perspective — registration and confirmation are two independently-required steps; completing one does not imply progress on the other. | Explicit, not implicit, consent is required at every step |

---

## 4. What members explicitly do NOT see or do

- A member never sees another member's claimed history, payout status, or
  dispute.
- A member never sees the group's future CHiUBA payout schedule during
  confirmation (it doesn't exist yet — generated only at activation).
- A member cannot confirm or dispute on behalf of anyone else, including
  the leader.
- The admin cannot confirm or dispute on a member's behalf, under any
  circumstance — this is enforced by the endpoint requiring the caller's
  own session, not an admin-supplied `userId` parameter.

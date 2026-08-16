# CHiUBA Migration — Security & Authorization Model

**Status: draft, pending approval.** Traced against `security.ts`,
`admin.ts`, and the live `group_admin_actions` usage pattern — no new RBAC
mechanism is proposed.

## 1. Permission model — reused verbatim

`hasPermission(role, permission)` (`security.ts:70-77`): checks
`role.permissions[permission] === true`, with `permissions["*"]`/`["all"]`
as the superadmin escape hatch. This is the **only** permission mechanism
in the codebase — migration introduces no second one.

**New permission key: `migrate_group`** — added to the existing jsonb
vocabulary exactly like `seed_group` was. Deliberately **separate from**
`seed_group`, not layered on top of it: migration imports payout-position
claims (a materially higher-stakes action — it can affect who receives real
money) whereas `seed_group` only bypasses a trust-score gate on an
otherwise-empty new group. An admin with `seed_group` but not
`migrate_group` can seed ordinary groups but not migrate one — least
privilege, matching the existing 16-key taxonomy's granularity.

## 2. Every privileged migration action, and its gate

| Action | Endpoint | Permission required |
|---|---|---|
| Create checkpoint | `POST /admin/groups/migrate/checkpoint` | `migrate_group` |
| Link/invite members | `POST /admin/groups/migrate/checkpoint/:id/invite-members` | `migrate_group` |
| Resolve a dispute | `POST /admin/groups/migrate/checkpoint/:id/disputes/:memberId/resolve` | `migrate_group` |
| Activate | `POST /admin/groups/migrate/checkpoint/:id/activate` | `migrate_group` |
| Member confirm/dispute | `POST /groups/migration-confirmation/:checkpointId/confirm`\|`/dispute` | **No admin permission** — gated instead by `req.userId` matching the claim's own `user_id`, i.e. ordinary authenticated-user access, exactly like any self-service endpoint |

## 3. Audit logging — reused verbatim, no new table

Every privileged action above writes a `group_admin_actions` row, using the
exact existing pattern:
- `logAdminAction({ actorId, actionType, targetEntityType, targetEntityId, afterState, reason })` (`admin.ts:1133-1138`, the helper used by `seed_group`), or
- the direct-insert shape used at freeze/unfreeze/dissolve (`admin.ts:1187,1258,1375`): `{ group_id, org_id, action_type, actor_id, before_state, after_state, reason }`.

No new audit-log table, no new logging mechanism. `action_type` values for
migration follow the same naming convention as the existing ones
(`seed_group`, `freeze_group`, `admin_dissolve_group`): `migrate_group_checkpoint_created`,
`migrate_group_members_invited`, `migrate_group_dispute_resolved`,
`migrate_group_activated`.

## 4. Member-facing endpoint scoping

Traced: confirmation/dispute endpoints scope every query by `req.userId`
(the authenticated caller), never by a client-supplied user id. This means
the standard authentication middleware (unmodified) is the only gate needed
— no new authorization layer, because "can only act on your own claim" is
enforced by *not accepting* another user's id as a target in the first
place, not by a permission check.

## 5. Idempotency — reused verbatim

Every checkpoint-creation and activation call carries an `idempotency_key`,
following `idempotency.ts`'s existing `findIdempotentReplay()`/
`insertIdempotentTransaction()`/`describeIdempotentReplay()` pattern —
the same mechanism every money-movement route already uses. A retried
admin submission (network blip, double-click) replays the existing state
rather than creating a duplicate.

## 6. Fraud/AML pre-clearance (a narrow, explicit note, not a code change)

`crossAccountIntelligence.ts`'s collusion detectors (`shared_device_cluster`,
`fan_concentration`, etc. — audited in an earlier session) operate on real
transaction/device patterns. Ten newly-registered accounts that immediately
begin transacting together in one group is exactly the shape those
detectors exist to notice. **Recommendation, not a code change:** the
activation endpoint should fire a `system_events_aggregated`/
`ingestSystemEvent()` entry tagged for the specific migrated group, so a
legitimate migration doesn't get auto-flagged blind by detectors that have
no way to distinguish "10 real people who agreed to migrate together" from
"10 coordinated fraudulent accounts." This does not change or weaken the
detectors themselves — it gives fraud ops a pre-existing, explicit
explanation to check against if they ever fire.

## 7. What this model deliberately does not do

- It does not create a second authentication system.
- It does not create a second RBAC system.
- It does not create a second audit-log table.
- It does not let an admin act as a member, or a member act as an admin.
- It does not weaken any existing permission check for any non-migration
  route.

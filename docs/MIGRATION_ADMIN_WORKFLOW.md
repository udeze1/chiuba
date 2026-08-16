# CHiUBA Migration — Ops Dashboard Admin Workflow

**Status: draft, pending approval.** Built as a new module inside the
existing `ops-dashboard/` application — not a new app. Direct precedent:
`ops-dashboard/src/components/SeedGroupModal.tsx` (a form calling
`apiRequest("/admin/groups/create-seeded", ...)`), extended with the same
styling conventions (`Layout.tsx`, `Card.tsx`, the `chiuba-green` design
tokens already in use).

Investigation confirmed no reason a separate admin application is needed —
`ops-dashboard/` already has real auth (`AuthContext.tsx`), real RBAC
plumbing (backend `hasPermission()`), and a real group-seeding precedent to
extend.

---

## Navigation

New top-level nav item: **Migrations**, alongside the existing Groups,
Tickets, Chargebacks, System Health entries in `Layout.tsx`.

**`MigrationsListPage.tsx`** (sibling of `GroupsListPage.tsx`) — table of
every checkpoint (any status), with a **"Start New Migration"** button that
opens the wizard.

---

## The wizard — 16 steps

Each step writes to the checkpoint's `draft` state incrementally (not one
giant submit at the end) so an admin can close the wizard and resume later
without losing work.

### Step 1 — Group information
Fields: group name, contribution amount, frequency, real-world start date.
Same shape as `SeedGroupModal.tsx`'s existing fields — deliberately, so an
admin already familiar with group-seeding recognizes the pattern instantly.

### Step 2 — Designated group leader
A **user picker**, not a text field. Initially empty/unresolvable if the
real-world leader hasn't registered on CHiUBA yet — the screen shows
"Not yet registered" and blocks progress on this field alone (the rest of
the wizard can still be filled in). Once resolvable, it's a search-by-phone
picker bound to a real `auth.users.id`. **The admin can never type a name
into this field and have it accepted as an identity.**

### Step 3 — Add members
One row per real-world member: display name (label only), phone number (the
key used for later invite-linking). No identity is created here — these are
placeholder rows.

### Step 4 — Historical payout positions
Per member: `assigned_payout_position` (1..N). Client-side uniqueness
validation, reinforced server-side by `UNIQUE(checkpoint_id,
assigned_payout_position)` — the UI cannot bypass this even if it tried.

### Step 5 — Who has already been paid
Per member: a toggle, `claimed_payout_received`. If true: `claimed_payout_cycle`,
`claimed_payout_amount` fields appear.

### Step 6 — Historical contribution claims
Per member: `claimed_contributions_made`/`claimed_contributions_missed` —
**explicitly labeled "informational only — never affects future ranking or
balances"** directly in the UI copy, not just in a tooltip.

### Step 7 — Expected remaining rotation (read-only preview)
A computed panel: *"8 cycles remain. These 8 members will be ranked by
CHiUBA's normal payout engine starting from cycle 3: [list of unpaid
members]."* This is the **first screen where the admin sees anything
CHiUBA-computed rather than admin-entered** — visually distinct (different
background tint) from every screen before it.

### Step 8 — Generate/link member invitations
One invite record per member row, tied to `checkpoint_id`. Distributed
however the admin/leader already communicates with the group (SMS deep
link, shared code) — the technical artifact is the same regardless of
delivery channel.

### Step 9 — Registration/KYC tracker
Live-refreshing table, one row per member: **Not Registered** / **Registered
— KYC Pending** / **KYC Verified**. Reads real `auth.users`/`kyc_profiles`
state directly — never a cached or admin-editable field.

### Step 10 — Member confirmation tracker
Per member: **Unconfirmed** / **Confirmed** / **Disputed** (red).

### Step 11 — Dispute resolution
Every open dispute, with the member's own dispute note. Admin actions:
"Correct and re-ask" (edits the claim, resets that member to unconfirmed) or
"Exclude member" (see `MIGRATION_STATE_MACHINE.md` §2 — terminal for that
person only).

### Step 12 — Final review
One consolidated, read-only summary of every member: historical position,
payout status, confirmation status, side by side. The deliberate last
chance to catch a mistake before the one-way action.

### Step 13 — Activation gate
The **Activate** button is **visibly present but disabled**, with an
explicit reason string next to it whenever blocked — e.g. *"3 of 10 members
unconfirmed"*, *"1 open dispute (Step 11)"*, *"Leader not yet KYC-verified"*.
Never simply hidden — the admin should always be able to see exactly what's
outstanding.

### Step 14 — One-way activation
Single confirm-typed-name-style action (matching the destructive-action
pattern already used elsewhere in this codebase for freeze/dissolve, per
`ReasonModal.tsx`). Calls `POST /admin/groups/migrate/checkpoint/:id/activate`.
No "undo" exists after this.

### Step 15 — Resulting group state
Reuses the existing `GroupDetailPage.tsx` exactly as it renders for any
other group — this is deliberate: a migrated group's admin-facing detail
page should look like every other group's page, with one addition:

### Step 16 — Migration history / audit view
A read-only panel appended to `GroupDetailPage.tsx` for migrated groups
only (`groups.migration_checkpoint_id IS NOT NULL`), showing the original
checkpoint's claims and the full `group_admin_actions` trail for this
migration. This is the *only* place migration-specific UI exists after
activation — everywhere else, a migrated group is indistinguishable from an
organic one.

---

## Preventing identity confusion (explicit UI requirement)

Four concepts, never rendered in the same field, column, or ambiguous label:

| Concept | Representation | Where it appears |
|---|---|---|
| **Leader identity** | User picker bound to a real `auth.users.id` | Step 2 only |
| **Member identity** | User picker (once registered) / phone-keyed placeholder (before) | Step 3, Step 9 |
| **Historical payout recipient** | `assigned_payout_position` + `claimed_payout_received`, always under a "Before CHiUBA (claimed)" header | Steps 4–6, Step 12 |
| **Future CHiUBA payout recipient** | `group_cycles.payout_recipient_user_id`, always under a "CHiUBA schedule (computed)" header, always read-only | Step 7, Step 15 |

The visual rule: **every screen showing claimed/historical data uses one
consistent background tint; every screen showing CHiUBA-computed data uses a
distinctly different one.** This is a hard design requirement, not a
stylistic suggestion — it's the primary defense against an admin
misreading a historical claim as a live schedule entry or vice versa.

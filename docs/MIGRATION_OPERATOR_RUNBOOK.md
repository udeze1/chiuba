# CHiUBA Migration — Operator Runbook

**Status: draft, pending approval.** Written for a CHiUBA operator using
the Ops Dashboard — not for an engineer. If you're implementing the
feature, read `MIGRATION_ARCHITECTURE.md` instead; this document assumes
the feature already exists and explains how to use it.

---

## Before you start

- You need an admin account with the **"Migrate Group"** permission. If you
  only have "Seed Group," ask whoever manages admin roles to grant it —
  migration is a separate, higher-privilege permission on purpose, because
  it imports real payout history, not just an empty new group.
- Have the real-world group's information ready: every member's name and
  phone number, who's already been paid, how much each person has
  contributed so far, and the group's contribution amount/frequency.
- **You cannot register or KYC-verify anyone on their behalf.** Every
  member — including the group's leader — has to do this themselves, in
  the CHiUBA app, exactly like any new user. Plan for this to take time;
  don't expect to finish a migration in one sitting.

---

## Step-by-step

### 1. Start the migration
Ops Dashboard → **Migrations** → **Start New Migration**.

### 2. Enter the group's basic information
Name, contribution amount, frequency, and when the group actually started.

### 3. Identify the leader
Search for them by phone number. **If they haven't registered on CHiUBA
yet, this field will show "Not yet registered" — that's expected.** You can
continue filling in the rest of the wizard and come back to this once they
sign up. The system will never let you type in a name here instead of
picking a real registered person — that's intentional.

### 4. Add every member
One row each — name and phone number. You're just making a list here; no
one is a real CHiUBA member yet.

### 5. Record who's in what position
For each member, enter their position in the group's rotation (1st, 2nd,
3rd person to be paid, and so on). Every position must be used exactly
once — the system won't let two people claim the same slot.

### 6. Mark who's already been paid
Toggle it on for anyone who already received their payout in the real
world, and fill in when and how much.

### 7. Record what people have contributed so far
This is for your records and the members' own review — it doesn't affect
anything CHiUBA calculates going forward.

### 8. Review the upcoming schedule
The dashboard shows you, in a clearly different color, what CHiUBA will
actually do from here: how many cycles are left and who's eligible for
them. This is computed, not something you enter.

### 9. Send invitations
The dashboard generates an invite for each member. Share it however you
already reach the group — text message, WhatsApp, however works.

### 10. Watch registration and KYC progress
This screen updates on its own as members sign up and verify their
identity. You don't need to do anything here except wait and follow up
with people who are stuck.

### 11. Watch confirmations come in
Each member gets to review **only their own** information and either
confirm it's right or flag a problem. You'll see this update live.

### 12. Handle any disputes
If someone flags a problem, you'll see it here with their note. Either fix
the entry and ask them to review it again, or — if that person shouldn't
be part of the migration after all — exclude them. Excluding someone
doesn't remove anyone else's information; it just means that person's slot
isn't carried into CHiUBA.

### 13. Final review
Before you activate, you get one summary screen with everything laid out —
every member, their position, their payment status, whether they've
confirmed. Check it carefully.

### 14. Activate
**This is a one-way action.** Once you activate, the group is live in
CHiUBA and this cannot be undone from the wizard. The button will be
grayed out with an explanation (e.g. "3 members haven't confirmed yet")
until everything required is actually ready — you can't activate by
accident with loose ends.

### 15. See the result
The group now looks and works exactly like any other CHiUBA group on its
detail page — because from this point on, it is one.

### 16. Migration history stays available
If you ever need to look back at what was originally claimed for this
group, there's a permanent read-only history panel on the group's page.

---

## What to expect after activation

- The group's balance starts at ₦0 — this is correct. CHiUBA never held
  the group's past money, so it doesn't pretend to.
- The first payout after migration will be a little less than what members
  are used to (about 3% less) — this is CHiUBA's Emergency Fund protection
  kicking in for the first time. Let members know this in advance so it
  isn't a surprise.
- Every member starts with a fresh CHiUBA trust history, regardless of how
  long they've been in the real-world group. This is by design — it grows
  the same way it does for every other CHiUBA user.
- From here forward, everything about this group — contributions, payouts,
  reminders, notifications — works exactly the same as any group that
  started on CHiUBA from day one.

## If something goes wrong

- **A member won't register or can't pass KYC**: the migration simply
  waits. It will not activate without every included member confirmed.
  There's no automatic timeout yet — a stale migration doesn't expire on
  its own (this is real, tracked engineering work, not shipped). It also
  doesn't cause any harm sitting there: nothing about it is final until
  Activate, and it doesn't block you from starting a fresh migration for
  the same group. If you want to abandon one, contact engineering rather
  than assuming it will clean itself up.
- **You made a mistake before activating**: fix it in the wizard — nothing
  is final until you press Activate.
- **You made a mistake and already activated**: contact engineering.
  Activation cannot be undone, but specific mistakes (like a wrong member)
  can be corrected the same way any other group problem is corrected —
  not by editing history, but by taking a new, separate action.

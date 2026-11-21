# 04. Existing founder-account findings

* **No dedicated founder login exists.** Both founder seats (`founder_1`, `founder_2`) are unassigned with no holder (Day 39). No record is tied to the founder (Day 41/42).
* The two active full-access records are not the founder's: `dev_edition_super_admin` is the shared Developer Edition login; `Superadmin` has no established owner. The other 3 active records have no role and are refused.
* **A safe, designed route exists in the code (Day 28-29 staff administration, migration `20261110120000_staff_administration.sql`):** people are added only by a single-use, expiring invitation (token stored as a hash), redeemed by the invitee while signed in as themselves (`POST /staff-activation/accept`). Role templates exist, including `founder_owner` (wildcard) and least-privilege ones; founder seats can be assigned only with `founder_owner`. The comment states: no public registration, no shared login, no placeholder account.
* **Why it cannot simply be used today:**
  1. **Creating the invitation needs an existing administrator with `manage_admins`** (`POST /admin/staff/invitations`). Only the shared dev login and the unowned `Superadmin` qualify; neither is yours, and I will not use them or their credentials.
  2. **The invitee must already have their own confirmed Supabase Auth account** that the route cannot create.
  3. **A customer account is refused** (`customer_identity`: any account with a wallet or customer profile). A founder who registered in the Expo app is therefore NOT eligible with that login. The staff login must be a **separate account with its own email**, never used in the customer app.
  4. After activation, admin tools need the second factor (aal2); TOTP enrolment follows as in Day 40.
* The shared Developer Edition login would work technically but is excluded: it would not be an identifiable personal account.

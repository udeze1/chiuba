# 02. Account creation and identity findings (repository evidence only; no hosted access on Day 41)

No email, phone, password or token appears here. The one address hard-coded in a script is a fixed synthetic developer-tools address; it is referred to below only as "the fixed dev-admin address".

## The two active full-access records
| Record | Role | What creates it | Evidence |
|---|---|---|---|
| `75b15ca1…` | `dev_edition_super_admin` | `backend/scripts/dev_edition_admin.ts` (a dev-tools script that refuses to run outside a registered developer database). It creates or resets ONE auth user with the fixed dev-admin address (line 16), a random password printed once, role `dev_edition_super_admin` with `{"*": true}` | script lines 16-17, 41-53; `docs/DEVELOPER_EDITION.md` lines 95-97, 115; `STAGING_PROJECT_PROPOSAL_2026-10-26.md` line 54 (role exists); Stage 3 follow-up: "1 holder" |
| `e7cdb6dd…` | `Superadmin` | NOT established. The role is the original seeded full-access role (`supabase/migrations/20260805_seed_admin_role_hierarchy.sql` line 1: "only one role (Superadmin, {*:true}) existed live"). Holders were 14 on 2026-11-03 (mostly test admins) and have since been deactivated down to 1 active | Stage 3 follow-up lines 525, 899; Day 30; Day 39 |

## Answers to the six questions
1. **What creates `dev_edition_super_admin`?** The script above, run by whoever ran it (the Developer Edition quick start). Not run by Claude on any recorded day.
2. **Explicitly a shared development/test login?** Yes in purpose: the docs call it the "Dev admin (dashboard login)" for the Developer Edition, "all permissions, developer database only". The password is random and printed to whoever runs the script; it is not documented as the founder's personal account. It is not labelled "shared" in so many words, so the safe reading is "a development login that anyone with the repo and the backend env can create or reset".
3. **Documented separate founder/original-owner account?** No. `DEVELOPER_EDITION.md` line 116 says a founder account does not exist until you register one. Founder seats `founder_1`/`founder_2` are both unassigned with no holder (Day 39). No document ties `e7cdb6dd…` or anyone to the founder.
4. **Does Expo authenticate through the same identity system as the ops dashboard?** Yes (file 03).
5. **Documented mapping between the founder's normal app login and either admin record?** No. The only link between an auth user and an admin record is `admin_users.user_id`; no document records which person that is for either row.
6. **Can the founder safely identify their account through the normal dashboard?** Partly (file 05): signing in with the email they normally use tells them whether that login is an admin at all, with no credential shared. It cannot by itself say which of the two it is.

## Conclusion on identity
**Not established.** Role names are not evidence of ownership. Two consistent, unverified possibilities: (a) neither record is the founder's personal login (`dev_edition_super_admin` is the dev tools login and `Superadmin` is a leftover/test or earlier-operator record); (b) `Superadmin` is the founder's own admin login. Nothing in the repository separates them. A hosted comparison was NOT run (Day 41 authorises dashboard looks only, and no founder identifier was supplied).

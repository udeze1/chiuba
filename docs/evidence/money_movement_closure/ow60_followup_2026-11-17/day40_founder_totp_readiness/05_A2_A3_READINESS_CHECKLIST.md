# 05. A2/A3 readiness checklist (nothing here is an approval)

Status today (end of Day 40): **every box below is OPEN.** Items marked (E) are evidence we will collect with a **separately approved read-only check** once the founder reports enrolment; items marked (F) are founder actions.

## Before A2 (hosted schema and grant changes). All must be true, in this order
| # | Requirement | How it is evidenced | Owner | Status |
|---|---|---|---|---|
| 1 | Hosted TOTP enrolment/verification confirmed **enabled** now | founder's dashboard look (instructions step B) and/or an approved read-only config check | (F)/(E) | OPEN |
| 2 | **Founder account identity confirmed**: the sign-in email the founder uses maps to one of the two active wildcard records (`75b15ca1…` role `dev_edition_super_admin`, or `e7cdb6dd…` role `Superadmin`) | one read-only equality check returning only record id + role name (the email goes in the query; nothing else is returned or stored); founder states which account in words | (F)+(E) | OPEN: **not established from existing evidence** (founder seats are unassigned; `dev_edition_super_admin` is the shared Developer-Edition role) |
| 3 | **Verified TOTP factor** exists for that account | read-only count: `verified_totp_factor = true` for that record (booleans only; no factor id) | (F) enrol, then (E) | OPEN (Day 39: 0 of 5) |
| 4 | **Fresh aal2 session** | the founder signs in with the code; admin pages load with `ADMIN_REQUIRE_MFA=true`; for A3 the probe's local token check prints `aal2=true` | (F) | OPEN |
| 5 | **Chiuba-dev identity rechecked** in the same sitting | `projects list` shows only `Chiuba-dev`, linked ref `pjvspgmciblnmmulkena` (as Day 39) | (E) | OPEN (passed Day 39; re-run on the day) |
| 6 | **Exact Day 36 migration rechecked**: sha256 `729420ba55b4a015de226c62c132bf69a655075ff59d1e9a6c7af9780c280b27`; down script `cc36c6a52d7ab19dc9b698bc94c2fd87bf06105625eb167744b56330c6c73527`; the file copied into `supabase/migrations/` byte for byte has the same hash | `sha256sum` before and after the copy | (E) | OPEN (hashes verified Days 37-39; recheck on the day) |
| 7 | **Companion REVOKE rechecked**: the exact statement `REVOKE EXECUTE ON FUNCTION public.staff_revoke_member(uuid, text) FROM authenticated;` in a file whose hash is recorded, identical to the rehearsed `rehearsal_revoke.sql` (Day 39) | `sha256sum` of the hosted file vs the rehearsed file (note: the rehearsal file contains a "REHEARSAL ONLY" comment; the hosted file must be a deliberately created, separately approved copy) | (E) | OPEN |
| 8 | Fresh read-only preflight on the day: duplicates still 0, pilot objects still absent, W snapshot equals Day 39's `before_snapshot_W0.json` (or any difference explained) | Day 37/38/39 SQL again | (E) | OPEN |
| 9 | **A2 approval given by the founder, separately**, naming the project, the migration hash, the REVOKE statement and the rollback plan | written approval text kept in the evidence folder | (F) | OPEN: not given |

## Before A3 (identity probe). Stays BLOCKED until
* A2 is **successfully applied and verified** (pilot present, grants as designed: `staff_whoami` executable by `authenticated` only, `staff_revoke_member` executable by nobody, `staff_actor` by nobody; legacy function md5s unchanged; W fingerprint equal to W-0 except the pilot objects);
* the **fresh aal2 session** exists (new sign-in with the code shortly before, ~1 hour of token life; tokens held only in the founder's terminal memory, supplied by hidden input);
* A3 and, if wanted, A4 (secret-key control) approvals are given separately;
* the Day 37 probe materials are used unchanged (`hosted_probe_PREPARED_NOT_RUN.mjs`, self-tested 12/12).
Note for the probe: with the REVOKE applied, nothing about `staff_revoke_member` is exercised or exposed; the probe still calls only `staff_whoami`.

## Stop rules (unchanged)
Any unexpected result: stop, report exact status/codes, change nothing, try no other credential or account, weaken no check. If TOTP is disabled or the account is not eligible: stop; configuration or account changes need their own approval.

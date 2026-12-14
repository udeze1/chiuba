# 03. Grant-restriction rehearsal (LOCAL disposable database only)

Database `opfund_verify_d39` on 127.0.0.1:5432, built from the repo baseline (identity re-checked before every step: `opfund_verify_d39|5432|postgres`). Chiuba-dev was not touched. The Supabase CLI was not used. Runner: `day39_grant_rehearsal_run.sh`; full output: `day39_grant_rehearsal_output.txt`. Memory free 938 MB at start (gate 600). The database was dropped and the cluster stopped afterwards (0 postgres processes left).

## What was rehearsed
`REVOKE EXECUTE ON FUNCTION public.staff_revoke_member(uuid, text) FROM authenticated;` (`rehearsal_revoke.sql`) applied **after** the exact migration, and its inverse (`rehearsal_regrant.sql`). Neither is applied to Chiuba-dev or production.

## Results
| Step | Result |
|---|---|
| Migration applied is the exact file | sha256 recorded **at apply time**: up `729420ba…0b27`, down `cc36c6a5…3527` (`migration_sha256_at_apply.txt`). This closes the Day 38 caveat. Function-body md5s recorded after apply: `staff_actor de94d9aa…`, `staff_whoami 6a548415…`, `staff_revoke_member 173a2b84…`: identical to Day 36's tested values |
| Schema delta of the migration | +6 catalog entries, 0 removed, 0 changed; public functions 159 → 162 (reproduces Day 36) |
| **Original state** regression (Day 36 84-check SQL suite) | **84 PASS, 0 FAIL** |
| Delta of the REVOKE | catalog 5,121 → 5,120: exactly **one** entry removed (`function_grant staff_revoke_member … authenticated`), 0 added, 0 changed; public functions: 1 changed (the ACL of `staff_revoke_member` only). ACL diff: `{postgres=X/postgres,authenticated=X/postgres}` → `{postgres=X/postgres}`; every other function's ACL identical |
| **Narrowed state** tests (new suite, 38 checks) | **38 PASS, 0 FAIL** |
| Privilege matrix (anon, authenticated, service_role, postgres, PUBLIC × 3 functions) | `staff_actor`: owner only. `staff_whoami`: owner + `authenticated`. `staff_revoke_member`: owner only. No PUBLIC entry on any |
| Positive | `staff_whoami` still works over the `authenticated` role for a wildcard owner and a manager (aal2), returns the derived user id and correct `is_wildcard`; still refuses aal1, a signed-in non-administrator, and missing claims (`42501` with reasons `aal2_required`, `not_active_administrator`) |
| Negative | `staff_revoke_member` is refused with **`permission denied for function staff_revoke_member` (42501) at the privilege layer** for a manager who would pass every in-function check, for a wildcard owner, and for a customer/no-claims caller; **nothing written** (target still active, audit counts unchanged). `service_role` and `anon` cannot call `staff_revoke_member` or `staff_whoami`; no API role can call `staff_actor`; the function body still refuses an identity-less caller (owner session): body guard intact |
| Service-role and all other grants | legacy `revoke_staff_access` still works for `service_role` (outcome `revoked` on an ordinary target); the five legacy staff functions: `service_role` yes, `anon`/`authenticated` no (unchanged) |
| Non-vacuous | the identical `staff_revoke_member` call that is denied in C1 **succeeds** after the in-transaction re-grant in E2, and the pilot boundary (wildcard target refused) still holds in E3 |
| **Rollback of the REVOKE** (`GRANT EXECUTE … TO authenticated`) | catalog fingerprint equals the after-migration fingerprint: **IDENTICAL**; all 162 public functions (bodies, owners, ACLs): **IDENTICAL**; the ACL listing: **IDENTICAL byte for byte**; the 84-check suite re-run after the restore: **84 PASS, 0 FAIL** |
| **DOWN script from the narrowed state** | catalog fingerprint, public functions and ACLs equal the fresh baseline: **IDENTICAL** (so the down script restores the original state whichever grant state it starts from) |

## Limits of this rehearsal (honest)
* Role/claims are simulated (`SET LOCAL ROLE` + `request.jwt.claims`) exactly as in Day 36; the HTTP/PostgREST layer was **not** re-run for the narrowed state (Day 36's 34 live tests covered the original state). The narrowing only removes one EXECUTE grant, and the denial is a plain PostgreSQL privilege check that PostgREST reports as a 4xx; **hosted PostgREST behaviour for this call is unverified**.
* The local database lacks hosted-only settings (e.g. `safeupdate` on the authenticator role, 8 s `statement_timeout`). The pilot contains a single UPDATE (in `staff_revoke_member`), and it carries a `WHERE`, so `safeupdate` would not affect it; in the narrowed state that function is not callable by API roles at all (source reading, **not executed**).
* If a future stage re-grants `staff_revoke_member`, that must be a deliberate, tested step.

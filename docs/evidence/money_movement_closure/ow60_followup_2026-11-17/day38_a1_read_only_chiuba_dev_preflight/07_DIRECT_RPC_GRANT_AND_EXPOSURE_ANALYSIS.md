# 07. Direct-RPC grant and exposure analysis (from the exact migration text and Day 36 local evidence; hosted not queried)

Principle applied: **a function is not inaccessible because the backend does not call it.** Any function in an exposed schema (`public`) that a role may EXECUTE can be called straight at `https://<project>/rest/v1/rpc/<name>` with that role's token, bypassing every Express route, limiter and middleware.

## 1. Owner and execute rights (what the migration sets)
| Function | Owner | PUBLIC | anon | authenticated | service_role | Called directly through PostgREST? |
|---|---|---|---|---|---|---|
| `staff_actor()` | whoever runs the migration (local test: `postgres`); **hosted owner UNVERIFIED** | no | no | **no** | no | **No.** No API role may execute it (it is reachable only from the two pilot functions, which run as the owner because they are SECURITY DEFINER) |
| `staff_whoami()` | same | no | no | **YES** | no | **Yes**, by any signed-in token |
| `staff_revoke_member(uuid, text)` | same | no | no | **YES** | no | **Yes**, by any signed-in token. **This is a write function.** |
How set: `REVOKE ALL … FROM PUBLIC, anon, authenticated, service_role` on all three, then `GRANT EXECUTE … TO authenticated` on the last two. The explicit REVOKE also removes the automatic EXECUTE that Supabase's default privileges normally give `anon`/`authenticated`/`service_role` on new `public` functions, so the end state does not depend on those defaults (which cannot be read offline). Local evidence: `pilot_function_execute.txt` (actor all false; whoami and revoke `authenticated=true`, others false), `pilot_function_attributes.txt` (owner `postgres`, SECURITY DEFINER, `search_path=pg_catalog, public, pg_temp`, ACL `{postgres=X/postgres,authenticated=X/postgres}`). Schema delta: exactly the two `authenticated` grants added.
**Hosted, UNVERIFIED until applied and checked:** the owner role (a role created by the CLI login may own new functions; this changes what the SECURITY DEFINER bodies can do) and the default-privilege entries. Both are covered by the addendum query `a1_addendum_owner_defacl_PREPARED_NOT_RUN.sql`.

## 2. Is `staff_revoke_member()` protected? (each guard, in execution order; all verified locally in Day 36 by 84 SQL checks and 34 live tests)
1. Verified identity: `request.jwt.claims` present and an object; claimed role **and** real database role both `authenticated`; canonical non-nil UUID `sub`.
2. **aal2** exactly; numeric future `exp`; not anonymous.
3. Exactly one active `admin_users` row for that user; a usable role read from **current** database state.
4. Permission: strict wildcard **or** `manage_admins` exactly JSON `true` in the actor's current role (an absent key, `false`, or the string `"true"` all refuse; the fail-open bug found on Day 36 is fixed and mutation-tested).
5. Reason ≥ 10 characters; target exists and is in the actor's org (row locked `FOR UPDATE`); not the actor (compared with the **derived** actor); not already revoked.
6. **Pilot target restrictions:** a target holding a **founder seat** (`founder_positions`) or a **wildcard role** is refused (`pilot_unsupported_target`); nothing is changed for them.
7. Only then: `UPDATE admin_users SET is_active=false`, and one row each into `audit_logs` and `admin_actions`, actor = the derived user id.

**Atomicity:** one PL/pgSQL function = one statement in PostgREST's single transaction. Any error (including a failing audit insert) aborts the whole call; Day 36 proves no partial write remains. Refused or no-op outcomes write nothing.

**Who can it affect?** Founder-seat holders: **no**. Wildcard-role holders (owners): **no**. Everyone else who is active and in the same org: **yes**: role-less rows, and non-wildcard staff **including other `manage_admins` holders** and holders of powerful non-wildcard roles (finance, system). There is no "may not revoke someone more powerful" rule. **This is not looser than today's backend route**, which also needs only `manage_admins` (`adminStaff.ts` line 20) and blocks only the last owner and self-revocation, but the pilot adds no hierarchy either.

## 3. Current Chiuba-dev population (HISTORICAL, Day 30; not an A1 result)
5 active admin records: 2 hold wildcard roles, 3 have `role_id` NULL. So **today** the only people who could pass the permission gate are the 2 wildcard holders, and the only possible targets are the 3 role-less active rows (the wildcard holders are excluded). Realistic worst case via a direct call on Chiuba-dev today: a founder-level, aal2 session deactivates one of three role-less development records. Recheck at A1 time before relying on this.

## 4. The mandatory A2 gate: `authenticated` can directly invoke a write function
**Yes.** Exact risk:
* **Who can pass the gate:** only an **aal2 active administrator with `manage_admins` or a strict wildcard**. Every other signed-in user (about all customers) is refused (`42501`) at the aal2 or administrator step; anonymous sessions are refused.
* **What passing allows:** deactivate ordinary staff, one row at a time, each audited by the database (actor = verified user id). No money, ledger, owner, founder seat or permission change.
* **What a direct call skips:** the backend's rate limiters and request logging, any future backend-side control (IP allow-list, extra approvals, notifications). The database does its own aal2 and permission checks and its own audit writes, so identity and audit are **not** weaker than the route.
* **Realistic threat:** theft of a live aal2 staff token (Day 35 T11, bounded by token lifetime and by `aal2`). The thief could revoke ordinary staff directly. They could do the same through the backend today with the same token, so the *new* exposure is the missing backend-side rate limit and logging, not a new capability.
* **Minor:** `p_reason` has a minimum but **no maximum length**; reasons land in append-only audit tables and cannot be deleted. Each success requires a distinct active target, so the amount is bounded by the number of staff, but a very long text would be permanent. LOW.
* **Concurrency (Stage 3.3, not in this pilot):** the actor row is not locked, so two `manage_admins` holders can revoke each other simultaneously, or an actor revoked a moment earlier can finish one call. Owners and founder-seat holders cannot be revoked by the pilot, so the system can never be left without an owner.
* **Reason codes:** a refused direct caller sees reason codes (e.g. `aal2_required`, `not_active_administrator`) in the error detail. They disclose only facts about the caller's own account; the backend never returns them.

**Recommendation on grants (not changed; no grant has been touched):**
* The hosted probe needs **only** `staff_whoami`. Nothing calls `staff_revoke_member` until Stage 3.2b. So the safest hosted end state is `staff_whoami` executable by `authenticated` and `staff_revoke_member` executable by **nobody**.
* The migration file as tested grants both. Changing it would create an untested, differently-hashed artifact (not allowed). The clean way is therefore: apply the **exact** file, and in the same sitting run one extra, separately approved statement `REVOKE EXECUTE ON FUNCTION public.staff_revoke_member(uuid, text) FROM authenticated;` (a strict narrowing, reversible by a `GRANT`), **after rehearsing that end state locally** (whoami still passes; revoke refuses with permission denied; regression suites unchanged). The exposure window between the two statements is seconds, with no staff activity.
* If the founder prefers to accept the exposure instead: it is small today (section 3) and bounded as above, but it is a **deliberate decision**, to be recorded.
* The route `routes/adminStaffIdentityPilot.ts` would answer 403/500 for revoke after the narrowing; it is mounted only under `/admin/staff-identity` in uncommitted code and is not deployed. That is acceptable until 3.2b re-grants it deliberately.

## 5. Other exposure questions
* **Can claims be forged from inside the database?** `staff_actor()` trusts `request.jwt.claims`. In the baseline, `anon`/`authenticated` can execute only `rls_auto_enable()` (an event-trigger function), and the only `set_config` calls set `chiuba.test_origin_marking`, so no baseline function lets a caller set claims. **Hosted state UNVERIFIED** (the addendum query lists every function executable by anon/authenticated). Direct database access (the pooler) is outside this threat model: anyone who can `SET request.jwt.claims` there already has database access.
* **Is `staff_whoami` safe?** STABLE, no writes, returns only the caller's own identity and enabled permission keys. A read of it inside PostgREST's GET read-only transaction cannot write even by mistake.
* **PostgREST exposure:** whether `public` is in the project's exposed schemas is assumed yes (other RPCs are called this way) but **UNVERIFIED** (addendum query).

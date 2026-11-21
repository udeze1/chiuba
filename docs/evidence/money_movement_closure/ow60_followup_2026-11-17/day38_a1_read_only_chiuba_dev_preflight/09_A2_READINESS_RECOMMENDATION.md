# 09. A2 readiness recommendation

## Conclusion: **A2 BLOCKED** (no demonstrated defect; blocked by missing hosted evidence)

The exact tested artifact is established, and no defect was found in the migration, the rollback or the pilot function by reading and by Day 36's local evidence. But A2 is a hosted **write**, and the evidence that must precede it **does not exist**, because the A1 read-only preflight could not be run.

## Blockers (exact)
1. **B-1 No approved read-only access method.** A1 authorises read-only inspection of Chiuba-dev but excludes the Supabase CLI, which is the only method this project has for hosted SQL. No database password or read-only role is available, and the service-role key is neither authorised for this nor able to read the catalogs. Nothing was connected. **To unblock:** the founder names an access method with a server-side read-only guarantee, for example (a) authorise the CLI `db query --linked` for **read-only SQL only** (every statement inside `BEGIN READ ONLY … ROLLBACK`, the project confirmed first, as on Days 7, 30 and 32), or (b) provide a read-only database role/connection.
2. **B-2 Uniqueness precondition unverified.** The duplicate-active-administrator check (and its exact ids, if any) has not been run on Chiuba-dev. Days 30-32 do not establish it (their table has no user ids). Until it returns 0 the migration would refuse by itself, harmlessly, but a decision to apply should not rest on that.
3. **B-3 No before-snapshot.** The W-0 fingerprint (admin_users, admin_roles, founder_positions, audit_logs, admin_actions, ledger_entries, account balances) has not been taken; without it "no unintended write" cannot be shown later.
4. **B-4 Hosted facts for the grant decision.** Function owner/default privileges/exposed schemas and TOTP readiness are unverified (queries prepared: Day 37 `hosted_readonly_checks_PREPARED_NOT_RUN.sql` plus Day 38 `a1_addendum_owner_defacl_PREPARED_NOT_RUN.sql`).
5. **B-5 Founder decision on the write-function grant** (below). Not a defect, but A2 cannot be approved without it.

## What is already established (supports A2 once B-1..B-4 clear)
* Exact artifact: up `729420ba…0b27`, down `cc36c6a5…3527`, both preserved, function bodies match the tested database (file 02). No edit after testing.
* Local proof (Day 36): 84/0 SQL, 41/41 regression, 34/34 live, 49 isolated, mutation control, rollback to the exact baseline fingerprint, precondition refusal.
* Additive: no existing object, grant, row, founder seat or wildcard rule changes (file 08).

## Recommendation to the founder for the grant decision (file 07 for detail)
`authenticated` **can** call `staff_revoke_member` directly through PostgREST. It is well guarded (aal2, current permissions, ordinary targets only, atomic audit) and, on Day 30's data, only two wildcard holders could pass it and only three role-less rows could be targeted. Still, the hosted probe needs only `staff_whoami`, and nothing needs `staff_revoke_member` until Stage 3.2b. **Recommended A2 shape:** apply the exact file, then in the same sitting `REVOKE EXECUTE ON FUNCTION public.staff_revoke_member(uuid, text) FROM authenticated;` (separately approved, hashed, and **rehearsed locally first**). If the founder accepts the exposure instead, record that decision.

## Proposed order once unblocked (nothing is approved by this document)
1. Founder names the read-only method (B-1). 2. Run Day 37 section M/W and the Day 38 addendum (A1 proper), record W-0. 3. If duplicates = 0, baseline objects present, pilot absent, owner as expected: founder decides the grant shape. 4. Local rehearsal of the narrowed end state (a separate, authorised local task). 5. Only then A2 (apply), then A3 (probe).

**The migration was not applied. No hosted access of any kind occurred.**

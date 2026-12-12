# KYC Stage 2 — A-1 installation and verification evidence (2026-11-30, Chiuba-dev `pjvspgmciblnmmulkena`)

## Approved action (executed exactly once)
File `20261118100000_kyc_atomic_decision.sql`, SHA-256 `b2533add8bc51f273cd68e4f1f73a70db98565ff245f4f873a639f33615cbc62`, executed with `supabase db query --linked -f` from the isolated workdir `C:\Users\DELL\chiuba-tools\kyc_a1_workdir` (the file hash was re-checked inside the workdir immediately before execution). No `db push`. The `.down.sql` was not executed. A-10 and A-7 were not installed.

## Pre-installation checks (all matched the reviewed state)
Linked project `pjvspgmciblnmmulkena`, name Chiuba-dev, eu-west-1, PostgreSQL 17.6; backup BKP-2026-11-30-02 encrypted SHA-256 `faed583c…636add` equal to the recorded value; backup versus live: 195 tables, 351,482 rows, 0 differences, history 255 on both; hosted history 255 rows, latest `20261201100000`, none of the three KYC versions present; function absent; `kyc_actions` had 7 columns, 1 index (primary key), 0 rows; no table in `public` granted anything to `anon` or `authenticated` (0 grants); 245 public functions. Migration text reviewed: one transaction (`BEGIN … COMMIT`), lock timeout 5 s, five additive columns, one partial unique index, one function, `REVOKE ALL … FROM PUBLIC, anon, authenticated`, `GRANT EXECUTE … TO service_role`, no data statement.

## Result of execution
Exit code 0; no error output.

## Post-installation verification (before the history row was written)
| Check | Result |
|---|---|
| Function | `public.apply_kyc_decision(p_user_id uuid, p_action text, p_tier integer, p_actor uuid, p_org_id uuid, p_notes text, p_idempotency_key text) RETURNS jsonb`, SECURITY DEFINER, `search_path = pg_catalog, public`, owner `postgres` |
| Execute rights | anon: no; authenticated: no; PUBLIC: no; service_role: yes. ACL `{postgres=X/postgres,service_role=X/postgres}` |
| Audit columns | `idempotency_key`, `tier_before`, `tier_after`, `status_before`, `status_after` added to `kyc_actions` (12 columns now) |
| Index | `kyc_actions_idempotency_key_uniq`, UNIQUE btree on `idempotency_key` WHERE not null, valid |
| Data | before/after snapshot identical for profiles 9,693, kyc_profiles 9,693, events 21,005, identity_claims 14, ledger_entries 19,069, transactions 16,238, accounts 11,513; `kyc_actions` still 0 rows; grants to anon/authenticated still 0; public functions 245 → 246 (the one new function) |
| Behaviour (inside one transaction that always rolls back; synthetic ZZ_TEST account at tier 0; nothing persisted) | verify applied (tier 1, `tier1_verified`, both tables equal); same key replayed with no second audit row; second key on a verified account `already_verified`, no new row; reject without notes, approve without actor, approve with tier 9, 7-character key and unknown action each refused with `22023` and no change; sanctions hold set status `sanctions_review` with tier unchanged; approve tier 2 set both tables to 2/approved; reject kept tier 2 with status `rejected`; a manufactured divergence reported as `diverged_needs_sync` and not hidden; `sync_profile` copied the record to the profile; 5 audit rows written inside the transaction, all rolled back (after the check `kyc_actions` = 0, kyc_profiles verified count 17, profiles verified count 239, unchanged) |
| Not proven here | the real application routes against the function (A-9); concurrent-session behaviour on the hosted database (proved on a disposable restore in OW-69: G1 and G2) |
| History | recorded afterwards with `supabase migration repair --status applied 20261118100000` from the same workdir; exactly one row (`20261118100000`, `kyc_atomic_decision`); history 255 → 256, 256 distinct versions |

## Status
A-1: CLOSED (installed, permissions, behaviour and history verified). FI-013 stays IMPLEMENTED — NOT VERIFIED until A-9. Rollback not executed; the rollback file is `20261118100000_kyc_atomic_decision.down.sql` (sha `a2d53dfa…2d99`) and needs its own approval.
Consequence to note: from now on the routes find the function. With the function present the development fallback is no longer reached in any environment; the route evidence for that is the isolated tests, to be confirmed in A-9.

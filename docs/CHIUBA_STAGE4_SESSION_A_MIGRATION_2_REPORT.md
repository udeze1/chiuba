# Stage 4, Session A, Migration 2 of 5: report (2026-11-29)

**Executed on Chiuba-dev only** under the founder's explicit approval naming the exact file, hash, project and purpose. Migrations 3, 4, 5, Session B and the 36-payout SQL were NOT run. No rollback, hosted probe, provider call, financial operation, commit, push or merge occurred.

## Cleanup first
`opfund_verify_m2_review` (approved by name): confirmed it existed, owner postgres, not a template, 0 connections, a clone of `opfund_verify_ow94b1` holding 77 events with Migration 2 installed (the review clone). DROPPED; verified absent. Remaining databases untouched: opfund_verify_ow90base, opfund_verify_ow90w1, opfund_verify_ow94b1, ow94_bkp_schema_check_1, postgres, template0, template1. Three backup folders unchanged. Local PostgreSQL stopped.

## What was executed
| Item | Value |
|---|---|
| File | `20261118110000_treasury_event_model.sql` (Treasury worktree, `supabase/proposed/`) |
| SHA-256 | `bf17f2ce9222e6b198bb286eed20374c75b933e235735c8093af5111008ef92e`, matched the approval, checked immediately before the run |
| Method | `supabase db query --linked -f <file>`, one file, no `db push`; own transaction, `lock_timeout` 5 s |
| Result | exit 0, no rows returned, 13 seconds (18:10:01 to 18:10:14 UTC) |
| Rollback file | not run |

## Pre-installation checks (immediately before)
Project ref `pjvspgmciblnmmulkena`; file hash verified; Treasury source HEAD c221379, unmodified; Migration 1 intact (all ten tables' privileges including column-level UPDATE identical to the verified after-state; both truncate triggers enabled; history row present); Migration 2's effects absent (8 original columns only; constraints only pkey and the account FK; indexes pkey and the OW-90 index; one trigger; none of the four functions); the full 22-item baseline equal to the verified post-Migration-1 capture (no differences); data compatible: 1,313 events, no non-positive amount, all five types in use inside the allowed list, one known duplicate `reversal_credit` pair, counter −578,579. **One incident, harmless:** my first pre-check pass hit the Management API rate limit (HTTP 429) and its output showed errors, which looked like differences; it was an artefact of failed queries, not hosted change. I waited for the limit to clear and repeated every check; all passed.

## Verification of the actual database effect (read-only)
1. **Eight new columns**, exact type, nullability and default as approved: `currency text NOT NULL DEFAULT 'NGN'`; `provider`, `provider_reference`, `evidence_reference`, `idempotency_key` text NULL; `effective_at` timestamptz NULL; `reverses_event_id`, `authorised_by` uuid NULL. Table now 16 columns.
2. **Four checks present and NOT VALID** (`convalidated = false`): `liquidity_events_amount_positive`, `_currency_ngn`, `_known_type`, `_evidenced_types`; plus the `reverses_event_id` foreign key.
3. **Unique indexes:** `liquidity_events_idempotency_key_uniq` (non-null keys); `_one_opening_per_account` (opening balances); `_one_reversal` (non-null reverses_event_id); `_once_per_provider_reference` (provider, provider_reference, event_type, only for rows created from 2026-11-29 18:10:13 UTC onward); the existing OW-90 `liquidity_events_once_per_reference` (cutoff 2026-11-27 19:57:24) was skipped by the file's own IF NOT EXISTS and is byte-for-byte unchanged.
4. **Four functions and permissions:** `liquidity_event_sign` (pure, EXECUTE service_role), `guard_liquidity_event_rows` (trigger function; EXECUTE for no API role, not even service_role), `treasury_float_derived` and `record_treasury_event` (SECURITY DEFINER, search_path pinned, EXECUTE service_role only; anon and authenticated false). All owned by `postgres`.
5. **Triggers:** `trg_liquidity_events_guard_ins` (BEFORE INSERT, per row) and `trg_liquidity_events_append_only` (BEFORE UPDATE OR DELETE, per row), both enabled; Migration 1's truncate trigger still enabled.
6. **Migration 1 privileges still intact:** all ten tables identical to the verified after-state.
7. **Existing 1,313 liquidity events unchanged:** count and content fingerprint identical before and after; float counter −578,579 unchanged.
8. **Installed treasury writer unchanged:** `apply_treasury_event` and `treasury_event_gaps` body hashes identical to the baseline; compatibility of that writer with the new model was proven on the disposable clone with the hosted definition loaded (review report).
- **Not done on Chiuba-dev, by rule:** no UPDATE, DELETE or INSERT attempt to prove append-only on the hosted table (behaviour proven on disposable). The read-only query role cannot call the new functions (permission denied for `treasury_float_derived`: correct, only service_role may), so the new derived-float function was not called on hosted; the identical old formula still gives −563,079 and the function equalled it on the clone.

## Migration history
Recorded only after the effect checks passed: `supabase migration repair --status applied 20261118110000 --linked`, from an isolated temporary workdir with a hash-verified copy (main tree's `supabase/migrations/` untouched). Result: row `20261118110000 | treasury_event_model`, 25 recorded statements; the recorded text is the UP migration (contains ADD COLUMN and CREATE TRIGGER, no DROP COLUMN). History 250 to 251 rows, latest still 20261129100000.

## Baseline comparison (against the verified post-Migration-1 state)
Identical: ledger 19,063; transactions 16,235; outcomes 1,821; accounts, contributions, members, outbox, payment references; all seven content fingerprints; balances by account type; ledger debit and credit totals; payout status (56 pending, 1,130 success); contribution and member status; float counter −578,579 and derived float −563,079; the pre-existing 413 success-without-ledger anomaly; paid contributions 2,362 linked and 1,287 unlinked; RLS (195 tables, 365 policies); Migration 1 privileges; function body hashes of the existing treasury functions. **Changed, all expected:** the `liquidity_events` columns, constraints, indexes and triggers, the presence of the four new functions, and migration history (251). **Unexpected differences: none.**

## Known risks preserved (not resolved, per instruction)
- `record_treasury_event` writes an event but does NOT move the treasury counter: it must not be used before the later projection migration. No source file calls it.
- The running writers never pass the reversal link, so the one-reversal protection and the link checks are not engaged for them; unlinked `reversal_credit` events are still accepted.
- The NOT VALID checks are never validated against historical rows; events are now permanently append-only; the accepted −15,500 float exception can only ever be corrected by a new event.

## Limitations and status
Database effect verified; application behaviour end to end not verified (no backend runtime; OW-91). Development installation on Chiuba-dev only: not integrated, not deployed, not production. **Status: PARTIAL — DATABASE EFFECT VERIFIED, END-TO-END APPLICATION BEHAVIOUR NOT VERIFIED.**

## Next
Stopped. Migration 3 (`20261129110000_treasury_event_gaps_coverage.sql`, SHA-256 `601d4c3e18aae238f746cc3ff6ad1638f34d7543b5911ca8ab07f01cb8fd0f7e`) awaits its own explicit approval; nothing is approved yet.

# Stage 4, Session A: Migrations 3, 4 and 5 execution report and Session A consolidation (2026-11-29)

Executed on Chiuba-dev (`pjvspgmciblnmmulkena`) under the founder's explicit approval naming each exact file, hash, project and purpose. Order 3, 4, 5; one file at a time through `supabase db query --linked -f`; no `db push`; no rollback file run; the history row for each was recorded only after that migration's verification passed (isolated workdir, main tree's `supabase/migrations/` untouched); neither disposable review database dropped; no commit, push, merge, deployment, provider call or financial operation. Migrations 1 and 2 untouched. Evidence: `docs/evidence/money_movement_closure/stage4_session_a/` (`m3_*`, `m4_*`, `m5_*` structure captures and `capture_*` baselines).

## Per-migration results
### Migration 3: `20261129110000_treasury_event_gaps_coverage.sql`
- **Verified SHA-256:** `601d4c3e18aae238f746cc3ff6ad1638f34d7543b5911ca8ab07f01cb8fd0f7e` (recomputed immediately before the run and again for the history copy).
- **Pre-checks:** project ref correct; effect absent; invariants equal to the verified post-Migration-2 capture (22 of 22 match).
- **Execution:** exit 0, 27 s (19:53:56 to 19:54:23 UTC), one empty result set, no error.
- **Database effect verified:** `public.treasury_event_gaps_extended(p_since timestamptz)` exists; returns the table (transaction_id, transaction_type, expected_event_type, amount, created_at); owner postgres; SECURITY DEFINER; STABLE; search_path `pg_catalog, public`; EXECUTE `service_role` true, `anon` false, `authenticated` false. One read-only call (a SELECT through the CLI login role) returned the **6 known reversals that have no treasury event** (3,000 each, dated 2026-10-01 to 2026-10-03 and later): informational, nothing written, repaired or modified.
- **History:** `20261129110000 | treasury_event_gaps_coverage`, 6 recorded statements, up text (CREATE, no DROP); 251 to 252 rows.
- **Invariants:** only history and the function list changed; every count, fingerprint, balance, ledger total, payout status, contribution and member status, treasury counter and derived float, RLS and function body hash identical. **Status: PARTIAL.**

### Migration 4: `20261130100000_contribution_paid_requires_transaction.sql`
- **Verified SHA-256:** `67d5edb46d5b914090a751663b8c9acfbce1ac264ca2ca18c24298cda609e321`.
- **Pre-checks:** Migration 3 present; effect absent; **0 existing linked paid contributions violate the new rule**; invariants equal to the post-Migration-3 capture.
- **Execution:** exit 0, 9 s (19:55:50 to 19:55:59 UTC), no error.
- **Database effect verified:** function `group_cycle_contributions_paid_requires_transaction()` (returns trigger; owner postgres; search_path pinned; not SECURITY DEFINER, as in the file); trigger `trg_contribution_paid_requires_transaction`: BEFORE INSERT OR UPDATE, FOR EACH ROW, enabled; the three existing AFTER capture triggers (`trg_goe_*`) unchanged.
- **Existing records unchanged:** 8,303 contributions with a content fingerprint covering status, transaction link, paid_at and updated_at identical before and after; paid-linked 2,362 and paid-unlinked 1,287 (legacy) identical; 0 violations still.
- **History:** `20261130100000 | contribution_paid_requires_transaction`, 6 statements. The recorded text is the up file (its own `DROP TRIGGER IF EXISTS` precedes the `CREATE TRIGGER`; confirmed statement by statement); 252 to 253 rows.
- **Invariants:** only history, the function list and the trigger list changed. **Status: PARTIAL.** Preserved: only a hosted behaviour probe was not made (proven on the full-data disposable restore); FI-038 (cycle-opening upsert) is not fixed by this migration.

### Migration 5: `20261201100000_remove_member_atomic.sql`
- **Verified SHA-256:** `0ef50a1525fe8ec586207b4662f35c1596120e49228c57e0fbcd854b62617fd1`.
- **Pre-checks:** Migrations 3 and 4 present; effect absent; invariants equal to the post-Migration-4 capture; groups (1,390) and members (2,922) fingerprints recorded.
- **Execution:** exit 0, 16 s (19:57:31 to 19:57:47 UTC), no error.
- **Database effect verified:** `public.remove_member_atomic(p_group_id uuid, p_member_id uuid, p_removal_reason text) RETURNS text`; owner postgres; SECURITY DEFINER; search_path pinned; EXECUTE `service_role` true, `anon` false, `authenticated` false.
- **Installation changed no member data:** group counters fingerprint and the member status/removal fingerprint identical before and after installation, and again after one verification call. That call, with random UUIDs, returned `not_found` (no such group, so nothing was locked or written).
- **History:** `20261201100000 | remove_member_atomic`, 6 statements, up text; 253 to 254 rows.
- **Invariants:** only history and the function list changed. **Status: PARTIAL** (the function is installed but nothing calls it until a backend is deployed; the schema-cache refresh for API use was not exercised through the REST API).

## Whole-session comparison (against the ORIGINAL pre-installation baseline, 2026-11-29)
Only the expected differences remain across all five migrations: migration history (249 to 254 rows), `service_role` privileges on ten treasury and settlement tables, `liquidity_events` columns, constraints, indexes and triggers, and the three new functions plus the contribution trigger. **Identical:** ledger 19,063; transactions 16,235; outcomes 1,821; accounts, contributions, members, events, outbox, payment references; all seven content fingerprints; balances by type; ledger debit and credit totals; payout status (56 pending, 1,130 success); contribution and member status; float counter −578,579 and derived float −563,079; RLS (195 tables, 365 policies); existing function bodies. **Unexpected differences: none.**
Pre-existing anomalies preserved (not fixed): 413 success-without-ledger transactions; 1,287 unlinked legacy paid contributions; the accepted −15,500 float exception; 56 pending payouts (NGN 208,720); 377 of 1,390 groups with a member count that differs from their active members; 6 reversals without treasury events (now visible through the detector).

## Final statuses
| Migration | Status |
|---|---|
| 20261117130000 treasury privilege boundary | PARTIAL: database effect verified; runtime verification outstanding |
| 20261118110000 treasury event model | PARTIAL: same |
| 20261129110000 event gap coverage | PARTIAL: same |
| 20261130100000 paid contribution requires transaction | PARTIAL: same |
| 20261201100000 atomic member removal | PARTIAL: same |
**Session A: all five approved migrations are installed and database-verified on Chiuba-dev. Nothing failed.** This is a development installation only: not integrated, not deployed, not production.

## What this does and does not establish (six launch-readiness pillars)
| Pillar | Contribution of Session A | Still required for the evidence standard |
|---|---|---|
| 1 Accurate balances | treasury evidence now protected from edit and delete; event model and detector in place | projection migration `20261118110500` (Session B) after the backend release containing c221379; runtime proof; the −15,500 exception stays accepted |
| 2 Reliable payment verification | none | VFD answers and a real provider flow (BLOCKED); the optional `payment_references` index decision |
| 3 Correct contribution records | database guard against paid-without-transaction | FI-038, FI-039 open; FI-040 receipt fix not integrated or device-tested |
| 4 Clear payout management | none | the 36-payout SQL (own approval), the 18 and 2, FI-043 and FI-044 |
| 5 Proper default handling | removal function installed (FI-048) | FI-045 to FI-047, FI-049 to FI-051 need policy decisions and implementation; the app must be deployed to call the function |
| 6 Support and disputes | none | FI-052 to FI-056 |
**No pillar yet meets its evidence requirement; the financial-integrity and money-movement workstream is NOT closed, and launch readiness is NOT claimed.**

## Outstanding verification that Session A cannot provide
- **Backend runtime (OW-91):** no backend is deployed anywhere, so no application path has exercised any of these five changes. Needed: integration branch (Treasury, Pillar 3, 4, 5, 6 plus the main-tree identity work), a runtime, a deployed backend containing c221379, then Session B.
- **Android device verification (not started):** contribution receipt and status (FI-040) on a real device; transfers and statements; removal and payout notices; support ticket linking and dispute views. App bundling is the prerequisite.
- **Separate approvals still pending:** Session B migration `20261118110500`; the 36-payout reconciliation SQL; dropping the two disposable review databases `opfund_verify_m345_review` and `opfund_verify_m345_full` (both exist, local PostgreSQL stopped); any integration, push or deployment.

## Next, in order
(1) your decision on dropping the two disposable databases; (2) approve the integration branch and choose the runtime so a backend can be deployed; (3) Session B after deployment; (4) the 36-payout SQL on its own approval; (5) device testing; then Stage 5 closure review. KYC starts only after this workstream is genuinely complete.

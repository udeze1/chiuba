# Session B approval packet — treasury balance projection (NOT executed; 2026-11-29)

## 1. Exact files
| Item | Value |
|---|---|
| Migration file | `20261118110500_treasury_balance_projection.sql` (worktree `C:\Users\DELL\chiuba-treasury`, `supabase/proposed/`) |
| Full SHA-256 | `85e64cdec0d59ef7323139f21569a9f3fc51b192b9d2a0d6e68d5a0c1a9cbbca` |
| Rollback file | `20261118110500_treasury_balance_projection.down.sql` |
| Rollback full SHA-256 | `8598c15b8bd305f40995db644337edaef9b673cd6209bdfc3a038fd0a6a041e3` |
| Target | Chiuba-dev only (ref pjvspgmciblnmmulkena, eu-west-1, PostgreSQL 17.6). Never production. |
| Method | one-file `supabase db query --linked -f` in its own transaction (lock_timeout 5s), then `supabase migration repair --status applied 20261118110500` from an isolated work directory (the established Session A method). No `db push`. |

## 2. What it does (source review, whole file read)
1. Guard: aborts unless `liquidity_event_sign(text)` exists (it does, installed by 20261118110000).
2. Creates `apply_liquidity_event_to_balance()`: SECURITY DEFINER, `search_path = pg_catalog, public`; if the event type's sign is not 0 it adds `sign x amount` to `treasury_accounts.balance` of the event's account; all privileges revoked from PUBLIC, anon, authenticated and service_role (only the trigger runs it).
3. Creates AFTER INSERT trigger `trg_liquidity_events_apply` on `liquidity_events` (per row), so the balance moves in the same transaction as the event.
4. `REVOKE UPDATE ON treasury_accounts FROM service_role`: the backend credential then has no UPDATE on treasury accounts at all (SELECT and INSERT stay).
5. It does not rewrite the stored balance and does not touch ledger, transactions, accounts, users or any other table. Purpose: the treasury counter becomes a projection of the immutable event log, so an event without a balance move, or a balance move without an event, becomes impossible.
Signs (existing function): +1 deposit_received, reversal_credit, reserve_funded, settlement_received, provider_charge_reversal, opening_balance, manual_adjustment_credit; -1 withdrawal_processed, utility_payment_processed, reserve_released, settlement_sent, provider_charge, manual_adjustment_debit; 0 everything else, notably `payout_disbursed` (1,125 existing events), which stays outside the float exactly as today.
Finding recorded: `apply_treasury_event` computes its own delta from a shorter list than `liquidity_event_sign`. Before Session B the difference could only matter for event types the writers do not emit (provider_charge, opening_balance, manual adjustments); after Session B the sign function decides. Existing event types in use: payout_disbursed 1,125 (sign 0), withdrawal_processed 109, utility_payment_processed 45, deposit_received 27, reversal_credit 7. No current writer emits a type where the two rules differ.

## 3. Dependencies and permissions
- Needs: 20261118110000 (installed). Installed `apply_treasury_event` already checks for `trg_liquidity_events_apply` and then leaves the counter to the trigger (no double count). Installed `record_treasury_event` only inserts the event, so after Session B it also moves the balance correctly.
- Permissions needed to run: the CLI database login role (as for Session A). Application effect: service_role loses UPDATE on `treasury_accounts` (the Session A narrowing left column UPDATE(balance) for the old compare-and-set writer).
- Breaks any older writer that still updates the counter itself: its UPDATE would fail with "permission denied" (visible, no silent double count).

## 4. Writers: confirmation required and what I can prove
Evidence (2026-11-29, read-only; full table in the Stage 4 report): no Edge Functions, no auth hooks, no database-webhook triggers, no pg_cron jobs, no local scheduled tasks, no node/tunnel process, no `.env` with the service key except the main tree's `backend/.env`; last backend start before my controlled run 2026-11-24; last scheduler run 2026-11-24; last financial write 2026-11-28 07:12 UTC.
Code that could still write the counter: the main tree and the OW-90/OW-94 worktrees contain the OLDER `treasury.ts` with `applyTreasuryDelta` (direct counter UPDATE). The integration branch `treasury.ts` (c221379) calls `apply_treasury_event` and falls back to `applyTreasuryDelta` ONLY when that function does not exist; on Chiuba-dev it exists, so the fallback never runs.
**Condition I propose you approve with Session B: the integration backend, started only through `C:\Users\DELL\chiuba-tools\run_integration_backend.js` (localhost, scheduler off, mock providers), is the ONLY process allowed to write treasury data; the main-tree backend and the OW worktree backends are not started against Chiuba-dev.** I cannot technically stop a person from starting the main-tree backend; the database does: its counter UPDATE would be refused. Nothing is deployed anywhere, so there is no hosted application instance to confirm.

## 5. Backup and restore evidence
BKP-2026-11-29-01 (encrypted SHA-256 `b36dd66eee4ac394c5f56dfe760b9d4c4afdd1b0ab16880ce3e9546a5e455896`; Storage export `4196dbd39aa56184774045686f0e591c01980e71d42ad2204d514316f3c13664`), taken after Session A, decrypt-verified, restored to a new disposable database, compared with live: 18/18 match. Staged in `C:\Users\DELL\chiuba-backups-staging\2026-11-29_pre-SESSION-B\`. It must be moved into the backup root (an approval-bound housekeeping step) or simply retained in staging; nothing in Session B depends on that move. Restore procedure for Session B is the same restore script, ready.

## 6. Rehearsal already performed (disposable restored copy of BKP-2026-11-29-01 only; no hosted access)
| Test | Result |
|---|---|
| Apply migration | success; trigger present; service_role: no table UPDATE, no column UPDATE(balance), no EXECUTE on the function |
| Deposit 1,000 through `apply_treasury_event` | counter -578,579 to -577,579 (once); derived moved the same +1,000 |
| Withdrawal 400; payout_disbursed 700 | counter -577,979 (withdrawal moved it; payout_disbursed did not); derived moved identically |
| Replay of the same reference | `applied=false`, counter unchanged |
| `record_treasury_event` reserve_funded 250 | reserve account 250; float untouched |
| Older writer: service_role `UPDATE treasury_accounts` | `permission denied for table treasury_accounts` |
| service_role calling the trigger function | `permission denied` |
| service_role SELECT and `apply_treasury_event` | work; deposit 100 moved the counter once |
| Atomicity: event insert that fails (invalid account) | error, counter unchanged |
| Append-only still enforced | DELETE refused (CG031) |
| Rollback file | trigger gone, UPDATE(balance) restored, balance unchanged |
| Counter minus derived throughout | stays -15,500 (the existing historical exception, never altered by the migration) |
The rehearsal changed only the disposable database (kept, plus local Postgres stopped). Raw outputs are summarised here; they are re-runnable.

## 7. Expected effects on Chiuba-dev
Before: float counter -578,579; derived -563,079; difference -15,500; trigger absent; service_role has column UPDATE(balance). After: counter and derived unchanged by the migration itself (no event is written); trigger present; service_role has no UPDATE on `treasury_accounts`; migration history 255 rows, latest 20261201100000 stays the highest version only if `20261118110500` sorts earlier, so history will show the new version in its sorted position; every later event moves the counter exactly once through the trigger.

## 8. Checks (before/after, all read-only)
Before and after: history rows and versions; float/reserve/settlement counters; derived float and the -15,500 difference; liquidity events 1,313 (unchanged by the migration); ledger 19,063; transactions 16,235; accounts balances by type; function-definition hashes (apply_treasury_event, record_treasury_event, liquidity_event_sign unchanged); privilege matrix on the 10 treasury tables (only change: service_role UPDATE on treasury_accounts removed); trigger list (only change: trg_liquidity_events_apply added); no other privilege or object drift; `supabase_read_only_user` capture comparison with the expected-difference list.
Post-install live test through the integration backend on 127.0.0.1, in a separate approved step, using the synthetic accounts: mock deposit moves the counter exactly once and the derived value equally (difference remains -15,500); a withdrawal likewise.

## 9. Test plan for projection correctness and the 15,500 discrepancy
1. Disposable rehearsal (done, section 6). 2. Hosted install (after your approval) with before/after capture. 3. First post-install event only via the integration backend with a synthetic account (mock deposit); verify counter delta = event amount, derived delta = same, difference unchanged. 4. Reversal event path and replay path (same key twice). 5. The existing 15,500 is deliberately NOT corrected: correcting it needs a recorded compensating event with evidence and your approval (not part of Session B; it stays visible to monitor F08). 6. Run the reconciliation drift monitor and `treasury_event_gaps_extended` and compare with the baseline: the same 15,500 and the same recorded gaps.

## 10. Rollback and risk
Rollback file above restores the Session A privilege state; the counter is never rewritten by either direction, so a rollback after events were recorded keeps those events' effects (they are in the balance). Risks: (1) a person starting an older writer produces permission errors, not silent corruption; (2) a backend started with the older fallback and a missing function is impossible on this database; (3) the sign-rule difference noted in section 2 for event types nobody emits.

## 11. Approval statement (founder to give, copy exactly)
"I approve Session B: execute supabase/proposed/20261118110500_treasury_balance_projection.sql (SHA-256 85e64cdec0d59ef7323139f21569a9f3fc51b192b9d2a0d6e68d5a0c1a9cbbca; rollback 8598c15b8bd305f40995db644337edaef9b673cd6209bdfc3a038fd0a6a041e3) on Chiuba-dev (pjvspgmciblnmmulkena) only, to make treasury_accounts.balance a database-maintained projection of liquidity_events, using the BKP-2026-11-29-01 backup as the recovery point. From the moment of installation only the integration backend started through run_integration_backend.js may write treasury data; the main-tree and OW worktree backends are not to be run against Chiuba-dev. Then record the history row and report the before/after checks. No production, no rollback unless I ask, no correction of the 15,500."

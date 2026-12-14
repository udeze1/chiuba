# Test-origin marker applied to Chiuba-dev — preflight, rehearsal, application, verification (D-MF-25, D-MF-26, D-MF-27)

Date: 2026-11-13. Migration id **20261113110000** (`supabase/migrations/20261113110000_test_origin_marker.sql`; rollback `supabase/proposed/20261113110000_test_origin_marker.down.sql`). Applied to **Chiuba-dev only** (project ref `pjvspgmciblnmmulkena`, the only project in the organisation, reported by the CLI as `Chiuba-dev`). Production was not accessed. Nothing else was applied: the operating-account migration (`20261113120000`) was **not** applied to Chiuba-dev, and no other object changed.

## Preflight (D-MF-25 conditions), all met before applying
| Condition | Result |
|---|---|
| Exact target identity | CLI link and `supabase projects list`: ref `pjvspgmciblnmmulkena`, name Chiuba-dev, the only project; server PostgreSQL 17.6, time zone UTC |
| Complete migration inspected | All 145 lines read: policy table (default deny), two `is_test_origin` columns (`NOT NULL DEFAULT false`), three guard functions and triggers, `mark_account_test_origin`, `test_origin_summary`, a rewrite of exactly the metric functions that contain the name-prefix filter. **No statement updates, deletes or inserts any customer, ledger, transaction or audit row.** |
| Dependencies and ordering | Latest applied version on dev was `20261112120000`; this one is later. The audit columns the new function writes (`action, user_id, entity_type, entity_id, actor_type, outcome, source, reason, before_state, after_state`) all exist on dev. `service_role` exists. It does not depend on any unapplied migration. |
| Production guard remains closed | The policy row is created with `allow_test_origin = false`; see verification below |
| Existing balances / transactions / ledger / audit cannot be altered | Column adds with a constant default are metadata-only; the new triggers fire only on insert of a transaction/profile and on a change to the marker; the ledger immutability triggers are not touched |
| Rollback / recovery | The rollback file restores the metric functions to the pure name-prefix filter and drops the objects (rehearsed on the local copy; the markers themselves would be discarded, none exist) |
| Read-only baseline captured | `chiuba_dev_marker_apply_2026-11-13/baseline_before.json` (query: `baseline_query_read_only.sql`); read a second time minutes later, identical (`baseline_before_second_read.json`) |
| No back-marking | The migration contains no statement that sets the marker on any existing row (D-MF-26 stands: **rejected**) |

## Rehearsal (rolled back, never committed)
The migration body without its `COMMIT`, followed by a block that always raises, was run on Chiuba-dev (`rehearsal_rolled_back_result.txt`). Before running it, the CLI behaviour was proved harmless: one session per file, an error aborts it, nothing commits without `COMMIT`. Result inside the rehearsal: 11 metric functions rewritten; accounts, ledger, transactions and audit hashes identical to the baseline; operating balance −₦86,076 and 255 pending unchanged; ten of twelve metric outputs identical; the two integrity reports differ only in time-derived fields (`generated_at`, `overdue_pending.oldest_minutes`, `suspense.oldest_credit_hours`, which rolled from 2,859 to 2,860 hours during the rehearsal), proven by a field-by-field diff. A read afterwards showed the rehearsal left no trace (no marker objects, same migration count).

## Application
`supabase db query --linked -f supabase/migrations/20261113110000_test_origin_marker.sql` (exit 0, no error), then `supabase migration repair --status applied 20261113110000`. `supabase migration list --linked` shows local and remote both at `20261113110000`.

## Verification after (`baseline_after.json` against `baseline_before.json`)
| Check | Before | After |
|---|---|---|
| Accounts (11,500) count / balance sum / balance hash | 190,237,408 / `642e10ce…` | identical |
| Ledger entries / amount / hash-chain hash | 19,044 / 225,436,625 / `f5783294…` | identical |
| Transactions / amount / status hash | 16,217 / 227,964,446 / `8d65778a…` | identical |
| Transactions by status | failed 84, pending 255, success 15,807, reversed 71 | identical |
| Audit records / id hash | 5,282 / `f096b2c3…` | identical (the migration wrote no audit row) |
| Profiles (9,682; 9,555 ZZ_TEST) | `df221358…` | identical |
| Operating account | −₦86,076 | −₦86,076 |
| 255 pending transactions (₦12,145,931) | 255 | 255 (untouched) |
| Reconciliation tables (4,394 mismatch rows, 0 discrepancies) | | identical |
| Ten `ops_*` metric outputs (fixed arguments) | md5 | identical |
| `money_integrity_report` (both modes) | | identical apart from the time fields above |
| Metric functions rewritten | 0 of 11 | 11 of 11 (plus the new `test_origin_summary`) |
| Marker objects | none | policy table, 2 columns, 6 functions, 2 new triggers |
| Marked accounts / transactions | n/a | **0 / 0** |
| Migration history | 214, latest `20261112120000` | 215, latest `20261113110000` |
| Function privileges (`mark_account_test_origin`, `test_origin_allowed`, `test_origin_summary`) | n/a | `anon` no, `authenticated` no, `service_role` yes |
| Policy table | n/a | `service_role` and `anon` cannot read it |

### D-MF-27 — production setting stays closed
On Chiuba-dev after application: `allow_test_origin = false`; `mark_account_test_origin` on a real account was **refused** ("test-origin accounts are not allowed in this environment"), marked accounts remained 0 (check run inside a transaction that always aborts). The database refuses a transaction from a marked account while the policy is closed (`test-origin` live test, 11/11, on the local copy). The production boot guard (`lib/testOriginPolicy.ts`, `index.ts`) refuses a production process whose policy is open, unreadable, or whose marker is missing; isolated `test-origin-policy` 7/7 (re-run in the regression record). **Nothing opened the production setting; no code path enables it** (only a database administrator with direct privileges can; `service_role` and `anon` cannot even read the table).

### D-MF-26 — historical back-marking
Rejected and not done. `test_origin_summary()` on Chiuba-dev reports `legacy_name_prefix_accounts_not_marked = 9,555` and `transactions_without_initiator = 5,284` of 16,217. Those transactions cannot inherit a marker (no initiator); this limitation stands, is documented, and no initiator was inferred or rewritten.

## A slip recorded for honesty (local only)
While proving the rollback of the *operating-account* migration, its rollback file was run once against the disposable database `evid_test`, whose older schema made the forward migration fail (nothing applied) and whose `process_platform_expense` the rollback then replaced with the newer original. The previous definition was identified by md5 against the tracked migration `20260912b` (exact match `6c77dcd6…`) and restored; privileges were unaffected by `CREATE OR REPLACE`. No production or Chiuba-dev object was involved.

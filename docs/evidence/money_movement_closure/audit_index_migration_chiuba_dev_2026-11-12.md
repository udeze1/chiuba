# Audit-detector index migration on Chiuba-dev — 2026-11-12

Migration: `supabase/migrations/20261112120000_audit_outcome_lookup_indexes.sql` (founder-authorised for Chiuba-dev only). Evidence level: **Chiuba-dev applied and verified**.

## Preflight (all read-only)
- Project ref `pjvspgmciblnmmulkena` (the registered developer project; database `postgres`); time zone UTC.
- File inspected in full: two `CREATE INDEX IF NOT EXISTS` statements on `public.audit_logs`, in one transaction, no table/row/function change. Additive only.
- `audit_logs`: 5,282 rows, 4,112 kB. A non-concurrent build holds a SHARE lock for well under a second at that size. No active query touched `audit_logs`.
- Existing indexes on `audit_logs`: 9 (none duplicating the two new definitions). No invalid or half-built indexes.
- Recovery: `DROP INDEX` rollback in `supabase/proposed/20261112120000_audit_outcome_lookup_indexes.down.sql`. Chiuba-dev backups/PITR are UNKNOWN; none is claimed.
- Rehearsed first inside a `DO` block ending in `RAISE EXCEPTION` (rolled back; 9+2=11 indexes would exist).

## Applied
`supabase db query --linked -f <file>` (the CLI's temporary login role), then `supabase migration repair --status applied 20261112120000` for that one version only. Nothing else applied.

## Verified
- Both indexes exist, `indisvalid` and `indisready` true; definitions match the file exactly.
- `supabase_migrations.schema_migrations` contains `20261112120000`.
- Before and after: `audit_logs` row count and an md5 over all ids identical (5,282; `78980aac…`), transactions 16,217, ledger entries 19,044, sum of account balances 190,237,408 unchanged. Append-only triggers `trg_audit_logs_append_only` and `trg_audit_logs_no_truncate` still enabled.
- `detect_audit_discrepancies(15 min, 2 h)` returns `{closed_late:0, in_flight_not_recorded:0, new_attempts_without_outcome:[], new_unknown_outcomes:[]}`; one statement took about 5.9 s of wall time including the CLI's login (not a database measurement).

## What this does NOT show
The detector's window is the last 30 days. Chiuba-dev's last payment attempt was 2026-10-09 and it holds 171 attempts in total, so the detector examined **0 attempts** there. The performance benefit (more than 5 minutes down to 1.3 s on ~18,800 attempts) is demonstrated only on the local disposable database; dev cannot demonstrate it and is not a comparable load. "Completeness" on dev is therefore trivial (nothing to examine).

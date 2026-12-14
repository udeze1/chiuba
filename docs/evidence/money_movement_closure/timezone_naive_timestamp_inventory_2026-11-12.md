# Timezone-naive timestamp inventory and risk register — 2026-11-12 (updated same day)

Evidence levels: local disposable database (read-only inspection) AND Chiuba-dev (`pjvspgmciblnmmulkena`, read-only catalog queries). Production was NOT inspected and nothing here says anything about it. Nothing was altered. No migration is proposed in this round.

## CORRECTION to the earlier version of this file
The first version said "43 columns across 33 tables". That figure was wrong: it counted the `SET` line that psql prints before its result. The verified figure is **42 `timestamp without time zone` columns in 32 base tables**, identical on the local database and on Chiuba-dev (raw dev result: `chiuba_dev_verification_2026-11-12_round2.json` and the tz query output reproduced below). The earlier "24 tables" number was the `created_at` subset. Every other statement of 43/33 in the repository has been corrected.

## Chiuba-dev database time zone (verified read-only)
`TimeZone = UTC` and `log_timezone = UTC`, source "configuration file". No per-database or per-role override of `TimeZone` exists (`pg_db_role_setting` and `pg_roles.rolconfig` hold only `statement_timeout`, `search_path`, `lock_timeout`, `default_transaction_read_only`, `idle_in_transaction_session_timeout`, `log_statement`, `session_preload_libraries`, `jwt_exp`). Therefore on Chiuba-dev the two writers of a naive column (the column default `now()` and PostgREST writes of the UTC clock) agree today. **Production's time zone is unverified and must not be assumed**; verifying it needs a read-only `show timezone` by the founder or an approved read-only session (not done).

## What is and is not affected
Money, ledger and evidence tables are timezone-aware on BOTH databases (verified on dev): `transactions`, `ledger_entries`, `accounts`, `audit_logs`, `transaction_attempts`, `payment_references` (`created_at`, `updated_at`) and `group_cycles` (`created_at`, `updated_at`, `due_date`) are all `timestamp with time zone`. Ordering of the ledger, balances, the hash chain, audit and the new recovery back-off do not depend on the server zone.

The 42 naive columns (32 tables), by group:
| Group | Tables.columns |
|---|---|
| Identity, KYC and checks | `profiles` (created_at, updated_at), `users` (created_at, last_login_at), `kyc_profiles` (approved_at, created_at, rejected_at, submitted_at, updated_at), `identity_documents` (reviewed_at, uploaded_at), `identity_verification` (updated_at), `identity_audit_logs`, `bvn_checks`, `nin_checks`, `sanctions_checks` (checked_at), `verification_attempts`, `authentication` (last_password_change), `aml_cases` (created_at, updated_at), `fraud_flags`, `risk_profiles` (last_calculated_at), `risk_signals` |
| Devices and sessions | `devices` (created_at, last_seen), `sessions` (login_time, expiry_time) |
| Analytics and intelligence (observers) | `analytics_entity_map`, `analytics_events`, `community_*`, `financial_*`, `liquidity_*`, `trust_*`, `user_*` (intelligence and metrics), `event_metric_lineage`, `ledger_invariants`, `roles` |

## The convention hazard
The column default stores the database zone's clock; application writes via PostgREST store the UTC clock. They agree only when the server zone is UTC. The local rehearsal database runs Africa/Lagos (UTC+1), which produced the 211-versus-206 test mismatch.

## Which calculations depend on the zone (Chiuba-dev catalog, read-only)
A crude scan (a stored function whose source mentions one of these column names AND date arithmetic such as `now()`, `interval`, `date_trunc`, `::date`) found 17 functions: `accept_staff_invitation`, `activate_user_device`, `begin_lost_number_completion`, `claim_identity`, `complete_phone_change`, `delete_user_account`, `enforce_new_device_outflow_cap`, `finish_lost_number_completion`, `money_integrity_report`, `open_account_recovery_case`, `open_lost_number_request`, `ops_cohort_matrix`, `ops_daily_series`, `ops_retention`, `ops_user_activity`, `process_capital_intelligence_ingestion`, `resolve_identity_conflict`. This scan over-matches (a column name such as `created_at` appears in many tables); only the two money-adjacent ones were inspected individually:
- `enforce_new_device_outflow_cap` (caps outflow in the first 24 h of a new device): uses `devices.activated_at > now() - interval '24 hours'` and compares transaction `created_at`; `activated_at` is NOT in the naive list and `transactions.created_at` is timezone-aware, so this money control is **explicitly zone-safe**.
- `money_integrity_report`: its only references to these tables are `profiles.full_name` (test-fixture exclusion); it uses no naive timestamp. **Unaffected.**
The remaining 15 (identity recovery, lost-number, staff invitation, ops reporting, capital-intelligence ingestion) were NOT individually inspected; they are listed for the follow-up plan below.

## Prioritised risk register
| ID | Risk | Evidence | Financial impact | Priority | Recommendation |
|---|---|---|---|---|---|
| TZ-1 | The authoritative new-users metric and other ops series read naive `profiles`/`users` columns; the result depends on the server zone | the 211/206 case; `ops_daily_series`, `ops_cohort_matrix`, `ops_retention`, `ops_user_activity` | None to money; reporting accuracy only | Medium | Keep `TEST_DB_UTC_OFFSET_HOURS`; create all new rehearsal databases with `timezone='UTC'` |
| TZ-2 | Identity-recovery and lost-number windows (cool-downs, expiry) combine naive columns with `now()`; a non-UTC host would shift a cooling-off window by the offset | `open_account_recovery_case`, `open_lost_number_request`, `finish_lost_number_completion`, `complete_phone_change`, `claim_identity` (names only; bodies not read) | Indirect: these gate account takeover, which is a money-theft vector | **Highest of the set** (security-adjacent) | Inspect these five bodies first in the follow-up plan; they decide whether a one-hour shift weakens a security window |
| TZ-3 | `sessions.expiry_time` / `devices.last_seen` are naive; session expiry is also enforced by the auth provider's own timestamps | not verified | Low (defence in depth) | Medium | Confirm which clock is authoritative for session expiry |
| TZ-4 | Production's database time zone is unknown | not inspected (no production access) | Unknown | **Verify before launch** | Founder/hosting to confirm `show timezone` = UTC; if it is not UTC, TZ-1 to TZ-3 become live |
| TZ-5 | Observer tables (`*_metrics`, `*_intelligence`, analytics) are naive | listed above | None (observers, never systems of record) | Low | Include in a later bulk conversion |
| TZ-6 | 42 naive columns remain a standing hazard for future queries | the catalog | None today | Low | Separate, founder-approved migration to `timestamptz`, under the tracked-migration protocol (existing values need a stated assumption about the zone they were written in; on a UTC host the conversion is value-preserving) |

## Recommended separate plan (NOT started, not authorised here)
1. Production: read-only confirmation of `TimeZone` (TZ-4). Until done, "no zone risk" must not be claimed for production.
2. Inspect the five identity-recovery/lost-number functions (TZ-2) and decide whether any window must be made zone-explicit.
3. Add a boot-time assertion that the connected database reports UTC (warn in development, fail closed in production if it is not UTC) so the hazard can never be silent.
4. Convert columns group by group (identity first), each with a tracked migration, a rollback, local apply, Chiuba-dev apply and a catalog check. Not a 42-column single migration.

Nothing here touches the ledger, money functions or audit, and no financial balance was changed.

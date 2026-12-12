# Chiuba RLS policy reconciliation (read-only, 2026-11-29)

Target Chiuba-dev, PostgreSQL 17.6. Only SELECT queries on the catalog. No policy, grant or schema was changed. KYC tables appear only as rows in the table below to show their existing access control; the KYC workstream was not started.

## 1. Method
- **Hosted:** `pg_class` (RLS enabled / forced) and `pg_policies` for all 195 public tables; role attributes; table and function grants for `anon`, `authenticated`; default privileges.
- **Source (expected):** every `CREATE POLICY` / `DROP POLICY` replayed in order from `supabase/baseline/chiuba_schema_baseline_2026-11-20.sql` (363 policies; a dump of the live schema at that date) plus every migration after 20261120, plus the OW-90 policy in 20261119100000 (made before the baseline cut). Replaying ONLY the tracked migrations gives 157 policies because the original schema pre-dates migration tracking (the known "untracked baseline"), so the baseline is the correct expected source for older tables.
- **Application access:** the mobile app contains no direct Supabase table, RPC or realtime call (0 files use `supabase.from(`); the backend uses one service-role client (`BYPASSRLS`). So RLS is a defence-in-depth layer for the day an API role is granted access, not the layer the app depends on today.
- **Limits:** policy USING/WITH CHECK text was classified by shape, not executed under each role; policies created through dynamic SQL (`EXECUTE format`) cannot be parsed from source; the 56 tables with RLS and no policy were not proven to need none beyond their documented backend-only use.

## 2. Headline results
| Measure | Result |
|---|---|
| Public tables | 195 |
| RLS enabled | **195 of 195** (0 disabled) |
| RLS forced (`FORCE ROW LEVEL SECURITY`) | 0 of 195 (owner and BYPASSRLS roles skip RLS; the backend role is `service_role`, which has BYPASSRLS, so nothing changes in practice) |
| Hosted policies | 365 on 139 tables (129 for `service_role`, 236 for role `public`); 0 restrictive; 0 policies on a table with RLS off |
| RLS on, no policy | 56 tables (deny-all to every role without BYPASSRLS) |
| Expected (baseline + later source) vs hosted | source not on hosted: **0**; hosted not in source: **0** (after adding the OW-90 policy); the apparent "1" was the OW-90 policy created before the baseline cut |
| Table grants to `anon` / `authenticated` / PUBLIC in schema public | **0** (revoked by installed 20261106100000, verified) |
| Default privileges for objects created by `postgres` in public | postgres and service_role only |
| Default privileges for objects created by `supabase_admin` in public | still grant anon and authenticated full table rights (see finding S-2) |
| Public functions executable by anon or authenticated | 9 (see finding S-3) |
| Literal `true` policies | 129, all for `service_role` (redundant: service_role bypasses RLS) |
| Role `public` policies by shape | 59 block-all (`false`), 48 owner-scoped (`auth.uid()`), 21 organisation-claim, 107 JWT service-role checks (`auth.role()` or the legacy `request.jwt.claim.role`), 1 mixed |

## 3. Security-critical discrepancies (separate list)
| Ref | Finding | Evidence | Severity | Blocks installation? | Recommendation |
|---|---|---|---|---|---|
| S-1 | No table has RLS DISABLED, no financial table lacks protection, no policy grants anon or authenticated anything with a `true` condition | tables 195/195 enabled; all literal-true policies are `{service_role}`; API-role table grants 0 | none (this is a clean result) | No | None |
| S-2 | `supabase_admin` default privileges in schema public still grant anon and authenticated all rights on tables, sequences and functions. The installed 20261106100000 migration tried to change them and swallows a failure ("default privileges of supabase_admin not changed here"), running as a non-superuser | `pg_default_acl`: supabase_admin public tables arwdDxtm to anon and authenticated; postgres-owned defaults are clean | Low to medium: only objects CREATED BY supabase_admin in public (dashboard or Supabase internals) would be exposed; migrations run as postgres and are clean | No (none of the six candidates is created by supabase_admin) | Founder/engineer: confirm nothing creates public tables as supabase_admin; optionally ask Supabase support or use the dashboard role to revoke; document as accepted until then |
| S-3 | 9 public functions executable by API roles: `rls_auto_enable` (event-trigger function, SECURITY DEFINER, anon and authenticated; it returns `event_trigger` so it cannot be called as an ordinary function) and 8 `staff_*` functions (authenticated only, SECURITY DEFINER, pinned search_path; each resolves the caller with `staff_actor()` and raises 42501 when the caller is not an authorised administrator) | function catalog; sources read | Low: by design (JWT-bound administrator identity); `rls_auto_enable` is Supabase's own auto-RLS helper | No | Keep; re-test the 42501 path when the administrator work is integrated |
| S-4 | Two `operational_outcomes` policies use the legacy per-claim setting `request.jwt.claim.role`, which current PostgREST no longer sets; they may never match | policy text | Low: service_role bypasses RLS anyway; owners never read this table through the API (no grants) | No | Note only; fix when RLS is next reviewed |
| S-5 | 21 organisation-claim policies trust a top-level JWT claim `org_id` | policy text | Low while no API role holds grants; would become sensitive if grants are ever added, because the claim must then come only from a trusted token hook | No | Re-review before any API-role grant is ever added |

## 4. Resolved source-versus-hosted differences
| Difference | Resolution |
|---|---|
| Replaying tracked migrations only: 6 source policies not hosted | 4 are `notification_preferences` policies replaced in the notification redesign (hosted holds `preferences_user_read_own/update_own/write_own/no_delete`; the baseline matches hosted), 2 belong to the dropped `savings_goals` table. Obsolete, not a gap |
| Hosted `treasury_event_outbox.backend_service_role` and `treasury_outbox_resets.backend_service_role` absent from the 2026-11-20 baseline | created by installed 20261119100000 and 20261129100000 (OW-90) after or around the baseline cut; present in source |
| 214 hosted policies absent from tracked migrations | the pre-tracking baseline (untracked baseline risk, documented); present in the 2026-11-20 baseline dump, so not unexpected |

## 5. Financial and focus tables (hosted policies)
| Table | RLS / forced | Hosted policies (name [cmd] shape) | In source? | Note |
|---|---|---|---|---|
| accounts | on / not forced | Block deletes [DELETE] blocks all; Block inserts [INSERT] blocks all; Block updates [UPDATE] blocks all; Users view own accounts [SELECT] owner (auth.uid); backend_service_role [ALL] service_role | yes |  |
| ledger_entries | on / not forced | backend_service_role [ALL] service_role; ledger_insert_service_only [INSERT] service_role (JWT role); ledger_no_delete [DELETE] blocks all; ledger_no_update [UPDATE] blocks all; ledger_select_service_only [SELECT] service_role (JWT role) | yes |  |
| transactions | on / not forced | backend_service_role [ALL] service_role; transactions_service_only [ALL] service_role (JWT role) | yes |  |
| transaction_attempts | on / not forced | attempts_service_only [ALL] service_role (JWT role); backend_service_role [ALL] service_role | yes |  |
| transaction_reversals | on / not forced | backend_service_role [ALL] service_role | yes |  |
| payment_references | on / not forced | backend_service_role [ALL] service_role; payment_refs_service_only [ALL] service_role (JWT role) | yes |  |
| group_cycle_contributions | on / not forced | none (deny-all; backend-only) | yes |  |
| group_cycles | on / not forced | none (deny-all; backend-only) | yes |  |
| group_members | on / not forced | backend_service_role [ALL] service_role; members_insert_service_only [INSERT] service_role (JWT role); members_no_delete [DELETE] blocks all; members_select_same_group [SELECT] service_role (JWT role); members_update_service_only [UPDATE] service_role (JWT role) | yes |  |
| groups | on / not forced | backend_service_role [ALL] service_role; groups_insert_service_only [INSERT] service_role (JWT role); groups_no_delete [DELETE] blocks all; groups_select_member_or_service [SELECT] service_role (JWT role); groups_update_service_only [UPDATE] service_role (JWT role) | yes |  |
| group_emergency_fund_debts | on / not forced | backend_service_role [ALL] service_role; ef_debts_self_read [SELECT] owner (auth.uid) | yes |  |
| group_payout_holds | on / not forced | none (deny-all; backend-only) | yes |  |
| treasury_accounts | on / not forced | backend_service_role [ALL] service_role; treasury_accounts_service_only [ALL] service_role (JWT role) | yes |  |
| liquidity_events | on / not forced | backend_service_role [ALL] service_role; liquidity_events_service_only [ALL] service_role (JWT role) | yes |  |
| treasury_event_outbox | on / not forced | backend_service_role [ALL] service_role | yes |  |
| settlement_reserves | on / not forced | backend_service_role [ALL] service_role; settlement_reserves_service_only [ALL] service_role (JWT role) | yes |  |
| support_tickets | on / not forced | backend_service_role [ALL] service_role; tickets_user_read_own [SELECT] owner (auth.uid) | yes |  |
| ticket_messages | on / not forced | backend_service_role [ALL] service_role; ticket_messages_user_read_own [SELECT] owner (auth.uid) | yes |  |
| ticket_escalations | on / not forced | backend_service_role [ALL] service_role | yes |  |
| chargeback_cases | on / not forced | backend_service_role [ALL] service_role; chargeback_user_read_own [SELECT] owner (auth.uid) | yes |  |
| disputes | on / not forced | backend_service_role [ALL] service_role; dispute_org_access [ALL] org claim | yes |  |
| dispute_actions | on / not forced | backend_service_role [ALL] service_role | yes |  |
| provider_webhook_event_outcomes | on / not forced | none (deny-all; backend-only) | yes |  |
| kyc_profiles | on / not forced | backend_service_role [ALL] service_role; kyc_profiles_self_read [SELECT] owner (auth.uid) | yes | access control shown for understanding only |
| identity_verification | on / not forced | backend_service_role [ALL] service_role; kyc_self_read [SELECT] owner (auth.uid) | yes | access control shown for understanding only |
| profiles | on / not forced | backend_service_role [ALL] service_role; profiles_self_access [ALL] owner (auth.uid); profiles_service_role_access [ALL] service_role (JWT role) | yes | access control shown for understanding only |
| fee_rules | on / not forced | backend_service_role [ALL] service_role (JWT role) | yes |  |
| provider_webhook_events | on / not forced | none (deny-all; backend-only) | yes |  |

## 6. Every public table
| Table | RLS enabled / forced | Expected policies (source) | Hosted policies | Difference | Risk | Recommendation |
|---|---|---|---|---|---|---|
| account_pins | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| account_recovery_cases | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| account_restriction_overrides | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| account_transaction_pins | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| accounts | on / no | 5 | 5 (DELETE/INSERT/UPDATE/SELECT/ALL) | none | Low (no API-role grants; second layer) | None |
| admin_actions | on / no | 2 | 2 (ALL) | none | Low (no API-role grants; second layer) | None |
| admin_roles | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| admin_users | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| ai_consumer_checkpoints | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| ai_findings | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| ai_investigation_runs | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| aml_cases | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| analytics_entity_map | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| analytics_events | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| audit_discrepancies | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| audit_logs | on / no | 2 | 2 (ALL) | none | Low (no API-role grants; second layer) | None |
| auth_session_proofs | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| authentication | on / no | 3 | 3 (SELECT/UPDATE/ALL) | none | Low (no API-role grants; second layer) | None |
| behavioral_metrics | on / no | 5 | 5 (ALL/INSERT/DELETE/SELECT/UPDATE) | none | Low (no API-role grants; second layer) | None |
| behavioral_metrics_history | on / no | 5 | 5 (ALL/INSERT/DELETE/UPDATE/SELECT) | none | Low (no API-role grants; second layer) | None |
| behavioral_signals | on / no | 5 | 5 (ALL/INSERT/DELETE/UPDATE/SELECT) | none | Low (no API-role grants; second layer) | None |
| behavioral_signals_history | on / no | 5 | 5 (ALL/INSERT/DELETE/UPDATE/SELECT) | none | Low (no API-role grants; second layer) | None |
| bvn_checks | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| capacity_metrics | on / no | 5 | 5 (ALL/INSERT/DELETE/SELECT/UPDATE) | none | Low (no API-role grants; second layer) | None |
| capacity_metrics_history | on / no | 5 | 5 (ALL/INSERT/DELETE/UPDATE/SELECT) | none | Low (no API-role grants; second layer) | None |
| capital_deployments | on / no | 5 | 5 (ALL/INSERT/DELETE/SELECT/UPDATE) | none | Low (no API-role grants; second layer) | None |
| capital_intelligence_cursor | on / no | 5 | 5 (ALL/INSERT/DELETE/SELECT/UPDATE) | none | Low (no API-role grants; second layer) | None |
| capital_lots | on / no | 5 | 5 (ALL/INSERT/DELETE/SELECT/UPDATE) | none | Low (no API-role grants; second layer) | None |
| capital_retention_metrics | on / no | 5 | 5 (ALL/INSERT/DELETE/SELECT/UPDATE) | none | Low (no API-role grants; second layer) | None |
| chargeback_cases | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| community_intelligence | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| community_metrics | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| company_financials | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| compliance_tracking | on / no | 2 | 2 (ALL) | none | Low (no API-role grants; second layer) | None |
| consent_records | on / no | 2 | 2 (ALL) | none | Low (no API-role grants; second layer) | None |
| context_bands | on / no | 5 | 5 (ALL/INSERT/DELETE/SELECT/UPDATE) | none | Low (no API-role grants; second layer) | None |
| cross_account_signals | on / no | 5 | 5 (ALL/INSERT/DELETE/SELECT/UPDATE) | none | Low (no API-role grants; second layer) | None |
| data_retention_policies | on / no | 2 | 2 (ALL) | none | Low (no API-role grants; second layer) | None |
| decision_snapshot_candidates | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| decision_snapshot_failures | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| decision_snapshot_links | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| decision_snapshots | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| declared_intents | on / no | 5 | 5 (ALL/INSERT/DELETE/SELECT/UPDATE) | none | Low (no API-role grants; second layer) | None |
| device_request_nonces | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| device_tokens | on / no | 4 | 4 (INSERT/DELETE/UPDATE/SELECT) | none | Low (no API-role grants; second layer) | None |
| devices | on / no | 3 | 3 (ALL/INSERT/SELECT) | none | Low (no API-role grants; second layer) | None |
| dispute_actions | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| disputes | on / no | 2 | 2 (ALL) | none | Low (no API-role grants; second layer) | None |
| erasure_operations | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| event_metric_lineage | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| events | on / no | 5 | 5 (ALL/INSERT/DELETE/UPDATE/SELECT) | none | Low (no API-role grants; second layer) | None |
| evidence_capture_failures | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| evidence_divergence_findings | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| experiment_assignments | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| experiment_results | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| experiments | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| external_statements | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| failure_attribution_corrections | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| failure_attributions | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| fee_rules | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| financial_identities | on / no | 5 | 5 (ALL/INSERT/DELETE/UPDATE/SELECT) | none | Low (no API-role grants; second layer) | None |
| financial_identity_evidence | on / no | 5 | 5 (ALL/INSERT/DELETE/UPDATE/SELECT) | none | Low (no API-role grants; second layer) | None |
| financial_identity_history | on / no | 5 | 5 (ALL/INSERT/DELETE/UPDATE/SELECT) | none | Low (no API-role grants; second layer) | None |
| financial_identity_snapshots | on / no | 5 | 5 (ALL/INSERT/DELETE/UPDATE/SELECT) | none | Low (no API-role grants; second layer) | None |
| financial_identity_traits | on / no | 5 | 5 (ALL/INSERT/DELETE/UPDATE/SELECT) | none | Low (no API-role grants; second layer) | None |
| financial_intelligence | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| financial_metrics | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| founder_positions | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| fraud_flags | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| frozen_debit_permitted_uses | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| frozen_debit_requests | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| group_admin_actions | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| group_admin_state | on / no | 2 | 2 (ALL) | none | Low (no API-role grants; second layer) | None |
| group_behavior_metrics | on / no | 4 | 4 (INSERT/DELETE/UPDATE/SELECT) | none | Low (no API-role grants; second layer) | None |
| group_behavior_metrics_history | on / no | 5 | 5 (ALL/INSERT/DELETE/UPDATE/SELECT) | none | Low (no API-role grants; second layer) | None |
| group_cycle_contributions | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| group_cycles | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| group_early_access_requests | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| group_emergency_fund_debt_repayments | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| group_emergency_fund_debts | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| group_health_snapshots | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| group_invitation_links | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| group_member_status_history | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| group_members | on / no | 5 | 5 (ALL/INSERT/DELETE/SELECT/UPDATE) | none | Low (no API-role grants; second layer) | None |
| group_migration_checkpoints | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| group_migration_members | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| group_milestones | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| group_obligation_events | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| group_obligation_exemptions | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| group_payout_holds | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| group_rotation_members | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| group_rotations | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| group_schedule_events | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| groups | on / no | 5 | 5 (ALL/INSERT/DELETE/SELECT/UPDATE) | none | Low (no API-role grants; second layer) | None |
| identity_audit_logs | on / no | 2 | 2 (SELECT/ALL) | none | Low (no API-role grants; second layer) | None |
| identity_claims | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| identity_conflict_cases | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| identity_documents | on / no | 3 | 3 (ALL/INSERT/SELECT) | none | Low (no API-role grants; second layer) | None |
| identity_verification | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| inferred_obligation_fulfillments | on / no | 5 | 5 (ALL/INSERT/DELETE/SELECT/UPDATE) | none | Low (no API-role grants; second layer) | None |
| inferred_recurring_obligations | on / no | 5 | 5 (ALL/INSERT/DELETE/SELECT/UPDATE) | none | Low (no API-role grants; second layer) | None |
| intelligence_activation_evaluations | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| intelligence_activation_log | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| intent_classifications | on / no | 5 | 5 (ALL/INSERT/DELETE/UPDATE/SELECT) | none | Low (no API-role grants; second layer) | None |
| kyc_actions | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| kyc_profiles | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| ledger_entries | on / no | 5 | 5 (ALL/INSERT/DELETE/UPDATE/SELECT) | none | Low (no API-role grants; second layer) | None |
| ledger_invariants | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| legal_holds | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| liquidity_events | on / no | 2 | 2 (ALL) | none | Low (no API-role grants; second layer) | None |
| liquidity_health_snapshots | on / no | 2 | 2 (ALL) | none | Low (no API-role grants; second layer) | None |
| liquidity_intelligence | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| liquidity_metrics | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| marketing_spend | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| nin_checks | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| notification_dead_letter | on / no | 4 | 4 (INSERT/DELETE/SELECT/UPDATE) | none | Low (no API-role grants; second layer) | None |
| notification_deliveries | on / no | 4 | 4 (INSERT/DELETE/UPDATE/SELECT) | none | Low (no API-role grants; second layer) | None |
| notification_preferences | on / no | 4 | 4 (DELETE/SELECT/UPDATE/INSERT) | none | Low (no API-role grants; second layer) | None |
| notification_push_receipts | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| notification_suppressions | on / no | 4 | 4 (INSERT/DELETE/UPDATE/SELECT) | none | Low (no API-role grants; second layer) | None |
| notifications | on / no | 4 | 4 (INSERT/DELETE/UPDATE/SELECT) | none | Low (no API-role grants; second layer) | None |
| operational_outcomes | on / no | 5 | 5 (ALL/INSERT/DELETE/SELECT/UPDATE) | none | Low (no API-role grants; second layer) | None |
| ops_function_acl_snapshot | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| payment_references | on / no | 2 | 2 (ALL) | none | Low (no API-role grants; second layer) | None |
| phone_canonicalization_log | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| phone_change_requests | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| predictions | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| product_funnel_metrics | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| product_funnels | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| product_metrics | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| profiles | on / no | 3 | 3 (ALL) | none | Low (no API-role grants; second layer) | None |
| provider_cost_rates | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| provider_interactions | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| provider_statement_batches | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| provider_statement_lines | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| provider_webhook_event_outcomes | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| provider_webhook_events | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| rate_limit_counters | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| reconciliation_items | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| reconciliation_mismatches | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| reconciliation_runs | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| recovery_notifications | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| referral_reward_policies | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| referrals | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| risk_flags | on / no | 2 | 2 (ALL) | none | Low (no API-role grants; second layer) | None |
| risk_policies | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| risk_profiles | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| risk_signals | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| roles | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| rule_appeals | on / no | 5 | 5 (INSERT/DELETE/SELECT/UPDATE/ALL) | none | Low (no API-role grants; second layer) | None |
| rule_definitions | on / no | 5 | 5 (ALL/INSERT/DELETE/SELECT/UPDATE) | none | Low (no API-role grants; second layer) | None |
| rule_definitions_history | on / no | 4 | 4 (ALL/INSERT/DELETE/UPDATE) | none | Low (no API-role grants; second layer) | None |
| rule_execution_log | on / no | 5 | 5 (ALL/INSERT/DELETE/SELECT/UPDATE) | none | Low (no API-role grants; second layer) | None |
| sanctions_checks | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| scheduled_payments | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| scheduler_runs | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| sessions | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| settlement_batches | on / no | 2 | 2 (ALL) | none | Low (no API-role grants; second layer) | None |
| settlement_forecasts | on / no | 2 | 2 (ALL) | none | Low (no API-role grants; second layer) | None |
| settlement_reserves | on / no | 2 | 2 (ALL) | none | Low (no API-role grants; second layer) | None |
| settlement_states | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| staff_invitations | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| state_events | on / no | 2 | 2 (ALL) | none | Low (no API-role grants; second layer) | None |
| state_history | on / no | 4 | 4 (ALL/DELETE/UPDATE) | none | Low (no API-role grants; second layer) | None |
| statement_requests | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| str_reports | on / no | 2 | 2 (ALL) | none | Low (no API-role grants; second layer) | None |
| support_tickets | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| system_events_aggregated | on / no | 2 | 2 (ALL) | none | Low (no API-role grants; second layer) | None |
| system_risk_clusters | on / no | 2 | 2 (ALL) | none | Low (no API-role grants; second layer) | None |
| system_state | on / no | 2 | 2 (ALL) | none | Low (no API-role grants; second layer) | None |
| system_state_metrics | on / no | 2 | 2 (ALL) | none | Low (no API-role grants; second layer) | None |
| test_origin_policy | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| ticket_attachments | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| ticket_escalations | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| ticket_messages | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| transaction_admin_audit | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| transaction_attempts | on / no | 2 | 2 (ALL) | none | Low (no API-role grants; second layer) | None |
| transaction_authorisations | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| transaction_biometric_keys | on / no | 0 | 0 (-) | none | Low (deny-all; backend-only) | Document as backend-only |
| transaction_reversals | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| transactions | on / no | 2 | 2 (ALL) | none | Low (no API-role grants; second layer) | None |
| treasury_accounts | on / no | 2 | 2 (ALL) | none | Low (no API-role grants; second layer) | None |
| treasury_event_outbox | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| treasury_outbox_resets | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| treasury_snapshots | on / no | 2 | 2 (ALL) | none | Low (no API-role grants; second layer) | None |
| trust_engine | on / no | 5 | 5 (ALL/INSERT/DELETE/UPDATE/SELECT) | none | Low (no API-role grants; second layer) | None |
| trust_engine_history | on / no | 5 | 5 (ALL/INSERT/DELETE/UPDATE/SELECT) | none | Low (no API-role grants; second layer) | None |
| trust_intelligence | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| trust_metrics | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| user_admin_state | on / no | 2 | 2 (ALL) | none | Low (no API-role grants; second layer) | None |
| user_intelligence | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| user_metrics | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |
| user_roles | on / no | 1 | 1 (ALL) | none | Low (no API-role grants; second layer) | None |
| users | on / no | 3 | 3 (ALL/SELECT/UPDATE) | none | Low (no API-role grants; second layer) | None |
| verification_attempts | on / no | 2 | 2 (ALL/SELECT) | none | Low (no API-role grants; second layer) | None |

Tables with any difference: **0** of 195.

## 7. Conclusions
- RLS enabled everywhere; hosted policies equal the expected source; the only gaps are in the defence-in-depth layer (S-2, S-4, S-5) and none blocks any of the six installation candidates.
- Policies were reviewed by definition, not executed under each role; because API roles hold no table grants, a policy test through PostgREST would be refused before reaching RLS, so a disposable execution test adds little today. If an API-role grant is ever planned, a disposable per-role execution test becomes mandatory first.
- **RLS and the candidates:** step 1, 2, 5 touch `liquidity_events` and `treasury_accounts`; both are RLS-on with a `service_role` policy and no API-role grants, so the privilege changes in step 1 act at the grant layer (not RLS) and are unaffected by policies. Steps 6 and 7 touch `group_cycle_contributions`, `transactions` and `group_members`; their RLS state is unchanged by the migrations (none creates or alters a policy).

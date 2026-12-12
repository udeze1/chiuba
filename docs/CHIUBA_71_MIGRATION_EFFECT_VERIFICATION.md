# Chiuba: the 71 history-only migrations, individually verified (read-only, 2026-11-29)

**Why these 71:** they create nothing a parser can test by name (no CREATE TABLE/FUNCTION/INDEX/TRIGGER): they add enum values, insert seed rows, enable RLS, drop policies or objects, rename columns, change privileges or comment. The earlier investigation could only point at their history row. Here each file was read and its intended effect was tested against the live Chiuba-dev catalog or data with SELECT queries. Nothing was changed.

## Result
| Verdict | Count |
|---|---|
| EFFECT VERIFIED | 70 |
| PARTIALLY VERIFIED | 1 |
| SUPERSEDED / EFFECT ABSENT / BLOCKED | 0 |
| **Total assessed** | **71** of 71 |

By kind of change: enum values 39; RLS enable 4; policy 3; data seed 13; data update 2; drop 3; comment 1; alter table 1; rename 1; privileges 4.

**What "EFFECT VERIFIED" means here, and its limits.** For enum migrations: every value the file adds exists in the hosted enum type. For seed inserts: every row identifier the file inserts exists (rule definitions by id, admin roles by name, the contribution fee rule, risk policy, storage bucket). For RLS/policy/privilege files: the hosted flags, policies and grants match the intent. For drops and renames: the old object is gone and the new one is present. **Not tested:** that a seeded row's VALUES still equal the seed (a later UPDATE could have changed a rule's threshold), and the full body of every function. A migration whose objects were later changed by another migration would still show "verified" if the intended end state still holds; no case of an intended effect having been reversed was found.

## The one partial result
| Version | Finding | Disposition |
|---|---|---|
| 20261001 liveness_verification_backfill | 5 of 9,688 identity-verification rows are not marked `selfie_verified`. The file is a one-time UPDATE, so rows created or changed after it legitimately differ | PARTIALLY VERIFIED. Understood as expected for a one-time backfill; NOT investigated further because identity verification belongs to the KYC workstream (Stage 6) |

## Notes on specific groups
- **RLS and policy files (20260705, 20260718, 20260722, 20260723a/b/c, 20260812):** all intended states hold: RLS is on for every table the 2026-07-05 file lists (all that exist), the four user-read policies on fraud and AML tables are gone, the accounts "Hide system accounts" policy is gone, the three 2026-07-23 tables have RLS on, and the avatars bucket plus its three storage policies exist. See the RLS report for the whole-schema comparison.
- **Privilege files (20261106100000, 20261111151000):** `anon` and `authenticated` hold no table grants in public; `service_role` cannot UPDATE, DELETE or TRUNCATE the webhook evidence tables. One residual: supabase_admin default privileges (RLS report finding S-2); this does not contradict the migration, whose own text says that part may not apply.
- **Hardening files (20261103110000, 20261125110000):** all seven intelligence history tables carry the immutable-row and no-truncate triggers and service_role cannot update or delete them; the four guard functions have the pinned search_path.
- **Drops and reverts (20260728, 20260831, 20261002123944):** the redundant ledger index, the savings_goals table and the redundant trust-engine constraint are gone (the savings_goals revert is the explained 20260830 "gap").
- **Seeds:** 9 rule-definition files (all rule ids present), the admin role hierarchy, the manage_system permission on risk_officer, the 100-naira contribution fee rule, the utility risk policy, the baseline schedule events, and the emergency-fund account backfill (no active or forming group lacks one).
- **No migration was found SUPERSEDED or ABSENT**, so none of the 71 changes the installation order or creates a dependency for the six candidates beyond those already known: step 1 needs `block_financial_truncate` (from installed 20261116120000, present), and step 5 needs `liquidity_event_sign` from step 2.

## Full register
| Version | Filename | Kind | Verdict | Evidence |
|---|---|---|---|---|
| 20260705 | 20260705_security_layer.sql | RLS enable | EFFECT VERIFIED | 64 tables listed; 62 exist; RLS enabled on 62/62; not present as tables (skipped by the migration's own IF EXISTS): wallets,group_payouts |
| 20260710 | 20260710_notification_category_expansion.sql | enum values | EFFECT VERIFIED | all 2 enum value(s) present in the hosted enum type |
| 20260712 | 20260712_add_group_and_streak_event_types.sql | enum values | EFFECT VERIFIED | all 3 enum value(s) present in the hosted enum type |
| 20260713 | 20260713_add_admin_trust_support_event_types.sql | enum values | EFFECT VERIFIED | all 11 enum value(s) present in the hosted enum type |
| 20260714 | 20260714_add_group_management_event_types.sql | enum values | EFFECT VERIFIED | all 3 enum value(s) present in the hosted enum type |
| 20260718 | 20260718_revoke_user_read_on_fraud_aml.sql | policy | EFFECT VERIFIED | the 4 user-read policies are absent (dropped as intended) |
| 20260718b | 20260718b_group_reminder_event_type.sql | enum values | EFFECT VERIFIED | all 1 enum value(s) present in the hosted enum type |
| 20260718c | 20260718c_free_rider_rule_seed.sql | data seed | EFFECT VERIFIED | 1 rule id(s) in file; present on hosted 1 |
| 20260718d | 20260718d_daily_contribution_frequency.sql | enum values | EFFECT VERIFIED | all 1 enum value(s) present in the hosted enum type |
| 20260722 | 20260722_fix_accounts_rls_balance_leak.sql | policy | EFFECT VERIFIED | policy 'Hide system accounts' absent on public.accounts (dropped as intended) |
| 20260723a | 20260723a_users_rls_enable.sql | RLS enable | EFFECT VERIFIED | public.users relrowsecurity=true |
| 20260723b | 20260723b_identity_verification_rls_enable.sql | RLS enable | EFFECT VERIFIED | public.identity_verification relrowsecurity=true |
| 20260723c | 20260723c_authentication_rls_enable.sql | RLS enable | EFFECT VERIFIED | public.authentication relrowsecurity=true |
| 20260728 | 20260728_drop_redundant_ledger_index.sql | drop | EFFECT VERIFIED | index idx_ledger_account_time present=0 (dropped as intended when 0) |
| 20260729 | 20260729_rule_engine_execution_log_and_seed.sql | data seed | EFFECT VERIFIED | 11 rule id(s) in file; present on hosted 11; rule_execution_log.event_id nullable=YES |
| 20260730b | 20260730b_backfill_group_emergency_fund_accounts.sql | data seed | EFFECT VERIFIED | active/forming groups with a pool account but no EF account=0 |
| 20260730d | 20260730d_chargeback_resolved_event_type.sql | enum values | EFFECT VERIFIED | all 1 enum value(s) present in the hosted enum type |
| 20260730e | 20260730e_biometric_setting_changed_event_type.sql | enum values | EFFECT VERIFIED | all 1 enum value(s) present in the hosted enum type |
| 20260730f | 20260730f_security_setup_incomplete_event_type.sql | enum values | EFFECT VERIFIED | all 1 enum value(s) present in the hosted enum type |
| 20260730g | 20260730g_support_ticket_taking_longer_event_type.sql | enum values | EFFECT VERIFIED | all 1 enum value(s) present in the hosted enum type |
| 20260730h | 20260730h_phone_verified_event_type.sql | enum values | EFFECT VERIFIED | all 1 enum value(s) present in the hosted enum type |
| 20260730i | 20260730i_account_reengagement_nudge_event_type.sql | enum values | EFFECT VERIFIED | all 1 enum value(s) present in the hosted enum type |
| 20260730j | 20260730j_anniversary_tenure_event_types.sql | enum values | EFFECT VERIFIED | all 2 enum value(s) present in the hosted enum type |
| 20260730k | 20260730k_contribution_recovery_encouragement_event_type.sql | enum values | EFFECT VERIFIED | all 1 enum value(s) present in the hosted enum type |
| 20260730l | 20260730l_payout_delayed_event_type.sql | enum values | EFFECT VERIFIED | all 1 enum value(s) present in the hosted enum type |
| 20260730m | 20260730m_money_summary_generated_event_type.sql | enum values | EFFECT VERIFIED | all 1 enum value(s) present in the hosted enum type |
| 20260730n | 20260730n_low_balance_warning_event_type.sql | enum values | EFFECT VERIFIED | all 1 enum value(s) present in the hosted enum type |
| 20260730o | 20260730o_utility_low_balance_predicted_event_type.sql | enum values | EFFECT VERIFIED | all 1 enum value(s) present in the hosted enum type |
| 20260730p | 20260730p_platform_broadcast_event_types.sql | enum values | EFFECT VERIFIED | all 3 enum value(s) present in the hosted enum type |
| 20260730r | 20260730r_kyc_incomplete_reminder_event_type.sql | enum values | EFFECT VERIFIED | all 1 enum value(s) present in the hosted enum type |
| 20260731b | 20260731b_transfers_payments_event_types.sql | enum values | EFFECT VERIFIED | all 5 enum value(s) present in the hosted enum type |
| 20260731d | 20260731d_withdrawal_manual_review_rule_seed.sql | data seed | EFFECT VERIFIED | 1 rule id(s) in file; present on hosted 1 |
| 20260731f | 20260731f_utility_manual_review_rule_seed.sql | data seed | EFFECT VERIFIED | 1 rule id(s) in file; present on hosted 1; active utility_manual_review risk_policies=1 |
| 20260805 | 20260805_seed_admin_role_hierarchy.sql | data seed | EFFECT VERIFIED | roles in file: support_admin,compliance_officer,risk_officer; missing on hosted: none |
| 20260806 | 20260806_admin_action_rule_definitions.sql | data seed | EFFECT VERIFIED | 5 rule id(s) in file; present on hosted 5 |
| 20260807 | 20260807_admin_signal_event_types.sql | enum values | EFFECT VERIFIED | all 4 enum value(s) present in the hosted enum type |
| 20260807b | 20260807b_admin_signal_rule_definitions.sql | data seed | EFFECT VERIFIED | 7 rule id(s) in file; present on hosted 7 |
| 20260807c | 20260807c_member_removed_rule_definition.sql | data seed | EFFECT VERIFIED | 1 rule id(s) in file; present on hosted 1 |
| 20260808 | 20260808_deposit_transfer_failed_rule_definitions.sql | data seed | EFFECT VERIFIED | 2 rule id(s) in file; present on hosted 2 |
| 20260809b | 20260809b_manage_system_permission_seed.sql | data update | EFFECT VERIFIED | risk_officer rows=1; all hold manage_system=true |
| 20260810 | 20260810_operational_outcomes_data_enum_fix.sql | enum values | EFFECT VERIFIED | all 1 enum value(s) present in the hosted enum type |
| 20260810c | 20260810c_operational_outcomes_failure_reason_fix.sql | enum values | EFFECT VERIFIED | all 1 enum value(s) present in the hosted enum type |
| 20260812 | 20260812_avatar_system.sql | policy | EFFECT VERIFIED | bucket avatars {"id":"avatars","public":true,"file_size_limit":3000000}; storage.objects policies present: avatars_public_read,avatars_owner_write,avatars_owner_delete (3 expected) |
| 20260817 | 20260817_early_access_purchased_event_type.sql | enum values | EFFECT VERIFIED | all 1 enum value(s) present in the hosted enum type |
| 20260818 | 20260818_payout_order_type_legacy_comment.sql | comment | EFFECT VERIFIED | column comment starts: Legacy compatibility field. No longer read by any runtime pa |
| 20260820 | 20260820_needs_wiring_phase2_event_types.sql | enum values | EFFECT VERIFIED | all 9 enum value(s) present in the hosted enum type |
| 20260824 | 20260824_step_up_reauth_event_types.sql | enum values | EFFECT VERIFIED | all 3 enum value(s) present in the hosted enum type |
| 20260825 | 20260825_fix_risk_profiles_score_columns.sql | alter table | EFFECT VERIFIED | 5 score columns, double precision on 5 |
| 20260828 | 20260828_emergency_fund_eligible_event_type.sql | enum values | EFFECT VERIFIED | all 1 enum value(s) present in the hosted enum type |
| 20260831 | 20260831_revert_savings_goals.sql | drop | EFFECT VERIFIED | savings_goals exists=false (dropped as intended) |
| 20260901 | 20260901_group_join_requests.sql | enum values | EFFECT VERIFIED | all 3 enum value(s) present in the hosted enum type |
| 20260903 | 20260903_birthday_event_type.sql | enum values | EFFECT VERIFIED | all 1 enum value(s) present in the hosted enum type |
| 20260906b | 20260906b_contribution_platform_fee_rule.sql | data seed | EFFECT VERIFIED | active contribution fee rules=1, amount=100 |
| 20260907 | 20260907_emergency_fund_debt_event_types.sql | enum values | EFFECT VERIFIED | all 5 enum value(s) present in the hosted enum type |
| 20260908 | 20260908_emergency_fund_debt_rule_definition.sql | data seed | EFFECT VERIFIED | 2 rule id(s) in file; present on hosted 2 |
| 20260910 | 20260910_ef_reliance_flag_decision_enum.sql | enum values | EFFECT VERIFIED | all 1 enum value(s) present in the hosted enum type |
| 20260915 | 20260915_cycle_circle_semantic_correction.sql | rename | EFFECT VERIFIED | 20 column renames; new name present and old absent for 20 |
| 20260928 | 20260928_migration_notification_event_types.sql | enum values | EFFECT VERIFIED | all 2 enum value(s) present in the hosted enum type |
| 20260930b | 20260930b_ops_alert_event_types.sql | enum values | EFFECT VERIFIED | all 3 enum value(s) present in the hosted enum type |
| 20260930c | 20260930c_security_instrumentation_event_types.sql | enum values | EFFECT VERIFIED | all 4 enum value(s) present in the hosted enum type |
| 20260930e | 20260930e_ai_operational_layer_event_types.sql | enum values | EFFECT VERIFIED | all 3 enum value(s) present in the hosted enum type |
| 20261001 | 20261001_liveness_verification_backfill.sql | data update | PARTIALLY VERIFIED | identity_verification rows not selfie_verified=5 of 9688 (rows created after the backfill, or later changes; the backfill was a one-time update) |
| 20261002123944 | 20261002123944_trust_engine_drop_redundant_idempotency_key_constraint.sql | drop | EFFECT VERIFIED | constraint present=0 (dropped as intended when 0) |
| 20261009120000 | 20261009120000_ops_job_failure_alert_event.sql | enum values | EFFECT VERIFIED | all 1 enum value(s) present in the hosted enum type |
| 20261030164000 | 20261030164000_group_member_payout_baseline.sql | data seed | EFFECT VERIFIED | baseline events=4535; group_members=2922 |
| 20261103110000 | 20261103110000_intelligence_history_append_only.sql | privileges | EFFECT VERIFIED | 7 history tables: immutable-row and no-truncate triggers and service_role UPDATE/DELETE revoked: all present |
| 20261106100000 | 20261106100000_revoke_api_role_table_writes.sql | privileges | EFFECT VERIFIED | table grants to anon/authenticated in public: [] (empty = none); sequence grants=0 |
| 20261109120000 | 20261109120000_transaction_pin_event_types.sql | enum values | EFFECT VERIFIED | all 5 enum value(s) present in the hosted enum type |
| 20261111151000 | 20261111151000_webhook_evidence_grants.sql | privileges | EFFECT VERIFIED | service_role UPDATE/DELETE/TRUNCATE on webhook evidence tables: {"u1":false,"d1":false,"u2":false,"d2":false,"t1":false} |
| 20261125110000 | 20261125110000_ow58_function_search_path_hardening.sql | privileges | EFFECT VERIFIED | 4 functions: 4 found; pinned search_path on 4 |
| 20261128100000 | 20261128100000_outward_payment_delayed_event.sql | enum values | EFFECT VERIFIED | all 1 enum value(s) present in the hosted enum type |

# Phase 3 — Migration reconciliation, Chiuba-dev (2026-10-30)

Generated from read-only comparisons of every tracked migration file against the hosted Chiuba-dev catalog (project pjvspgmciblnmmulkena). Nothing was replayed; `supabase db push` was not used.

Totals: 163 tracked files. Function bodies: 53 of 54 functions defined in tracked files are identical to the hosted body; the 1 absent (process_operating_debit) was dropped on purpose by a later recorded migration. Classification: 25 were unrecorded or mislabelled and fully applied (now correctly recorded), 135 recorded with all extractable objects present, 3 recorded and deliberately superseded later, 0 open.

Method: objects (tables, columns, constraints, indexes, functions, triggers, policies, enum values, types) extracted from each file and checked for existence; for the 25 previously unrecorded files also compared definition-by-definition (constraint and index definitions, column types and defaults, table column lists, seed rows, dropped constraints confirmed absent). Letter-suffixed files (e.g. 20260930b) are ignored by the Supabase CLI (it only accepts <timestamp>_name.sql), so those versions are recorded by direct row insert in the same format as the 44 existing letter-suffixed rows (name set, statements empty).

## Matrix

| File | Version | Expected objects | Classification | Evidence | Action |
|---|---|---|---|---|---|
| 20260701_consent_records.sql | 20260701 | 1 table | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260702_consent_records_v2.sql | 20260702 | 6 column; DML update:consent_records | RECORDED; all objects present | 6/6 extracted objects present | none |
| 20260703_financial_metrics_kpi_columns.sql | 20260703 | 5 column | RECORDED; all objects present | 5/5 extracted objects present | none |
| 20260704_scheduler_runs.sql | 20260704 | 1 table, 2 index | RECORDED; all objects present | 3/3 extracted objects present | none |
| 20260704b_behavioral_signals_complete.sql | 20260704b | 9 index; DML insert:rule_definitions | RECORDED; all objects present | 9/9 extracted objects present | none |
| 20260705_security_layer.sql | 20260705 | data/other statements only | RECORDED; all objects present | no extractable objects (seed/data statements); history row is the evidence | none |
| 20260706_group_behavior_intelligence.sql | 20260706 | 1 table, 8 constraint, 9 index, 4 policy, 1 type; DML update:USING | RECORDED; all objects present | 23/23 extracted objects present | none |
| 20260707_notification_platform_schema.sql | 20260707 | 4 table, 6 constraint, 6 index, 16 policy, 4 type; DML update:USING | RECORDED; later superseded | 28/36 objects present; SUPERSEDED by recorded 20260709 (dropped notifications.attempt_count/sent_at/... with their CHECKs, recreated notification_preferences with new policy names) and 20260711 (security-alerts CHECK replaced by trigger trg_security_alerts_guard, present) | none |
| 20260708_events_processed_at.sql | 20260708 | 1 column, 3 index | RECORDED; all objects present | 4/4 extracted objects present | none |
| 20260709_notification_architecture_freeze.sql | 20260709 | 3 table, 1 column, 2 constraint, 4 index, 12 policy, 4 type; DML update:USING | RECORDED; all objects present | 26/26 extracted objects present | none |
| 20260710_notification_category_expansion.sql | 20260710 | 2 enumvalue | RECORDED; all objects present | 2/2 extracted objects present | none |
| 20260711_preserve_security_alerts_guard.sql | 20260711 | 1 function, 1 trigger; DML update:ON | RECORDED; all objects present | 2/2 extracted objects present | none |
| 20260712_add_group_and_streak_event_types.sql | 20260712 | 3 enumvalue | RECORDED; all objects present | 3/3 extracted objects present | none |
| 20260713_add_admin_trust_support_event_types.sql | 20260713 | 11 enumvalue | RECORDED; all objects present | 11/11 extracted objects present | none |
| 20260714_add_group_management_event_types.sql | 20260714 | 3 enumvalue | RECORDED; all objects present | 3/3 extracted objects present | none |
| 20260715_group_health_snapshots.sql | 20260715 | 1 table, 1 index | RECORDED; all objects present | 2/2 extracted objects present | none |
| 20260716_account_deletion.sql | 20260716 | 1 column, 1 function; DML update:profiles,update:users,update:accounts | RECORDED; all objects present | 2/2 extracted objects present | none |
| 20260717_statement_requests.sql | 20260717 | 1 table, 2 index | RECORDED; all objects present | 3/3 extracted objects present | none |
| 20260718_revoke_user_read_on_fraud_aml.sql | 20260718 | data/other statements only | RECORDED; all objects present | no extractable objects (seed/data statements); history row is the evidence | none |
| 20260718b_group_reminder_event_type.sql | 20260718b | 1 enumvalue | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260718c_free_rider_rule_seed.sql | 20260718c | data/other statements only; DML insert:rule_definitions | RECORDED; all objects present | no extractable objects (seed/data statements); history row is the evidence | none |
| 20260718d_daily_contribution_frequency.sql | 20260718d | 1 enumvalue | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260718e_group_create_location.sql | 20260718e | 1 function; DML insert:groups,insert:accounts,insert:group_members | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260718f_group_savings_production_foundation.sql | 20260718f | 3 table, 2 column, 4 index, 2 function, 3 enumvalue; DML insert:ledger_entries,update:accounts,insert:groups,insert:accounts,insert:group_members | RECORDED; all objects present | 14/14 extracted objects present | none |
| 20260719_seed_compliance_governance.sql | 20260719 | 2 constraint; DML insert:compliance_tracking,insert:data_retention_policies | RECORDED; all objects present | 2/2 extracted objects present | none |
| 20260720_fix_transaction_type_constraint.sql | 20260720 | 1 constraint | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260720b_metrics_capacity_inputs_snapshot.sql | 20260720b | 2 column | RECORDED; all objects present | 2/2 extracted objects present | none |
| 20260720c_fix_history_table_column_drift.sql | 20260720c | 2 table, 4 index, 10 policy; DML update:USING,insert:behavioral_metrics_history,insert:capacity_metrics_history | RECORDED; all objects present | 16/16 extracted objects present | none |
| 20260720d_intelligence_history_hardening.sql | 20260720d | 6 table, 11 index, 6 function, 6 trigger, 29 policy; DML insert:behavioral_metrics_history,update:ON,update:USING,insert:capacity_metrics_history,insert:trust_engine_history,insert:group_behavior_metrics_history,insert:behavioral_signals_history,insert:rule_definitions_history | RECORDED; all objects present | 58/58 extracted objects present | none |
| 20260721_transaction_engine_hardening.sql | 20260721 | 1 constraint, 1 column, 1 index | RECORDED; all objects present | 3/3 extracted objects present | none |
| 20260721b_layer17_support_production_hardening.sql | 20260721b | 1 constraint, 4 policy, 4 enumvalue; DML insert:rule_definitions,update:admin_roles,insert:storage.buckets | RECORDED; all objects present | 9/9 extracted objects present | none |
| 20260722_fix_accounts_rls_balance_leak.sql | 20260722 | data/other statements only | RECORDED; all objects present | no extractable objects (seed/data statements); history row is the evidence | none |
| 20260722b_notification_inbox_read_state.sql | 20260722b | 1 column, 2 index | RECORDED; all objects present | 3/3 extracted objects present | none |
| 20260723_ledger_transaction_fk.sql | 20260723 | 1 constraint | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260723a_users_rls_enable.sql | 20260723a | data/other statements only | RECORDED; all objects present | no extractable objects (seed/data statements); history row is the evidence | none |
| 20260723b_identity_verification_rls_enable.sql | 20260723b | data/other statements only | RECORDED; all objects present | no extractable objects (seed/data statements); history row is the evidence | none |
| 20260723c_authentication_rls_enable.sql | 20260723c | data/other statements only | RECORDED; all objects present | no extractable objects (seed/data statements); history row is the evidence | none |
| 20260724_ledger_immutability_trigger.sql | 20260724 | 1 function, 1 trigger; DML update:OR | RECORDED; all objects present | 2/2 extracted objects present | none |
| 20260725_ledger_hash_reproducibility.sql | 20260725 | 3 function; DML insert:ledger_entries,update:accounts | RECORDED; all objects present | 3/3 extracted objects present | none |
| 20260726_verify_ledger_chain_integrity.sql | 20260726 | 1 function | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260727_fix_settlement_states_upsert.sql | 20260727 | 1 constraint | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260728_drop_redundant_ledger_index.sql | 20260728 | data/other statements only | RECORDED; all objects present | no extractable objects (seed/data statements); history row is the evidence | none |
| 20260729_rule_engine_execution_log_and_seed.sql | 20260729 | data/other statements only; DML insert:rule_definitions | RECORDED; all objects present | no extractable objects (seed/data statements); history row is the evidence | none |
| 20260730_reconciliation_hardening.sql | 20260730 | 6 constraint | RECORDED; all objects present | 6/6 extracted objects present | none |
| 20260730b_backfill_group_emergency_fund_accounts.sql | 20260730b | data/other statements only; DML insert:accounts | RECORDED; all objects present | no extractable objects (seed/data statements); history row is the evidence | none |
| 20260730c_reconciliation_run_lock.sql | 20260730c | 1 index | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260730d_chargeback_resolved_event_type.sql | 20260730d | 1 enumvalue | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260730e_biometric_setting_changed_event_type.sql | 20260730e | 1 enumvalue | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260730f_security_setup_incomplete_event_type.sql | 20260730f | 1 enumvalue | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260730g_support_ticket_taking_longer_event_type.sql | 20260730g | 1 enumvalue | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260730h_phone_verified_event_type.sql | 20260730h | 1 enumvalue | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260730i_account_reengagement_nudge_event_type.sql | 20260730i | 1 enumvalue | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260730j_anniversary_tenure_event_types.sql | 20260730j | 2 enumvalue | RECORDED; all objects present | 2/2 extracted objects present | none |
| 20260730k_contribution_recovery_encouragement_event_type.sql | 20260730k | 1 enumvalue | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260730l_payout_delayed_event_type.sql | 20260730l | 1 enumvalue | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260730m_money_summary_generated_event_type.sql | 20260730m | 1 enumvalue | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260730n_low_balance_warning_event_type.sql | 20260730n | 1 enumvalue | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260730o_utility_low_balance_predicted_event_type.sql | 20260730o | 1 enumvalue | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260730p_platform_broadcast_event_types.sql | 20260730p | 3 enumvalue | RECORDED; all objects present | 3/3 extracted objects present | none |
| 20260730q_add_profiles_account_status.sql | 20260730q | 1 column | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260730r_kyc_incomplete_reminder_event_type.sql | 20260730r | 1 enumvalue | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260731_account_provider_fields.sql | 20260731 | 2 column, 1 function; DML insert:users,insert:profiles,insert:accounts,insert:kyc_profiles,insert:identity_verification,insert:authentication | RECORDED; all objects present | 3/3 extracted objects present | none |
| 20260731b_transfers_payments_event_types.sql | 20260731b | 5 enumvalue | RECORDED; all objects present | 5/5 extracted objects present | none |
| 20260731c_fee_rules.sql | 20260731c | 1 table, 1 index, 1 policy | RECORDED; all objects present | 3/3 extracted objects present | none |
| 20260731d_withdrawal_manual_review_rule_seed.sql | 20260731d | data/other statements only; DML insert:rule_definitions | RECORDED; all objects present | no extractable objects (seed/data statements); history row is the evidence | none |
| 20260731e_risk_policies.sql | 20260731e | 1 table, 1 index, 1 policy; DML insert:risk_policies | RECORDED; all objects present | 3/3 extracted objects present | none |
| 20260731f_utility_manual_review_rule_seed.sql | 20260731f | data/other statements only; DML insert:rule_definitions,insert:risk_policies | RECORDED; all objects present | no extractable objects (seed/data statements); history row is the evidence | none |
| 20260801_treasury_liquidity_hardening.sql | 20260801 | 6 column, 1 constraint, 1 index; DML update:treasury_accounts | RECORDED; all objects present | 8/8 extracted objects present | none |
| 20260802_treasury_available_liquidity.sql | 20260802 | 2 column | RECORDED; all objects present | 2/2 extracted objects present | none |
| 20260803_layer15_extensions.sql | 20260803 | 7 table, 8 index, 11 policy | RECORDED; all objects present | 26/26 extracted objects present | none |
| 20260803b_experiments_conversion_event.sql | 20260803b | 1 column | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260804_layer15_metrics_unique_constraints.sql | 20260804 | 4 constraint | RECORDED; all objects present | 4/4 extracted objects present | none |
| 20260805_seed_admin_role_hierarchy.sql | 20260805 | data/other statements only; DML insert:admin_roles | RECORDED; all objects present | no extractable objects (seed/data statements); history row is the evidence | none |
| 20260806_admin_action_rule_definitions.sql | 20260806 | data/other statements only; DML insert:rule_definitions | RECORDED; all objects present | no extractable objects (seed/data statements); history row is the evidence | none |
| 20260807_admin_signal_event_types.sql | 20260807 | 4 enumvalue | RECORDED; all objects present | 4/4 extracted objects present | none |
| 20260807b_admin_signal_rule_definitions.sql | 20260807b | data/other statements only; DML insert:rule_definitions | RECORDED; all objects present | no extractable objects (seed/data statements); history row is the evidence | none |
| 20260807c_member_removed_rule_definition.sql | 20260807c | data/other statements only; DML insert:rule_definitions | RECORDED; all objects present | no extractable objects (seed/data statements); history row is the evidence | none |
| 20260808_deposit_transfer_failed_rule_definitions.sql | 20260808 | data/other statements only; DML insert:rule_definitions | RECORDED; all objects present | no extractable objects (seed/data statements); history row is the evidence | none |
| 20260809_layer20_system_intelligence_tracking.sql | 20260809 | 3 table, 10 index, 6 policy | RECORDED; all objects present | 19/19 extracted objects present | none |
| 20260809b_manage_system_permission_seed.sql | 20260809b | data/other statements only; DML update:admin_roles | RECORDED; all objects present | no extractable objects (seed/data statements); history row is the evidence | none |
| 20260810_operational_outcomes_data_enum_fix.sql | 20260810 | 1 enumvalue | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260810b_operational_outcomes_tracking.sql | 20260810b | 1 table, 11 index, 1 function, 1 trigger, 5 policy, 4 enumvalue, 6 type; DML update:ON,update:USING | RECORDED; all objects present | 29/29 extracted objects present | none |
| 20260810c_operational_outcomes_failure_reason_fix.sql | 20260810c | 1 enumvalue | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260811_layer21_maintenance_mode_tracking.sql | 20260811 | 3 table, 5 index, 1 function, 1 trigger, 8 policy; DML update:USING,update:OR,insert:system_state | RECORDED; all objects present | 18/18 extracted objects present | none |
| 20260812_avatar_system.sql | 20260812 | 3 policy; DML insert:storage.buckets | RECORDED; all objects present | 3/3 extracted objects present | none |
| 20260813_group_savings_mvp_atomic_operations.sql | 20260813 | 3 function; DML insert:group_members,update:groups,update:group_members | RECORDED; all objects present | 3/3 extracted objects present | none |
| 20260814_paid_early_access_infrastructure.sql | 20260814 | 1 table, 1 index | RECORDED; all objects present | 2/2 extracted objects present | none |
| 20260815_group_member_and_contribution_constraints.sql | 20260815 | 2 constraint | RECORDED; all objects present | 2/2 extracted objects present | none |
| 20260816_early_access_idempotency.sql | 20260816 | 1 column | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260817_early_access_purchased_event_type.sql | 20260817 | 1 enumvalue | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260818_payout_order_type_legacy_comment.sql | 20260818 | data/other statements only | RECORDED; all objects present | no extractable objects (seed/data statements); history row is the evidence | none |
| 20260819_fix_create_user_onboarding_overload_ambiguity.sql | 20260819 | data/other statements only | RECORDED; all objects present | no extractable objects (seed/data statements); history row is the evidence | none |
| 20260820_needs_wiring_phase2_event_types.sql | 20260820 | 9 enumvalue | RECORDED; all objects present | 9/9 extracted objects present | none |
| 20260821_identity_documents.sql | 20260821 | 1 table, 1 index, 1 enumvalue; DML insert:storage.buckets | RECORDED; all objects present | 3/3 extracted objects present | none |
| 20260822_identity_documents_hardening.sql | 20260822 | 2 constraint, 1 index | RECORDED; all objects present | 3/3 extracted objects present | none |
| 20260823_devices_sessions_hardening.sql | 20260823 | 2 constraint, 1 index, 4 enumvalue | RECORDED; all objects present | 7/7 extracted objects present | none |
| 20260824_step_up_reauth_event_types.sql | 20260824 | 3 enumvalue | RECORDED; all objects present | 3/3 extracted objects present | none |
| 20260825_fix_risk_profiles_score_columns.sql | 20260825 | data/other statements only | RECORDED; all objects present | no extractable objects (seed/data statements); history row is the evidence | none |
| 20260826_scheduled_payments.sql | 20260826 | 1 table, 2 index, 2 policy, 2 enumvalue | RECORDED; all objects present | 7/7 extracted objects present | none |
| 20260827_scheduled_payments_airtime_pivot.sql | 20260827 | 2 constraint, 2 column | RECORDED; all objects present | 4/4 extracted objects present | none |
| 20260828_emergency_fund_eligible_event_type.sql | 20260828 | 1 enumvalue | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260829_referral_program.sql | 20260829 | 1 table, 2 index, 2 policy, 4 enumvalue | RECORDED; all objects present | 9/9 extracted objects present | none |
| 20260830_savings_goals.sql | 20260830 | 1 table, 1 index, 2 policy, 3 enumvalue | RECORDED; later superseded | 4/7 objects present; SUPERSEDED by recorded 20260831_revert_savings_goals (table dropped on purpose; absent on hosted) | none |
| 20260831_revert_savings_goals.sql | 20260831 | data/other statements only | RECORDED; all objects present | no extractable objects (seed/data statements); history row is the evidence | none |
| 20260901_group_join_requests.sql | 20260901 | 3 enumvalue | RECORDED; all objects present | 3/3 extracted objects present | none |
| 20260902_referral_reward_policies.sql | 20260902 | 1 table, 1 index, 1 policy; DML insert:referral_reward_policies | RECORDED; all objects present | 3/3 extracted objects present | none |
| 20260903_birthday_event_type.sql | 20260903 | 1 enumvalue | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260904_emergency_fund_debt_tables.sql | 20260904 | 2 table, 1 column, 5 index, 4 policy | RECORDED; all objects present | 12/12 extracted objects present | none |
| 20260905_emergency_fund_debt_repayment_transaction_type.sql | 20260905 | 1 constraint | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260906_emergency_fund_debt_rpcs.sql | 20260906 | 2 function | FULLY APPLIED (was unrecorded; history row was mislabelled) | 2 functions present, bodies identical to file; the old row 20260906 was a stale record of the fee-rule migration (also recorded as 20260906b) | RECORDED 2026-10-30: stale row reverted, re-recorded as emergency_fund_debt_rpcs (verified) |
| 20260906b_contribution_platform_fee_rule.sql | 20260906b | data/other statements only; DML insert:fee_rules | RECORDED; all objects present | no extractable objects (seed/data statements); history row is the evidence | none |
| 20260907_emergency_fund_debt_event_types.sql | 20260907 | 5 enumvalue | RECORDED; all objects present | 5/5 extracted objects present | none |
| 20260908_emergency_fund_debt_rule_definition.sql | 20260908 | data/other statements only; DML insert:rule_definitions | RECORDED; all objects present | no extractable objects (seed/data statements); history row is the evidence | none |
| 20260909_emergency_fund_debt_scoring_columns.sql | 20260909 | 7 column, 1 enumvalue | RECORDED; all objects present | 8/8 extracted objects present | none |
| 20260910_ef_reliance_flag_decision_enum.sql | 20260910 | 1 enumvalue | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260911_transactions_type_index.sql | 20260911 | 1 index | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260912_platform_accounts_chiuba_operating_mfb_mirror.sql | 20260912 | 1 function; DML insert:accounts,insert:ledger_entries,update:accounts | RECORDED; later superseded | 0/1 objects present; SUPERSEDED by recorded 20260912b (process_operating_debit dropped on purpose; absent on hosted) | none |
| 20260912b_platform_fee_atomic_rpcs.sql | 20260912b | 3 function; DML insert:ledger_entries,update:accounts | RECORDED; all objects present | 3/3 extracted objects present | none |
| 20260913_transaction_reversals_unique_constraint.sql | 20260913 | 1 constraint | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260914_transaction_type_suspense_credit.sql | 20260914 | 1 constraint | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260915_cycle_circle_semantic_correction.sql | 20260915 | data/other statements only | RECORDED; all objects present | no extractable objects (seed/data statements); history row is the evidence | none |
| 20260916_intelligence_history_trigger_repair.sql | 20260916 | 5 column, 2 function; DML insert:group_behavior_metrics_history,insert:trust_engine_history | RECORDED; all objects present | 7/7 extracted objects present | none |
| 20260917_intelligence_history_trigger_hardening.sql | 20260917 | 4 function; DML insert:behavioral_metrics_history,insert:behavioral_signals_history,insert:capacity_metrics_history,insert:rule_definitions_history | RECORDED; all objects present | 4/4 extracted objects present | none |
| 20260918_capital_intelligence_core.sql | 20260918 | 3 table, 6 index, 15 policy; DML update:USING | RECORDED; all objects present | 24/24 extracted objects present | none |
| 20260919_capital_intelligence_ingestion_rpc.sql | 20260919 | 1 function; DML insert:capital_intelligence_cursor,insert:capital_lots,insert:capital_deployments,update:capital_lots,update:capital_intelligence_cursor | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260920_capital_retention_metrics.sql | 20260920 | 1 table, 1 index, 5 policy; DML update:USING | RECORDED; all objects present | 7/7 extracted objects present | none |
| 20260921_capital_intelligence_stale_accounts_fn.sql | 20260921 | 1 function | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260922_inferred_recurring_obligations.sql | 20260922 | 3 table, 4 index, 15 policy; DML update:USING | RECORDED; all objects present | 22/22 extracted objects present | none |
| 20260923_remove_leader_with_succession_atomic.sql | 20260923 | 1 function; DML update:group_members,update:groups | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260924_cross_account_intelligence.sql | 20260924 | 1 table, 3 index, 5 policy; DML update:USING | RECORDED; all objects present | 9/9 extracted objects present | none |
| 20260925_cross_account_detection_fns.sql | 20260925 | 2 function | RECORDED; all objects present | 2/2 extracted objects present | none |
| 20260926_group_migration_checkpoints.sql | 20260926 | 2 table, 3 column, 6 index, 3 policy | RECORDED; all objects present | 14/14 extracted objects present | none |
| 20260927_create_migrated_group_with_pool_rpc.sql | 20260927 | 1 function; DML insert:groups,insert:accounts,update:group_migration_checkpoints | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260928_migration_notification_event_types.sql | 20260928 | 2 enumvalue | RECORDED; all objects present | 2/2 extracted objects present | none |
| 20260929_accounts_balance_nonnegative_constraint.sql | 20260929 | 1 constraint | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20260930_str_reports_review_workflow.sql | 20260930 | 5 column, 1 constraint | FULLY APPLIED (was unrecorded) | 6/6 objects present with matching definitions | RECORDED in history 2026-10-30 (single, verified) |
| 20260930b_ops_alert_event_types.sql | 20260930b | 3 enumvalue | FULLY APPLIED (was unrecorded) | 3/3 objects present with matching definitions | RECORDED in history 2026-10-30 (single, verified) |
| 20260930c_security_instrumentation_event_types.sql | 20260930c | 4 enumvalue | FULLY APPLIED (was unrecorded) | 4/4 objects present with matching definitions | RECORDED in history 2026-10-30 (single, verified) |
| 20260930d_ai_operational_layer_tables.sql | 20260930d | 2 table, 6 index | FULLY APPLIED (was unrecorded) | 8/8 objects present with matching definitions | RECORDED in history 2026-10-30 (single, verified) |
| 20260930e_ai_operational_layer_event_types.sql | 20260930e | 3 enumvalue | FULLY APPLIED (was unrecorded) | 3/3 objects present with matching definitions | RECORDED in history 2026-10-30 (single, verified) |
| 20260930f_ai_consumer_checkpoints.sql | 20260930f | 1 table; DML insert:ai_consumer_checkpoints | FULLY APPLIED (was unrecorded) | 1/1 objects present with matching definitions; data: insert:ai_consumer_checkpoints | RECORDED in history 2026-10-30 (single, verified) |
| 20261001_liveness_verification_backfill.sql | 20261001 | data/other statements only; DML update:identity_verification | FULLY APPLIED (was unrecorded) | 0/0 objects present with matching definitions; data: update:identity_verification; see liveness section | RECORDED in history 2026-10-30 (single, verified) |
| 20261002091118_trust_engine_unique_user_window.sql | 20261002091118 | 1 constraint | FULLY APPLIED (was unrecorded) | 1/1 objects present with matching definitions | RECORDED in history 2026-10-30 (single, verified) |
| 20261002123944_trust_engine_drop_redundant_idempotency_key_constraint.sql | 20261002123944 | data/other statements only | FULLY APPLIED (was unrecorded) | 0/0 objects present with matching definitions | RECORDED in history 2026-10-30 (single, verified) |
| 20261002124107_group_behavior_metrics_unique_user_window.sql | 20261002124107 | 1 constraint | FULLY APPLIED (was unrecorded) | 1/1 objects present with matching definitions | RECORDED in history 2026-10-30 (single, verified) |
| 20261003135320_group_cycle_contributions_ef_coverage_claim.sql | 20261003135320 | 1 column | FULLY APPLIED (was unrecorded) | 1/1 objects present with matching definitions | RECORDED in history 2026-10-30 (single, verified) |
| 20261004120000_device_binding.sql | 20261004120000 | 5 column, 2 constraint, 1 index, 1 function; DML update:devices,insert:devices,update:sessions,insert:sessions,insert:rule_definitions | FULLY APPLIED (was unrecorded) | 9/9 objects present with matching definitions; data: update:devices,insert:devices,update:sessions,insert:sessions,insert:rule_definitions | RECORDED in history 2026-10-30 (single, verified) |
| 20261004140000_new_device_cap_atomic.sql | 20261004140000 | 1 function, 1 trigger | FULLY APPLIED (was unrecorded) | 2/2 objects present with matching definitions | RECORDED in history 2026-10-30 (single, verified) |
| 20261004150000_device_request_nonces.sql | 20261004150000 | 1 table, 1 index, 1 policy | FULLY APPLIED (was unrecorded) | 3/3 objects present with matching definitions | RECORDED in history 2026-10-30 (single, verified) |
| 20261006120000_support_ticket_idempotency.sql | 20261006120000 | 1 column, 1 index | FULLY APPLIED (was unrecorded) | 2/2 objects present with matching definitions | RECORDED in history 2026-10-30 (single, verified) |
| 20261007120000_push_receipts_and_token_release.sql | 20261007120000 | 1 table, 1 column, 2 index | FULLY APPLIED (was unrecorded) | 4/4 objects present with matching definitions | RECORDED in history 2026-10-30 (single, verified) |
| 20261009120000_ops_job_failure_alert_event.sql | 20261009120000 | 1 enumvalue | FULLY APPLIED (was unrecorded) | 1/1 objects present with matching definitions | RECORDED in history 2026-10-30 (single, verified) |
| 20261009130000_dashboard_query_indexes.sql | 20261009130000 | 12 index | FULLY APPLIED (was unrecorded) | 12/12 objects present with matching definitions | RECORDED in history 2026-10-30 (single, verified) |
| 20261009140000_business_metric_functions.sql | 20261009140000 | 11 function | FULLY APPLIED (was unrecorded) | 11/11 objects present with matching definitions | RECORDED in history 2026-10-30 (single, verified) |
| 20261009150000_business_inputs.sql | 20261009150000 | 3 table, 1 index, 3 policy | FULLY APPLIED (was unrecorded) | 7/7 objects present with matching definitions | RECORDED in history 2026-10-30 (single, verified) |
| 20261009160000_business_balances_function.sql | 20261009160000 | 1 function | FULLY APPLIED (was unrecorded) | 1/1 objects present with matching definitions | RECORDED in history 2026-10-30 (single, verified) |
| 20261028120000_admit_member_atomic.sql | 20261028120000 | 1 function; DML update:group_members,update:groups | FULLY APPLIED (was unrecorded) | 1/1 objects present with matching definitions; data: update:group_members,update:groups | RECORDED in history 2026-10-30 (single, verified) |
| 20261028130000_group_invitation_links.sql | 20261028130000 | 1 table, 1 index | FULLY APPLIED (was unrecorded) | 2/2 objects present with matching definitions | RECORDED in history 2026-10-30 (single, verified) |
| 20261028140000_group_rotations.sql | 20261028140000 | 2 table, 2 index | FULLY APPLIED (was unrecorded) | 4/4 objects present with matching definitions | RECORDED in history 2026-10-30 (single, verified) |
| 20261028150000_leadership_cap_guard.sql | 20261028150000 | 2 function, 2 trigger; DML update:OF | RECORDED; all objects present | 4/4 extracted objects present | none |
| 20261030120000_group_invitation_one_open_link.sql | 20261030120000 | 1 index | RECORDED; all objects present | 1/1 extracted objects present | none |
| 20261030140000_membership_limit_guard.sql | 20261030140000 | 4 function, 2 trigger; DML update:OF,update:group_members,update:groups,insert:group_members | RECORDED; all objects present | 6/6 extracted objects present | none |
| 20261030150000_live_group_membership_and_rejoin.sql | 20261030150000 | 1 table, 2 index, 6 function, 3 trigger; DML insert:group_member_status_history,update:OF,update:OR,update:group_members,update:groups,insert:group_members | RECORDED; all objects present | 12/12 extracted objects present | none |

## 2. The two previously reported discrepancies
1. **Duplicate name on version 20260906 / 20260906b.** Hosted row `20260906` is named `contribution_platform_fee_rule` and stores the fee-rule SQL; the same migration is also recorded as `20260906b`. The fee rule file was later renamed to `20260906b` and a different file took `20260906` (`emergency_fund_debt_rpcs`, whose two functions are on hosted with identical bodies). So the `20260906` row is a stale record of the old file name. **Fixed 2026-10-30** (section 6).
2. **Non-standard versions.** 44+ history versions carry a letter suffix (`20260704b`, ...) or a date-only form. The Supabase CLI skips letter-suffixed filenames entirely ("file name must match <timestamp>_name.sql"), so it can neither list nor repair them; they exist only because earlier rows were inserted directly. This is why `20260930b`-`f` had to be recorded by direct insert, and why `supabase db push` could never reconcile them. Recommendation (not done, needs approval): rename future migrations to full timestamps; do not rename the existing recorded ones.

Also found: three recorded files list objects that are absent from hosted, each explained by a later recorded migration (20260707 by 20260709 and 20260711; 20260830 by 20260831; 20260912 by 20260912b) - not gaps.

## 3. Liveness-verification backfill (20261001) - proven already applied, never replayed
What it does: `UPDATE identity_verification SET selfie_verified = true, updated_at = now() WHERE selfie_verified IS DISTINCT FROM true` - every account existing at that moment is grandfathered.
Aggregate evidence on Chiuba-dev (no personal data read): 9,682 rows; exactly **5,746 rows share one identical `updated_at` of 2026-09-24 21:39:37.847058, all `selfie_verified = true`** - a single statement's `now()`, and 5,746 is the exact row count the migration header records for 2026-09-24. The only 5 rows that are false were all created after that moment (2026-09-25 to 2026-10-09), exactly as designed (new signups start false). No `liveness_score` is populated anywhere. Conclusion: the backfill ran once, on 2026-09-24, before the file's version date. The history row was recorded **without executing the file**. identity_verification fingerprint (md5 over user, flag and timestamp for all rows) is identical before and after: 9,677 true / 5 false unchanged.

## 4. Repairs performed (Chiuba-dev only)
Recorded one at a time, each verified immediately (exactly one row, correct name, total as expected): CLI `migration repair --status applied` for 19 numeric versions - 20260930, 20261001, 20261002091118, 20261002123944, 20261002124107, 20261003135320, 20261004120000, 20261004140000, 20261004150000, 20261006120000, 20261007120000, 20261009120000, 20261009130000, 20261009140000, 20261009150000, 20261009160000, 20261028120000, 20261028130000, 20261028140000; and a guarded single-row insert (version, name; precedent format) for 20260930b, 20260930c, 20260930d, 20260930e, 20260930f. No migration was executed. History: 139 -> 163 rows, one per file, no duplicates.

## 5. Hosted verification
History vs files (163 and 163, every file has exactly one row, no row without a file). Data before/after identical: identity_verification fingerprint, group_members fingerprint, accounts 11,500, balance sum 190,237,408, ledger entries 19,044, transactions 16,217, groups 1,390, members 2,922; only the history count changed (139 -> 163).

## 6. Closing correction (2026-10-30, approved)
Verified first: 20260906_emergency_fund_debt_rpcs creates the two Emergency Fund functions (both on hosted, identical); 20260906b is the separate fee-rule insert (one fee_rules row on hosted); the stale 20260906 row stored the fee-rule SQL; nothing in code, the database or the history table references that row. Then: stale 20260906 row reverted (20260906b untouched), 20260906 re-recorded as emergency_fund_debt_rpcs (the file's own version, so it matches the file). Result: 163 files, 163 rows, one per version, every recorded name matches its file. Function bodies, counts of functions/triggers/indexes/constraints, fee rules, verification statuses, balances (190,237,408), ledger, transactions, groups and memberships are identical before and after. **No unresolved migrations remain.**

-- Surgical Intelligence History Hardening — remaining triggers only.
--
-- The 20260916 repair fixed group_behavior_metrics_history/trust_engine_history,
-- which had already drifted (schema change without a matching history-table
-- update) and broken silently. This migration applies the SAME proven fix —
-- explicit column lists instead of positional (OLD).*/SELECT * — to the four
-- other history triggers that still use the old pattern:
--   behavioral_metrics_history, behavioral_signals_history,
--   capacity_metrics_history, rule_definitions_history
--
-- These four are NOT currently broken — re-verified live immediately before
-- writing this migration: each history table's column count still exactly
-- matches its trigger's expected count (source columns + trailing audit
-- columns). This migration is purely preventative: it removes the same
-- latent risk (a future ALTER TABLE ADD COLUMN on the source table silently
-- aborting every subsequent UPDATE) before it can ever manifest here too.
--
-- No table gains or loses a column. No business logic, formula, scoring,
-- schema, API, event, or data model changes. Only the four trigger
-- functions' internal SQL changes — from positional to named — which is
-- functionally identical for every column that exists today. If a future
-- migration adds a column to one of these four source tables without also
-- adding it to the matching history table, the new column will simply be
-- OMITTED from that table's history (a reviewable gap) instead of aborting
-- every UPDATE (the actual production incident this whole hardening pass
-- exists to prevent from recurring).

CREATE OR REPLACE FUNCTION public.fn_behavioral_metrics_history()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  INSERT INTO behavioral_metrics_history (
    id, user_id, product_context, window_type, window_start, window_end, group_id,
    activity_frequency_score, participation_frequency, transaction_frequency_band,
    consistency_score, timing_variance, schedule_stability,
    current_streak, longest_streak, streak_strength, streak_broken_at,
    recovery_score, recovery_velocity, post_failure_stability, last_recovery_at,
    decayed_behavior_score, recency_weighted_score, decay_factor_applied, last_decay_applied_at,
    predictability_score, behavioral_variance, volatility_index, stability_score, volatility_score, equilibrium_index,
    inflow_stability, outflow_consistency,
    success_ratio, failure_ratio, recovery_ratio, ratio_trend,
    is_cold_start, cold_start_cleared_at, minimum_signals_reached,
    behavioral_class, classification_confidence, classified_at,
    idempotency_key, signals_processed, last_signal_at, created_at, updated_at, inputs_snapshot,
    valid_from, valid_to, change_reason, changed_by_job, history_id, history_recorded_at
  )
  SELECT
    OLD.id, OLD.user_id, OLD.product_context, OLD.window_type, OLD.window_start, OLD.window_end, OLD.group_id,
    OLD.activity_frequency_score, OLD.participation_frequency, OLD.transaction_frequency_band,
    OLD.consistency_score, OLD.timing_variance, OLD.schedule_stability,
    OLD.current_streak, OLD.longest_streak, OLD.streak_strength, OLD.streak_broken_at,
    OLD.recovery_score, OLD.recovery_velocity, OLD.post_failure_stability, OLD.last_recovery_at,
    OLD.decayed_behavior_score, OLD.recency_weighted_score, OLD.decay_factor_applied, OLD.last_decay_applied_at,
    OLD.predictability_score, OLD.behavioral_variance, OLD.volatility_index, OLD.stability_score, OLD.volatility_score, OLD.equilibrium_index,
    OLD.inflow_stability, OLD.outflow_consistency,
    OLD.success_ratio, OLD.failure_ratio, OLD.recovery_ratio, OLD.ratio_trend,
    OLD.is_cold_start, OLD.cold_start_cleared_at, OLD.minimum_signals_reached,
    OLD.behavioral_class, OLD.classification_confidence, OLD.classified_at,
    OLD.idempotency_key, OLD.signals_processed, OLD.last_signal_at, OLD.created_at, OLD.updated_at, OLD.inputs_snapshot,
    COALESCE(OLD.updated_at, OLD.created_at, now()), now(),
    COALESCE(current_setting('app.change_reason', true), 'metrics_recomputation'),
    COALESCE(current_setting('app.changed_by_job', true), 'behavioral_metrics_computation'),
    gen_random_uuid(), now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_behavioral_signals_history()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  INSERT INTO behavioral_signals_history (
    id, event_id, user_id, rule_id, group_id, signal_core, signal_direction, signal_source,
    event_type, product_type, intent_class, raw_signal, context_multiplier, adjusted_signal,
    saturation_applied, saturation_cap, signal_weight, last_decayed_at,
    contribution_timeliness_days, contribution_consistency_rate, amount_adherence_rate,
    auto_debit_success_rate, pre_contribution_balance_check, top_up_frequency, active_without_contribution,
    meeting_attendance_rate, notification_response_time_mins, dashboard_view_frequency,
    group_chat_post_count, voting_participation_rate, app_time_during_contribution_mins,
    payout_acceptance_speed_hours, reinvestment_rate, early_withdrawal_attempts, post_payout_large_outflow,
    payout_goal_adherence, income_contribution_correlation, emergency_buffer_usage_rate, extra_income_contribution_rate,
    debt_interference_detected, seasonal_dip_detected, referral_count, dispute_involvement_rate,
    helping_behavior_count, leadership_score, free_rider_score, peer_influence_score,
    deviation_from_personal_avg, group_velocity_trend, churn_risk_score,
    group_contribution_rate, group_cycle_completion_rate, group_default_rate, group_recovery_rate,
    group_avg_timeliness_score, group_churn_rate, cycle_completion_streak, new_member_success_rate,
    group_payout_dispute_rate, group_emergency_fund_usage_rate, free_rider_concentration, group_leader_effectiveness,
    emergency_request_frequency, emergency_fund_default_rate, contribution_rate_at_emergency, recovery_speed_after_emergency,
    slot_payment_consistency_rate, slot_payment_default_rate, slot_upgrade_behavior,
    created_at, user_default_count, user_default_rate, user_default_recovery_rate,
    utility_attempt_count, utility_failure_count, utility_failure_rate, utility_insufficient_funds_streak, utility_recovery_rate,
    idempotency_key,
    valid_from, valid_to, change_reason, changed_by_job, history_id, history_recorded_at
  )
  SELECT
    OLD.id, OLD.event_id, OLD.user_id, OLD.rule_id, OLD.group_id, OLD.signal_core, OLD.signal_direction, OLD.signal_source,
    OLD.event_type, OLD.product_type, OLD.intent_class, OLD.raw_signal, OLD.context_multiplier, OLD.adjusted_signal,
    OLD.saturation_applied, OLD.saturation_cap, OLD.signal_weight, OLD.last_decayed_at,
    OLD.contribution_timeliness_days, OLD.contribution_consistency_rate, OLD.amount_adherence_rate,
    OLD.auto_debit_success_rate, OLD.pre_contribution_balance_check, OLD.top_up_frequency, OLD.active_without_contribution,
    OLD.meeting_attendance_rate, OLD.notification_response_time_mins, OLD.dashboard_view_frequency,
    OLD.group_chat_post_count, OLD.voting_participation_rate, OLD.app_time_during_contribution_mins,
    OLD.payout_acceptance_speed_hours, OLD.reinvestment_rate, OLD.early_withdrawal_attempts, OLD.post_payout_large_outflow,
    OLD.payout_goal_adherence, OLD.income_contribution_correlation, OLD.emergency_buffer_usage_rate, OLD.extra_income_contribution_rate,
    OLD.debt_interference_detected, OLD.seasonal_dip_detected, OLD.referral_count, OLD.dispute_involvement_rate,
    OLD.helping_behavior_count, OLD.leadership_score, OLD.free_rider_score, OLD.peer_influence_score,
    OLD.deviation_from_personal_avg, OLD.group_velocity_trend, OLD.churn_risk_score,
    OLD.group_contribution_rate, OLD.group_cycle_completion_rate, OLD.group_default_rate, OLD.group_recovery_rate,
    OLD.group_avg_timeliness_score, OLD.group_churn_rate, OLD.cycle_completion_streak, OLD.new_member_success_rate,
    OLD.group_payout_dispute_rate, OLD.group_emergency_fund_usage_rate, OLD.free_rider_concentration, OLD.group_leader_effectiveness,
    OLD.emergency_request_frequency, OLD.emergency_fund_default_rate, OLD.contribution_rate_at_emergency, OLD.recovery_speed_after_emergency,
    OLD.slot_payment_consistency_rate, OLD.slot_payment_default_rate, OLD.slot_upgrade_behavior,
    OLD.created_at, OLD.user_default_count, OLD.user_default_rate, OLD.user_default_recovery_rate,
    OLD.utility_attempt_count, OLD.utility_failure_count, OLD.utility_failure_rate, OLD.utility_insufficient_funds_streak, OLD.utility_recovery_rate,
    OLD.idempotency_key,
    COALESCE(OLD.created_at, now()), now(),
    COALESCE(current_setting('app.change_reason', true), 'signal_decay_or_enrichment'),
    COALESCE(current_setting('app.changed_by_job', true), 'signal_decay_or_enrichment_pipeline'),
    gen_random_uuid(), now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_capacity_metrics_history()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  INSERT INTO capacity_metrics_history (
    id, user_id, window_type, window_start, window_end,
    total_inflow, average_inflow_size, peak_inflow_amount, inflow_frequency, inflow_frequency_band, inflow_growth_trend,
    total_outflow, average_outflow_size, peak_outflow_amount, outflow_frequency, outflow_consistency_score,
    net_cashflow, cashflow_ratio, inflow_variance, income_rhythm_score, cashflow_stability_score,
    volatility_index, volatility_band, volatility_trend, irregular_inflow_count, irregular_outflow_count,
    capacity_band, capacity_percentile, capacity_trend,
    safe_contribution_estimate, sustainable_repayment_size, financial_load_capacity, repayment_pressure_ratio, sacrifice_ratio,
    capacity_score, capacity_confidence,
    is_cold_start, cold_start_cleared_at, minimum_transactions_reached, sensitivity_level,
    idempotency_key, transactions_processed, last_transaction_at, created_at, updated_at,
    peak_balance_held, min_balance_maintained, inflow_concentration_ratio, avg_pre_credit_balance, max_lump_sum_capacity, inputs_snapshot,
    valid_from, valid_to, change_reason, changed_by_job, history_id, history_recorded_at
  )
  SELECT
    OLD.id, OLD.user_id, OLD.window_type, OLD.window_start, OLD.window_end,
    OLD.total_inflow, OLD.average_inflow_size, OLD.peak_inflow_amount, OLD.inflow_frequency, OLD.inflow_frequency_band, OLD.inflow_growth_trend,
    OLD.total_outflow, OLD.average_outflow_size, OLD.peak_outflow_amount, OLD.outflow_frequency, OLD.outflow_consistency_score,
    OLD.net_cashflow, OLD.cashflow_ratio, OLD.inflow_variance, OLD.income_rhythm_score, OLD.cashflow_stability_score,
    OLD.volatility_index, OLD.volatility_band, OLD.volatility_trend, OLD.irregular_inflow_count, OLD.irregular_outflow_count,
    OLD.capacity_band, OLD.capacity_percentile, OLD.capacity_trend,
    OLD.safe_contribution_estimate, OLD.sustainable_repayment_size, OLD.financial_load_capacity, OLD.repayment_pressure_ratio, OLD.sacrifice_ratio,
    OLD.capacity_score, OLD.capacity_confidence,
    OLD.is_cold_start, OLD.cold_start_cleared_at, OLD.minimum_transactions_reached, OLD.sensitivity_level,
    OLD.idempotency_key, OLD.transactions_processed, OLD.last_transaction_at, OLD.created_at, OLD.updated_at,
    OLD.peak_balance_held, OLD.min_balance_maintained, OLD.inflow_concentration_ratio, OLD.avg_pre_credit_balance, OLD.max_lump_sum_capacity, OLD.inputs_snapshot,
    COALESCE(OLD.updated_at, OLD.created_at, now()), now(),
    COALESCE(current_setting('app.change_reason', true), 'capacity_recomputation'),
    COALESCE(current_setting('app.changed_by_job', true), 'capacity_metrics_computation'),
    gen_random_uuid(), now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_rule_definitions_history()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  -- OLD.effective_from is already the correct valid_from for this closed
  -- version — no separate column needed the way the other tables need one.
  INSERT INTO rule_definitions_history (
    id, event_type, outcome_status, intent_class, scope, priority, risk_severity,
    effective_from, effective_until, min_kyc_tier, max_transaction_limit,
    free_rider_threshold, contribution_lookback_days, min_contribution_rate,
    signal_core, signal_value, apply_context, saturation_group, description,
    is_active, version, created_at, updated_at,
    valid_to, change_reason, changed_by_job, history_id, history_recorded_at
  )
  SELECT
    OLD.id, OLD.event_type, OLD.outcome_status, OLD.intent_class, OLD.scope, OLD.priority, OLD.risk_severity,
    OLD.effective_from, OLD.effective_until, OLD.min_kyc_tier, OLD.max_transaction_limit,
    OLD.free_rider_threshold, OLD.contribution_lookback_days, OLD.min_contribution_rate,
    OLD.signal_core, OLD.signal_value, OLD.apply_context, OLD.saturation_group, OLD.description,
    OLD.is_active, OLD.version, OLD.created_at, OLD.updated_at,
    now(),
    COALESCE(current_setting('app.change_reason', true), NULL),
    COALESCE(current_setting('app.changed_by_job', true), 'admin_rule_update'),
    gen_random_uuid(), now();

  NEW.version         := COALESCE(OLD.version, 1) + 1;
  NEW.effective_from   := now();
  NEW.effective_until  := NULL;
  NEW.updated_at        := now();
  RETURN NEW;
END;
$function$;

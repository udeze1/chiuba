-- Intelligence History / Audit-Trail Integrity Repair
--
-- ROOT CAUSE: fn_group_behavior_metrics_history() and fn_trust_engine_history()
-- copy the OLD row into their *_history table via a positional
-- `INSERT INTO ..._history SELECT (OLD).*, <6 trailing audit values>`. This
-- only works if the source table's column count matches the history table's
-- column count minus the 6 trailing audit columns. 20260909_emergency_fund_
-- debt_scoring_columns.sql appended 3 new columns to group_behavior_metrics
-- (emergency_fund_debt_events/_outstanding_amount/_penalty) and 2 new columns
-- to trust_engine (ef_debt_penalty_events_applied, ef_debt_penalty_total)
-- without adding matching columns to either history table. Every UPDATE
-- since has hit "INSERT has more expressions than target columns" inside the
-- BEFORE UPDATE trigger, which aborts the entire UPDATE statement (not just
-- the history insert) — so both the audit trail AND the live row's own
-- values have been frozen at their last successful update. The application
-- code never checked the update() call's error, so this failed completely
-- silently. Confirmed via live data: the last successful history record on
-- both tables is 2026-07-30 09:12:2x UTC, and of the rows ever previously
-- updated, ~99% have not moved since.
--
-- Confirmed NOT to affect behavioral_metrics/_history, capacity_metrics/
-- _history, behavioral_signals/_history, or rule_definitions/_history —
-- their column counts still match their trigger's expected count exactly.
-- Only group_behavior_metrics and trust_engine drifted.
--
-- FIX: (1) add the missing columns to both history tables so they can
-- actually hold the values being audited (same NOT NULL DEFAULT 0 shape as
-- the source columns — the default only ever applies to pre-existing
-- history rows that predate the Emergency Fund Debt feature, for which 0 is
-- the factually correct value: no such penalty existed yet at that point in
-- time). (2) Rewrite both trigger functions to use fully explicit column
-- lists on both sides of the INSERT instead of positional (OLD).*/SELECT *,
-- so a future ALTER TABLE ADD COLUMN on the source table can never again
-- silently break the UPDATE path — an un-mirrored new column will simply be
-- omitted from history (a visible, reviewable gap) rather than aborting
-- every future UPDATE.
--
-- No formula, scoring, ledger, payments, Group Reputation, or Cycle/Circle
-- logic is touched. No existing history row is modified or deleted —
-- append-only semantics are preserved exactly.

ALTER TABLE group_behavior_metrics_history
  ADD COLUMN IF NOT EXISTS emergency_fund_debt_events integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS emergency_fund_debt_outstanding_amount numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS emergency_fund_debt_penalty numeric NOT NULL DEFAULT 0;

ALTER TABLE trust_engine_history
  ADD COLUMN IF NOT EXISTS ef_debt_penalty_events_applied integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS ef_debt_penalty_total numeric NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.fn_group_behavior_metrics_history()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  INSERT INTO group_behavior_metrics_history (
    id, user_id, window_type, window_start, window_end,
    circles_completed, circles_active, circles_abandoned, circle_completion_rate, minimum_circles_reached,
    contributions_total, contributions_made, contributions_missed, max_consecutive_on_time, contribution_timing_score,
    groups_with_position_data, early_positions_taken, late_positions_taken, neutral_positions_taken, early_position_rate,
    groups_joined, groups_completed, groups_abandoned_count, renewal_rate, post_payout_continuation, payout_seeking_flag,
    leadership_roles_held, groups_organized, vouching_events, social_capital_score,
    recovery_events, recovery_without_escalation, recovery_after_escalation, avg_recovery_speed_days, recovery_proactivity_score,
    groups_with_data, consistency_across_groups, best_group_timing_score, worst_group_timing_score, consistency_flag,
    avg_peer_trust_score, high_trust_peer_count, circle_multiplier, diminishing_returns_active,
    commitment_score, group_behavior_score, group_trust_band, is_cold_start, minimum_group_data_reached,
    idempotency_key, computed_at, inputs_snapshot, created_at, updated_at,
    emergency_fund_debt_events, emergency_fund_debt_outstanding_amount, emergency_fund_debt_penalty,
    valid_from, valid_to, change_reason, changed_by_job, history_id, history_recorded_at
  )
  SELECT
    OLD.id, OLD.user_id, OLD.window_type, OLD.window_start, OLD.window_end,
    OLD.circles_completed, OLD.circles_active, OLD.circles_abandoned, OLD.circle_completion_rate, OLD.minimum_circles_reached,
    OLD.contributions_total, OLD.contributions_made, OLD.contributions_missed, OLD.max_consecutive_on_time, OLD.contribution_timing_score,
    OLD.groups_with_position_data, OLD.early_positions_taken, OLD.late_positions_taken, OLD.neutral_positions_taken, OLD.early_position_rate,
    OLD.groups_joined, OLD.groups_completed, OLD.groups_abandoned_count, OLD.renewal_rate, OLD.post_payout_continuation, OLD.payout_seeking_flag,
    OLD.leadership_roles_held, OLD.groups_organized, OLD.vouching_events, OLD.social_capital_score,
    OLD.recovery_events, OLD.recovery_without_escalation, OLD.recovery_after_escalation, OLD.avg_recovery_speed_days, OLD.recovery_proactivity_score,
    OLD.groups_with_data, OLD.consistency_across_groups, OLD.best_group_timing_score, OLD.worst_group_timing_score, OLD.consistency_flag,
    OLD.avg_peer_trust_score, OLD.high_trust_peer_count, OLD.circle_multiplier, OLD.diminishing_returns_active,
    OLD.commitment_score, OLD.group_behavior_score, OLD.group_trust_band, OLD.is_cold_start, OLD.minimum_group_data_reached,
    OLD.idempotency_key, OLD.computed_at, OLD.inputs_snapshot, OLD.created_at, OLD.updated_at,
    OLD.emergency_fund_debt_events, OLD.emergency_fund_debt_outstanding_amount, OLD.emergency_fund_debt_penalty,
    COALESCE(OLD.updated_at, OLD.created_at, now()), now(),
    COALESCE(current_setting('app.change_reason', true), 'group_behavior_recomputation'),
    COALESCE(current_setting('app.changed_by_job', true), 'group_behavior_metrics_computation'),
    gen_random_uuid(), now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_trust_engine_history()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  INSERT INTO trust_engine_history (
    id, user_id, window_type, window_start, window_end,
    input_consistency, input_streaks, input_recovery, input_predictability, input_stability, input_decayed_behavior,
    input_frequency, input_ratios, input_capacity_score, input_cashflow_stability, input_volatility, input_inflow_rhythm, input_financial_strength,
    behavioral_weight, capacity_weight, behavioral_score, capacity_score, raw_trust_score, trust_model_version,
    group_savings_stable, utilities_stable, inflow_rhythm_stable, cross_context_score, cross_context_bonus,
    maturity_unlocked_score, score_velocity_cap, max_rise_30_days, max_rise_90_days, max_rise_180_days, max_rise_365_days,
    velocity_cap_hit, max_single_drop,
    total_circles_completed, circle_multiplier, diminishing_returns_active,
    account_age_days, maturity_stage, maturity_stage_entered_at, maturity_stage_duration, minimum_circles_completed, behavioral_diversity_met,
    in_recovery_mode, recovery_mode_entered_at, recovery_cap, clean_cycles_after_failure, severe_violation, severe_violation_at,
    chiuba_trust_score, trust_band, risk_state, confidence_score, confidence_band, reliability_prediction, prediction_basis,
    previous_trust_score, score_delta, score_trend, score_velocity,
    group_limit, weekly_limit, early_payout, emergency_access, emergency_loan_limit,
    fraud_review_triggered, fraud_review_reason, risk_review_triggered,
    is_cold_start, cold_start_cleared_at, minimum_inputs_reached,
    display_score, display_band, display_maturity, display_message,
    idempotency_key, computed_at, computation_version, inputs_snapshot, created_at, updated_at,
    ef_debt_penalty_events_applied, ef_debt_penalty_total,
    valid_from, valid_to, change_reason, changed_by_job, history_id, history_recorded_at
  )
  SELECT
    OLD.id, OLD.user_id, OLD.window_type, OLD.window_start, OLD.window_end,
    OLD.input_consistency, OLD.input_streaks, OLD.input_recovery, OLD.input_predictability, OLD.input_stability, OLD.input_decayed_behavior,
    OLD.input_frequency, OLD.input_ratios, OLD.input_capacity_score, OLD.input_cashflow_stability, OLD.input_volatility, OLD.input_inflow_rhythm, OLD.input_financial_strength,
    OLD.behavioral_weight, OLD.capacity_weight, OLD.behavioral_score, OLD.capacity_score, OLD.raw_trust_score, OLD.trust_model_version,
    OLD.group_savings_stable, OLD.utilities_stable, OLD.inflow_rhythm_stable, OLD.cross_context_score, OLD.cross_context_bonus,
    OLD.maturity_unlocked_score, OLD.score_velocity_cap, OLD.max_rise_30_days, OLD.max_rise_90_days, OLD.max_rise_180_days, OLD.max_rise_365_days,
    OLD.velocity_cap_hit, OLD.max_single_drop,
    OLD.total_circles_completed, OLD.circle_multiplier, OLD.diminishing_returns_active,
    OLD.account_age_days, OLD.maturity_stage, OLD.maturity_stage_entered_at, OLD.maturity_stage_duration, OLD.minimum_circles_completed, OLD.behavioral_diversity_met,
    OLD.in_recovery_mode, OLD.recovery_mode_entered_at, OLD.recovery_cap, OLD.clean_cycles_after_failure, OLD.severe_violation, OLD.severe_violation_at,
    OLD.chiuba_trust_score, OLD.trust_band, OLD.risk_state, OLD.confidence_score, OLD.confidence_band, OLD.reliability_prediction, OLD.prediction_basis,
    OLD.previous_trust_score, OLD.score_delta, OLD.score_trend, OLD.score_velocity,
    OLD.group_limit, OLD.weekly_limit, OLD.early_payout, OLD.emergency_access, OLD.emergency_loan_limit,
    OLD.fraud_review_triggered, OLD.fraud_review_reason, OLD.risk_review_triggered,
    OLD.is_cold_start, OLD.cold_start_cleared_at, OLD.minimum_inputs_reached,
    OLD.display_score, OLD.display_band, OLD.display_maturity, OLD.display_message,
    OLD.idempotency_key, OLD.computed_at, OLD.computation_version, OLD.inputs_snapshot, OLD.created_at, OLD.updated_at,
    OLD.ef_debt_penalty_events_applied, OLD.ef_debt_penalty_total,
    COALESCE(OLD.updated_at, OLD.created_at, now()), now(),
    COALESCE(current_setting('app.change_reason', true), 'trust_recomputation'),
    COALESCE(current_setting('app.changed_by_job', true), 'trust_engine_computation'),
    gen_random_uuid(), now();
  RETURN NEW;
END;
$function$;

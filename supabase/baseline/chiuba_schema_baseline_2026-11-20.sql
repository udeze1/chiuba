-- CHiUBA schema baseline (SCHEMA ONLY: no data). Generated from a live catalog by scripts/generate-schema-baseline.js.
-- Source server: 17.6. Do NOT run this against an existing environment: it is for building a FRESH database. Existing environments continue from their own migration history.
SET check_function_bodies = off;
SET client_min_messages = warning;
SET search_path = public, extensions, pg_catalog;

-- ====================================================================================================
-- Extensions
-- ====================================================================================================
DO $$ BEGIN CREATE EXTENSION IF NOT EXISTS "pg_graphql" WITH SCHEMA "graphql"; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'extension pg_graphql not available here: %', SQLERRM; END $$;
DO $$ BEGIN CREATE EXTENSION IF NOT EXISTS "pg_stat_statements" WITH SCHEMA "extensions"; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'extension pg_stat_statements not available here: %', SQLERRM; END $$;
DO $$ BEGIN CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA "extensions"; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'extension pgcrypto not available here: %', SQLERRM; END $$;
DO $$ BEGIN CREATE EXTENSION IF NOT EXISTS "supabase_vault" WITH SCHEMA "vault"; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'extension supabase_vault not available here: %', SQLERRM; END $$;
DO $$ BEGIN CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA "extensions"; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'extension uuid-ossp not available here: %', SQLERRM; END $$;

-- ====================================================================================================
-- Enum types
-- ====================================================================================================
DO $$ BEGIN CREATE TYPE public."account_owner_type" AS ENUM ('user', 'group', 'system'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."account_status" AS ENUM ('active', 'frozen', 'closed'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."account_type" AS ENUM ('user_main', 'group_pool', 'group_emergency_fund', 'chiuba_operating', 'mfb_mirror', 'suspense'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."aggregate_type" AS ENUM ('user', 'group', 'system', 'emergency_fund'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."appeal_status" AS ENUM ('pending', 'under_review', 'approved', 'rejected'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."attempt_status" AS ENUM ('initiated', 'validated', 'failed', 'completed'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."behavioral_class_type" AS ENUM ('stable_saver', 'volatile_user', 'recovering_user', 'growth_stage', 'high_performer', 'cold_start'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."capacity_band_type" AS ENUM ('micro', 'low', 'mid', 'high'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."capacity_trend_type" AS ENUM ('growing', 'stable', 'declining'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."confidence_band_type" AS ENUM ('low', 'moderate', 'high', 'very_high'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."confidence_level_type" AS ENUM ('low', 'moderate', 'high', 'very_high'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."context_band_type" AS ENUM ('low', 'mid', 'high'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."contribution_frequency" AS ENUM ('weekly', 'biweekly', 'monthly', 'daily'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."display_band_type" AS ENUM ('Emerging', 'Known', 'Trusted', 'Respected', 'Elder'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."display_maturity_type" AS ENUM ('Seed', 'Observed', 'Verified', 'Trusted', 'Institutional'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."event_type" AS ENUM ('contribution_initiated', 'contribution_completed', 'contribution_reversed', 'withdrawal_initiated', 'withdrawal_completed', 'withdrawal_reversed', 'transfer_initiated', 'transfer_completed', 'transfer_reversed', 'payout_triggered', 'payout_completed', 'payout_reversed', 'emergency_fund_requested', 'emergency_fund_approved', 'emergency_fund_rejected', 'emergency_fund_credited', 'emergency_fund_disbursed', 'emergency_fund_reversed', 'fee_deducted', 'fee_reversed', 'airtime_purchase', 'bill_payment', 'group_created', 'group_joined', 'group_left', 'group_dissolved', 'account_created', 'tier_upgraded', 'tier_downgraded', 'kyc_submitted', 'kyc_approved', 'kyc_rejected', 'contribution_due', 'contribution_payment_initiated', 'contribution_processing_started', 'contribution_paid_early', 'contribution_paid_on_time', 'contribution_paid_late', 'contribution_missed', 'contribution_recovered', 'contribution_failed', 'transfer_processing_started', 'transfer_failed', 'transfer_retry_started', 'transfer_retry_completed', 'transfer_provider_timeout', 'transfer_provider_rejected', 'transfer_provider_switched', 'transfer_manual_review_required', 'utility_payment_initiated', 'utility_processing_started', 'utility_confirmed', 'utility_failed', 'utility_reversed', 'utility_retry_started', 'utility_retry_completed', 'utility_provider_timeout', 'utility_provider_rejected', 'utility_provider_switched', 'utility_manual_review_required', 'payout_requested', 'payout_processing_started', 'payout_failed', 'payout_rejected', 'payout_retry_started', 'payout_retry_completed', 'payout_provider_timeout', 'payout_provider_rejected', 'payout_provider_switched', 'payout_manual_review_required', 'group_activated', 'group_health_degraded', 'streak_milestone', 'group_frozen', 'group_unfrozen', 'account_frozen', 'account_unfrozen', 'fraud_flag_resolved', 'trust_band_changed', 'trust_score_declining', 'support_ticket_created', 'support_ticket_replied', 'support_ticket_status_updated', 'support_ticket_resolved', 'member_invited', 'member_removed', 'group_leadership_changed', 'group_cycle_completed', 'group_fully_funded', 'group_milestone_earned', 'payout_turn_approaching', 'first_transfer_completed', 'withdrawal_manual_review_required', 'large_deposit_received', 'first_transaction_completed', 'stuck_pending_transaction', 'aml_case_resolved', 'dispute_resolved', 'risk_flag_created', 'risk_flag_resolved', 'support_ticket_assigned', 'support_ticket_escalated', 'support_ticket_reopened', 'support_ticket_sla_breached', 'early_access_purchased', 'pin_changed', 'first_contribution_completed', 'first_payout_completed', 'first_savings_cycle_completed', 'identity_verification_completed', 'group_member_contributed', 'group_member_joined', 'chargeback_opened', 'payout_pool_insufficient', 'chargeback_resolved', 'biometric_setting_changed', 'security_setup_incomplete', 'support_ticket_taking_longer', 'phone_verified', 'account_reengagement_nudge', 'group_anniversary', 'membership_milestone_reached', 'contribution_recovery_encouragement', 'payout_delayed', 'money_summary_generated', 'low_balance_warning', 'utility_low_balance_predicted', 'incident_notice', 'feature_announced', 'policy_update_notice', 'kyc_incomplete_reminder', 'identity_documents_uploaded', 'device_registered', 'device_removed', 'new_device_login', 'login_new_location', 'reauth_required', 'account_restricted_pending_review', 'additional_verification_required', 'scheduled_payment_executed', 'scheduled_payment_failed', 'emergency_fund_eligible', 'invitation_sent', 'referral_reward_earned', 'referral_milestone_achieved', 'reward_earned', 'savings_goal_created', 'savings_goal_progress_milestone', 'savings_goal_completed', 'group_join_requested', 'group_join_request_resolved', 'birthday_reached', 'emergency_fund_debt_created', 'emergency_fund_covered_default', 'emergency_fund_debt_outstanding_reminder', 'emergency_fund_debt_repaid', 'emergency_fund_reserve_low', 'migration_confirmation_requested', 'migration_dispute_resolved', 'reconciliation_critical_finding', 'treasury_liquidity_critical', 'failed_login_attempt', 'otp_verification_failed', 'email_changed', 'phone_changed', 'ai_finding_created', 'ai_finding_critical', 'ai_analysis_failed', 'scheduled_job_failure_alert', 'pin_locked', 'transaction_pin_created', 'transaction_pin_changed', 'transaction_pin_reset', 'transaction_pin_locked'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."evidence_type" AS ENUM ('contribution_pattern', 'payout_behavior', 'utility_usage', 'recovery_event', 'streak_record', 'capacity_signal', 'trust_score_input', 'group_completion', 'default_event', 'kyc_upgrade'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."failure_reason" AS ENUM ('insufficient_funds', 'mfb_timeout', 'mfb_rejected', 'duplicate_transaction', 'account_frozen', 'daily_limit_exceeded', 'weekly_limit_exceeded', 'system_error', 'user_cancelled', 'manual_review_rejected'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."frequency_band_type" AS ENUM ('low', 'mid', 'high'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."friction_type_enum" AS ENUM ('retry', 'manual_review', 'extended_recovery', 'provider_switch', 'reversal'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."group_status" AS ENUM ('forming', 'active', 'paused', 'completed', 'dissolved'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."group_trust_band_type" AS ENUM ('unproven', 'emerging', 'consistent', 'reliable', 'anchor'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."group_visibility" AS ENUM ('private', 'public'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."identity_class_type" AS ENUM ('emerging', 'developing', 'established', 'trusted', 'institutional'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."intent_class" AS ENUM ('genuine_attempt', 'external_failure', 'negligent', 'deliberate_default', 'system_error', 'unknown'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."ledger_entry_type" AS ENUM ('debit', 'credit'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."maturity_stage_type" AS ENUM ('seed', 'observed', 'verified', 'trusted', 'institutional'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."member_role" AS ENUM ('leader', 'member'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."member_status" AS ENUM ('invited', 'active', 'defaulted', 'removed', 'left', 'completed', 'requested'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."notification_category_type" AS ENUM ('group_contributions', 'payouts', 'group_activity', 'low_balance', 'transaction_alerts', 'security_alerts', 'monthly_statements', 'receipts', 'promotions', 'account_verification', 'support_updates', 'system_alerts'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."notification_channel_role_type" AS ENUM ('primary', 'secondary', 'escalation'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."notification_channel_type" AS ENUM ('push', 'sms', 'whatsapp', 'email', 'in_app'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."notification_decision_status_type" AS ENUM ('generated', 'queued', 'dispatched', 'completed', 'dead_letter'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."notification_delivery_status_type" AS ENUM ('queued', 'sent', 'delivered', 'opened', 'clicked', 'failed'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."notification_priority_type" AS ENUM ('critical', 'high', 'normal', 'low'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."operation_type_enum" AS ENUM ('deposit', 'withdrawal', 'transfer', 'contribution', 'payout', 'airtime', 'bill', 'data', 'emergency_fund_repayment'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."outcome_status" AS ENUM ('success', 'failed', 'pending', 'reversed', 'partially_completed', 'recovered', 'pending_review'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."payout_order_type" AS ENUM ('automatic', 'manual'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."prediction_basis_type" AS ENUM ('streak_momentum', 'recovery_pattern', 'capacity_growth', 'insufficient_data', 'cross_context_alignment'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."product_context_type" AS ENUM ('group_savings', 'daily_utilities', 'combined'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."ratio_trend_type" AS ENUM ('improving', 'stable', 'declining'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."recovery_type_enum" AS ENUM ('self_recovered', 'admin_assisted', 'system_reversed', 'emergency_fund', 'peer_assisted', 'written_off'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."risk_severity" AS ENUM ('low', 'medium', 'high', 'critical'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."risk_state_type" AS ENUM ('new', 'stable', 'volatile', 'recovering', 'trusted'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."rule_decision" AS ENUM ('allow', 'block', 'flag', 'escalate_to_admin', 'notify_user', 'notify_group_leader', 'pause_payout_eligibility', 'flag_as_free_rider', 'downgrade_trust', 'restrict_action', 'no_action', 'flag_as_ef_reliant'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."rule_scope" AS ENUM ('group_savings', 'daily_utilities', 'kyc', 'free_rider_detection', 'all'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."score_trend_type" AS ENUM ('improving', 'stable', 'declining'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."signal_core_type" AS ENUM ('reliability', 'consistency', 'recovery', 'streaks', 'stability', 'ratios', 'engagement', 'social'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."signal_direction" AS ENUM ('positive', 'negative', 'neutral'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."signal_intent_class" AS ENUM ('good_intent', 'bad_intent', 'neutral'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."signal_product_type" AS ENUM ('group_savings', 'daily_utilities'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."signal_source" AS ENUM ('event', 'rule_engine', 'group_behavior', 'manual_review'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."social_resolution_enum" AS ENUM ('leader_waived', 'peer_covered', 'emergency_fund', 'group_vote'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."source_layer_type" AS ENUM ('behavioral_signals', 'time_based_memory', 'financial_capacity', 'trust_engine', 'group_behavior'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."suppression_reason_type" AS ENUM ('redundant_no_new_information', 'duplicate_within_dedup_window', 'preference_disabled', 'frequency_cap_reached', 'internal_event_no_user_consequence'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."trajectory_type" AS ENUM ('ascending', 'stable', 'declining', 'recovering', 'unknown'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."transaction_status" AS ENUM ('pending', 'processing', 'success', 'failed', 'reversed'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."trust_band_type" AS ENUM ('emerging', 'known', 'trusted', 'respected', 'elder'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."volatility_band_type" AS ENUM ('low', 'moderate', 'high', 'extreme'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."volatility_trend_type" AS ENUM ('improving', 'stable', 'worsening'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public."window_type" AS ENUM ('7_day', '30_day', '90_day', 'lifetime'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ====================================================================================================
-- Standalone sequences
-- ====================================================================================================

-- ====================================================================================================
-- Tables (columns, defaults, nullability, identity, generated columns)
-- ====================================================================================================
CREATE TABLE IF NOT EXISTS public."account_pins" (
  "user_id" uuid NOT NULL,
  "verifier" text NOT NULL,
  "pepper_version" smallint NOT NULL,
  "pin_version" integer DEFAULT 1 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "pin_length" smallint DEFAULT 4 NOT NULL
);
CREATE TABLE IF NOT EXISTS public."account_recovery_cases" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "opened_by_admin" uuid,
  "opened_at" timestamp with time zone DEFAULT now() NOT NULL,
  "session_id" uuid,
  "device_id" uuid,
  "device_established_in_session" boolean DEFAULT false NOT NULL,
  "required_approvals" integer DEFAULT 1 NOT NULL,
  "approvals" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "checks" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "decided_at" timestamp with time zone,
  "decided_by" uuid,
  "decision_reason" text,
  "expires_at" timestamp with time zone NOT NULL,
  "approval_valid_until" timestamp with time zone,
  "completed_at" timestamp with time zone,
  "phone_at_open" text,
  "replacement_phone" text,
  "replacement_verified_at" timestamp with time zone,
  "completion_state" text,
  "completing_started_at" timestamp with time zone,
  "applied_at" timestamp with time zone,
  "phone_after" text
);
CREATE TABLE IF NOT EXISTS public."account_transaction_pins" (
  "user_id" uuid NOT NULL,
  "verifier" text NOT NULL,
  "pepper_version" smallint NOT NULL,
  "pin_version" integer DEFAULT 1 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."accounts" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "account_number" text NOT NULL,
  "owner_id" uuid,
  "owner_type" account_owner_type NOT NULL,
  "account_type" account_type NOT NULL,
  "account_status" account_status DEFAULT 'active'::account_status NOT NULL,
  "balance" bigint DEFAULT 0 NOT NULL,
  "currency" text DEFAULT 'NGN'::text NOT NULL,
  "label" text,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "provider" text,
  "provider_reference" text
);
CREATE TABLE IF NOT EXISTS public."admin_actions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "actor_id" uuid NOT NULL,
  "action_type" text NOT NULL,
  "target_entity_type" text NOT NULL,
  "target_entity_id" uuid,
  "before_state" jsonb,
  "after_state" jsonb,
  "reason" text,
  "metadata" jsonb DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."admin_roles" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "name" text NOT NULL,
  "permissions" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."admin_users" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "role_id" uuid,
  "is_active" boolean DEFAULT true,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."ai_consumer_checkpoints" (
  "consumer_name" text NOT NULL,
  "last_event_created_at" timestamp with time zone,
  "last_event_id" uuid,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."ai_findings" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" text DEFAULT 'chiuba-main'::text NOT NULL,
  "domain" text NOT NULL,
  "finding_type" text NOT NULL,
  "severity" text NOT NULL,
  "entity_type" text,
  "entity_id" text,
  "evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "narrative" text NOT NULL,
  "recommended_action" text,
  "model_version" text,
  "prompt_version" text,
  "status" text DEFAULT 'open'::text NOT NULL,
  "related_event_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "acknowledged_by" uuid,
  "acknowledged_at" timestamp with time zone,
  "resolved_by" uuid,
  "resolved_at" timestamp with time zone,
  "resolution_notes" text
);
CREATE TABLE IF NOT EXISTS public."ai_investigation_runs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" text DEFAULT 'chiuba-main'::text NOT NULL,
  "domain" text NOT NULL,
  "trigger_type" text NOT NULL,
  "trigger_event_id" uuid,
  "status" text NOT NULL,
  "finding_id" uuid,
  "model_provider" text,
  "model_version" text,
  "input_tokens" integer,
  "output_tokens" integer,
  "latency_ms" integer,
  "error_message" text,
  "started_at" timestamp with time zone DEFAULT now() NOT NULL,
  "completed_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."aml_cases" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "case_status" text DEFAULT 'open'::text,
  "priority" integer DEFAULT 1,
  "reason" text,
  "linked_risk_score" integer,
  "assigned_to" uuid,
  "metadata" jsonb DEFAULT '{}'::jsonb,
  "created_at" timestamp without time zone DEFAULT now(),
  "updated_at" timestamp without time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."analytics_entity_map" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "event_id" uuid,
  "metric_id" uuid,
  "entity_type" text,
  "entity_id" uuid,
  "domain_type" text,
  "created_at" timestamp without time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."analytics_events" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "event_hash" text NOT NULL,
  "user_id" uuid,
  "org_id" uuid NOT NULL,
  "event_type" text NOT NULL,
  "source_layer" text NOT NULL,
  "entity_type" text,
  "entity_id" uuid,
  "metadata" jsonb DEFAULT '{}'::jsonb,
  "created_at" timestamp without time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."audit_discrepancies" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "kind" text NOT NULL,
  "source_audit_id" uuid NOT NULL,
  "attempt_action" text,
  "request_id" text,
  "correlation_id" uuid,
  "subject_user_id" uuid,
  "transaction_id" uuid,
  "transaction_status" text,
  "attempted_at" timestamp with time zone NOT NULL,
  "first_detected_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
  "detection_count" integer DEFAULT 1 NOT NULL,
  "status" text DEFAULT 'open'::text NOT NULL,
  "investigator_id" uuid,
  "resolution" text,
  "resolution_note" text,
  "resolved_by" uuid,
  "resolved_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."audit_logs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid,
  "action" text NOT NULL,
  "entity_type" text,
  "entity_id" uuid,
  "metadata" jsonb DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "actor_type" text,
  "actor_id" uuid,
  "outcome" text,
  "correlation_id" uuid,
  "request_id" text,
  "source" text,
  "transaction_id" uuid,
  "reason" text,
  "before_state" jsonb,
  "after_state" jsonb
);
CREATE TABLE IF NOT EXISTS public."auth_session_proofs" (
  "session_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "otp_verified_at" timestamp with time zone,
  "pin_verified_at" timestamp with time zone,
  "pin_version" integer,
  "device_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "login_pin_guard" jsonb
);
CREATE TABLE IF NOT EXISTS public."authentication" (
  "user_id" uuid NOT NULL,
  "password_hash" text,
  "otp_enabled" boolean DEFAULT false,
  "biometric_enabled" boolean DEFAULT false,
  "last_password_change" timestamp without time zone,
  "recovery_email" text,
  "recovery_phone" text
);
CREATE TABLE IF NOT EXISTS public."behavioral_metrics" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "product_context" product_context_type NOT NULL,
  "window_type" window_type NOT NULL,
  "window_start" timestamp with time zone NOT NULL,
  "window_end" timestamp with time zone NOT NULL,
  "group_id" uuid,
  "activity_frequency_score" numeric DEFAULT 0,
  "participation_frequency" numeric DEFAULT 0,
  "transaction_frequency_band" frequency_band_type,
  "consistency_score" numeric DEFAULT 0,
  "timing_variance" numeric DEFAULT 0,
  "schedule_stability" numeric DEFAULT 0,
  "current_streak" integer DEFAULT 0,
  "longest_streak" integer DEFAULT 0,
  "streak_strength" numeric DEFAULT 0,
  "streak_broken_at" timestamp with time zone,
  "recovery_score" numeric DEFAULT 0,
  "recovery_velocity" numeric DEFAULT 0,
  "post_failure_stability" numeric DEFAULT 0,
  "last_recovery_at" timestamp with time zone,
  "decayed_behavior_score" numeric DEFAULT 0,
  "recency_weighted_score" numeric DEFAULT 0,
  "decay_factor_applied" numeric DEFAULT 1.0,
  "last_decay_applied_at" timestamp with time zone,
  "predictability_score" numeric DEFAULT 0,
  "behavioral_variance" numeric DEFAULT 0,
  "volatility_index" numeric DEFAULT 0,
  "stability_score" numeric DEFAULT 0,
  "volatility_score" numeric DEFAULT 0,
  "equilibrium_index" numeric DEFAULT 0,
  "inflow_stability" numeric DEFAULT 0,
  "outflow_consistency" numeric DEFAULT 0,
  "success_ratio" numeric DEFAULT 0,
  "failure_ratio" numeric DEFAULT 0,
  "recovery_ratio" numeric DEFAULT 0,
  "ratio_trend" ratio_trend_type,
  "is_cold_start" boolean DEFAULT true,
  "cold_start_cleared_at" timestamp with time zone,
  "minimum_signals_reached" boolean DEFAULT false,
  "behavioral_class" behavioral_class_type,
  "classification_confidence" numeric DEFAULT 0,
  "classified_at" timestamp with time zone,
  "idempotency_key" text,
  "signals_processed" integer DEFAULT 0,
  "last_signal_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "inputs_snapshot" jsonb
);
CREATE TABLE IF NOT EXISTS public."behavioral_metrics_history" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "product_context" product_context_type NOT NULL,
  "window_type" window_type NOT NULL,
  "window_start" timestamp with time zone NOT NULL,
  "window_end" timestamp with time zone NOT NULL,
  "group_id" uuid,
  "activity_frequency_score" numeric,
  "participation_frequency" numeric,
  "transaction_frequency_band" frequency_band_type,
  "consistency_score" numeric,
  "timing_variance" numeric,
  "schedule_stability" numeric,
  "current_streak" integer,
  "longest_streak" integer,
  "streak_strength" numeric,
  "streak_broken_at" timestamp with time zone,
  "recovery_score" numeric,
  "recovery_velocity" numeric,
  "post_failure_stability" numeric,
  "last_recovery_at" timestamp with time zone,
  "decayed_behavior_score" numeric,
  "recency_weighted_score" numeric,
  "decay_factor_applied" numeric,
  "last_decay_applied_at" timestamp with time zone,
  "predictability_score" numeric,
  "behavioral_variance" numeric,
  "volatility_index" numeric,
  "stability_score" numeric,
  "volatility_score" numeric,
  "equilibrium_index" numeric,
  "inflow_stability" numeric,
  "outflow_consistency" numeric,
  "success_ratio" numeric,
  "failure_ratio" numeric,
  "recovery_ratio" numeric,
  "ratio_trend" ratio_trend_type,
  "is_cold_start" boolean,
  "cold_start_cleared_at" timestamp with time zone,
  "minimum_signals_reached" boolean,
  "behavioral_class" behavioral_class_type,
  "classification_confidence" numeric,
  "classified_at" timestamp with time zone,
  "idempotency_key" text,
  "signals_processed" integer,
  "last_signal_at" timestamp with time zone,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone,
  "inputs_snapshot" jsonb,
  "valid_from" timestamp with time zone NOT NULL,
  "valid_to" timestamp with time zone NOT NULL,
  "change_reason" text,
  "changed_by_job" text,
  "history_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "history_recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."behavioral_signals" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "event_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "rule_id" uuid NOT NULL,
  "group_id" uuid,
  "signal_core" signal_core_type NOT NULL,
  "signal_direction" signal_direction NOT NULL,
  "signal_source" signal_source DEFAULT 'rule_engine'::signal_source NOT NULL,
  "event_type" event_type NOT NULL,
  "product_type" signal_product_type NOT NULL,
  "intent_class" signal_intent_class NOT NULL,
  "raw_signal" numeric NOT NULL,
  "context_multiplier" numeric DEFAULT 1.0 NOT NULL,
  "adjusted_signal" numeric NOT NULL,
  "saturation_applied" boolean DEFAULT false,
  "saturation_cap" numeric,
  "signal_weight" numeric DEFAULT 1.0,
  "last_decayed_at" timestamp with time zone,
  "contribution_timeliness_days" numeric,
  "contribution_consistency_rate" numeric,
  "amount_adherence_rate" numeric,
  "auto_debit_success_rate" numeric,
  "pre_contribution_balance_check" boolean,
  "top_up_frequency" integer,
  "active_without_contribution" boolean DEFAULT false,
  "meeting_attendance_rate" numeric,
  "notification_response_time_mins" integer,
  "dashboard_view_frequency" integer,
  "group_chat_post_count" integer,
  "voting_participation_rate" numeric,
  "app_time_during_contribution_mins" integer,
  "payout_acceptance_speed_hours" numeric,
  "reinvestment_rate" numeric,
  "early_withdrawal_attempts" integer DEFAULT 0,
  "post_payout_large_outflow" boolean DEFAULT false,
  "payout_goal_adherence" boolean,
  "income_contribution_correlation" numeric,
  "emergency_buffer_usage_rate" numeric,
  "extra_income_contribution_rate" numeric,
  "debt_interference_detected" boolean DEFAULT false,
  "seasonal_dip_detected" boolean DEFAULT false,
  "referral_count" integer DEFAULT 0,
  "dispute_involvement_rate" numeric,
  "helping_behavior_count" integer DEFAULT 0,
  "leadership_score" numeric,
  "free_rider_score" numeric,
  "peer_influence_score" numeric,
  "deviation_from_personal_avg" numeric,
  "group_velocity_trend" numeric,
  "churn_risk_score" numeric,
  "group_contribution_rate" numeric,
  "group_cycle_completion_rate" numeric,
  "group_default_rate" numeric,
  "group_recovery_rate" numeric,
  "group_avg_timeliness_score" numeric,
  "group_churn_rate" numeric,
  "cycle_completion_streak" integer DEFAULT 0,
  "new_member_success_rate" numeric,
  "group_payout_dispute_rate" numeric,
  "group_emergency_fund_usage_rate" numeric,
  "free_rider_concentration" numeric,
  "group_leader_effectiveness" numeric,
  "emergency_request_frequency" integer DEFAULT 0,
  "emergency_fund_default_rate" numeric,
  "contribution_rate_at_emergency" numeric,
  "recovery_speed_after_emergency" numeric,
  "slot_payment_consistency_rate" numeric,
  "slot_payment_default_rate" numeric,
  "slot_upgrade_behavior" boolean DEFAULT false,
  "created_at" timestamp with time zone DEFAULT now(),
  "user_default_count" integer DEFAULT 0,
  "user_default_rate" numeric,
  "user_default_recovery_rate" numeric,
  "utility_attempt_count" integer DEFAULT 0,
  "utility_failure_count" integer DEFAULT 0,
  "utility_failure_rate" numeric,
  "utility_insufficient_funds_streak" integer DEFAULT 0,
  "utility_recovery_rate" numeric,
  "idempotency_key" text
);
CREATE TABLE IF NOT EXISTS public."behavioral_signals_history" (
  "id" uuid NOT NULL,
  "event_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "rule_id" uuid NOT NULL,
  "group_id" uuid,
  "signal_core" signal_core_type NOT NULL,
  "signal_direction" signal_direction NOT NULL,
  "signal_source" signal_source NOT NULL,
  "event_type" event_type NOT NULL,
  "product_type" signal_product_type NOT NULL,
  "intent_class" signal_intent_class NOT NULL,
  "raw_signal" numeric NOT NULL,
  "context_multiplier" numeric NOT NULL,
  "adjusted_signal" numeric NOT NULL,
  "saturation_applied" boolean,
  "saturation_cap" numeric,
  "signal_weight" numeric,
  "last_decayed_at" timestamp with time zone,
  "contribution_timeliness_days" numeric,
  "contribution_consistency_rate" numeric,
  "amount_adherence_rate" numeric,
  "auto_debit_success_rate" numeric,
  "pre_contribution_balance_check" boolean,
  "top_up_frequency" integer,
  "active_without_contribution" boolean,
  "meeting_attendance_rate" numeric,
  "notification_response_time_mins" integer,
  "dashboard_view_frequency" integer,
  "group_chat_post_count" integer,
  "voting_participation_rate" numeric,
  "app_time_during_contribution_mins" integer,
  "payout_acceptance_speed_hours" numeric,
  "reinvestment_rate" numeric,
  "early_withdrawal_attempts" integer,
  "post_payout_large_outflow" boolean,
  "payout_goal_adherence" boolean,
  "income_contribution_correlation" numeric,
  "emergency_buffer_usage_rate" numeric,
  "extra_income_contribution_rate" numeric,
  "debt_interference_detected" boolean,
  "seasonal_dip_detected" boolean,
  "referral_count" integer,
  "dispute_involvement_rate" numeric,
  "helping_behavior_count" integer,
  "leadership_score" numeric,
  "free_rider_score" numeric,
  "peer_influence_score" numeric,
  "deviation_from_personal_avg" numeric,
  "group_velocity_trend" numeric,
  "churn_risk_score" numeric,
  "group_contribution_rate" numeric,
  "group_cycle_completion_rate" numeric,
  "group_default_rate" numeric,
  "group_recovery_rate" numeric,
  "group_avg_timeliness_score" numeric,
  "group_churn_rate" numeric,
  "cycle_completion_streak" integer,
  "new_member_success_rate" numeric,
  "group_payout_dispute_rate" numeric,
  "group_emergency_fund_usage_rate" numeric,
  "free_rider_concentration" numeric,
  "group_leader_effectiveness" numeric,
  "emergency_request_frequency" integer,
  "emergency_fund_default_rate" numeric,
  "contribution_rate_at_emergency" numeric,
  "recovery_speed_after_emergency" numeric,
  "slot_payment_consistency_rate" numeric,
  "slot_payment_default_rate" numeric,
  "slot_upgrade_behavior" boolean,
  "created_at" timestamp with time zone,
  "user_default_count" integer,
  "user_default_rate" numeric,
  "user_default_recovery_rate" numeric,
  "utility_attempt_count" integer,
  "utility_failure_count" integer,
  "utility_failure_rate" numeric,
  "utility_insufficient_funds_streak" integer,
  "utility_recovery_rate" numeric,
  "idempotency_key" text,
  "valid_from" timestamp with time zone NOT NULL,
  "valid_to" timestamp with time zone NOT NULL,
  "change_reason" text,
  "changed_by_job" text,
  "history_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "history_recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."bvn_checks" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid,
  "provider" text,
  "bvn_hash" text,
  "match_score" numeric,
  "status" text,
  "checked_at" timestamp without time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."capacity_metrics" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "window_type" window_type NOT NULL,
  "window_start" timestamp with time zone NOT NULL,
  "window_end" timestamp with time zone NOT NULL,
  "total_inflow" numeric DEFAULT 0,
  "average_inflow_size" numeric DEFAULT 0,
  "peak_inflow_amount" numeric DEFAULT 0,
  "inflow_frequency" integer DEFAULT 0,
  "inflow_frequency_band" frequency_band_type,
  "inflow_growth_trend" capacity_trend_type,
  "total_outflow" numeric DEFAULT 0,
  "average_outflow_size" numeric DEFAULT 0,
  "peak_outflow_amount" numeric DEFAULT 0,
  "outflow_frequency" integer DEFAULT 0,
  "outflow_consistency_score" numeric DEFAULT 0,
  "net_cashflow" numeric DEFAULT 0,
  "cashflow_ratio" numeric DEFAULT 0,
  "inflow_variance" numeric DEFAULT 0,
  "income_rhythm_score" numeric DEFAULT 0,
  "cashflow_stability_score" numeric DEFAULT 0,
  "volatility_index" numeric DEFAULT 0,
  "volatility_band" volatility_band_type,
  "volatility_trend" volatility_trend_type,
  "irregular_inflow_count" integer DEFAULT 0,
  "irregular_outflow_count" integer DEFAULT 0,
  "capacity_band" capacity_band_type,
  "capacity_percentile" numeric DEFAULT 0,
  "capacity_trend" capacity_trend_type,
  "safe_contribution_estimate" numeric DEFAULT 0,
  "sustainable_repayment_size" numeric DEFAULT 0,
  "financial_load_capacity" numeric DEFAULT 0,
  "repayment_pressure_ratio" numeric DEFAULT 0,
  "sacrifice_ratio" numeric DEFAULT 0,
  "capacity_score" numeric DEFAULT 0,
  "capacity_confidence" numeric DEFAULT 0,
  "is_cold_start" boolean DEFAULT true,
  "cold_start_cleared_at" timestamp with time zone,
  "minimum_transactions_reached" boolean DEFAULT false,
  "sensitivity_level" text DEFAULT 'high'::text,
  "idempotency_key" text,
  "transactions_processed" integer DEFAULT 0,
  "last_transaction_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "peak_balance_held" bigint,
  "min_balance_maintained" bigint,
  "inflow_concentration_ratio" numeric,
  "avg_pre_credit_balance" numeric,
  "max_lump_sum_capacity" bigint,
  "inputs_snapshot" jsonb
);
CREATE TABLE IF NOT EXISTS public."capacity_metrics_history" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "window_type" window_type NOT NULL,
  "window_start" timestamp with time zone NOT NULL,
  "window_end" timestamp with time zone NOT NULL,
  "total_inflow" numeric,
  "average_inflow_size" numeric,
  "peak_inflow_amount" numeric,
  "inflow_frequency" integer,
  "inflow_frequency_band" frequency_band_type,
  "inflow_growth_trend" capacity_trend_type,
  "total_outflow" numeric,
  "average_outflow_size" numeric,
  "peak_outflow_amount" numeric,
  "outflow_frequency" integer,
  "outflow_consistency_score" numeric,
  "net_cashflow" numeric,
  "cashflow_ratio" numeric,
  "inflow_variance" numeric,
  "income_rhythm_score" numeric,
  "cashflow_stability_score" numeric,
  "volatility_index" numeric,
  "volatility_band" volatility_band_type,
  "volatility_trend" volatility_trend_type,
  "irregular_inflow_count" integer,
  "irregular_outflow_count" integer,
  "capacity_band" capacity_band_type,
  "capacity_percentile" numeric,
  "capacity_trend" capacity_trend_type,
  "safe_contribution_estimate" numeric,
  "sustainable_repayment_size" numeric,
  "financial_load_capacity" numeric,
  "repayment_pressure_ratio" numeric,
  "sacrifice_ratio" numeric,
  "capacity_score" numeric,
  "capacity_confidence" numeric,
  "is_cold_start" boolean,
  "cold_start_cleared_at" timestamp with time zone,
  "minimum_transactions_reached" boolean,
  "sensitivity_level" text,
  "idempotency_key" text,
  "transactions_processed" integer,
  "last_transaction_at" timestamp with time zone,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone,
  "peak_balance_held" bigint,
  "min_balance_maintained" bigint,
  "inflow_concentration_ratio" numeric,
  "avg_pre_credit_balance" numeric,
  "max_lump_sum_capacity" bigint,
  "inputs_snapshot" jsonb,
  "valid_from" timestamp with time zone NOT NULL,
  "valid_to" timestamp with time zone NOT NULL,
  "change_reason" text,
  "changed_by_job" text,
  "history_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "history_recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."capital_deployments" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "capital_lot_id" uuid NOT NULL,
  "debit_ledger_entry_id" uuid NOT NULL,
  "transaction_id" uuid NOT NULL,
  "account_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "amount_allocated" numeric NOT NULL,
  "dwell_time_seconds" numeric NOT NULL,
  "destination_classification" text NOT NULL,
  "destination_subclass" text,
  "deployed_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."capital_intelligence_cursor" (
  "account_id" uuid NOT NULL,
  "last_processed_entry_id" uuid,
  "last_processed_entry_created_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."capital_lots" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "account_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "ledger_entry_id" uuid NOT NULL,
  "transaction_id" uuid NOT NULL,
  "source_classification" text NOT NULL,
  "original_amount" numeric NOT NULL,
  "remaining_amount" numeric NOT NULL,
  "currency" text DEFAULT 'NGN'::text NOT NULL,
  "credited_at" timestamp with time zone NOT NULL,
  "is_fully_consumed" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."capital_retention_metrics" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "window_type" window_type NOT NULL,
  "avg_dwell_time_seconds" numeric,
  "median_dwell_time_seconds" numeric,
  "p90_dwell_time_seconds" numeric,
  "pct_retained_7d" numeric,
  "pct_retained_30d" numeric,
  "deployment_velocity" numeric,
  "deployment_fragmentation_index" numeric,
  "total_capital_in" numeric DEFAULT 0 NOT NULL,
  "total_capital_deployed" numeric DEFAULT 0 NOT NULL,
  "total_capital_retained" numeric DEFAULT 0 NOT NULL,
  "reversed_deployment_count" integer DEFAULT 0 NOT NULL,
  "reversed_deployment_amount" numeric DEFAULT 0 NOT NULL,
  "computed_at" timestamp with time zone DEFAULT now() NOT NULL,
  "idempotency_key" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."chargeback_cases" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "ticket_id" uuid,
  "transaction_id" uuid NOT NULL,
  "amount" numeric,
  "status" text DEFAULT 'pending'::text,
  "resolution_notes" text,
  "resolved_by" uuid,
  "created_at" timestamp with time zone DEFAULT now(),
  "resolved_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."community_intelligence" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "insight_type" text,
  "insight" text,
  "confidence_score" numeric,
  "created_at" timestamp without time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."community_metrics" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "group_id" uuid NOT NULL,
  "date_bucket" date NOT NULL,
  "active_groups" integer DEFAULT 0,
  "completed_groups" integer DEFAULT 0,
  "failed_groups" integer DEFAULT 0,
  "default_rate" numeric DEFAULT 0,
  "contribution_consistency" numeric DEFAULT 0,
  "cycle_completion_rate" numeric DEFAULT 0,
  "region" text,
  "created_at" timestamp without time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."company_financials" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "month" date NOT NULL,
  "cash_balance" numeric(16,2),
  "operating_expenses" numeric(16,2),
  "forecast_revenue" numeric(16,2),
  "forecast_expenses" numeric(16,2),
  "notes" text,
  "entered_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."compliance_tracking" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "regulation_type" text,
  "status" text,
  "notes" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."consent_records" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "consent_type" text NOT NULL,
  "accepted" boolean DEFAULT true NOT NULL,
  "source" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "policy_version" text,
  "ip_address" text,
  "device_id" text,
  "accepted_at" timestamp with time zone DEFAULT now(),
  "withdrawn_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."context_bands" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "band" context_band_type NOT NULL,
  "avg_contribution" numeric,
  "percentile" numeric,
  "positive_multiplier" numeric DEFAULT 1.0,
  "negative_multiplier" numeric DEFAULT 1.0,
  "calculated_at" timestamp with time zone DEFAULT now(),
  "expires_at" timestamp with time zone DEFAULT (now() + '30 days'::interval),
  "is_current" boolean DEFAULT true,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."cross_account_signals" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "signal_type" text NOT NULL,
  "primary_user_id" uuid NOT NULL,
  "related_user_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
  "confidence" numeric NOT NULL,
  "evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "window_start" timestamp with time zone,
  "window_end" timestamp with time zone,
  "detected_at" timestamp with time zone DEFAULT now() NOT NULL,
  "idempotency_key" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."data_retention_policies" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "data_type" text,
  "retention_period_days" integer,
  "action_on_expiry" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "data_class" text,
  "minimum_retention_days" integer,
  "provisional" boolean DEFAULT true NOT NULL,
  "legal_review_status" text DEFAULT 'unconfirmed'::text NOT NULL,
  "personal_data" boolean DEFAULT false NOT NULL,
  "notes" text,
  "updated_by" uuid,
  "updated_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."decision_snapshot_candidates" (
  "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "snapshot_id" uuid NOT NULL,
  "subject_user_id" uuid NOT NULL,
  "member_id" uuid,
  "eligible" boolean NOT NULL,
  "exclusion_reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "inputs" jsonb NOT NULL,
  "criteria" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "draw_key" jsonb,
  "rank" integer
);
CREATE TABLE IF NOT EXISTS public."decision_snapshot_failures" (
  "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "decision_key" text,
  "decision_type" text,
  "source_table" text,
  "sqlstate" text,
  "error_message" text,
  "created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."decision_snapshot_links" (
  "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "from_snapshot_id" uuid NOT NULL,
  "to_snapshot_id" uuid,
  "link_type" text NOT NULL,
  "note" text,
  "actor_id" uuid,
  "created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."decision_snapshots" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "decision_key" text NOT NULL,
  "category" text NOT NULL,
  "decision_type" text NOT NULL,
  "subject_user_id" uuid,
  "group_id" uuid,
  "rotation_number" integer,
  "cycle_number" integer,
  "decided_at" timestamp with time zone NOT NULL,
  "outcome" text NOT NULL,
  "outcome_detail" jsonb NOT NULL,
  "inputs" jsonb NOT NULL,
  "evidence_refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "engine_version" text NOT NULL,
  "policy_versions" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "thresholds" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "reason_codes" text[] NOT NULL,
  "explanation" text NOT NULL,
  "missing_evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "source_timestamps" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "responsible_process" text NOT NULL,
  "inputs_hash" text NOT NULL,
  "recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  "db_txid" bigint DEFAULT txid_current() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."declared_intents" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "transaction_id" uuid,
  "declared_purpose" text NOT NULL,
  "declared_amount" numeric,
  "target_date" date,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "source" text DEFAULT 'user_declared'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."device_request_nonces" (
  "nonce" text NOT NULL,
  "user_id" uuid,
  "purpose" text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."device_tokens" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "platform" text NOT NULL,
  "token" text NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "release_secret_hash" text
);
CREATE TABLE IF NOT EXISTS public."devices" (
  "device_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "device_fingerprint" text NOT NULL,
  "device_type" text,
  "os_version" text,
  "last_seen" timestamp without time zone DEFAULT now(),
  "trusted" boolean DEFAULT false,
  "created_at" timestamp without time zone DEFAULT now(),
  "public_key" text,
  "is_bound" boolean DEFAULT false NOT NULL,
  "activated_at" timestamp with time zone,
  "activation_kind" text,
  "unbound_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."dispute_actions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "dispute_id" uuid NOT NULL,
  "action_type" text NOT NULL,
  "actor_id" uuid,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."disputes" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "transaction_id" uuid,
  "group_id" uuid,
  "status" text DEFAULT 'open'::text NOT NULL,
  "priority" text DEFAULT 'medium'::text,
  "description" text,
  "assigned_to" uuid,
  "resolution" text,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."erasure_operations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "subject_user_id" uuid NOT NULL,
  "status" text NOT NULL,
  "blocked_reasons" text[],
  "requested_by" uuid NOT NULL,
  "approved_by" uuid,
  "reason" text NOT NULL,
  "plan" jsonb,
  "result" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "completed_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."event_metric_lineage" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "event_id" uuid NOT NULL,
  "metric_table" text NOT NULL,
  "metric_id" uuid,
  "transformation_type" text,
  "created_at" timestamp without time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."events" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "event_type" event_type NOT NULL,
  "aggregate_id" uuid NOT NULL,
  "aggregate_type" aggregate_type NOT NULL,
  "transaction_id" uuid,
  "payload" jsonb NOT NULL,
  "hash" text NOT NULL,
  "previous_hash" text NOT NULL,
  "initiated_by" uuid,
  "created_at" timestamp with time zone DEFAULT now(),
  "amount" numeric,
  "currency" text,
  "status" text,
  "correlation_id" uuid,
  "event_version" integer DEFAULT 1,
  "source" text,
  "destination_id" uuid,
  "processed_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."evidence_capture_failures" (
  "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "source_table" text NOT NULL,
  "source_pk" text NOT NULL,
  "operation" text NOT NULL,
  "failed_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  "sqlstate" text,
  "error_message" text,
  "attempted_event" jsonb,
  "db_txid" bigint DEFAULT txid_current(),
  "statement_at" timestamp with time zone DEFAULT statement_timestamp()
);
CREATE TABLE IF NOT EXISTS public."evidence_divergence_findings" (
  "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "run_id" uuid NOT NULL,
  "found_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  "source_table" text NOT NULL,
  "source_pk" text NOT NULL,
  "kind" text NOT NULL,
  "expected" jsonb,
  "observed" jsonb,
  "last_event_seq" bigint,
  "failure_id" bigint
);
CREATE TABLE IF NOT EXISTS public."experiment_assignments" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "experiment_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "variant_key" text NOT NULL,
  "assigned_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."experiment_results" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "experiment_id" uuid NOT NULL,
  "variant_key" text NOT NULL,
  "date_bucket" date NOT NULL,
  "participants" integer DEFAULT 0,
  "conversions" integer DEFAULT 0,
  "conversion_rate" numeric DEFAULT 0,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."experiments" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "status" text DEFAULT 'draft'::text NOT NULL,
  "variants" jsonb NOT NULL,
  "started_at" timestamp with time zone,
  "ended_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now(),
  "conversion_event_type" text
);
CREATE TABLE IF NOT EXISTS public."external_statements" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "source" text NOT NULL,
  "external_reference" text NOT NULL,
  "transaction_id" uuid,
  "amount" bigint NOT NULL,
  "currency" text DEFAULT 'NGN'::text,
  "status" text,
  "raw_payload" jsonb DEFAULT '{}'::jsonb,
  "transaction_date" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."failure_attribution_corrections" (
  "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "attribution_id" bigint NOT NULL,
  "kind" text NOT NULL,
  "new_cause" text,
  "reason" text NOT NULL,
  "evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "signal_ref" text,
  "supersedes_id" bigint,
  "recorded_by" uuid NOT NULL,
  "recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  "idempotency_key" text NOT NULL
);
CREATE TABLE IF NOT EXISTS public."failure_attributions" (
  "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "transaction_id" uuid NOT NULL,
  "subject_type" text DEFAULT 'transaction'::text NOT NULL,
  "action" text DEFAULT 'record'::text NOT NULL,
  "confirms_id" bigint,
  "cause" text NOT NULL,
  "basis" text NOT NULL,
  "reason" text,
  "evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "recorded_by" uuid,
  "recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  "supersedes_id" bigint,
  "idempotency_key" text NOT NULL,
  "conflict_basis_id" bigint
);
CREATE TABLE IF NOT EXISTS public."fee_rules" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "applies_to" text NOT NULL,
  "fee_type" text NOT NULL,
  "config" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."financial_identities" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "identity_class" identity_class_type NOT NULL,
  "confidence_level" confidence_level_type NOT NULL,
  "trajectory" trajectory_type NOT NULL,
  "reputation_strength" numeric(5,2) DEFAULT 0,
  "trust_score_at_computation" numeric DEFAULT 0,
  "trust_band_at_computation" text,
  "total_groups_joined" integer DEFAULT 0,
  "total_circles_completed" integer DEFAULT 0,
  "active_group_count" integer DEFAULT 0,
  "identity_age_days" integer DEFAULT 0,
  "identity_version" integer DEFAULT 1,
  "first_established_at" timestamp with time zone,
  "last_recomputed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "fraud_risk_score" numeric DEFAULT 0,
  "gaming_detected" boolean DEFAULT false,
  "anomaly_flag" boolean DEFAULT false,
  "recomputation_trigger" text,
  "prediction_accuracy_score" numeric DEFAULT 0
);
CREATE TABLE IF NOT EXISTS public."financial_identity_evidence" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "financial_identity_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "source_layer" source_layer_type NOT NULL,
  "evidence_type" evidence_type NOT NULL,
  "evidence_reference" uuid,
  "evidence_score" numeric(8,2) DEFAULT 0,
  "recorded_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."financial_identity_history" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "previous_identity_class" identity_class_type,
  "new_identity_class" identity_class_type NOT NULL,
  "previous_trajectory" trajectory_type,
  "new_trajectory" trajectory_type,
  "previous_trust_score" numeric DEFAULT 0,
  "new_trust_score" numeric DEFAULT 0,
  "change_reason" text,
  "effective_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."financial_identity_snapshots" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "identity_class" identity_class_type,
  "confidence_level" confidence_level_type,
  "trajectory" trajectory_type,
  "reputation_strength" numeric(5,2),
  "trust_score" numeric DEFAULT 0,
  "circles_completed" integer DEFAULT 0,
  "snapshot_date" date NOT NULL,
  "idempotency_key" text,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."financial_identity_traits" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "financial_identity_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "trait_name" text NOT NULL,
  "trait_value" numeric(5,2) DEFAULT 0,
  "confidence" numeric(5,2) DEFAULT 0,
  "calculated_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."financial_intelligence" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "driver_type" text,
  "insight" text,
  "confidence_score" numeric,
  "created_at" timestamp without time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."financial_metrics" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "date_bucket" date NOT NULL,
  "transaction_volume" numeric DEFAULT 0,
  "transaction_count" integer DEFAULT 0,
  "deposits" numeric DEFAULT 0,
  "withdrawals" numeric DEFAULT 0,
  "savings_contributions" numeric DEFAULT 0,
  "rosca_contributions" numeric DEFAULT 0,
  "revenue" numeric DEFAULT 0,
  "product_type" text,
  "created_at" timestamp without time zone DEFAULT now(),
  "failed_count" integer DEFAULT 0,
  "reversed_count" integer DEFAULT 0,
  "success_rate" numeric(5,4) DEFAULT 0,
  "utility_volume" numeric(15,2) DEFAULT 0,
  "transfer_volume" numeric(15,2) DEFAULT 0
);
CREATE TABLE IF NOT EXISTS public."founder_positions" (
  "position" text NOT NULL,
  "admin_user_id" uuid,
  "status" text DEFAULT 'unassigned'::text NOT NULL,
  "assigned_at" timestamp with time zone,
  "assigned_by" uuid,
  "note" text
);
CREATE TABLE IF NOT EXISTS public."fraud_flags" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "flag_type" text NOT NULL,
  "severity" integer DEFAULT 1,
  "status" text DEFAULT 'open'::text,
  "linked_risk_score" integer,
  "metadata" jsonb DEFAULT '{}'::jsonb,
  "created_at" timestamp without time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."group_admin_actions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "group_id" uuid NOT NULL,
  "action_type" text NOT NULL,
  "before_state" jsonb,
  "after_state" jsonb,
  "reason" text,
  "actor_id" uuid,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."group_admin_state" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "group_id" uuid NOT NULL,
  "status" text DEFAULT 'active'::text NOT NULL,
  "leader_id" uuid,
  "completion_rate" numeric DEFAULT 0,
  "missed_contributions_count" integer DEFAULT 0,
  "updated_by" uuid,
  "updated_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."group_behavior_metrics" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "window_type" window_type NOT NULL,
  "window_start" timestamp with time zone NOT NULL,
  "window_end" timestamp with time zone NOT NULL,
  "circles_completed" integer DEFAULT 0 NOT NULL,
  "circles_active" integer DEFAULT 0 NOT NULL,
  "circles_abandoned" integer DEFAULT 0 NOT NULL,
  "circle_completion_rate" numeric DEFAULT 0 NOT NULL,
  "minimum_circles_reached" boolean DEFAULT false NOT NULL,
  "contributions_total" integer DEFAULT 0 NOT NULL,
  "contributions_made" integer DEFAULT 0 NOT NULL,
  "contributions_missed" integer DEFAULT 0 NOT NULL,
  "max_consecutive_on_time" integer DEFAULT 0 NOT NULL,
  "contribution_timing_score" numeric DEFAULT 0 NOT NULL,
  "groups_with_position_data" integer DEFAULT 0 NOT NULL,
  "early_positions_taken" integer DEFAULT 0 NOT NULL,
  "late_positions_taken" integer DEFAULT 0 NOT NULL,
  "neutral_positions_taken" integer DEFAULT 0 NOT NULL,
  "early_position_rate" numeric,
  "groups_joined" integer DEFAULT 0 NOT NULL,
  "groups_completed" integer DEFAULT 0 NOT NULL,
  "groups_abandoned_count" integer DEFAULT 0 NOT NULL,
  "renewal_rate" numeric DEFAULT 0 NOT NULL,
  "post_payout_continuation" boolean DEFAULT false NOT NULL,
  "payout_seeking_flag" boolean DEFAULT false NOT NULL,
  "leadership_roles_held" integer DEFAULT 0 NOT NULL,
  "groups_organized" integer DEFAULT 0 NOT NULL,
  "vouching_events" integer DEFAULT 0 NOT NULL,
  "social_capital_score" numeric DEFAULT 0 NOT NULL,
  "recovery_events" integer DEFAULT 0 NOT NULL,
  "recovery_without_escalation" integer DEFAULT 0 NOT NULL,
  "recovery_after_escalation" integer DEFAULT 0 NOT NULL,
  "avg_recovery_speed_days" numeric DEFAULT 0 NOT NULL,
  "recovery_proactivity_score" numeric DEFAULT 0 NOT NULL,
  "groups_with_data" integer DEFAULT 0 NOT NULL,
  "consistency_across_groups" numeric DEFAULT 0 NOT NULL,
  "best_group_timing_score" numeric DEFAULT 0 NOT NULL,
  "worst_group_timing_score" numeric DEFAULT 0 NOT NULL,
  "consistency_flag" boolean DEFAULT false NOT NULL,
  "avg_peer_trust_score" numeric DEFAULT 0 NOT NULL,
  "high_trust_peer_count" integer DEFAULT 0 NOT NULL,
  "circle_multiplier" numeric DEFAULT 1.0 NOT NULL,
  "diminishing_returns_active" boolean DEFAULT false NOT NULL,
  "commitment_score" numeric DEFAULT 0 NOT NULL,
  "group_behavior_score" numeric DEFAULT 0 NOT NULL,
  "group_trust_band" group_trust_band_type DEFAULT 'unproven'::group_trust_band_type NOT NULL,
  "is_cold_start" boolean DEFAULT true NOT NULL,
  "minimum_group_data_reached" boolean DEFAULT false NOT NULL,
  "idempotency_key" text,
  "computed_at" timestamp with time zone DEFAULT now() NOT NULL,
  "inputs_snapshot" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "emergency_fund_debt_events" integer DEFAULT 0 NOT NULL,
  "emergency_fund_debt_outstanding_amount" numeric DEFAULT 0 NOT NULL,
  "emergency_fund_debt_penalty" numeric DEFAULT 0 NOT NULL
);
CREATE TABLE IF NOT EXISTS public."group_behavior_metrics_history" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "window_type" window_type NOT NULL,
  "window_start" timestamp with time zone NOT NULL,
  "window_end" timestamp with time zone NOT NULL,
  "circles_completed" integer NOT NULL,
  "circles_active" integer NOT NULL,
  "circles_abandoned" integer NOT NULL,
  "circle_completion_rate" numeric NOT NULL,
  "minimum_circles_reached" boolean NOT NULL,
  "contributions_total" integer NOT NULL,
  "contributions_made" integer NOT NULL,
  "contributions_missed" integer NOT NULL,
  "max_consecutive_on_time" integer NOT NULL,
  "contribution_timing_score" numeric NOT NULL,
  "groups_with_position_data" integer NOT NULL,
  "early_positions_taken" integer NOT NULL,
  "late_positions_taken" integer NOT NULL,
  "neutral_positions_taken" integer NOT NULL,
  "early_position_rate" numeric,
  "groups_joined" integer NOT NULL,
  "groups_completed" integer NOT NULL,
  "groups_abandoned_count" integer NOT NULL,
  "renewal_rate" numeric NOT NULL,
  "post_payout_continuation" boolean NOT NULL,
  "payout_seeking_flag" boolean NOT NULL,
  "leadership_roles_held" integer NOT NULL,
  "groups_organized" integer NOT NULL,
  "vouching_events" integer NOT NULL,
  "social_capital_score" numeric NOT NULL,
  "recovery_events" integer NOT NULL,
  "recovery_without_escalation" integer NOT NULL,
  "recovery_after_escalation" integer NOT NULL,
  "avg_recovery_speed_days" numeric NOT NULL,
  "recovery_proactivity_score" numeric NOT NULL,
  "groups_with_data" integer NOT NULL,
  "consistency_across_groups" numeric NOT NULL,
  "best_group_timing_score" numeric NOT NULL,
  "worst_group_timing_score" numeric NOT NULL,
  "consistency_flag" boolean NOT NULL,
  "avg_peer_trust_score" numeric NOT NULL,
  "high_trust_peer_count" integer NOT NULL,
  "circle_multiplier" numeric NOT NULL,
  "diminishing_returns_active" boolean NOT NULL,
  "commitment_score" numeric NOT NULL,
  "group_behavior_score" numeric NOT NULL,
  "group_trust_band" group_trust_band_type NOT NULL,
  "is_cold_start" boolean NOT NULL,
  "minimum_group_data_reached" boolean NOT NULL,
  "idempotency_key" text,
  "computed_at" timestamp with time zone NOT NULL,
  "inputs_snapshot" jsonb,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "valid_from" timestamp with time zone NOT NULL,
  "valid_to" timestamp with time zone NOT NULL,
  "change_reason" text,
  "changed_by_job" text,
  "history_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "history_recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
  "emergency_fund_debt_events" integer DEFAULT 0 NOT NULL,
  "emergency_fund_debt_outstanding_amount" numeric DEFAULT 0 NOT NULL,
  "emergency_fund_debt_penalty" numeric DEFAULT 0 NOT NULL
);
CREATE TABLE IF NOT EXISTS public."group_cycle_contributions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "group_id" uuid NOT NULL,
  "cycle_number" integer NOT NULL,
  "member_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "paid_at" timestamp with time zone,
  "transaction_id" uuid,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "ef_coverage_claimed_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."group_cycles" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "group_id" uuid NOT NULL,
  "cycle_number" integer NOT NULL,
  "due_date" timestamp with time zone NOT NULL,
  "grace_ends_at" timestamp with time zone NOT NULL,
  "payout_recipient_user_id" uuid,
  "payout_position" integer,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "migration_checkpoint_id" uuid
);
CREATE TABLE IF NOT EXISTS public."group_early_access_requests" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "group_id" uuid NOT NULL,
  "cycle_number" integer NOT NULL,
  "member_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "paid_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "idempotency_key" text
);
CREATE TABLE IF NOT EXISTS public."group_emergency_fund_debt_repayments" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "debt_id" uuid NOT NULL,
  "amount" numeric NOT NULL,
  "repayment_type" text NOT NULL,
  "transaction_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."group_emergency_fund_debts" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "group_id" uuid NOT NULL,
  "cycle_number" integer NOT NULL,
  "member_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "group_cycle_contribution_id" uuid NOT NULL,
  "disbursement_transaction_id" uuid NOT NULL,
  "original_amount" numeric NOT NULL,
  "repaid_amount" numeric DEFAULT 0 NOT NULL,
  "status" text DEFAULT 'outstanding'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "repaid_at" timestamp with time zone,
  "last_reminder_sent_at" timestamp with time zone,
  "reconciliation_note" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "remaining_amount" numeric GENERATED ALWAYS AS ((original_amount - repaid_amount)) STORED
);
CREATE TABLE IF NOT EXISTS public."group_health_snapshots" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "group_id" uuid NOT NULL,
  "score" integer NOT NULL,
  "band" text NOT NULL,
  "low_risk_members" integer NOT NULL,
  "medium_risk_members" integer NOT NULL,
  "high_risk_members" integer NOT NULL,
  "performance_score" numeric,
  "composition_score" numeric,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "ef_usage_penalty" numeric DEFAULT 0 NOT NULL
);
CREATE TABLE IF NOT EXISTS public."group_invitation_links" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "group_id" uuid NOT NULL,
  "issued_by" uuid NOT NULL,
  "token_hash" text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "max_uses" integer DEFAULT 1 NOT NULL,
  "use_count" integer DEFAULT 0 NOT NULL,
  "revoked_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."group_member_status_history" (
  "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "member_id" uuid NOT NULL,
  "group_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "from_status" text,
  "to_status" text NOT NULL,
  "role" text,
  "joined_at" timestamp with time zone,
  "left_at" timestamp with time zone,
  "removed_at" timestamp with time zone,
  "removal_reason" text,
  "recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."group_members" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "group_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "role" member_role DEFAULT 'member'::member_role NOT NULL,
  "payout_position" integer,
  "position_assigned_at" timestamp with time zone,
  "position_assigned_by" uuid,
  "status" member_status DEFAULT 'invited'::member_status NOT NULL,
  "joined_at" timestamp with time zone DEFAULT now(),
  "left_at" timestamp with time zone,
  "removed_at" timestamp with time zone,
  "removed_by" uuid,
  "removal_reason" text,
  "total_contributions_made" integer DEFAULT 0,
  "total_contributions_missed" integer DEFAULT 0,
  "total_amount_contributed" bigint DEFAULT 0,
  "last_contribution_at" timestamp with time zone,
  "consecutive_on_time" integer DEFAULT 0,
  "payout_collected" boolean DEFAULT false,
  "payout_collected_at" timestamp with time zone,
  "payout_amount" bigint DEFAULT 0,
  "trust_score_at_join" numeric DEFAULT 0,
  "trust_band_at_join" text,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "consecutive_missed_cycles" integer DEFAULT 0,
  "emergency_fund_contributed" bigint DEFAULT 0,
  "migration_checkpoint_id" uuid
);
CREATE TABLE IF NOT EXISTS public."group_migration_checkpoints" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "group_id" uuid,
  "status" text DEFAULT 'draft'::text NOT NULL,
  "evidence_source" text DEFAULT 'leader_attestation_only'::text NOT NULL,
  "name" text NOT NULL,
  "contribution_amount" numeric NOT NULL,
  "contribution_frequency" text NOT NULL,
  "external_start_date" date,
  "external_cycle_count_completed" integer DEFAULT 0 NOT NULL,
  "total_members" integer NOT NULL,
  "designated_leader_user_id" uuid,
  "initiated_by_admin_id" uuid NOT NULL,
  "idempotency_key" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "confirmed_at" timestamp with time zone,
  "activated_at" timestamp with time zone,
  "expires_at" timestamp with time zone DEFAULT (now() + '14 days'::interval) NOT NULL,
  "rejected_at" timestamp with time zone,
  "rejection_reason" text
);
CREATE TABLE IF NOT EXISTS public."group_migration_members" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "checkpoint_id" uuid NOT NULL,
  "user_id" uuid,
  "phone" text NOT NULL,
  "display_name" text,
  "assigned_payout_position" integer NOT NULL,
  "claimed_contributions_made" integer DEFAULT 0 NOT NULL,
  "claimed_contributions_missed" integer DEFAULT 0 NOT NULL,
  "claimed_payout_received" boolean DEFAULT false NOT NULL,
  "claimed_payout_cycle" integer,
  "claimed_payout_amount" numeric,
  "member_confirmed" boolean DEFAULT false NOT NULL,
  "member_confirmed_at" timestamp with time zone,
  "dispute_flag" boolean DEFAULT false NOT NULL,
  "dispute_note" text,
  "excluded" boolean DEFAULT false NOT NULL,
  "excluded_at" timestamp with time zone,
  "excluded_reason" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."group_milestones" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "group_id" uuid,
  "milestone_type" text NOT NULL,
  "earned_at" timestamp with time zone DEFAULT now(),
  "metadata" jsonb DEFAULT '{}'::jsonb
);
CREATE TABLE IF NOT EXISTS public."group_obligation_events" (
  "seq" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "obligation_id" uuid NOT NULL,
  "group_id" uuid NOT NULL,
  "cycle_number" integer NOT NULL,
  "member_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "event_type" text NOT NULL,
  "provenance" text DEFAULT 'live'::text NOT NULL,
  "from_status" text,
  "to_status" text,
  "changes" jsonb NOT NULL,
  "after" jsonb NOT NULL,
  "transaction_id" uuid,
  "due_at" timestamp with time zone,
  "grace_ends_at" timestamp with time zone,
  "payment_at_ledger" timestamp with time zone,
  "tx_created_at" timestamp with time zone,
  "row_paid_at" timestamp with time zone,
  "recorded_at" timestamp with time zone,
  "occurred_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  "statement_at" timestamp with time zone DEFAULT statement_timestamp() NOT NULL,
  "db_txid" bigint DEFAULT txid_current() NOT NULL,
  "recovers_seq" bigint,
  "ef_debt_id" uuid,
  "ef_disbursement_transaction_id" uuid,
  "ef_repayment_transaction_id" uuid,
  "ef_original_amount" numeric,
  "detail" jsonb DEFAULT '{}'::jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS public."group_obligation_exemptions" (
  "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "obligation_id" uuid NOT NULL,
  "cause" text NOT NULL,
  "note" text NOT NULL,
  "evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "recorded_by" uuid NOT NULL,
  "recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."group_rotation_members" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "rotation_id" uuid NOT NULL,
  "group_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "outcome" text NOT NULL,
  "credit_eligible" boolean DEFAULT true NOT NULL,
  "turn_cycle" integer,
  "turn_verified" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."group_rotations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "group_id" uuid NOT NULL,
  "rotation_number" integer NOT NULL,
  "start_cycle" integer NOT NULL,
  "planned_cycles" integer,
  "status" text NOT NULL,
  "kind" text NOT NULL,
  "started_at" timestamp with time zone,
  "completed_at" timestamp with time zone,
  "evidence" jsonb,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."group_schedule_events" (
  "seq" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "entity" text NOT NULL,
  "entity_id" uuid NOT NULL,
  "group_id" uuid NOT NULL,
  "cycle_number" integer,
  "user_id" uuid,
  "rotation_number" integer,
  "event_type" text NOT NULL,
  "provenance" text DEFAULT 'live'::text NOT NULL,
  "old_recipient_user_id" uuid,
  "new_recipient_user_id" uuid,
  "old_payout_position" integer,
  "new_payout_position" integer,
  "old_due_date" timestamp with time zone,
  "new_due_date" timestamp with time zone,
  "old_grace_ends_at" timestamp with time zone,
  "new_grace_ends_at" timestamp with time zone,
  "old_status" text,
  "new_status" text,
  "old_payout_collected" boolean,
  "new_payout_collected" boolean,
  "old_payout_collected_at" timestamp with time zone,
  "new_payout_collected_at" timestamp with time zone,
  "old_payout_amount" bigint,
  "new_payout_amount" bigint,
  "payout_transaction_id" uuid,
  "recorded_at" timestamp with time zone,
  "occurred_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  "statement_at" timestamp with time zone DEFAULT statement_timestamp() NOT NULL,
  "db_txid" bigint DEFAULT txid_current() NOT NULL,
  "changes" jsonb NOT NULL,
  "after" jsonb NOT NULL,
  "detail" jsonb DEFAULT '{}'::jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS public."groups" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "location" text,
  "created_by" uuid NOT NULL,
  "contribution_amount" bigint NOT NULL,
  "contribution_frequency" contribution_frequency NOT NULL,
  "max_members" integer DEFAULT 10 NOT NULL,
  "current_member_count" integer DEFAULT 0,
  "start_date" date NOT NULL,
  "current_cycle" integer DEFAULT 0,
  "total_cycles_planned" integer,
  "cycle_started_at" timestamp with time zone,
  "cycle_ends_at" timestamp with time zone,
  "payout_order_type" payout_order_type DEFAULT 'automatic'::payout_order_type NOT NULL,
  "visibility" group_visibility DEFAULT 'private'::group_visibility NOT NULL,
  "status" group_status DEFAULT 'forming'::group_status NOT NULL,
  "invite_code" text,
  "total_contributions_made" integer DEFAULT 0,
  "total_contributions_missed" integer DEFAULT 0,
  "total_defaults" integer DEFAULT 0,
  "total_payouts_completed" integer DEFAULT 0,
  "group_health_score" numeric DEFAULT 0,
  "emergency_fund_balance" bigint DEFAULT 0,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "ef_risk_band" text DEFAULT 'safe'::text NOT NULL,
  "migration_checkpoint_id" uuid
);
CREATE TABLE IF NOT EXISTS public."identity_audit_logs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid,
  "action" text,
  "old_value" jsonb,
  "new_value" jsonb,
  "created_at" timestamp without time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."identity_claims" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "identifier_type" text NOT NULL,
  "identifier_hash" text NOT NULL,
  "user_id" uuid,
  "status" text DEFAULT 'active'::text NOT NULL,
  "source" text NOT NULL,
  "claimed_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."identity_conflict_cases" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "identifier_type" text NOT NULL,
  "identifier_hash" text NOT NULL,
  "claimant_user_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "status" text DEFAULT 'open'::text NOT NULL,
  "outcome" text,
  "opened_at" timestamp with time zone DEFAULT now() NOT NULL,
  "resolved_at" timestamp with time zone,
  "resolved_by" uuid,
  "resolution_reason" text
);
CREATE TABLE IF NOT EXISTS public."identity_documents" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "document_type" text NOT NULL,
  "document_number" text,
  "document_url" text NOT NULL,
  "status" text DEFAULT 'pending'::text,
  "uploaded_at" timestamp without time zone DEFAULT now(),
  "reviewed_at" timestamp without time zone
);
CREATE TABLE IF NOT EXISTS public."identity_verification" (
  "user_id" uuid NOT NULL,
  "phone_verified" boolean DEFAULT false,
  "bvn_verified" boolean DEFAULT false,
  "nin_verified" boolean DEFAULT false,
  "selfie_verified" boolean DEFAULT false,
  "liveness_score" numeric,
  "address_verified" boolean DEFAULT false,
  "verification_status" text DEFAULT 'pending'::text,
  "verification_level" integer DEFAULT 0,
  "provider" text,
  "provider_reference" text,
  "updated_at" timestamp without time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."inferred_obligation_fulfillments" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "obligation_id" uuid NOT NULL,
  "transaction_id" uuid NOT NULL,
  "expected_date" date,
  "actual_date" timestamp with time zone NOT NULL,
  "timing_classification" text,
  "amount_variance_pct" numeric,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."inferred_recurring_obligations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "transaction_type" text NOT NULL,
  "pattern_key" text NOT NULL,
  "first_observed_at" timestamp with time zone NOT NULL,
  "last_observed_at" timestamp with time zone NOT NULL,
  "occurrence_count" integer DEFAULT 0 NOT NULL,
  "avg_interval_days" numeric,
  "interval_variance_days" numeric,
  "expected_amount_avg" numeric,
  "next_expected_date" date,
  "confidence" text DEFAULT 'low'::text NOT NULL,
  "status" text DEFAULT 'active'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."intelligence_activation_evaluations" (
  "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "consumer" text NOT NULL,
  "outcome" text NOT NULL,
  "mechanism_enabled" boolean NOT NULL,
  "conditions" jsonb NOT NULL,
  "qualifying_counts" jsonb NOT NULL,
  "evidence_period_start" timestamp with time zone,
  "evidence_period_end" timestamp with time zone,
  "implementation_version" text NOT NULL,
  "evaluation_key" text NOT NULL,
  "activation_log_id" bigint,
  "evaluated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."intelligence_activation_log" (
  "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "consumer" text NOT NULL,
  "decision" text NOT NULL,
  "reason" text NOT NULL,
  "conditions" jsonb NOT NULL,
  "qualifying_evidence" jsonb NOT NULL,
  "evidence_period_start" timestamp with time zone,
  "evidence_period_end" timestamp with time zone,
  "implementation_version" text NOT NULL,
  "evaluation_key" text NOT NULL,
  "previous_id" bigint,
  "decided_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."intent_classifications" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "event_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "intent_class" intent_class NOT NULL,
  "attempt_detected" boolean DEFAULT false,
  "external_failure" boolean DEFAULT false,
  "balance_at_attempt" numeric,
  "clean_cycles_prior" integer DEFAULT 0,
  "history_modifier" numeric DEFAULT 0,
  "contributions_made" integer DEFAULT 0,
  "contributions_expected" integer DEFAULT 0,
  "contribution_rate" numeric DEFAULT 0,
  "collected_payout_while_behind" boolean DEFAULT false,
  "classified_at" timestamp with time zone DEFAULT now(),
  "classification_note" text
);
CREATE TABLE IF NOT EXISTS public."kyc_actions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "kyc_id" uuid NOT NULL,
  "action_type" text NOT NULL,
  "actor_id" uuid,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."kyc_profiles" (
  "user_id" uuid NOT NULL,
  "kyc_tier" integer DEFAULT 0,
  "kyc_status" text DEFAULT 'pending'::text,
  "submitted_at" timestamp without time zone,
  "approved_at" timestamp without time zone,
  "rejected_at" timestamp without time zone,
  "rejection_reason" text,
  "created_at" timestamp without time zone DEFAULT now(),
  "updated_at" timestamp without time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."ledger_entries" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "transaction_id" uuid NOT NULL,
  "account_id" uuid NOT NULL,
  "entry_type" ledger_entry_type NOT NULL,
  "amount" bigint NOT NULL,
  "currency" text DEFAULT 'NGN'::text NOT NULL,
  "balance_before" bigint NOT NULL,
  "balance_after" bigint NOT NULL,
  "reference_id" uuid,
  "reference_type" text,
  "description" text,
  "metadata" jsonb DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone DEFAULT now(),
  "entry_hash" text NOT NULL,
  "previous_hash" text NOT NULL,
  "fee_amount" bigint DEFAULT 0
);
CREATE TABLE IF NOT EXISTS public."ledger_invariants" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "invariant_type" text,
  "expected_value" numeric,
  "actual_value" numeric,
  "deviation" numeric,
  "status" text,
  "created_at" timestamp without time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."legal_holds" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "scope_type" text NOT NULL,
  "scope_id" uuid,
  "reason" text NOT NULL,
  "reference" text,
  "status" text DEFAULT 'active'::text NOT NULL,
  "placed_by" uuid NOT NULL,
  "placed_at" timestamp with time zone DEFAULT now() NOT NULL,
  "released_by" uuid,
  "released_at" timestamp with time zone,
  "release_reason" text
);
CREATE TABLE IF NOT EXISTS public."liquidity_events" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "treasury_account_id" uuid,
  "event_type" text NOT NULL,
  "amount" bigint NOT NULL,
  "reference_id" uuid,
  "reference_type" text,
  "status" text DEFAULT 'pending'::text,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."liquidity_health_snapshots" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "total_float" bigint DEFAULT 0,
  "total_reserves" bigint DEFAULT 0,
  "pending_outflows" bigint DEFAULT 0,
  "pending_inflows" bigint DEFAULT 0,
  "liquidity_ratio" numeric DEFAULT 0,
  "status" text DEFAULT 'healthy'::text,
  "created_at" timestamp with time zone DEFAULT now(),
  "available_liquidity" bigint DEFAULT 0
);
CREATE TABLE IF NOT EXISTS public."liquidity_intelligence" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "driver_type" text,
  "insight" text,
  "confidence_score" numeric,
  "created_at" timestamp without time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."liquidity_metrics" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "date_bucket" date NOT NULL,
  "available_float" numeric DEFAULT 0,
  "reserved_float" numeric DEFAULT 0,
  "pending_withdrawals" numeric DEFAULT 0,
  "liquidity_ratio" numeric DEFAULT 0,
  "stress_level" text,
  "created_at" timestamp without time zone DEFAULT now(),
  "available_liquidity" bigint DEFAULT 0
);
CREATE TABLE IF NOT EXISTS public."marketing_spend" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "period_start" date NOT NULL,
  "period_end" date NOT NULL,
  "channel" text DEFAULT 'all'::text NOT NULL,
  "amount" numeric(16,2) NOT NULL,
  "notes" text,
  "entered_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."nin_checks" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid,
  "provider" text,
  "nin_hash" text,
  "match_score" numeric,
  "status" text,
  "checked_at" timestamp without time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."notification_dead_letter" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "notification_id" uuid NOT NULL,
  "final_failure_reason" text NOT NULL,
  "ops_alerted_at" timestamp with time zone,
  "resolved_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."notification_deliveries" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "notification_id" uuid NOT NULL,
  "channel" notification_channel_type NOT NULL,
  "channel_role" notification_channel_role_type NOT NULL,
  "attempt_number" integer DEFAULT 1 NOT NULL,
  "status" notification_delivery_status_type DEFAULT 'queued'::notification_delivery_status_type NOT NULL,
  "sent_at" timestamp with time zone,
  "delivered_at" timestamp with time zone,
  "opened_at" timestamp with time zone,
  "failed_reason" text,
  "next_retry_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."notification_preferences" (
  "user_id" uuid NOT NULL,
  "category" notification_category_type NOT NULL,
  "channel" notification_channel_type NOT NULL,
  "enabled" boolean DEFAULT true NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."notification_push_receipts" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "delivery_id" uuid NOT NULL,
  "device_token" text NOT NULL,
  "expo_ticket_id" text NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "error_code" text,
  "error_message" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "checked_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."notification_suppressions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "event_id" uuid,
  "event_type" text NOT NULL,
  "would_be_priority" notification_priority_type,
  "would_be_category" notification_category_type,
  "reason" suppression_reason_type NOT NULL,
  "checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."notifications" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "event_id" uuid,
  "event_type" text NOT NULL,
  "category" notification_category_type NOT NULL,
  "priority" notification_priority_type NOT NULL,
  "template_id" text NOT NULL,
  "template_variables" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "rendered_copy" text NOT NULL,
  "status" notification_decision_status_type DEFAULT 'generated'::notification_decision_status_type NOT NULL,
  "dedup_key" text NOT NULL,
  "quiet_hours_deferred" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "read_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."operational_outcomes" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "event_id" uuid,
  "transaction_id" uuid,
  "correlation_id" uuid NOT NULL,
  "status" outcome_status NOT NULL,
  "failure_reason" failure_reason,
  "total_amount" bigint NOT NULL,
  "fee_amount" bigint DEFAULT 0,
  "emergency_fund_amount" bigint DEFAULT 0,
  "net_amount" bigint NOT NULL,
  "mfb_reference" text,
  "mfb_status" text,
  "attempt_number" integer DEFAULT 1 NOT NULL,
  "max_attempts" integer DEFAULT 3 NOT NULL,
  "last_attempt_at" timestamp with time zone,
  "next_retry_at" timestamp with time zone,
  "retry_strategy" text DEFAULT 'exponential_backoff'::text,
  "suspense_flagged" boolean DEFAULT false,
  "resolved_at" timestamp with time zone,
  "resolved_by" uuid,
  "reversed_by_outcome_id" uuid,
  "version" integer DEFAULT 1 NOT NULL,
  "is_final" boolean DEFAULT false,
  "processed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "metadata" jsonb DEFAULT '{}'::jsonb,
  "happy_path" boolean DEFAULT true NOT NULL,
  "friction_type" friction_type_enum,
  "recovery_type" recovery_type_enum,
  "resolution_hours" numeric(10,2),
  "manual_review_reason" text,
  "socially_resolved" boolean,
  "social_resolution_type" social_resolution_enum,
  "operation_type" operation_type_enum,
  "product" text
);
CREATE TABLE IF NOT EXISTS public."ops_function_acl_snapshot" (
  "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "taken_at" timestamp with time zone DEFAULT now() NOT NULL,
  "migration" text NOT NULL,
  "function_sig" text NOT NULL,
  "old_acl" text,
  "old_config" text[],
  "secdef" boolean NOT NULL,
  "svc_before" boolean NOT NULL
);
CREATE TABLE IF NOT EXISTS public."payment_references" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "transaction_id" uuid NOT NULL,
  "provider" text,
  "provider_reference" text,
  "status" text,
  "response_payload" jsonb DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."phone_canonicalization_log" (
  "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "table_name" text NOT NULL,
  "row_id" uuid NOT NULL,
  "old_value" text NOT NULL,
  "new_value" text NOT NULL,
  "changed_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."phone_change_requests" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "old_phone" text NOT NULL,
  "new_phone" text NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "via" text NOT NULL,
  "session_id" uuid,
  "attempts" integer DEFAULT 0 NOT NULL,
  "requested_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "confirmed_at" timestamp with time zone,
  "completed_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."predictions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "prediction_type" text NOT NULL,
  "entity_type" text NOT NULL,
  "entity_id" uuid NOT NULL,
  "predicted_value" text NOT NULL,
  "confidence_score" numeric,
  "predicted_at" timestamp with time zone DEFAULT now(),
  "resolves_at" timestamp with time zone,
  "actual_outcome" text,
  "resolved_at" timestamp with time zone,
  "was_accurate" boolean,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."product_funnel_metrics" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "date_bucket" date NOT NULL,
  "funnel_id" uuid NOT NULL,
  "step_order" integer NOT NULL,
  "step_label" text,
  "entered_count" integer DEFAULT 0,
  "completed_count" integer DEFAULT 0,
  "drop_off_count" integer DEFAULT 0,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."product_funnels" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "steps" jsonb NOT NULL,
  "is_active" boolean DEFAULT true,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."product_metrics" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "date_bucket" date NOT NULL,
  "metric_type" text NOT NULL,
  "dimension_key" text NOT NULL,
  "event_count" integer DEFAULT 0,
  "unique_users" integer DEFAULT 0,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."profiles" (
  "user_id" uuid NOT NULL,
  "full_name" text,
  "date_of_birth" date,
  "gender" text,
  "address" text,
  "profile_image_url" text,
  "language" text DEFAULT 'en'::text,
  "occupation" text,
  "created_at" timestamp without time zone DEFAULT now(),
  "updated_at" timestamp without time zone DEFAULT now(),
  "phone_number" text,
  "kyc_tier" integer DEFAULT 0,
  "kyc_status" text DEFAULT 'pending'::text,
  "bvn_hash" text,
  "nin_hash" text,
  "wallet_id" uuid,
  "referral_code" text,
  "referred_by" uuid,
  "onboarding_completed" boolean DEFAULT false,
  "pin_set" boolean DEFAULT false,
  "account_status" account_status DEFAULT 'active'::account_status NOT NULL,
  "is_test_origin" boolean DEFAULT false NOT NULL
);
CREATE TABLE IF NOT EXISTS public."provider_cost_rates" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "provider" text DEFAULT 'vfd'::text NOT NULL,
  "transaction_type" text NOT NULL,
  "fixed_fee" numeric(12,2) DEFAULT 0 NOT NULL,
  "percent_fee" numeric(7,4) DEFAULT 0 NOT NULL,
  "effective_from" date DEFAULT CURRENT_DATE NOT NULL,
  "notes" text,
  "entered_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."provider_interactions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "provider" text NOT NULL,
  "operation" text NOT NULL,
  "mode" text NOT NULL,
  "correlation_id" uuid,
  "request_id" text,
  "transaction_id" uuid,
  "request_reference" text,
  "response_reference" text,
  "requested_at" timestamp with time zone NOT NULL,
  "responded_at" timestamp with time zone,
  "latency_ms" integer,
  "provider_status" text,
  "timed_out" boolean DEFAULT false NOT NULL,
  "attempt_number" integer DEFAULT 1 NOT NULL,
  "outcome" text NOT NULL,
  "request_evidence" jsonb,
  "response_evidence" jsonb,
  "error_message" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."provider_statement_batches" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "provider" text NOT NULL,
  "source" text NOT NULL,
  "mode" text NOT NULL,
  "account_ref" text,
  "period_from" timestamp with time zone NOT NULL,
  "period_to" timestamp with time zone NOT NULL,
  "content_hash" text NOT NULL,
  "line_count" integer DEFAULT 0 NOT NULL,
  "total_inflow" numeric(18,2) DEFAULT 0 NOT NULL,
  "total_outflow" numeric(18,2) DEFAULT 0 NOT NULL,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."provider_statement_lines" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "batch_id" uuid NOT NULL,
  "provider" text NOT NULL,
  "line_key" text NOT NULL,
  "provider_ref" text NOT NULL,
  "session_id" text,
  "direction" text NOT NULL,
  "amount" numeric(18,2) NOT NULL,
  "currency" text DEFAULT 'NGN'::text NOT NULL,
  "occurred_at" timestamp with time zone NOT NULL,
  "status_code" text,
  "status_class" text NOT NULL,
  "counterparty" jsonb,
  "raw" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."provider_webhook_event_outcomes" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "event_id" uuid NOT NULL,
  "recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
  "http_status" integer,
  "status" text NOT NULL,
  "detail" text
);
CREATE TABLE IF NOT EXISTS public."provider_webhook_events" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "received_at" timestamp with time zone DEFAULT now() NOT NULL,
  "provider" text NOT NULL,
  "provider_event_type" text,
  "provider_reference" text,
  "provider_event_time" timestamp with time zone,
  "body_sha256" text NOT NULL,
  "body_bytes" integer NOT NULL,
  "raw_payload" jsonb,
  "raw_text" text,
  "headers_redacted" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "signature_present" boolean DEFAULT false NOT NULL,
  "signature_verified" boolean NOT NULL,
  "verification_note" text,
  "duplicate_of" uuid,
  "request_id" text,
  "retain_until" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."rate_limit_counters" (
  "bucket" text NOT NULL,
  "window_ends_at" timestamp with time zone NOT NULL,
  "hits" integer NOT NULL
);
CREATE TABLE IF NOT EXISTS public."reconciliation_items" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "run_id" uuid NOT NULL,
  "transaction_id" uuid,
  "ledger_entry_id" uuid,
  "external_statement_id" uuid,
  "match_status" text NOT NULL,
  "variance_amount" bigint DEFAULT 0,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."reconciliation_mismatches" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "run_id" uuid NOT NULL,
  "transaction_id" uuid,
  "issue_type" text NOT NULL,
  "severity" text DEFAULT 'medium'::text,
  "description" text,
  "resolved" boolean DEFAULT false,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."reconciliation_runs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "run_type" text NOT NULL,
  "status" text DEFAULT 'running'::text NOT NULL,
  "started_at" timestamp with time zone DEFAULT now(),
  "completed_at" timestamp with time zone,
  "metadata" jsonb DEFAULT '{}'::jsonb
);
CREATE TABLE IF NOT EXISTS public."recovery_notifications" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "dedupe_key" text NOT NULL,
  "case_id" uuid,
  "event" text NOT NULL,
  "audience" text NOT NULL,
  "destination_masked" text,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "attempts" integer DEFAULT 1 NOT NULL,
  "provider_reference" text,
  "provider_mock" boolean DEFAULT false NOT NULL,
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."referral_reward_policies" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "policy_type" text DEFAULT 'referral_reward'::text NOT NULL,
  "config" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."referrals" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "referrer_user_id" uuid NOT NULL,
  "referred_phone" text,
  "referred_user_id" uuid,
  "status" text DEFAULT 'invited'::text NOT NULL,
  "reward_amount" bigint,
  "invited_at" timestamp with time zone DEFAULT now() NOT NULL,
  "joined_at" timestamp with time zone,
  "rewarded_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."risk_flags" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "entity_type" text NOT NULL,
  "entity_id" uuid NOT NULL,
  "risk_type" text,
  "risk_score" numeric,
  "status" text DEFAULT 'open'::text,
  "metadata" jsonb DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."risk_policies" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "policy_type" text NOT NULL,
  "config" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."risk_profiles" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "behavior_risk" double precision DEFAULT 0,
  "trust_risk" double precision DEFAULT 0,
  "identity_risk" double precision DEFAULT 0,
  "capacity_risk" double precision DEFAULT 0,
  "overall_risk" double precision DEFAULT 0,
  "risk_state" text DEFAULT 'normal'::text,
  "last_calculated_at" timestamp without time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."risk_signals" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "signal_type" text NOT NULL,
  "severity" integer DEFAULT 1 NOT NULL,
  "confidence" integer DEFAULT 50 NOT NULL,
  "metadata" jsonb DEFAULT '{}'::jsonb,
  "created_at" timestamp without time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."roles" (
  "role_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "role_name" text,
  "permissions" jsonb,
  "created_at" timestamp without time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."rule_appeals" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "execution_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "rule_id" uuid NOT NULL,
  "appeal_reason" text NOT NULL,
  "supporting_note" text,
  "appeal_status" appeal_status DEFAULT 'pending'::appeal_status NOT NULL,
  "reviewed_by" uuid,
  "appeal_decision" text,
  "decision_note" text,
  "resolved_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."rule_definitions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "event_type" event_type NOT NULL,
  "outcome_status" outcome_status NOT NULL,
  "intent_class" intent_class,
  "scope" rule_scope DEFAULT 'all'::rule_scope NOT NULL,
  "priority" integer DEFAULT 100 NOT NULL,
  "risk_severity" risk_severity DEFAULT 'low'::risk_severity NOT NULL,
  "effective_from" timestamp with time zone DEFAULT now() NOT NULL,
  "effective_until" timestamp with time zone,
  "min_kyc_tier" text,
  "max_transaction_limit" bigint,
  "free_rider_threshold" integer DEFAULT 2,
  "contribution_lookback_days" integer DEFAULT 90,
  "min_contribution_rate" numeric DEFAULT 0.6,
  "signal_core" text NOT NULL,
  "signal_value" numeric NOT NULL,
  "apply_context" boolean DEFAULT true,
  "saturation_group" text,
  "description" text,
  "is_active" boolean DEFAULT true,
  "version" integer DEFAULT 1,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."rule_definitions_history" (
  "id" uuid NOT NULL,
  "event_type" event_type NOT NULL,
  "outcome_status" outcome_status NOT NULL,
  "intent_class" intent_class,
  "scope" rule_scope NOT NULL,
  "priority" integer NOT NULL,
  "risk_severity" risk_severity NOT NULL,
  "effective_from" timestamp with time zone NOT NULL,
  "effective_until" timestamp with time zone,
  "min_kyc_tier" text,
  "max_transaction_limit" bigint,
  "free_rider_threshold" integer,
  "contribution_lookback_days" integer,
  "min_contribution_rate" numeric,
  "signal_core" text NOT NULL,
  "signal_value" numeric NOT NULL,
  "apply_context" boolean,
  "saturation_group" text,
  "description" text,
  "is_active" boolean,
  "version" integer,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone,
  "valid_to" timestamp with time zone NOT NULL,
  "change_reason" text,
  "changed_by_job" text,
  "history_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "history_recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."rule_execution_log" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "event_id" uuid,
  "outcome_id" uuid,
  "rule_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "group_id" uuid,
  "decision" rule_decision NOT NULL,
  "risk_severity" risk_severity DEFAULT 'low'::risk_severity NOT NULL,
  "intent_class" intent_class,
  "context_band" context_band_type,
  "signal_core" text,
  "signal_value_fired" numeric,
  "kyc_tier_at_execution" text,
  "kyc_blocked" boolean DEFAULT false,
  "free_rider_flagged" boolean DEFAULT false,
  "contribution_rate_at_flag" numeric,
  "payout_paused" boolean DEFAULT false,
  "group_leader_notified" boolean DEFAULT false,
  "overridden" boolean DEFAULT false,
  "overridden_by" uuid,
  "override_reason" text,
  "overridden_at" timestamp with time zone,
  "executed_at" timestamp with time zone DEFAULT now(),
  "execution_note" text,
  "idempotency_key" text
);
CREATE TABLE IF NOT EXISTS public."sanctions_checks" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid,
  "provider" text,
  "result" text,
  "risk_level" text,
  "checked_at" timestamp without time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."scheduled_payments" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "payment_type" text NOT NULL,
  "amount" bigint NOT NULL,
  "description" text,
  "scheduled_for" timestamp with time zone NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "transaction_id" uuid,
  "failure_reason" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "executed_at" timestamp with time zone,
  "phone" text NOT NULL,
  "network" text NOT NULL
);
CREATE TABLE IF NOT EXISTS public."scheduler_runs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "job_name" text NOT NULL,
  "status" text DEFAULT 'running'::text NOT NULL,
  "started_at" timestamp with time zone DEFAULT now() NOT NULL,
  "completed_at" timestamp with time zone,
  "duration_ms" integer,
  "errors" jsonb,
  "instance_id" text
);
CREATE TABLE IF NOT EXISTS public."sessions" (
  "session_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "device_id" uuid,
  "login_time" timestamp without time zone DEFAULT now(),
  "expiry_time" timestamp without time zone,
  "ip_address" text,
  "location" text,
  "is_active" boolean DEFAULT true
);
CREATE TABLE IF NOT EXISTS public."settlement_batches" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "batch_date" date NOT NULL,
  "status" text NOT NULL,
  "total_transactions" integer DEFAULT 0,
  "total_amount" bigint DEFAULT 0,
  "metadata" jsonb DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."settlement_forecasts" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "source" text,
  "expected_amount" bigint,
  "currency" text DEFAULT 'NGN'::text,
  "expected_time" timestamp with time zone,
  "actual_received_time" timestamp with time zone,
  "status" text DEFAULT 'pending'::text,
  "created_at" timestamp with time zone DEFAULT now(),
  "transaction_id" uuid
);
CREATE TABLE IF NOT EXISTS public."settlement_reserves" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "purpose" text NOT NULL,
  "amount" bigint NOT NULL,
  "currency" text DEFAULT 'NGN'::text,
  "locked" boolean DEFAULT true,
  "expires_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now(),
  "released_at" timestamp with time zone,
  "release_reason" text
);
CREATE TABLE IF NOT EXISTS public."settlement_states" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "transaction_id" uuid NOT NULL,
  "internal_status" text NOT NULL,
  "external_status" text,
  "final_state" text,
  "last_checked_at" timestamp with time zone DEFAULT now(),
  "metadata" jsonb DEFAULT '{}'::jsonb
);
CREATE TABLE IF NOT EXISTS public."staff_invitations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "invited_email" text NOT NULL,
  "role_id" uuid NOT NULL,
  "position" text,
  "token_hash" text NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "invited_by" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "accepted_by" uuid,
  "accepted_at" timestamp with time zone,
  "revoked_by" uuid,
  "revoked_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."state_events" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "event_type" text NOT NULL,
  "from_state" text,
  "to_state" text,
  "triggered_by" uuid,
  "message" text,
  "metadata" jsonb,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."state_history" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "from_state" text,
  "to_state" text NOT NULL,
  "changed_by" uuid,
  "reason" text,
  "duration_seconds" integer,
  "metadata" jsonb,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."statement_requests" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "account_id" uuid NOT NULL,
  "start_date" date NOT NULL,
  "end_date" date NOT NULL,
  "category" text DEFAULT 'all'::text NOT NULL,
  "format" text NOT NULL,
  "include_balance" boolean DEFAULT false NOT NULL,
  "include_address" boolean DEFAULT false NOT NULL,
  "password_protect" boolean DEFAULT false NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "file_path" text,
  "file_iv" text,
  "error_message" text,
  "expires_at" timestamp with time zone,
  "requested_at" timestamp with time zone DEFAULT now() NOT NULL,
  "completed_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."str_reports" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid,
  "risk_reference_id" uuid,
  "reason" text,
  "details" jsonb DEFAULT '{}'::jsonb,
  "status" text DEFAULT 'pending'::text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "reviewed_by" uuid,
  "reviewed_at" timestamp with time zone,
  "review_notes" text,
  "submitted_by" uuid,
  "submitted_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."support_tickets" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "ticket_type" text NOT NULL,
  "group_id" uuid,
  "transaction_id" uuid,
  "subject" text NOT NULL,
  "description" text NOT NULL,
  "status" text DEFAULT 'open'::text NOT NULL,
  "priority" text DEFAULT 'medium'::text,
  "assigned_to" uuid,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "idempotency_key" text
);
CREATE TABLE IF NOT EXISTS public."system_events_aggregated" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "event_type" text NOT NULL,
  "source_layer" integer NOT NULL,
  "source_table" text,
  "entity_type" text,
  "entity_id" uuid,
  "severity" text DEFAULT 'low'::text,
  "status" text DEFAULT 'open'::text,
  "metadata" jsonb DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."system_risk_clusters" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "cluster_type" text NOT NULL,
  "risk_level" text DEFAULT 'low'::text,
  "confidence_score" numeric(5,2),
  "affected_entities" jsonb DEFAULT '[]'::jsonb,
  "detection_reason" text,
  "status" text DEFAULT 'open'::text,
  "resolved_by" uuid,
  "resolution_note" text,
  "first_detected_at" timestamp with time zone DEFAULT now(),
  "resolved_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."system_state" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "current_state" text NOT NULL,
  "reason" text,
  "changed_by" uuid,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."system_state_metrics" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "global_health_score" numeric(5,2) DEFAULT 100.00,
  "fraud_risk_score" numeric(5,2) DEFAULT 0.00,
  "ledger_integrity_score" numeric(5,2) DEFAULT 100.00,
  "reconciliation_score" numeric(5,2) DEFAULT 100.00,
  "transaction_success_rate" numeric(5,2) DEFAULT 100.00,
  "infrastructure_health_score" numeric(5,2) DEFAULT 100.00,
  "active_alerts_count" integer DEFAULT 0,
  "last_updated_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."test_origin_policy" (
  "id" boolean DEFAULT true NOT NULL,
  "allow_test_origin" boolean DEFAULT false NOT NULL,
  "note" text,
  "changed_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."ticket_attachments" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "ticket_id" uuid NOT NULL,
  "file_url" text NOT NULL,
  "file_type" text,
  "uploaded_by" uuid,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."ticket_escalations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "ticket_id" uuid NOT NULL,
  "from_team" text,
  "to_team" text,
  "reason" text,
  "escalated_by" uuid,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."ticket_messages" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "ticket_id" uuid NOT NULL,
  "sender_type" text NOT NULL,
  "sender_id" uuid NOT NULL,
  "message" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."transaction_admin_audit" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "transaction_id" uuid NOT NULL,
  "action" text NOT NULL,
  "status" text,
  "flagged" boolean DEFAULT false,
  "risk_score" numeric,
  "metadata" jsonb DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."transaction_attempts" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "transaction_id" uuid NOT NULL,
  "attempt_number" integer NOT NULL,
  "status" attempt_status DEFAULT 'initiated'::attempt_status NOT NULL,
  "error_code" text,
  "error_message" text,
  "metadata" jsonb DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."transaction_authorisations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "session_id" uuid NOT NULL,
  "device_id" uuid NOT NULL,
  "purpose" text NOT NULL,
  "payload_hash" text NOT NULL,
  "idempotency_key" text NOT NULL,
  "challenge" text NOT NULL,
  "status" text DEFAULT 'challenge'::text NOT NULL,
  "method" text,
  "tx_pin_version" integer,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "authorised_at" timestamp with time zone,
  "consumed_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."transaction_biometric_keys" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "device_id" uuid NOT NULL,
  "public_key" text NOT NULL,
  "platform" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "revoked_at" timestamp with time zone,
  "revoked_reason" text
);
CREATE TABLE IF NOT EXISTS public."transaction_reversals" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "transaction_id" uuid NOT NULL,
  "reversed_by" uuid,
  "reason" text,
  "reversal_state_before" jsonb,
  "reversal_state_after" jsonb,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."transactions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "transaction_type" text NOT NULL,
  "status" transaction_status DEFAULT 'pending'::transaction_status NOT NULL,
  "idempotency_key" text,
  "initiated_by" uuid,
  "total_amount" bigint NOT NULL,
  "currency" text DEFAULT 'NGN'::text NOT NULL,
  "reference" text,
  "metadata" jsonb DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "settlement_batch_id" uuid,
  "is_test_origin" boolean DEFAULT false NOT NULL
);
CREATE TABLE IF NOT EXISTS public."treasury_accounts" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "account_type" text NOT NULL,
  "currency" text DEFAULT 'NGN'::text,
  "balance" bigint DEFAULT 0 NOT NULL,
  "status" text DEFAULT 'active'::text,
  "metadata" jsonb DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone DEFAULT now(),
  "provider" text,
  "provider_account_reference" text
);
CREATE TABLE IF NOT EXISTS public."treasury_snapshots" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "available_funds" numeric DEFAULT 0 NOT NULL,
  "reserved_funds" numeric DEFAULT 0 NOT NULL,
  "pending_withdrawals" numeric DEFAULT 0 NOT NULL,
  "liquidity_ratio" numeric,
  "created_at" timestamp with time zone DEFAULT now(),
  "available_liquidity" bigint DEFAULT 0
);
CREATE TABLE IF NOT EXISTS public."trust_engine" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "window_type" window_type NOT NULL,
  "window_start" timestamp with time zone NOT NULL,
  "window_end" timestamp with time zone NOT NULL,
  "input_consistency" numeric DEFAULT 0,
  "input_streaks" numeric DEFAULT 0,
  "input_recovery" numeric DEFAULT 0,
  "input_predictability" numeric DEFAULT 0,
  "input_stability" numeric DEFAULT 0,
  "input_decayed_behavior" numeric DEFAULT 0,
  "input_frequency" numeric DEFAULT 0,
  "input_ratios" numeric DEFAULT 0,
  "input_capacity_score" numeric DEFAULT 0,
  "input_cashflow_stability" numeric DEFAULT 0,
  "input_volatility" numeric DEFAULT 0,
  "input_inflow_rhythm" numeric DEFAULT 0,
  "input_financial_strength" numeric DEFAULT 0,
  "behavioral_weight" numeric DEFAULT 0.65,
  "capacity_weight" numeric DEFAULT 0.35,
  "behavioral_score" numeric DEFAULT 0,
  "capacity_score" numeric DEFAULT 0,
  "raw_trust_score" numeric DEFAULT 0,
  "trust_model_version" integer DEFAULT 1,
  "group_savings_stable" boolean DEFAULT false,
  "utilities_stable" boolean DEFAULT false,
  "inflow_rhythm_stable" boolean DEFAULT false,
  "cross_context_score" numeric DEFAULT 0,
  "cross_context_bonus" numeric DEFAULT 0,
  "maturity_unlocked_score" numeric DEFAULT 12,
  "score_velocity_cap" numeric DEFAULT 10,
  "max_rise_30_days" numeric DEFAULT 8,
  "max_rise_90_days" numeric DEFAULT 18,
  "max_rise_180_days" numeric DEFAULT 30,
  "max_rise_365_days" numeric DEFAULT 43,
  "velocity_cap_hit" boolean DEFAULT false,
  "max_single_drop" numeric DEFAULT 8,
  "total_circles_completed" integer DEFAULT 0,
  "circle_multiplier" numeric DEFAULT 1.0,
  "diminishing_returns_active" boolean DEFAULT false,
  "account_age_days" integer DEFAULT 0,
  "maturity_stage" maturity_stage_type DEFAULT 'seed'::maturity_stage_type,
  "maturity_stage_entered_at" timestamp with time zone,
  "maturity_stage_duration" integer DEFAULT 0,
  "minimum_circles_completed" boolean DEFAULT false,
  "behavioral_diversity_met" boolean DEFAULT false,
  "in_recovery_mode" boolean DEFAULT false,
  "recovery_mode_entered_at" timestamp with time zone,
  "recovery_cap" numeric DEFAULT 5,
  "clean_cycles_after_failure" integer DEFAULT 0,
  "severe_violation" boolean DEFAULT false,
  "severe_violation_at" timestamp with time zone,
  "chiuba_trust_score" numeric DEFAULT 0,
  "trust_band" trust_band_type DEFAULT 'emerging'::trust_band_type,
  "risk_state" risk_state_type DEFAULT 'new'::risk_state_type,
  "confidence_score" numeric DEFAULT 0,
  "confidence_band" confidence_band_type DEFAULT 'low'::confidence_band_type,
  "reliability_prediction" numeric DEFAULT 0,
  "prediction_basis" prediction_basis_type,
  "previous_trust_score" numeric DEFAULT 0,
  "score_delta" numeric DEFAULT 0,
  "score_trend" score_trend_type,
  "score_velocity" numeric DEFAULT 0,
  "group_limit" integer DEFAULT 5,
  "weekly_limit" numeric DEFAULT 10000,
  "early_payout" boolean DEFAULT false,
  "emergency_access" boolean DEFAULT false,
  "emergency_loan_limit" numeric DEFAULT 0,
  "fraud_review_triggered" boolean DEFAULT false,
  "fraud_review_reason" text,
  "risk_review_triggered" boolean DEFAULT false,
  "is_cold_start" boolean DEFAULT true,
  "cold_start_cleared_at" timestamp with time zone,
  "minimum_inputs_reached" boolean DEFAULT false,
  "display_score" integer DEFAULT 0,
  "display_band" display_band_type DEFAULT 'Emerging'::display_band_type,
  "display_maturity" display_maturity_type DEFAULT 'Seed'::display_maturity_type,
  "display_message" text,
  "idempotency_key" text,
  "computed_at" timestamp with time zone DEFAULT now(),
  "computation_version" integer DEFAULT 1,
  "inputs_snapshot" jsonb,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "ef_debt_penalty_events_applied" integer DEFAULT 0 NOT NULL,
  "ef_debt_penalty_total" numeric DEFAULT 0 NOT NULL
);
CREATE TABLE IF NOT EXISTS public."trust_engine_history" (
  "id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "window_type" window_type NOT NULL,
  "window_start" timestamp with time zone NOT NULL,
  "window_end" timestamp with time zone NOT NULL,
  "input_consistency" numeric,
  "input_streaks" numeric,
  "input_recovery" numeric,
  "input_predictability" numeric,
  "input_stability" numeric,
  "input_decayed_behavior" numeric,
  "input_frequency" numeric,
  "input_ratios" numeric,
  "input_capacity_score" numeric,
  "input_cashflow_stability" numeric,
  "input_volatility" numeric,
  "input_inflow_rhythm" numeric,
  "input_financial_strength" numeric,
  "behavioral_weight" numeric,
  "capacity_weight" numeric,
  "behavioral_score" numeric,
  "capacity_score" numeric,
  "raw_trust_score" numeric,
  "trust_model_version" integer,
  "group_savings_stable" boolean,
  "utilities_stable" boolean,
  "inflow_rhythm_stable" boolean,
  "cross_context_score" numeric,
  "cross_context_bonus" numeric,
  "maturity_unlocked_score" numeric,
  "score_velocity_cap" numeric,
  "max_rise_30_days" numeric,
  "max_rise_90_days" numeric,
  "max_rise_180_days" numeric,
  "max_rise_365_days" numeric,
  "velocity_cap_hit" boolean,
  "max_single_drop" numeric,
  "total_circles_completed" integer,
  "circle_multiplier" numeric,
  "diminishing_returns_active" boolean,
  "account_age_days" integer,
  "maturity_stage" maturity_stage_type,
  "maturity_stage_entered_at" timestamp with time zone,
  "maturity_stage_duration" integer,
  "minimum_circles_completed" boolean,
  "behavioral_diversity_met" boolean,
  "in_recovery_mode" boolean,
  "recovery_mode_entered_at" timestamp with time zone,
  "recovery_cap" numeric,
  "clean_cycles_after_failure" integer,
  "severe_violation" boolean,
  "severe_violation_at" timestamp with time zone,
  "chiuba_trust_score" numeric,
  "trust_band" trust_band_type,
  "risk_state" risk_state_type,
  "confidence_score" numeric,
  "confidence_band" confidence_band_type,
  "reliability_prediction" numeric,
  "prediction_basis" prediction_basis_type,
  "previous_trust_score" numeric,
  "score_delta" numeric,
  "score_trend" score_trend_type,
  "score_velocity" numeric,
  "group_limit" integer,
  "weekly_limit" numeric,
  "early_payout" boolean,
  "emergency_access" boolean,
  "emergency_loan_limit" numeric,
  "fraud_review_triggered" boolean,
  "fraud_review_reason" text,
  "risk_review_triggered" boolean,
  "is_cold_start" boolean,
  "cold_start_cleared_at" timestamp with time zone,
  "minimum_inputs_reached" boolean,
  "display_score" integer,
  "display_band" display_band_type,
  "display_maturity" display_maturity_type,
  "display_message" text,
  "idempotency_key" text,
  "computed_at" timestamp with time zone,
  "computation_version" integer,
  "inputs_snapshot" jsonb,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone,
  "valid_from" timestamp with time zone NOT NULL,
  "valid_to" timestamp with time zone NOT NULL,
  "change_reason" text,
  "changed_by_job" text,
  "history_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "history_recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
  "ef_debt_penalty_events_applied" integer DEFAULT 0 NOT NULL,
  "ef_debt_penalty_total" numeric DEFAULT 0 NOT NULL
);
CREATE TABLE IF NOT EXISTS public."trust_intelligence" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "driver_type" text,
  "region" text,
  "insight" text,
  "confidence_score" numeric,
  "created_at" timestamp without time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."trust_metrics" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "date_bucket" date NOT NULL,
  "trust_score" numeric DEFAULT 0,
  "trust_change" numeric DEFAULT 0,
  "region" text,
  "created_at" timestamp without time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."user_admin_state" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "status" text DEFAULT 'active'::text NOT NULL,
  "freeze_reason" text,
  "updated_by" uuid,
  "updated_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."user_intelligence" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "insight_type" text,
  "insight" text,
  "confidence_score" numeric,
  "created_at" timestamp without time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."user_metrics" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "date_bucket" date NOT NULL,
  "new_users" integer DEFAULT 0,
  "active_users" integer DEFAULT 0,
  "onboarding_completed" integer DEFAULT 0,
  "onboarding_abandoned" integer DEFAULT 0,
  "churned_users" integer DEFAULT 0,
  "acquisition_channel" text,
  "created_at" timestamp without time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."user_roles" (
  "user_id" uuid NOT NULL,
  "role_id" uuid NOT NULL
);
CREATE TABLE IF NOT EXISTS public."users" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "phone_number" text NOT NULL,
  "email" text,
  "status" text DEFAULT 'pending_verification'::text,
  "identity_state" text DEFAULT 'onboarding'::text,
  "created_at" timestamp without time zone DEFAULT now(),
  "last_login_at" timestamp without time zone,
  "deleted_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."verification_attempts" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid,
  "verification_type" text,
  "provider" text,
  "status" text,
  "response_code" text,
  "created_at" timestamp without time zone DEFAULT now()
);

-- ====================================================================================================
-- Constraints (primary key, unique, check, exclusion)
-- ====================================================================================================
ALTER TABLE ONLY account_pins ADD CONSTRAINT "account_pins_pkey" PRIMARY KEY (user_id);
ALTER TABLE ONLY account_recovery_cases ADD CONSTRAINT "account_recovery_cases_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY account_transaction_pins ADD CONSTRAINT "account_transaction_pins_pkey" PRIMARY KEY (user_id);
ALTER TABLE ONLY accounts ADD CONSTRAINT "accounts_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY admin_actions ADD CONSTRAINT "admin_actions_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY admin_roles ADD CONSTRAINT "admin_roles_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY admin_users ADD CONSTRAINT "admin_users_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY ai_consumer_checkpoints ADD CONSTRAINT "ai_consumer_checkpoints_pkey" PRIMARY KEY (consumer_name);
ALTER TABLE ONLY ai_findings ADD CONSTRAINT "ai_findings_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY ai_investigation_runs ADD CONSTRAINT "ai_investigation_runs_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY aml_cases ADD CONSTRAINT "aml_cases_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY analytics_entity_map ADD CONSTRAINT "analytics_entity_map_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY analytics_events ADD CONSTRAINT "analytics_events_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY audit_discrepancies ADD CONSTRAINT "audit_discrepancies_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY audit_logs ADD CONSTRAINT "audit_logs_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY auth_session_proofs ADD CONSTRAINT "auth_session_proofs_pkey" PRIMARY KEY (session_id);
ALTER TABLE ONLY authentication ADD CONSTRAINT "authentication_pkey" PRIMARY KEY (user_id);
ALTER TABLE ONLY behavioral_metrics ADD CONSTRAINT "behavioral_metrics_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY behavioral_metrics_history ADD CONSTRAINT "behavioral_metrics_history_pkey" PRIMARY KEY (history_id);
ALTER TABLE ONLY behavioral_signals ADD CONSTRAINT "behavioral_signals_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY behavioral_signals_history ADD CONSTRAINT "behavioral_signals_history_pkey" PRIMARY KEY (history_id);
ALTER TABLE ONLY bvn_checks ADD CONSTRAINT "bvn_checks_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY capacity_metrics ADD CONSTRAINT "capacity_metrics_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY capacity_metrics_history ADD CONSTRAINT "capacity_metrics_history_pkey" PRIMARY KEY (history_id);
ALTER TABLE ONLY capital_deployments ADD CONSTRAINT "capital_deployments_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY capital_intelligence_cursor ADD CONSTRAINT "capital_intelligence_cursor_pkey" PRIMARY KEY (account_id);
ALTER TABLE ONLY capital_lots ADD CONSTRAINT "capital_lots_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY capital_retention_metrics ADD CONSTRAINT "capital_retention_metrics_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY chargeback_cases ADD CONSTRAINT "chargeback_cases_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY community_intelligence ADD CONSTRAINT "community_intelligence_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY community_metrics ADD CONSTRAINT "community_metrics_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY company_financials ADD CONSTRAINT "company_financials_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY compliance_tracking ADD CONSTRAINT "compliance_tracking_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY consent_records ADD CONSTRAINT "consent_records_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY context_bands ADD CONSTRAINT "context_bands_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY cross_account_signals ADD CONSTRAINT "cross_account_signals_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY data_retention_policies ADD CONSTRAINT "data_retention_policies_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY decision_snapshot_candidates ADD CONSTRAINT "decision_snapshot_candidates_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY decision_snapshot_failures ADD CONSTRAINT "decision_snapshot_failures_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY decision_snapshot_links ADD CONSTRAINT "decision_snapshot_links_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY decision_snapshots ADD CONSTRAINT "decision_snapshots_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY declared_intents ADD CONSTRAINT "declared_intents_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY device_request_nonces ADD CONSTRAINT "device_request_nonces_pkey" PRIMARY KEY (nonce);
ALTER TABLE ONLY device_tokens ADD CONSTRAINT "device_tokens_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY devices ADD CONSTRAINT "devices_pkey" PRIMARY KEY (device_id);
ALTER TABLE ONLY dispute_actions ADD CONSTRAINT "dispute_actions_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY disputes ADD CONSTRAINT "disputes_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY erasure_operations ADD CONSTRAINT "erasure_operations_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY event_metric_lineage ADD CONSTRAINT "event_metric_lineage_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY events ADD CONSTRAINT "events_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY evidence_capture_failures ADD CONSTRAINT "evidence_capture_failures_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY evidence_divergence_findings ADD CONSTRAINT "evidence_divergence_findings_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY experiment_assignments ADD CONSTRAINT "experiment_assignments_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY experiment_results ADD CONSTRAINT "experiment_results_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY experiments ADD CONSTRAINT "experiments_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY external_statements ADD CONSTRAINT "external_statements_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY failure_attribution_corrections ADD CONSTRAINT "failure_attribution_corrections_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY failure_attributions ADD CONSTRAINT "failure_attributions_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY fee_rules ADD CONSTRAINT "fee_rules_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY financial_identities ADD CONSTRAINT "financial_identities_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY financial_identity_evidence ADD CONSTRAINT "financial_identity_evidence_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY financial_identity_history ADD CONSTRAINT "financial_identity_history_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY financial_identity_snapshots ADD CONSTRAINT "financial_identity_snapshots_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY financial_identity_traits ADD CONSTRAINT "financial_identity_traits_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY financial_intelligence ADD CONSTRAINT "financial_intelligence_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY financial_metrics ADD CONSTRAINT "financial_metrics_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY founder_positions ADD CONSTRAINT "founder_positions_pkey" PRIMARY KEY ("position");
ALTER TABLE ONLY fraud_flags ADD CONSTRAINT "fraud_flags_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY group_admin_actions ADD CONSTRAINT "group_admin_actions_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY group_admin_state ADD CONSTRAINT "group_admin_state_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY group_behavior_metrics ADD CONSTRAINT "group_behavior_metrics_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY group_behavior_metrics_history ADD CONSTRAINT "group_behavior_metrics_history_pkey" PRIMARY KEY (history_id);
ALTER TABLE ONLY group_cycle_contributions ADD CONSTRAINT "group_cycle_contributions_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY group_cycles ADD CONSTRAINT "group_cycles_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY group_early_access_requests ADD CONSTRAINT "group_early_access_requests_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY group_emergency_fund_debt_repayments ADD CONSTRAINT "group_emergency_fund_debt_repayments_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY group_emergency_fund_debts ADD CONSTRAINT "group_emergency_fund_debts_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY group_health_snapshots ADD CONSTRAINT "group_health_snapshots_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY group_invitation_links ADD CONSTRAINT "group_invitation_links_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY group_member_status_history ADD CONSTRAINT "group_member_status_history_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY group_members ADD CONSTRAINT "group_members_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY group_migration_checkpoints ADD CONSTRAINT "group_migration_checkpoints_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY group_migration_members ADD CONSTRAINT "group_migration_members_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY group_milestones ADD CONSTRAINT "group_milestones_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY group_obligation_events ADD CONSTRAINT "group_obligation_events_pkey" PRIMARY KEY (seq);
ALTER TABLE ONLY group_obligation_exemptions ADD CONSTRAINT "group_obligation_exemptions_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY group_rotation_members ADD CONSTRAINT "group_rotation_members_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY group_rotations ADD CONSTRAINT "group_rotations_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY group_schedule_events ADD CONSTRAINT "group_schedule_events_pkey" PRIMARY KEY (seq);
ALTER TABLE ONLY groups ADD CONSTRAINT "groups_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY identity_audit_logs ADD CONSTRAINT "identity_audit_logs_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY identity_claims ADD CONSTRAINT "identity_claims_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY identity_conflict_cases ADD CONSTRAINT "identity_conflict_cases_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY identity_documents ADD CONSTRAINT "identity_documents_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY identity_verification ADD CONSTRAINT "identity_verification_pkey" PRIMARY KEY (user_id);
ALTER TABLE ONLY inferred_obligation_fulfillments ADD CONSTRAINT "inferred_obligation_fulfillments_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY inferred_recurring_obligations ADD CONSTRAINT "inferred_recurring_obligations_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY intelligence_activation_evaluations ADD CONSTRAINT "intelligence_activation_evaluations_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY intelligence_activation_log ADD CONSTRAINT "intelligence_activation_log_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY intent_classifications ADD CONSTRAINT "intent_classifications_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY kyc_actions ADD CONSTRAINT "kyc_actions_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY kyc_profiles ADD CONSTRAINT "kyc_profiles_pkey" PRIMARY KEY (user_id);
ALTER TABLE ONLY ledger_entries ADD CONSTRAINT "ledger_entries_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY ledger_invariants ADD CONSTRAINT "ledger_invariants_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY legal_holds ADD CONSTRAINT "legal_holds_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY liquidity_events ADD CONSTRAINT "liquidity_events_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY liquidity_health_snapshots ADD CONSTRAINT "liquidity_health_snapshots_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY liquidity_intelligence ADD CONSTRAINT "liquidity_intelligence_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY liquidity_metrics ADD CONSTRAINT "liquidity_metrics_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY marketing_spend ADD CONSTRAINT "marketing_spend_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY nin_checks ADD CONSTRAINT "nin_checks_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY notification_dead_letter ADD CONSTRAINT "notification_dead_letter_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY notification_deliveries ADD CONSTRAINT "notification_deliveries_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY notification_preferences ADD CONSTRAINT "notification_preferences_pkey" PRIMARY KEY (user_id, category, channel);
ALTER TABLE ONLY notification_push_receipts ADD CONSTRAINT "notification_push_receipts_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY notification_suppressions ADD CONSTRAINT "notification_suppressions_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY notifications ADD CONSTRAINT "notifications_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY operational_outcomes ADD CONSTRAINT "operational_outcomes_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY ops_function_acl_snapshot ADD CONSTRAINT "ops_function_acl_snapshot_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY payment_references ADD CONSTRAINT "payment_references_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY phone_canonicalization_log ADD CONSTRAINT "phone_canonicalization_log_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY phone_change_requests ADD CONSTRAINT "phone_change_requests_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY predictions ADD CONSTRAINT "predictions_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY product_funnel_metrics ADD CONSTRAINT "product_funnel_metrics_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY product_funnels ADD CONSTRAINT "product_funnels_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY product_metrics ADD CONSTRAINT "product_metrics_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY profiles ADD CONSTRAINT "profiles_pkey" PRIMARY KEY (user_id);
ALTER TABLE ONLY provider_cost_rates ADD CONSTRAINT "provider_cost_rates_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY provider_interactions ADD CONSTRAINT "provider_interactions_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY provider_statement_batches ADD CONSTRAINT "provider_statement_batches_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY provider_statement_lines ADD CONSTRAINT "provider_statement_lines_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY provider_webhook_event_outcomes ADD CONSTRAINT "provider_webhook_event_outcomes_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY provider_webhook_events ADD CONSTRAINT "provider_webhook_events_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY rate_limit_counters ADD CONSTRAINT "rate_limit_counters_pkey" PRIMARY KEY (bucket);
ALTER TABLE ONLY reconciliation_items ADD CONSTRAINT "reconciliation_items_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY reconciliation_mismatches ADD CONSTRAINT "reconciliation_mismatches_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY reconciliation_runs ADD CONSTRAINT "reconciliation_runs_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY recovery_notifications ADD CONSTRAINT "recovery_notifications_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY referral_reward_policies ADD CONSTRAINT "referral_reward_policies_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY referrals ADD CONSTRAINT "referrals_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY risk_flags ADD CONSTRAINT "risk_flags_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY risk_policies ADD CONSTRAINT "risk_policies_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY risk_profiles ADD CONSTRAINT "risk_profiles_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY risk_signals ADD CONSTRAINT "risk_signals_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY roles ADD CONSTRAINT "roles_pkey" PRIMARY KEY (role_id);
ALTER TABLE ONLY rule_appeals ADD CONSTRAINT "rule_appeals_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY rule_definitions ADD CONSTRAINT "rule_definitions_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY rule_definitions_history ADD CONSTRAINT "rule_definitions_history_pkey" PRIMARY KEY (history_id);
ALTER TABLE ONLY rule_execution_log ADD CONSTRAINT "rule_execution_log_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY sanctions_checks ADD CONSTRAINT "sanctions_checks_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY scheduled_payments ADD CONSTRAINT "scheduled_payments_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY scheduler_runs ADD CONSTRAINT "scheduler_runs_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY sessions ADD CONSTRAINT "sessions_pkey" PRIMARY KEY (session_id);
ALTER TABLE ONLY settlement_batches ADD CONSTRAINT "settlement_batches_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY settlement_forecasts ADD CONSTRAINT "settlement_forecasts_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY settlement_reserves ADD CONSTRAINT "settlement_reserves_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY settlement_states ADD CONSTRAINT "settlement_states_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY staff_invitations ADD CONSTRAINT "staff_invitations_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY state_events ADD CONSTRAINT "state_events_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY state_history ADD CONSTRAINT "state_history_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY statement_requests ADD CONSTRAINT "statement_requests_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY str_reports ADD CONSTRAINT "str_reports_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY support_tickets ADD CONSTRAINT "support_tickets_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY system_events_aggregated ADD CONSTRAINT "system_events_aggregated_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY system_risk_clusters ADD CONSTRAINT "system_risk_clusters_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY system_state ADD CONSTRAINT "system_state_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY system_state_metrics ADD CONSTRAINT "system_state_metrics_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY test_origin_policy ADD CONSTRAINT "test_origin_policy_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY ticket_attachments ADD CONSTRAINT "ticket_attachments_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY ticket_escalations ADD CONSTRAINT "ticket_escalations_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY ticket_messages ADD CONSTRAINT "ticket_messages_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY transaction_admin_audit ADD CONSTRAINT "transaction_admin_audit_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY transaction_attempts ADD CONSTRAINT "transaction_attempts_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY transaction_authorisations ADD CONSTRAINT "transaction_authorisations_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY transaction_biometric_keys ADD CONSTRAINT "transaction_biometric_keys_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY transaction_reversals ADD CONSTRAINT "transaction_reversals_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY transactions ADD CONSTRAINT "transactions_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY treasury_accounts ADD CONSTRAINT "treasury_accounts_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY treasury_snapshots ADD CONSTRAINT "treasury_snapshots_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY trust_engine ADD CONSTRAINT "trust_engine_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY trust_engine_history ADD CONSTRAINT "trust_engine_history_pkey" PRIMARY KEY (history_id);
ALTER TABLE ONLY trust_intelligence ADD CONSTRAINT "trust_intelligence_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY trust_metrics ADD CONSTRAINT "trust_metrics_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY user_admin_state ADD CONSTRAINT "user_admin_state_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY user_intelligence ADD CONSTRAINT "user_intelligence_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY user_metrics ADD CONSTRAINT "user_metrics_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY user_roles ADD CONSTRAINT "user_roles_pkey" PRIMARY KEY (user_id, role_id);
ALTER TABLE ONLY users ADD CONSTRAINT "users_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY verification_attempts ADD CONSTRAINT "verification_attempts_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY accounts ADD CONSTRAINT "accounts_account_number_key" UNIQUE (account_number);
ALTER TABLE ONLY analytics_events ADD CONSTRAINT "analytics_events_event_hash_key" UNIQUE (event_hash);
ALTER TABLE ONLY audit_discrepancies ADD CONSTRAINT "audit_discrepancies_source_audit_id_kind_key" UNIQUE (source_audit_id, kind);
ALTER TABLE ONLY behavioral_metrics ADD CONSTRAINT "behavioral_metrics_idempotency_key_key" UNIQUE (idempotency_key);
ALTER TABLE ONLY behavioral_signals ADD CONSTRAINT "behavioral_signals_idempotency_key_key" UNIQUE (idempotency_key);
ALTER TABLE ONLY capacity_metrics ADD CONSTRAINT "capacity_metrics_idempotency_key_key" UNIQUE (idempotency_key);
ALTER TABLE ONLY capital_deployments ADD CONSTRAINT "capital_deployments_debit_ledger_entry_id_capital_lot_id_key" UNIQUE (debit_ledger_entry_id, capital_lot_id);
ALTER TABLE ONLY capital_lots ADD CONSTRAINT "capital_lots_ledger_entry_id_key" UNIQUE (ledger_entry_id);
ALTER TABLE ONLY capital_retention_metrics ADD CONSTRAINT "capital_retention_metrics_idempotency_key_key" UNIQUE (idempotency_key);
ALTER TABLE ONLY capital_retention_metrics ADD CONSTRAINT "capital_retention_metrics_user_id_window_type_key" UNIQUE (user_id, window_type);
ALTER TABLE ONLY community_metrics ADD CONSTRAINT "community_metrics_group_date_unique" UNIQUE (group_id, date_bucket);
ALTER TABLE ONLY company_financials ADD CONSTRAINT "company_financials_month_key" UNIQUE (month);
ALTER TABLE ONLY compliance_tracking ADD CONSTRAINT "compliance_tracking_regulation_type_key" UNIQUE (regulation_type);
ALTER TABLE ONLY cross_account_signals ADD CONSTRAINT "cross_account_signals_idempotency_key_key" UNIQUE (idempotency_key);
ALTER TABLE ONLY data_retention_policies ADD CONSTRAINT "data_retention_policies_data_type_key" UNIQUE (data_type);
ALTER TABLE ONLY decision_snapshot_candidates ADD CONSTRAINT "decision_snapshot_candidates_snapshot_id_subject_user_id_key" UNIQUE (snapshot_id, subject_user_id);
ALTER TABLE ONLY decision_snapshots ADD CONSTRAINT "decision_snapshots_decision_key_key" UNIQUE (decision_key);
ALTER TABLE ONLY device_tokens ADD CONSTRAINT "device_tokens_token_unique" UNIQUE (token);
ALTER TABLE ONLY devices ADD CONSTRAINT "devices_user_fingerprint_unique" UNIQUE (user_id, device_fingerprint);
ALTER TABLE ONLY experiment_assignments ADD CONSTRAINT "experiment_assignments_experiment_id_user_id_key" UNIQUE (experiment_id, user_id);
ALTER TABLE ONLY experiment_results ADD CONSTRAINT "experiment_results_experiment_id_variant_key_date_bucket_key" UNIQUE (experiment_id, variant_key, date_bucket);
ALTER TABLE ONLY experiments ADD CONSTRAINT "experiments_name_key" UNIQUE (name);
ALTER TABLE ONLY failure_attribution_corrections ADD CONSTRAINT "failure_attribution_corrections_idempotency_key_key" UNIQUE (idempotency_key);
ALTER TABLE ONLY failure_attributions ADD CONSTRAINT "failure_attributions_idempotency_key_key" UNIQUE (idempotency_key);
ALTER TABLE ONLY financial_identities ADD CONSTRAINT "financial_identities_user_id_key" UNIQUE (user_id);
ALTER TABLE ONLY financial_identity_snapshots ADD CONSTRAINT "financial_identity_snapshots_idempotency_key_key" UNIQUE (idempotency_key);
ALTER TABLE ONLY financial_identity_snapshots ADD CONSTRAINT "unique_snapshot_per_user_date" UNIQUE (user_id, snapshot_date);
ALTER TABLE ONLY financial_metrics ADD CONSTRAINT "financial_metrics_org_date_unique" UNIQUE (org_id, date_bucket);
ALTER TABLE ONLY group_behavior_metrics ADD CONSTRAINT "group_behavior_metrics_user_id_window_type_key" UNIQUE (user_id, window_type);
ALTER TABLE ONLY group_cycle_contributions ADD CONSTRAINT "group_cycle_contributions_group_id_cycle_number_member_id_key" UNIQUE (group_id, cycle_number, member_id);
ALTER TABLE ONLY group_cycles ADD CONSTRAINT "group_cycles_group_id_cycle_number_key" UNIQUE (group_id, cycle_number);
ALTER TABLE ONLY group_early_access_requests ADD CONSTRAINT "group_early_access_requests_group_id_cycle_number_member_id_key" UNIQUE (group_id, cycle_number, member_id);
ALTER TABLE ONLY group_early_access_requests ADD CONSTRAINT "group_early_access_requests_idempotency_key_key" UNIQUE (idempotency_key);
ALTER TABLE ONLY group_emergency_fund_debt_repayments ADD CONSTRAINT "group_emergency_fund_debt_repayments_transaction_id_debt_id_key" UNIQUE (transaction_id, debt_id);
ALTER TABLE ONLY group_emergency_fund_debts ADD CONSTRAINT "group_emergency_fund_debts_group_cycle_contribution_id_key" UNIQUE (group_cycle_contribution_id);
ALTER TABLE ONLY group_invitation_links ADD CONSTRAINT "group_invitation_links_token_hash_key" UNIQUE (token_hash);
ALTER TABLE ONLY group_members ADD CONSTRAINT "unique_member_per_group" UNIQUE (group_id, user_id);
ALTER TABLE ONLY group_members ADD CONSTRAINT "unique_position_per_group" UNIQUE (group_id, payout_position);
ALTER TABLE ONLY group_migration_checkpoints ADD CONSTRAINT "group_migration_checkpoints_group_id_key" UNIQUE (group_id);
ALTER TABLE ONLY group_migration_checkpoints ADD CONSTRAINT "group_migration_checkpoints_idempotency_key_key" UNIQUE (idempotency_key);
ALTER TABLE ONLY group_migration_members ADD CONSTRAINT "group_migration_members_checkpoint_id_assigned_payout_posit_key" UNIQUE (checkpoint_id, assigned_payout_position);
ALTER TABLE ONLY group_migration_members ADD CONSTRAINT "group_migration_members_checkpoint_id_phone_key" UNIQUE (checkpoint_id, phone);
ALTER TABLE ONLY group_obligation_events ADD CONSTRAINT "group_obligation_events_seq_obligation_id_key" UNIQUE (seq, obligation_id);
ALTER TABLE ONLY group_rotation_members ADD CONSTRAINT "group_rotation_members_rotation_id_user_id_key" UNIQUE (rotation_id, user_id);
ALTER TABLE ONLY group_rotations ADD CONSTRAINT "group_rotations_group_id_rotation_number_key" UNIQUE (group_id, rotation_number);
ALTER TABLE ONLY groups ADD CONSTRAINT "groups_invite_code_key" UNIQUE (invite_code);
ALTER TABLE ONLY identity_claims ADD CONSTRAINT "identity_claims_one_owner_per_identifier" UNIQUE (identifier_type, identifier_hash);
ALTER TABLE ONLY inferred_obligation_fulfillments ADD CONSTRAINT "inferred_obligation_fulfillments_transaction_id_key" UNIQUE (transaction_id);
ALTER TABLE ONLY inferred_recurring_obligations ADD CONSTRAINT "inferred_recurring_obligations_user_id_pattern_key_key" UNIQUE (user_id, pattern_key);
ALTER TABLE ONLY intelligence_activation_evaluations ADD CONSTRAINT "intelligence_activation_evaluations_evaluation_key_key" UNIQUE (evaluation_key);
ALTER TABLE ONLY intelligence_activation_log ADD CONSTRAINT "intelligence_activation_log_evaluation_key_key" UNIQUE (evaluation_key);
ALTER TABLE ONLY liquidity_metrics ADD CONSTRAINT "liquidity_metrics_org_date_unique" UNIQUE (org_id, date_bucket);
ALTER TABLE ONLY notification_deliveries ADD CONSTRAINT "notification_deliveries_unique_attempt" UNIQUE (notification_id, channel, attempt_number);
ALTER TABLE ONLY notification_push_receipts ADD CONSTRAINT "notification_push_receipts_expo_ticket_id_key" UNIQUE (expo_ticket_id);
ALTER TABLE ONLY notifications ADD CONSTRAINT "notifications_dedup_key_unique" UNIQUE (dedup_key);
ALTER TABLE ONLY product_funnel_metrics ADD CONSTRAINT "product_funnel_metrics_org_id_date_bucket_funnel_id_step_or_key" UNIQUE (org_id, date_bucket, funnel_id, step_order);
ALTER TABLE ONLY product_funnels ADD CONSTRAINT "product_funnels_name_key" UNIQUE (name);
ALTER TABLE ONLY product_metrics ADD CONSTRAINT "product_metrics_org_id_date_bucket_metric_type_dimension_ke_key" UNIQUE (org_id, date_bucket, metric_type, dimension_key);
ALTER TABLE ONLY profiles ADD CONSTRAINT "profiles_phone_number_key" UNIQUE (phone_number);
ALTER TABLE ONLY profiles ADD CONSTRAINT "profiles_referral_code_key" UNIQUE (referral_code);
ALTER TABLE ONLY provider_cost_rates ADD CONSTRAINT "provider_cost_rates_provider_transaction_type_effective_fro_key" UNIQUE (provider, transaction_type, effective_from);
ALTER TABLE ONLY provider_statement_batches ADD CONSTRAINT "provider_statement_batches_provider_content_hash_key" UNIQUE (provider, content_hash);
ALTER TABLE ONLY provider_statement_lines ADD CONSTRAINT "provider_statement_lines_provider_line_key_key" UNIQUE (provider, line_key);
ALTER TABLE ONLY recovery_notifications ADD CONSTRAINT "recovery_notifications_dedupe_key_key" UNIQUE (dedupe_key);
ALTER TABLE ONLY risk_profiles ADD CONSTRAINT "risk_profiles_user_id_key" UNIQUE (user_id);
ALTER TABLE ONLY roles ADD CONSTRAINT "roles_role_name_key" UNIQUE (role_name);
ALTER TABLE ONLY rule_execution_log ADD CONSTRAINT "rule_execution_log_idempotency_key_key" UNIQUE (idempotency_key);
ALTER TABLE ONLY settlement_states ADD CONSTRAINT "settlement_states_transaction_id_key" UNIQUE (transaction_id);
ALTER TABLE ONLY staff_invitations ADD CONSTRAINT "staff_invitations_token_hash_key" UNIQUE (token_hash);
ALTER TABLE ONLY transaction_attempts ADD CONSTRAINT "unique_attempt_per_tx" UNIQUE (transaction_id, attempt_number);
ALTER TABLE ONLY transaction_reversals ADD CONSTRAINT "transaction_reversals_transaction_id_unique" UNIQUE (transaction_id);
ALTER TABLE ONLY transactions ADD CONSTRAINT "transactions_idempotency_key_key" UNIQUE (idempotency_key);
ALTER TABLE ONLY trust_engine ADD CONSTRAINT "trust_engine_user_id_window_type_key" UNIQUE (user_id, window_type);
ALTER TABLE ONLY trust_metrics ADD CONSTRAINT "trust_metrics_user_date_unique" UNIQUE (user_id, date_bucket);
ALTER TABLE ONLY user_metrics ADD CONSTRAINT "user_metrics_org_date_unique" UNIQUE (org_id, date_bucket);
ALTER TABLE ONLY users ADD CONSTRAINT "users_email_key" UNIQUE (email);
ALTER TABLE ONLY users ADD CONSTRAINT "users_phone_number_key" UNIQUE (phone_number);
ALTER TABLE ONLY account_pins ADD CONSTRAINT "account_pins_pepper_version_check" CHECK ((pepper_version > 0));
ALTER TABLE ONLY account_pins ADD CONSTRAINT "account_pins_pin_length_check" CHECK ((pin_length = ANY (ARRAY[4, 6])));
ALTER TABLE ONLY account_pins ADD CONSTRAINT "account_pins_pin_version_check" CHECK ((pin_version > 0));
ALTER TABLE ONLY account_pins ADD CONSTRAINT "account_pins_verifier_check" CHECK ((verifier ~ '^scrypt\$[0-9]+\$[0-9]+\$[0-9]+\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$'::text));
ALTER TABLE ONLY account_recovery_cases ADD CONSTRAINT "account_recovery_cases_completion_state_check" CHECK (((completion_state IS NULL) OR (completion_state = ANY (ARRAY['completing'::text, 'applied'::text]))));
ALTER TABLE ONLY account_recovery_cases ADD CONSTRAINT "account_recovery_cases_kind_check" CHECK ((kind = ANY (ARRAY['forgot_pin'::text, 'lost_number'::text, 'forgot_transaction_pin'::text])));
ALTER TABLE ONLY account_recovery_cases ADD CONSTRAINT "account_recovery_cases_replacement_phone_check" CHECK (((replacement_phone IS NULL) OR (replacement_phone ~ '^\+234[0-9]{10}$'::text)));
ALTER TABLE ONLY account_recovery_cases ADD CONSTRAINT "account_recovery_cases_required_approvals_check" CHECK ((required_approvals = ANY (ARRAY[1, 2])));
ALTER TABLE ONLY account_recovery_cases ADD CONSTRAINT "account_recovery_cases_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'completed'::text, 'expired'::text, 'cancelled'::text])));
ALTER TABLE ONLY account_transaction_pins ADD CONSTRAINT "account_transaction_pins_pepper_version_check" CHECK ((pepper_version > 0));
ALTER TABLE ONLY account_transaction_pins ADD CONSTRAINT "account_transaction_pins_pin_version_check" CHECK ((pin_version > 0));
ALTER TABLE ONLY account_transaction_pins ADD CONSTRAINT "account_transaction_pins_verifier_check" CHECK ((verifier ~ '^scrypt\$[0-9]+\$[0-9]+\$[0-9]+\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$'::text));
ALTER TABLE ONLY accounts ADD CONSTRAINT "accounts_customer_balance_nonnegative" CHECK (((account_type = 'chiuba_operating'::account_type) OR (balance >= 0)));
ALTER TABLE ONLY admin_roles ADD CONSTRAINT "admin_roles_wildcard_keys_boolean" CHECK (((jsonb_typeof(permissions) IS DISTINCT FROM 'object'::text) OR (((NOT (permissions ? '*'::text)) OR (jsonb_typeof((permissions -> '*'::text)) = 'boolean'::text)) AND ((NOT (permissions ? 'all'::text)) OR (jsonb_typeof((permissions -> 'all'::text)) = 'boolean'::text)))));
ALTER TABLE ONLY ai_findings ADD CONSTRAINT "ai_findings_domain_check" CHECK ((domain = ANY (ARRAY['reconciliation'::text, 'fraud_aml'::text, 'trust'::text, 'security'::text])));
ALTER TABLE ONLY ai_findings ADD CONSTRAINT "ai_findings_severity_check" CHECK ((severity = ANY (ARRAY['informational'::text, 'notable'::text, 'high'::text, 'critical'::text])));
ALTER TABLE ONLY ai_findings ADD CONSTRAINT "ai_findings_status_check" CHECK ((status = ANY (ARRAY['open'::text, 'acknowledged'::text, 'escalated'::text, 'dismissed'::text, 'resolved'::text, 'validation_failed'::text, 'analysis_failed'::text])));
ALTER TABLE ONLY ai_investigation_runs ADD CONSTRAINT "ai_investigation_runs_domain_check" CHECK ((domain = ANY (ARRAY['reconciliation'::text, 'fraud_aml'::text, 'trust'::text, 'security'::text])));
ALTER TABLE ONLY ai_investigation_runs ADD CONSTRAINT "ai_investigation_runs_status_check" CHECK ((status = ANY (ARRAY['running'::text, 'completed'::text, 'failed'::text, 'validation_failed'::text])));
ALTER TABLE ONLY ai_investigation_runs ADD CONSTRAINT "ai_investigation_runs_trigger_type_check" CHECK ((trigger_type = ANY (ARRAY['event'::text, 'scheduled'::text, 'manual'::text])));
ALTER TABLE ONLY audit_discrepancies ADD CONSTRAINT "audit_discrepancies_check" CHECK (((status = 'resolved'::text) = (resolved_at IS NOT NULL)));
ALTER TABLE ONLY audit_discrepancies ADD CONSTRAINT "audit_discrepancies_kind_check" CHECK ((kind = ANY (ARRAY['attempt_without_outcome'::text, 'unknown_outcome_unresolved'::text])));
ALTER TABLE ONLY audit_discrepancies ADD CONSTRAINT "audit_discrepancies_resolution_check" CHECK (((resolution IS NULL) OR (resolution = ANY (ARRAY['outcome_confirmed_success'::text, 'outcome_confirmed_failed'::text, 'reversal_confirmed'::text, 'no_money_moved'::text, 'escalated_to_provider'::text, 'duplicate'::text, 'outcome_recorded_late'::text, 'other'::text]))));
ALTER TABLE ONLY audit_discrepancies ADD CONSTRAINT "audit_discrepancies_status_check" CHECK ((status = ANY (ARRAY['open'::text, 'investigating'::text, 'resolved'::text])));
ALTER TABLE ONLY audit_logs ADD CONSTRAINT "audit_logs_actor_type_check" CHECK (((actor_type IS NULL) OR (actor_type = ANY (ARRAY['customer'::text, 'staff'::text, 'system'::text, 'scheduler'::text, 'provider'::text, 'webhook'::text]))));
ALTER TABLE ONLY audit_logs ADD CONSTRAINT "audit_logs_outcome_check" CHECK ((outcome = ANY (ARRAY['attempted'::text, 'succeeded'::text, 'failed'::text, 'rejected'::text, 'reversed'::text, 'pending'::text, 'unknown'::text])));
ALTER TABLE ONLY behavioral_metrics ADD CONSTRAINT "valid_confidence" CHECK (((classification_confidence >= (0)::numeric) AND (classification_confidence <= (100)::numeric)));
ALTER TABLE ONLY behavioral_metrics ADD CONSTRAINT "valid_window_range" CHECK ((window_end > window_start));
ALTER TABLE ONLY behavioral_signals ADD CONSTRAINT "valid_adjusted_signal" CHECK ((adjusted_signal = (raw_signal * context_multiplier)));
ALTER TABLE ONLY capacity_metrics ADD CONSTRAINT "capacity_metrics_sensitivity_level_check" CHECK ((sensitivity_level = 'high'::text));
ALTER TABLE ONLY capacity_metrics ADD CONSTRAINT "valid_capacity_confidence" CHECK (((capacity_confidence >= (0)::numeric) AND (capacity_confidence <= (100)::numeric)));
ALTER TABLE ONLY capacity_metrics ADD CONSTRAINT "valid_capacity_score" CHECK (((capacity_score >= (0)::numeric) AND (capacity_score <= (100)::numeric)));
ALTER TABLE ONLY capacity_metrics ADD CONSTRAINT "valid_capacity_window" CHECK ((window_end > window_start));
ALTER TABLE ONLY capacity_metrics ADD CONSTRAINT "valid_repayment_pressure" CHECK ((repayment_pressure_ratio >= (0)::numeric));
ALTER TABLE ONLY capacity_metrics ADD CONSTRAINT "valid_sacrifice_ratio" CHECK ((sacrifice_ratio >= (0)::numeric));
ALTER TABLE ONLY capital_deployments ADD CONSTRAINT "capital_deployments_amount_allocated_check" CHECK ((amount_allocated > (0)::numeric));
ALTER TABLE ONLY capital_deployments ADD CONSTRAINT "capital_deployments_dwell_time_seconds_check" CHECK ((dwell_time_seconds >= (0)::numeric));
ALTER TABLE ONLY capital_lots ADD CONSTRAINT "capital_lots_original_amount_check" CHECK ((original_amount > (0)::numeric));
ALTER TABLE ONLY capital_lots ADD CONSTRAINT "capital_lots_remaining_amount_check" CHECK ((remaining_amount >= (0)::numeric));
ALTER TABLE ONLY company_financials ADD CONSTRAINT "company_financials_forecast_expenses_check" CHECK (((forecast_expenses IS NULL) OR (forecast_expenses >= (0)::numeric)));
ALTER TABLE ONLY company_financials ADD CONSTRAINT "company_financials_forecast_revenue_check" CHECK (((forecast_revenue IS NULL) OR (forecast_revenue >= (0)::numeric)));
ALTER TABLE ONLY company_financials ADD CONSTRAINT "company_financials_month_check" CHECK ((month = (date_trunc('month'::text, (month)::timestamp with time zone))::date));
ALTER TABLE ONLY company_financials ADD CONSTRAINT "company_financials_operating_expenses_check" CHECK (((operating_expenses IS NULL) OR (operating_expenses >= (0)::numeric)));
ALTER TABLE ONLY cross_account_signals ADD CONSTRAINT "cross_account_signals_confidence_check" CHECK (((confidence >= (0)::numeric) AND (confidence <= (100)::numeric)));
ALTER TABLE ONLY cross_account_signals ADD CONSTRAINT "cross_account_signals_signal_type_check" CHECK ((signal_type = ANY (ARRAY['shared_device_cluster'::text, 'reciprocal_transfer_pair'::text, 'fan_concentration'::text])));
ALTER TABLE ONLY data_retention_policies ADD CONSTRAINT "data_retention_policies_data_class_check" CHECK (((data_class IS NULL) OR (data_class = ANY (ARRAY['financial_record'::text, 'audit_evidence'::text, 'security_event'::text, 'operational_error'::text, 'application_log'::text, 'personal_data'::text]))));
ALTER TABLE ONLY data_retention_policies ADD CONSTRAINT "data_retention_policies_legal_review_status_check" CHECK ((legal_review_status = ANY (ARRAY['unconfirmed'::text, 'in_review'::text, 'confirmed'::text])));
ALTER TABLE ONLY data_retention_policies ADD CONSTRAINT "data_retention_policies_minimum_retention_days_check" CHECK (((minimum_retention_days IS NULL) OR (minimum_retention_days >= 0)));
ALTER TABLE ONLY decision_snapshot_candidates ADD CONSTRAINT "decision_snapshot_candidates_check" CHECK (((eligible AND (rank IS NOT NULL)) OR ((NOT eligible) AND (rank IS NULL))));
ALTER TABLE ONLY decision_snapshot_candidates ADD CONSTRAINT "decision_snapshot_candidates_rank_check" CHECK (((rank IS NULL) OR (rank >= 1)));
ALTER TABLE ONLY decision_snapshot_links ADD CONSTRAINT "decision_snapshot_links_check" CHECK (((to_snapshot_id IS NULL) OR (to_snapshot_id <> from_snapshot_id)));
ALTER TABLE ONLY decision_snapshot_links ADD CONSTRAINT "decision_snapshot_links_link_type_check" CHECK ((link_type = ANY (ARRAY['review'::text, 'correction'::text, 'superseded_by'::text, 'appeal'::text])));
ALTER TABLE ONLY decision_snapshots ADD CONSTRAINT "decision_snapshots_category_check" CHECK ((category = ANY (ARRAY['ranking'::text, 'promotion'::text, 'leadership'::text, 'eligibility'::text, 'group'::text])));
ALTER TABLE ONLY decision_snapshots ADD CONSTRAINT "decision_snapshots_decision_key_check" CHECK (((length(decision_key) >= 8) AND (length(decision_key) <= 300)));
ALTER TABLE ONLY decision_snapshots ADD CONSTRAINT "decision_snapshots_decision_type_check" CHECK (((length(decision_type) >= 3) AND (length(decision_type) <= 80)));
ALTER TABLE ONLY decision_snapshots ADD CONSTRAINT "decision_snapshots_engine_version_check" CHECK (((length(engine_version) >= 1) AND (length(engine_version) <= 80)));
ALTER TABLE ONLY decision_snapshots ADD CONSTRAINT "decision_snapshots_explanation_check" CHECK ((length(explanation) >= 1));
ALTER TABLE ONLY decision_snapshots ADD CONSTRAINT "decision_snapshots_outcome_check" CHECK (((length(outcome) >= 1) AND (length(outcome) <= 80)));
ALTER TABLE ONLY decision_snapshots ADD CONSTRAINT "decision_snapshots_reason_codes_check" CHECK ((cardinality(reason_codes) >= 1));
ALTER TABLE ONLY decision_snapshots ADD CONSTRAINT "decision_snapshots_responsible_process_check" CHECK (((length(responsible_process) >= 1) AND (length(responsible_process) <= 120)));
ALTER TABLE ONLY declared_intents ADD CONSTRAINT "declared_intents_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'fulfilled'::text, 'abandoned'::text])));
ALTER TABLE ONLY device_tokens ADD CONSTRAINT "valid_platform" CHECK ((platform = ANY (ARRAY['ios'::text, 'android'::text])));
ALTER TABLE ONLY devices ADD CONSTRAINT "devices_activation_kind_check" CHECK (((activation_kind IS NULL) OR (activation_kind = ANY (ARRAY['first'::text, 'replacement'::text]))));
ALTER TABLE ONLY devices ADD CONSTRAINT "devices_bound_requires_activation_check" CHECK (((NOT is_bound) OR ((activated_at IS NOT NULL) AND (public_key IS NOT NULL) AND (activation_kind IS NOT NULL))));
ALTER TABLE ONLY devices ADD CONSTRAINT "devices_device_type_check" CHECK (((device_type IS NULL) OR (device_type = ANY (ARRAY['ios'::text, 'android'::text]))));
ALTER TABLE ONLY erasure_operations ADD CONSTRAINT "erasure_operations_check" CHECK (((status <> 'completed'::text) OR ((approved_by IS NOT NULL) AND (approved_by <> requested_by))));
ALTER TABLE ONLY erasure_operations ADD CONSTRAINT "erasure_operations_status_check" CHECK ((status = ANY (ARRAY['blocked'::text, 'completed'::text])));
ALTER TABLE ONLY events ADD CONSTRAINT "valid_event_hash" CHECK ((hash ~ '^[a-f0-9]{64}$'::text));
ALTER TABLE ONLY events ADD CONSTRAINT "valid_previous_hash" CHECK ((previous_hash ~ '^([a-f0-9]{64}|GENESIS)$'::text));
ALTER TABLE ONLY evidence_divergence_findings ADD CONSTRAINT "evidence_divergence_findings_kind_check" CHECK ((kind = ANY (ARRAY['known_capture_failure'::text, 'unexplained_divergence'::text, 'event_without_source'::text])));
ALTER TABLE ONLY failure_attribution_corrections ADD CONSTRAINT "fac_kind_cause" CHECK (((kind = 'corrected'::text) = (new_cause IS NOT NULL)));
ALTER TABLE ONLY failure_attribution_corrections ADD CONSTRAINT "failure_attribution_corrections_kind_check" CHECK ((kind = ANY (ARRAY['withdrawn'::text, 'corrected'::text])));
ALTER TABLE ONLY failure_attribution_corrections ADD CONSTRAINT "failure_attribution_corrections_new_cause_check" CHECK ((new_cause = ANY (ARRAY['provider'::text, 'platform'::text, 'maintenance'::text, 'account_restriction'::text, 'admin_action'::text, 'unresolved'::text])));
ALTER TABLE ONLY failure_attribution_corrections ADD CONSTRAINT "failure_attribution_corrections_reason_check" CHECK ((length(btrim(reason)) > 0));
ALTER TABLE ONLY failure_attributions ADD CONSTRAINT "fa_resolve_basis" CHECK (((action <> 'resolve'::text) OR (conflict_basis_id IS NOT NULL))) NOT VALID;
ALTER TABLE ONLY failure_attributions ADD CONSTRAINT "failure_attributions_action_check" CHECK ((action = ANY (ARRAY['record'::text, 'confirm'::text, 'resolve'::text])));
ALTER TABLE ONLY failure_attributions ADD CONSTRAINT "failure_attributions_actor" CHECK (((cause = 'unresolved'::text) OR (recorded_by IS NOT NULL)));
ALTER TABLE ONLY failure_attributions ADD CONSTRAINT "failure_attributions_basis_check" CHECK ((length(btrim(basis)) > 0));
ALTER TABLE ONLY failure_attributions ADD CONSTRAINT "failure_attributions_cause_check" CHECK ((cause = ANY (ARRAY['member'::text, 'provider'::text, 'platform'::text, 'maintenance'::text, 'account_restriction'::text, 'admin_action'::text, 'unresolved'::text])));
ALTER TABLE ONLY failure_attributions ADD CONSTRAINT "failure_attributions_confirm_link" CHECK (((action = 'confirm'::text) = (confirms_id IS NOT NULL)));
ALTER TABLE ONLY failure_attributions ADD CONSTRAINT "failure_attributions_member_evidence" CHECK (((cause <> 'member'::text) OR ((evidence ? 'independent_fact'::text) AND (evidence ? 'fact_source'::text))));
ALTER TABLE ONLY failure_attributions ADD CONSTRAINT "failure_attributions_resolve_reason" CHECK (((action <> 'resolve'::text) OR ((reason IS NOT NULL) AND (length(btrim(reason)) > 0) AND (recorded_by IS NOT NULL))));
ALTER TABLE ONLY failure_attributions ADD CONSTRAINT "failure_attributions_subject_type_check" CHECK ((subject_type = ANY (ARRAY['transaction'::text, 'risk_flag'::text, 'account_freeze'::text])));
ALTER TABLE ONLY fee_rules ADD CONSTRAINT "fee_rules_fee_type_check" CHECK ((fee_type = ANY (ARRAY['flat'::text, 'tiered'::text, 'percentage'::text])));
ALTER TABLE ONLY financial_identities ADD CONSTRAINT "valid_reputation_strength" CHECK (((reputation_strength >= (0)::numeric) AND (reputation_strength <= (100)::numeric)));
ALTER TABLE ONLY financial_identity_traits ADD CONSTRAINT "valid_trait_confidence" CHECK (((confidence >= (0)::numeric) AND (confidence <= (100)::numeric)));
ALTER TABLE ONLY financial_identity_traits ADD CONSTRAINT "valid_trait_value" CHECK (((trait_value >= (0)::numeric) AND (trait_value <= (100)::numeric)));
ALTER TABLE ONLY founder_positions ADD CONSTRAINT "founder_positions_check" CHECK (((status = 'assigned'::text) = (admin_user_id IS NOT NULL)));
ALTER TABLE ONLY founder_positions ADD CONSTRAINT "founder_positions_position_check" CHECK (("position" = ANY (ARRAY['founder_1'::text, 'founder_2'::text])));
ALTER TABLE ONLY founder_positions ADD CONSTRAINT "founder_positions_status_check" CHECK ((status = ANY (ARRAY['unassigned'::text, 'assigned'::text, 'vacated'::text])));
ALTER TABLE ONLY group_behavior_metrics ADD CONSTRAINT "valid_commitment_score" CHECK (((commitment_score >= (0)::numeric) AND (commitment_score <= (1)::numeric)));
ALTER TABLE ONLY group_behavior_metrics ADD CONSTRAINT "valid_cycle_completion_rate" CHECK (((circle_completion_rate >= (0)::numeric) AND (circle_completion_rate <= (1)::numeric)));
ALTER TABLE ONLY group_behavior_metrics ADD CONSTRAINT "valid_cycle_multiplier" CHECK (((circle_multiplier > (0)::numeric) AND (circle_multiplier <= 1.0)));
ALTER TABLE ONLY group_behavior_metrics ADD CONSTRAINT "valid_early_position_rate" CHECK (((early_position_rate IS NULL) OR ((early_position_rate >= (0)::numeric) AND (early_position_rate <= (1)::numeric))));
ALTER TABLE ONLY group_behavior_metrics ADD CONSTRAINT "valid_gbm_window" CHECK ((window_end > window_start));
ALTER TABLE ONLY group_behavior_metrics ADD CONSTRAINT "valid_group_behavior_score" CHECK (((group_behavior_score >= (0)::numeric) AND (group_behavior_score <= (1)::numeric)));
ALTER TABLE ONLY group_behavior_metrics ADD CONSTRAINT "valid_renewal_rate" CHECK (((renewal_rate >= (0)::numeric) AND (renewal_rate <= (1)::numeric)));
ALTER TABLE ONLY group_behavior_metrics ADD CONSTRAINT "valid_timing_score" CHECK (((contribution_timing_score >= (0)::numeric) AND (contribution_timing_score <= (1)::numeric)));
ALTER TABLE ONLY group_cycle_contributions ADD CONSTRAINT "group_cycle_contributions_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'paid_early'::text, 'paid_on_time'::text, 'paid_late'::text, 'missed'::text, 'recovered'::text])));
ALTER TABLE ONLY group_cycles ADD CONSTRAINT "group_cycles_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'collecting'::text, 'ready'::text, 'completed'::text])));
ALTER TABLE ONLY group_emergency_fund_debt_repayments ADD CONSTRAINT "group_emergency_fund_debt_repayments_amount_check" CHECK ((amount > (0)::numeric));
ALTER TABLE ONLY group_emergency_fund_debt_repayments ADD CONSTRAINT "group_emergency_fund_debt_repayments_repayment_type_check" CHECK ((repayment_type = ANY (ARRAY['voluntary'::text, 'payout_deduction'::text])));
ALTER TABLE ONLY group_emergency_fund_debts ADD CONSTRAINT "group_emergency_fund_debts_check" CHECK ((repaid_amount <= original_amount));
ALTER TABLE ONLY group_emergency_fund_debts ADD CONSTRAINT "group_emergency_fund_debts_original_amount_check" CHECK ((original_amount > (0)::numeric));
ALTER TABLE ONLY group_emergency_fund_debts ADD CONSTRAINT "group_emergency_fund_debts_repaid_amount_check" CHECK ((repaid_amount >= (0)::numeric));
ALTER TABLE ONLY group_emergency_fund_debts ADD CONSTRAINT "group_emergency_fund_debts_status_check" CHECK ((status = ANY (ARRAY['outstanding'::text, 'partially_repaid'::text, 'repaid'::text])));
ALTER TABLE ONLY group_invitation_links ADD CONSTRAINT "group_invitation_links_check" CHECK ((use_count <= max_uses));
ALTER TABLE ONLY group_invitation_links ADD CONSTRAINT "group_invitation_links_max_uses_check" CHECK (((max_uses >= 1) AND (max_uses <= 50)));
ALTER TABLE ONLY group_invitation_links ADD CONSTRAINT "group_invitation_links_use_count_check" CHECK ((use_count >= 0));
ALTER TABLE ONLY group_migration_checkpoints ADD CONSTRAINT "group_migration_checkpoints_contribution_amount_check" CHECK ((contribution_amount > (0)::numeric));
ALTER TABLE ONLY group_migration_checkpoints ADD CONSTRAINT "group_migration_checkpoints_contribution_frequency_check" CHECK ((contribution_frequency = ANY (ARRAY['daily'::text, 'weekly'::text, 'biweekly'::text, 'monthly'::text])));
ALTER TABLE ONLY group_migration_checkpoints ADD CONSTRAINT "group_migration_checkpoints_evidence_source_check" CHECK ((evidence_source = ANY (ARRAY['leader_attestation_only'::text, 'leader_attestation_plus_member_confirmation'::text, 'bank_reference_attached'::text])));
ALTER TABLE ONLY group_migration_checkpoints ADD CONSTRAINT "group_migration_checkpoints_external_cycle_count_complete_check" CHECK ((external_cycle_count_completed >= 0));
ALTER TABLE ONLY group_migration_checkpoints ADD CONSTRAINT "group_migration_checkpoints_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'pending_member_confirmation'::text, 'confirmed'::text, 'activated'::text, 'rejected'::text, 'expired'::text])));
ALTER TABLE ONLY group_migration_checkpoints ADD CONSTRAINT "group_migration_checkpoints_total_members_check" CHECK ((total_members > 0));
ALTER TABLE ONLY group_migration_members ADD CONSTRAINT "group_migration_members_assigned_payout_position_check" CHECK ((assigned_payout_position > 0));
ALTER TABLE ONLY group_migration_members ADD CONSTRAINT "group_migration_members_claimed_contributions_made_check" CHECK ((claimed_contributions_made >= 0));
ALTER TABLE ONLY group_migration_members ADD CONSTRAINT "group_migration_members_claimed_contributions_missed_check" CHECK ((claimed_contributions_missed >= 0));
ALTER TABLE ONLY group_migration_members ADD CONSTRAINT "group_migration_members_claimed_payout_amount_check" CHECK (((claimed_payout_amount IS NULL) OR (claimed_payout_amount > (0)::numeric)));
ALTER TABLE ONLY group_migration_members ADD CONSTRAINT "group_migration_members_claimed_payout_cycle_check" CHECK (((claimed_payout_cycle IS NULL) OR (claimed_payout_cycle > 0)));
ALTER TABLE ONLY group_obligation_events ADD CONSTRAINT "group_obligation_events_check" CHECK (((recovers_seq IS NULL) OR (event_type = 'recovered'::text)));
ALTER TABLE ONLY group_obligation_events ADD CONSTRAINT "group_obligation_events_check1" CHECK (((event_type <> ALL (ARRAY['ef_debt_opened'::text, 'ef_debt_link_changed'::text, 'ef_debt_status_changed'::text, 'ef_repayment_recorded'::text])) OR (ef_debt_id IS NOT NULL)));
ALTER TABLE ONLY group_obligation_events ADD CONSTRAINT "group_obligation_events_check2" CHECK (((ef_debt_id IS NULL) OR (event_type = ANY (ARRAY['ef_debt_opened'::text, 'ef_debt_link_changed'::text, 'ef_debt_status_changed'::text, 'ef_repayment_recorded'::text, 'baseline'::text]))));
ALTER TABLE ONLY group_obligation_events ADD CONSTRAINT "group_obligation_events_check3" CHECK (((event_type = 'ef_repayment_recorded'::text) = (ef_repayment_transaction_id IS NOT NULL)));
ALTER TABLE ONLY group_obligation_events ADD CONSTRAINT "group_obligation_events_check4" CHECK (((ef_original_amount IS NULL) OR (event_type = ANY (ARRAY['ef_debt_opened'::text, 'ef_debt_link_changed'::text, 'baseline'::text]))));
ALTER TABLE ONLY group_obligation_events ADD CONSTRAINT "group_obligation_events_check5" CHECK (((event_type = 'baseline'::text) = (provenance = 'baseline'::text)));
ALTER TABLE ONLY group_obligation_events ADD CONSTRAINT "group_obligation_events_check6" CHECK (((event_type = 'divergence_noted'::text) = (provenance = 'reconciled'::text)));
ALTER TABLE ONLY group_obligation_events ADD CONSTRAINT "group_obligation_events_check7" CHECK (((provenance <> 'baseline'::text) OR ((from_status IS NULL) AND (recovers_seq IS NULL))));
ALTER TABLE ONLY group_obligation_events ADD CONSTRAINT "group_obligation_events_event_type_check" CHECK ((event_type = ANY (ARRAY['baseline'::text, 'opened'::text, 'payment_claimed'::text, 'claim_released'::text, 'paid'::text, 'missed'::text, 'recovered'::text, 'ef_coverage_claimed'::text, 'ef_coverage_released'::text, 'ef_debt_opened'::text, 'ef_debt_link_changed'::text, 'ef_debt_status_changed'::text, 'ef_repayment_recorded'::text, 'anomalous_transition'::text, 'divergence_noted'::text, 'deleted'::text])));
ALTER TABLE ONLY group_obligation_events ADD CONSTRAINT "group_obligation_events_provenance_check" CHECK ((provenance = ANY (ARRAY['live'::text, 'baseline'::text, 'reconciled'::text])));
ALTER TABLE ONLY group_obligation_exemptions ADD CONSTRAINT "group_obligation_exemptions_cause_check" CHECK ((cause = ANY (ARRAY['provider_failure'::text, 'platform_failure'::text, 'maintenance'::text, 'group_freeze'::text, 'admin_action'::text, 'other_documented'::text])));
ALTER TABLE ONLY group_obligation_exemptions ADD CONSTRAINT "group_obligation_exemptions_note_check" CHECK ((length(btrim(note)) > 0));
ALTER TABLE ONLY group_rotation_members ADD CONSTRAINT "group_rotation_members_outcome_check" CHECK ((outcome = ANY (ARRAY['completed'::text, 'left'::text, 'removed'::text, 'defaulted'::text])));
ALTER TABLE ONLY group_rotations ADD CONSTRAINT "group_rotations_kind_check" CHECK ((kind = ANY (ARRAY['initial'::text, 'migrated_initial'::text, 'renewal'::text])));
ALTER TABLE ONLY group_rotations ADD CONSTRAINT "group_rotations_planned_cycles_check" CHECK (((planned_cycles IS NULL) OR (planned_cycles >= 1)));
ALTER TABLE ONLY group_rotations ADD CONSTRAINT "group_rotations_rotation_number_check" CHECK ((rotation_number >= 1));
ALTER TABLE ONLY group_rotations ADD CONSTRAINT "group_rotations_start_cycle_check" CHECK ((start_cycle >= 1));
ALTER TABLE ONLY group_rotations ADD CONSTRAINT "group_rotations_status_check" CHECK ((status = ANY (ARRAY['forming'::text, 'active'::text, 'completed'::text])));
ALTER TABLE ONLY group_schedule_events ADD CONSTRAINT "group_schedule_events_check" CHECK (((event_type = 'baseline'::text) OR (((entity = 'cycle'::text) AND (event_type = ANY (ARRAY['scheduled'::text, 'recipient_changed'::text, 'cycle_status_changed'::text, 'cycle_dates_changed'::text, 'cycle_deleted'::text]))) OR ((entity = 'member'::text) AND (event_type = ANY (ARRAY['position_assigned'::text, 'position_cleared'::text, 'payout_recorded'::text, 'payout_flags_cleared'::text]))))));
ALTER TABLE ONLY group_schedule_events ADD CONSTRAINT "group_schedule_events_check1" CHECK (((event_type = 'baseline'::text) = (provenance = 'baseline'::text)));
ALTER TABLE ONLY group_schedule_events ADD CONSTRAINT "group_schedule_events_entity_check" CHECK ((entity = ANY (ARRAY['cycle'::text, 'member'::text])));
ALTER TABLE ONLY group_schedule_events ADD CONSTRAINT "group_schedule_events_event_type_check" CHECK ((event_type = ANY (ARRAY['baseline'::text, 'scheduled'::text, 'recipient_changed'::text, 'cycle_status_changed'::text, 'cycle_dates_changed'::text, 'cycle_deleted'::text, 'position_assigned'::text, 'position_cleared'::text, 'payout_recorded'::text, 'payout_flags_cleared'::text])));
ALTER TABLE ONLY group_schedule_events ADD CONSTRAINT "group_schedule_events_provenance_check" CHECK ((provenance = ANY (ARRAY['live'::text, 'baseline'::text, 'reconciled'::text])));
ALTER TABLE ONLY groups ADD CONSTRAINT "groups_ef_risk_band_check" CHECK ((ef_risk_band = ANY (ARRAY['safe'::text, 'elevated'::text, 'critical'::text])));
ALTER TABLE ONLY groups ADD CONSTRAINT "groups_min_contribution_amount" CHECK ((contribution_amount >= 500)) NOT VALID;
ALTER TABLE ONLY groups ADD CONSTRAINT "groups_valid_member_range" CHECK (((max_members >= 5) AND (max_members <= 20))) NOT VALID;
ALTER TABLE ONLY groups ADD CONSTRAINT "valid_member_range" CHECK (((max_members >= 5) AND (max_members <= 20)));
ALTER TABLE ONLY identity_claims ADD CONSTRAINT "identity_claims_identifier_hash_check" CHECK ((length(identifier_hash) = 64));
ALTER TABLE ONLY identity_claims ADD CONSTRAINT "identity_claims_identifier_type_check" CHECK ((identifier_type = ANY (ARRAY['BVN'::text, 'NIN'::text])));
ALTER TABLE ONLY identity_claims ADD CONSTRAINT "identity_claims_owner_matches_status" CHECK ((((status = 'active'::text) AND (user_id IS NOT NULL)) OR ((status = 'held_for_review'::text) AND (user_id IS NULL))));
ALTER TABLE ONLY identity_claims ADD CONSTRAINT "identity_claims_status_check" CHECK ((status = ANY (ARRAY['active'::text, 'held_for_review'::text])));
ALTER TABLE ONLY identity_conflict_cases ADD CONSTRAINT "identity_conflict_cases_identifier_type_check" CHECK ((identifier_type = ANY (ARRAY['BVN'::text, 'NIN'::text])));
ALTER TABLE ONLY identity_conflict_cases ADD CONSTRAINT "identity_conflict_cases_kind_check" CHECK ((kind = ANY (ARRAY['already_claimed'::text, 'held_legacy_duplicate'::text, 'second_identifier_for_account'::text])));
ALTER TABLE ONLY identity_conflict_cases ADD CONSTRAINT "identity_conflict_cases_outcome_check" CHECK ((outcome = ANY (ARRAY['keep_existing'::text, 'assign_held_to_claimant'::text])));
ALTER TABLE ONLY identity_conflict_cases ADD CONSTRAINT "identity_conflict_cases_status_check" CHECK ((status = ANY (ARRAY['open'::text, 'resolved'::text])));
ALTER TABLE ONLY identity_documents ADD CONSTRAINT "identity_documents_document_type_check" CHECK ((document_type = ANY (ARRAY['national_id'::text, 'passport'::text, 'drivers_license'::text, 'proof_of_address'::text, 'other'::text])));
ALTER TABLE ONLY identity_documents ADD CONSTRAINT "identity_documents_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])));
ALTER TABLE ONLY inferred_recurring_obligations ADD CONSTRAINT "inferred_recurring_obligations_confidence_check" CHECK ((confidence = ANY (ARRAY['low'::text, 'moderate'::text, 'high'::text])));
ALTER TABLE ONLY inferred_recurring_obligations ADD CONSTRAINT "inferred_recurring_obligations_status_check" CHECK ((status = ANY (ARRAY['active'::text, 'dormant'::text])));
ALTER TABLE ONLY intelligence_activation_evaluations ADD CONSTRAINT "iae_no_identifiers_in_conditions" CHECK (((conditions)::text !~* '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'::text));
ALTER TABLE ONLY intelligence_activation_evaluations ADD CONSTRAINT "iae_no_identifiers_in_counts" CHECK (((qualifying_counts)::text !~* '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'::text));
ALTER TABLE ONLY intelligence_activation_evaluations ADD CONSTRAINT "iae_period_order" CHECK (((evidence_period_start IS NULL) OR (evidence_period_end IS NULL) OR (evidence_period_start <= evidence_period_end)));
ALTER TABLE ONLY intelligence_activation_evaluations ADD CONSTRAINT "intelligence_activation_evaluation_implementation_version_check" CHECK ((length(btrim(implementation_version)) > 0));
ALTER TABLE ONLY intelligence_activation_evaluations ADD CONSTRAINT "intelligence_activation_evaluations_conditions_check" CHECK (((jsonb_typeof(conditions) = 'array'::text) AND (jsonb_array_length(conditions) > 0)));
ALTER TABLE ONLY intelligence_activation_evaluations ADD CONSTRAINT "intelligence_activation_evaluations_consumer_check" CHECK ((consumer = ANY (ARRAY['removal'::text, 'ranking'::text, 'group_behavior'::text, 'group_health'::text, 'early_payout'::text, 'promotion'::text])));
ALTER TABLE ONLY intelligence_activation_evaluations ADD CONSTRAINT "intelligence_activation_evaluations_outcome_check" CHECK ((outcome = ANY (ARRAY['ready'::text, 'not_ready'::text])));
ALTER TABLE ONLY intelligence_activation_evaluations ADD CONSTRAINT "intelligence_activation_evaluations_qualifying_counts_check" CHECK ((jsonb_typeof(qualifying_counts) = 'object'::text));
ALTER TABLE ONLY intelligence_activation_log ADD CONSTRAINT "ial_activation_needs_period" CHECK (((decision <> 'activated'::text) OR ((evidence_period_start IS NOT NULL) AND (evidence_period_end IS NOT NULL))));
ALTER TABLE ONLY intelligence_activation_log ADD CONSTRAINT "ial_period_order" CHECK (((evidence_period_start IS NULL) OR (evidence_period_end IS NULL) OR (evidence_period_start <= evidence_period_end)));
ALTER TABLE ONLY intelligence_activation_log ADD CONSTRAINT "intelligence_activation_log_conditions_check" CHECK (((jsonb_typeof(conditions) = 'array'::text) AND (jsonb_array_length(conditions) > 0)));
ALTER TABLE ONLY intelligence_activation_log ADD CONSTRAINT "intelligence_activation_log_consumer_check" CHECK ((consumer = ANY (ARRAY['removal'::text, 'ranking'::text, 'group_behavior'::text, 'group_health'::text, 'early_payout'::text, 'promotion'::text])));
ALTER TABLE ONLY intelligence_activation_log ADD CONSTRAINT "intelligence_activation_log_decision_check" CHECK ((decision = ANY (ARRAY['activated'::text, 'deactivated'::text])));
ALTER TABLE ONLY intelligence_activation_log ADD CONSTRAINT "intelligence_activation_log_implementation_version_check" CHECK ((length(btrim(implementation_version)) > 0));
ALTER TABLE ONLY intelligence_activation_log ADD CONSTRAINT "intelligence_activation_log_qualifying_evidence_check" CHECK ((jsonb_typeof(qualifying_evidence) = 'object'::text));
ALTER TABLE ONLY intelligence_activation_log ADD CONSTRAINT "intelligence_activation_log_reason_check" CHECK ((length(btrim(reason)) > 0));
ALTER TABLE ONLY ledger_entries ADD CONSTRAINT "ledger_entries_amount_check" CHECK ((amount > 0));
ALTER TABLE ONLY ledger_entries ADD CONSTRAINT "valid_entry_hash" CHECK ((entry_hash ~ '^[a-f0-9]{64}$'::text));
ALTER TABLE ONLY ledger_entries ADD CONSTRAINT "valid_previous_hash" CHECK ((previous_hash ~ '^([a-f0-9]{64}|GENESIS)$'::text));
ALTER TABLE ONLY legal_holds ADD CONSTRAINT "legal_holds_check" CHECK (((scope_type = 'all_evidence'::text) = (scope_id IS NULL)));
ALTER TABLE ONLY legal_holds ADD CONSTRAINT "legal_holds_check1" CHECK (((status = 'released'::text) = (released_at IS NOT NULL)));
ALTER TABLE ONLY legal_holds ADD CONSTRAINT "legal_holds_reason_check" CHECK ((length(btrim(reason)) >= 10));
ALTER TABLE ONLY legal_holds ADD CONSTRAINT "legal_holds_scope_type_check" CHECK ((scope_type = ANY (ARRAY['user'::text, 'transaction'::text, 'group'::text, 'all_evidence'::text])));
ALTER TABLE ONLY legal_holds ADD CONSTRAINT "legal_holds_status_check" CHECK ((status = ANY (ARRAY['active'::text, 'released'::text])));
ALTER TABLE ONLY marketing_spend ADD CONSTRAINT "marketing_spend_amount_check" CHECK ((amount >= (0)::numeric));
ALTER TABLE ONLY marketing_spend ADD CONSTRAINT "marketing_spend_check" CHECK ((period_end >= period_start));
ALTER TABLE ONLY notification_deliveries ADD CONSTRAINT "valid_attempt_number" CHECK ((attempt_number >= 1));
ALTER TABLE ONLY notification_push_receipts ADD CONSTRAINT "notification_push_receipts_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'ok'::text, 'error'::text, 'expired'::text])));
ALTER TABLE ONLY operational_outcomes ADD CONSTRAINT "failure_reason_required_if_failed" CHECK (((status <> 'failed'::outcome_status) OR (failure_reason IS NOT NULL)));
ALTER TABLE ONLY operational_outcomes ADD CONSTRAINT "operational_outcomes_product_check" CHECK ((product = ANY (ARRAY['daily_utilities'::text, 'group_savings'::text])));
ALTER TABLE ONLY phone_canonicalization_log ADD CONSTRAINT "phone_canonicalization_log_table_name_check" CHECK ((table_name = ANY (ARRAY['users'::text, 'profiles'::text])));
ALTER TABLE ONLY phone_change_requests ADD CONSTRAINT "phone_change_requests_attempts_check" CHECK ((attempts >= 0));
ALTER TABLE ONLY phone_change_requests ADD CONSTRAINT "phone_change_requests_new_phone_check" CHECK ((new_phone ~ '^\+[1-9][0-9]{7,14}$'::text));
ALTER TABLE ONLY phone_change_requests ADD CONSTRAINT "phone_change_requests_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'completed'::text, 'expired'::text, 'cancelled'::text])));
ALTER TABLE ONLY phone_change_requests ADD CONSTRAINT "phone_change_requests_via_check" CHECK ((via = ANY (ARRAY['supabase'::text, 'mock'::text])));
ALTER TABLE ONLY profiles ADD CONSTRAINT "profiles_phone_e164_check" CHECK (((phone_number IS NULL) OR (phone_number ~ '^\+[1-9][0-9]{7,14}$'::text) OR (phone_number ~ '^deleted-'::text)));
ALTER TABLE ONLY provider_cost_rates ADD CONSTRAINT "provider_cost_rates_fixed_fee_check" CHECK (((fixed_fee >= ('-100000'::integer)::numeric) AND (fixed_fee <= (100000)::numeric)));
ALTER TABLE ONLY provider_cost_rates ADD CONSTRAINT "provider_cost_rates_percent_fee_check" CHECK (((percent_fee >= ('-100'::integer)::numeric) AND (percent_fee <= (100)::numeric)));
ALTER TABLE ONLY provider_interactions ADD CONSTRAINT "provider_interactions_mode_check" CHECK ((mode = ANY (ARRAY['mock'::text, 'live'::text])));
ALTER TABLE ONLY provider_interactions ADD CONSTRAINT "provider_interactions_outcome_check" CHECK ((outcome = ANY (ARRAY['confirmed_success'::text, 'confirmed_failure'::text, 'unknown'::text])));
ALTER TABLE ONLY provider_statement_batches ADD CONSTRAINT "provider_statement_batches_check" CHECK ((period_to >= period_from));
ALTER TABLE ONLY provider_statement_batches ADD CONSTRAINT "provider_statement_batches_mode_check" CHECK ((mode = ANY (ARRAY['mock'::text, 'live'::text])));
ALTER TABLE ONLY provider_statement_batches ADD CONSTRAINT "provider_statement_batches_source_check" CHECK ((source = ANY (ARRAY['vfd_account_transactions'::text, 'vfd_virtual_account_transactions'::text, 'manual_import'::text, 'test_fixture'::text])));
ALTER TABLE ONLY provider_statement_lines ADD CONSTRAINT "provider_statement_lines_amount_check" CHECK ((amount > (0)::numeric));
ALTER TABLE ONLY provider_statement_lines ADD CONSTRAINT "provider_statement_lines_direction_check" CHECK ((direction = ANY (ARRAY['inflow'::text, 'outflow'::text])));
ALTER TABLE ONLY provider_statement_lines ADD CONSTRAINT "provider_statement_lines_status_class_check" CHECK ((status_class = ANY (ARRAY['success'::text, 'failed'::text, 'pending'::text, 'unknown'::text])));
ALTER TABLE ONLY provider_webhook_event_outcomes ADD CONSTRAINT "provider_webhook_event_outcomes_status_check" CHECK ((status = ANY (ARRAY['processed'::text, 'ignored'::text, 'rejected'::text, 'error'::text])));
ALTER TABLE ONLY provider_webhook_events ADD CONSTRAINT "provider_webhook_events_body_bytes_check" CHECK ((body_bytes >= 0));
ALTER TABLE ONLY provider_webhook_events ADD CONSTRAINT "provider_webhook_events_check" CHECK (((raw_payload IS NOT NULL) OR (raw_text IS NOT NULL) OR (signature_verified = false)));
ALTER TABLE ONLY rate_limit_counters ADD CONSTRAINT "rate_limit_counters_hits_check" CHECK ((hits >= 0));
ALTER TABLE ONLY recovery_notifications ADD CONSTRAINT "recovery_notifications_audience_check" CHECK ((audience = ANY (ARRAY['requester_sms'::text, 'holder_sms'::text, 'holder_push'::text])));
ALTER TABLE ONLY recovery_notifications ADD CONSTRAINT "recovery_notifications_event_check" CHECK ((event = ANY (ARRAY['request_ack'::text, 'request_received'::text, 'approved'::text, 'rejected'::text, 'completed'::text])));
ALTER TABLE ONLY recovery_notifications ADD CONSTRAINT "recovery_notifications_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'provider_accepted'::text, 'failed'::text, 'skipped'::text])));
ALTER TABLE ONLY referrals ADD CONSTRAINT "referrals_status_check" CHECK ((status = ANY (ARRAY['invited'::text, 'joined'::text, 'rewarded'::text])));
ALTER TABLE ONLY rule_definitions ADD CONSTRAINT "valid_effectivity" CHECK (((effective_until IS NULL) OR (effective_until > effective_from)));
ALTER TABLE ONLY scheduled_payments ADD CONSTRAINT "scheduled_payments_amount_check" CHECK ((amount > 0));
ALTER TABLE ONLY scheduled_payments ADD CONSTRAINT "scheduled_payments_network_check" CHECK ((network = ANY (ARRAY['MTN'::text, 'AIRTEL'::text, 'GLO'::text, '9MOBILE'::text])));
ALTER TABLE ONLY scheduled_payments ADD CONSTRAINT "scheduled_payments_payment_type_check" CHECK ((payment_type = 'airtime'::text));
ALTER TABLE ONLY scheduled_payments ADD CONSTRAINT "scheduled_payments_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'executed'::text, 'failed'::text, 'cancelled'::text])));
ALTER TABLE ONLY settlement_batches ADD CONSTRAINT "settlement_batches_status_check" CHECK ((status = ANY (ARRAY['open'::text, 'processing'::text, 'settled'::text, 'failed'::text])));
ALTER TABLE ONLY staff_invitations ADD CONSTRAINT "staff_invitations_position_check" CHECK ((("position" IS NULL) OR ("position" = ANY (ARRAY['founder_1'::text, 'founder_2'::text]))));
ALTER TABLE ONLY staff_invitations ADD CONSTRAINT "staff_invitations_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'revoked'::text, 'expired'::text])));
ALTER TABLE ONLY statement_requests ADD CONSTRAINT "statement_requests_format_check" CHECK ((format = ANY (ARRAY['pdf'::text, 'csv'::text])));
ALTER TABLE ONLY statement_requests ADD CONSTRAINT "statement_requests_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'completed'::text, 'failed'::text])));
ALTER TABLE ONLY str_reports ADD CONSTRAINT "str_reports_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'pending_review'::text, 'submitted'::text, 'dismissed'::text, 'closed'::text])));
ALTER TABLE ONLY system_events_aggregated ADD CONSTRAINT "system_events_aggregated_severity_check" CHECK ((severity = ANY (ARRAY['low'::text, 'medium'::text, 'high'::text, 'critical'::text])));
ALTER TABLE ONLY system_events_aggregated ADD CONSTRAINT "system_events_aggregated_status_check" CHECK ((status = ANY (ARRAY['open'::text, 'investigating'::text, 'resolved'::text])));
ALTER TABLE ONLY system_risk_clusters ADD CONSTRAINT "system_risk_clusters_risk_level_check" CHECK ((risk_level = ANY (ARRAY['low'::text, 'medium'::text, 'high'::text, 'critical'::text])));
ALTER TABLE ONLY system_risk_clusters ADD CONSTRAINT "system_risk_clusters_status_check" CHECK ((status = ANY (ARRAY['open'::text, 'monitoring'::text, 'resolved'::text])));
ALTER TABLE ONLY system_state ADD CONSTRAINT "system_state_current_state_check" CHECK ((current_state = ANY (ARRAY['NORMAL'::text, 'DEGRADED'::text, 'MAINTENANCE'::text, 'EMERGENCY'::text])));
ALTER TABLE ONLY test_origin_policy ADD CONSTRAINT "test_origin_policy_id_check" CHECK (id);
ALTER TABLE ONLY transaction_authorisations ADD CONSTRAINT "transaction_authorisations_method_check" CHECK ((method = ANY (ARRAY['pin'::text, 'biometric'::text])));
ALTER TABLE ONLY transaction_authorisations ADD CONSTRAINT "transaction_authorisations_payload_hash_check" CHECK ((length(payload_hash) = 64));
ALTER TABLE ONLY transaction_authorisations ADD CONSTRAINT "transaction_authorisations_purpose_check" CHECK ((purpose = ANY (ARRAY['transfer'::text, 'withdraw'::text, 'airtime'::text, 'data'::text, 'bill'::text, 'airtime_schedule'::text])));
ALTER TABLE ONLY transaction_authorisations ADD CONSTRAINT "transaction_authorisations_status_check" CHECK ((status = ANY (ARRAY['challenge'::text, 'authorised'::text, 'consumed'::text, 'expired'::text])));
ALTER TABLE ONLY transaction_biometric_keys ADD CONSTRAINT "transaction_biometric_keys_platform_check" CHECK ((platform = ANY (ARRAY['ios'::text, 'android'::text])));
ALTER TABLE ONLY transaction_biometric_keys ADD CONSTRAINT "transaction_biometric_keys_public_key_check" CHECK (((length(public_key) >= 80) AND (length(public_key) <= 400)));
ALTER TABLE ONLY transactions ADD CONSTRAINT "transactions_total_amount_check" CHECK ((total_amount >= 0));
ALTER TABLE ONLY transactions ADD CONSTRAINT "transactions_transaction_type_check" CHECK ((transaction_type = ANY (ARRAY['deposit'::text, 'withdrawal'::text, 'transfer'::text, 'contribution'::text, 'payout'::text, 'reversal'::text, 'fee'::text, 'airtime'::text, 'bill'::text, 'data'::text, 'emergency_fund_disbursement'::text, 'utility_payment'::text, 'reward'::text, 'interest'::text, 'refund'::text, 'fee_reversal'::text, 'emergency_fund_repayment'::text, 'suspense_credit'::text])));
ALTER TABLE ONLY trust_engine ADD CONSTRAINT "valid_chiuba_trust_score" CHECK (((chiuba_trust_score >= (0)::numeric) AND (chiuba_trust_score <= (100)::numeric)));
ALTER TABLE ONLY trust_engine ADD CONSTRAINT "valid_confidence_score" CHECK (((confidence_score >= (0)::numeric) AND (confidence_score <= (100)::numeric)));
ALTER TABLE ONLY trust_engine ADD CONSTRAINT "valid_cycle_multiplier" CHECK (((circle_multiplier > (0)::numeric) AND (circle_multiplier <= 1.0)));
ALTER TABLE ONLY trust_engine ADD CONSTRAINT "valid_display_score" CHECK (((display_score >= 0) AND (display_score <= 100)));
ALTER TABLE ONLY trust_engine ADD CONSTRAINT "valid_max_single_drop" CHECK ((max_single_drop >= (0)::numeric));
ALTER TABLE ONLY trust_engine ADD CONSTRAINT "valid_recovery_cap" CHECK ((recovery_cap >= (0)::numeric));
ALTER TABLE ONLY trust_engine ADD CONSTRAINT "valid_trust_window" CHECK ((window_end > window_start));
ALTER TABLE ONLY trust_engine ADD CONSTRAINT "valid_weight_model" CHECK (((behavioral_weight + capacity_weight) = 1.0));
ALTER TABLE ONLY users ADD CONSTRAINT "users_phone_e164_check" CHECK (((phone_number IS NULL) OR (phone_number ~ '^\+[1-9][0-9]{7,14}$'::text) OR (phone_number ~ '^deleted-'::text)));

-- ====================================================================================================
-- Foreign keys
-- ====================================================================================================
ALTER TABLE ONLY account_pins ADD CONSTRAINT "account_pins_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY account_recovery_cases ADD CONSTRAINT "account_recovery_cases_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY account_transaction_pins ADD CONSTRAINT "account_transaction_pins_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY admin_users ADD CONSTRAINT "admin_users_role_id_fkey" FOREIGN KEY (role_id) REFERENCES admin_roles(id);
ALTER TABLE ONLY ai_findings ADD CONSTRAINT "ai_findings_acknowledged_by_fkey" FOREIGN KEY (acknowledged_by) REFERENCES auth.users(id);
ALTER TABLE ONLY ai_findings ADD CONSTRAINT "ai_findings_related_event_id_fkey" FOREIGN KEY (related_event_id) REFERENCES events(id);
ALTER TABLE ONLY ai_findings ADD CONSTRAINT "ai_findings_resolved_by_fkey" FOREIGN KEY (resolved_by) REFERENCES auth.users(id);
ALTER TABLE ONLY ai_investigation_runs ADD CONSTRAINT "ai_investigation_runs_finding_id_fkey" FOREIGN KEY (finding_id) REFERENCES ai_findings(id);
ALTER TABLE ONLY ai_investigation_runs ADD CONSTRAINT "ai_investigation_runs_trigger_event_id_fkey" FOREIGN KEY (trigger_event_id) REFERENCES events(id);
ALTER TABLE ONLY auth_session_proofs ADD CONSTRAINT "auth_session_proofs_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY authentication ADD CONSTRAINT "authentication_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY behavioral_metrics ADD CONSTRAINT "behavioral_metrics_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY behavioral_signals ADD CONSTRAINT "behavioral_signals_event_id_fkey" FOREIGN KEY (event_id) REFERENCES events(id);
ALTER TABLE ONLY behavioral_signals ADD CONSTRAINT "behavioral_signals_rule_id_fkey" FOREIGN KEY (rule_id) REFERENCES rule_definitions(id);
ALTER TABLE ONLY behavioral_signals ADD CONSTRAINT "behavioral_signals_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY bvn_checks ADD CONSTRAINT "bvn_checks_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY capacity_metrics ADD CONSTRAINT "capacity_metrics_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY capital_deployments ADD CONSTRAINT "capital_deployments_account_id_fkey" FOREIGN KEY (account_id) REFERENCES accounts(id);
ALTER TABLE ONLY capital_deployments ADD CONSTRAINT "capital_deployments_capital_lot_id_fkey" FOREIGN KEY (capital_lot_id) REFERENCES capital_lots(id);
ALTER TABLE ONLY capital_deployments ADD CONSTRAINT "capital_deployments_debit_ledger_entry_id_fkey" FOREIGN KEY (debit_ledger_entry_id) REFERENCES ledger_entries(id);
ALTER TABLE ONLY capital_deployments ADD CONSTRAINT "capital_deployments_transaction_id_fkey" FOREIGN KEY (transaction_id) REFERENCES transactions(id);
ALTER TABLE ONLY capital_deployments ADD CONSTRAINT "capital_deployments_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY capital_intelligence_cursor ADD CONSTRAINT "capital_intelligence_cursor_account_id_fkey" FOREIGN KEY (account_id) REFERENCES accounts(id);
ALTER TABLE ONLY capital_intelligence_cursor ADD CONSTRAINT "capital_intelligence_cursor_last_processed_entry_id_fkey" FOREIGN KEY (last_processed_entry_id) REFERENCES ledger_entries(id);
ALTER TABLE ONLY capital_lots ADD CONSTRAINT "capital_lots_account_id_fkey" FOREIGN KEY (account_id) REFERENCES accounts(id);
ALTER TABLE ONLY capital_lots ADD CONSTRAINT "capital_lots_ledger_entry_id_fkey" FOREIGN KEY (ledger_entry_id) REFERENCES ledger_entries(id);
ALTER TABLE ONLY capital_lots ADD CONSTRAINT "capital_lots_transaction_id_fkey" FOREIGN KEY (transaction_id) REFERENCES transactions(id);
ALTER TABLE ONLY capital_lots ADD CONSTRAINT "capital_lots_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY capital_retention_metrics ADD CONSTRAINT "capital_retention_metrics_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY chargeback_cases ADD CONSTRAINT "chargeback_cases_ticket_id_fkey" FOREIGN KEY (ticket_id) REFERENCES support_tickets(id);
ALTER TABLE ONLY chargeback_cases ADD CONSTRAINT "chargeback_cases_transaction_id_fkey" FOREIGN KEY (transaction_id) REFERENCES transactions(id);
ALTER TABLE ONLY context_bands ADD CONSTRAINT "context_bands_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY cross_account_signals ADD CONSTRAINT "cross_account_signals_primary_user_id_fkey" FOREIGN KEY (primary_user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY decision_snapshot_candidates ADD CONSTRAINT "decision_snapshot_candidates_snapshot_id_fkey" FOREIGN KEY (snapshot_id) REFERENCES decision_snapshots(id);
ALTER TABLE ONLY decision_snapshot_links ADD CONSTRAINT "decision_snapshot_links_from_snapshot_id_fkey" FOREIGN KEY (from_snapshot_id) REFERENCES decision_snapshots(id);
ALTER TABLE ONLY decision_snapshot_links ADD CONSTRAINT "decision_snapshot_links_to_snapshot_id_fkey" FOREIGN KEY (to_snapshot_id) REFERENCES decision_snapshots(id);
ALTER TABLE ONLY declared_intents ADD CONSTRAINT "declared_intents_transaction_id_fkey" FOREIGN KEY (transaction_id) REFERENCES transactions(id);
ALTER TABLE ONLY declared_intents ADD CONSTRAINT "declared_intents_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY device_tokens ADD CONSTRAINT "device_tokens_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE ONLY devices ADD CONSTRAINT "devices_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY events ADD CONSTRAINT "events_initiated_by_fkey" FOREIGN KEY (initiated_by) REFERENCES auth.users(id);
ALTER TABLE ONLY events ADD CONSTRAINT "events_transaction_id_fkey" FOREIGN KEY (transaction_id) REFERENCES transactions(id);
ALTER TABLE ONLY experiment_assignments ADD CONSTRAINT "experiment_assignments_experiment_id_fkey" FOREIGN KEY (experiment_id) REFERENCES experiments(id);
ALTER TABLE ONLY experiment_results ADD CONSTRAINT "experiment_results_experiment_id_fkey" FOREIGN KEY (experiment_id) REFERENCES experiments(id);
ALTER TABLE ONLY external_statements ADD CONSTRAINT "external_statements_transaction_id_fkey" FOREIGN KEY (transaction_id) REFERENCES transactions(id);
ALTER TABLE ONLY financial_identities ADD CONSTRAINT "financial_identities_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY financial_identity_evidence ADD CONSTRAINT "financial_identity_evidence_financial_identity_id_fkey" FOREIGN KEY (financial_identity_id) REFERENCES financial_identities(id) ON DELETE CASCADE;
ALTER TABLE ONLY financial_identity_evidence ADD CONSTRAINT "financial_identity_evidence_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY financial_identity_history ADD CONSTRAINT "financial_identity_history_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY financial_identity_snapshots ADD CONSTRAINT "financial_identity_snapshots_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY financial_identity_traits ADD CONSTRAINT "financial_identity_traits_financial_identity_id_fkey" FOREIGN KEY (financial_identity_id) REFERENCES financial_identities(id) ON DELETE CASCADE;
ALTER TABLE ONLY financial_identity_traits ADD CONSTRAINT "financial_identity_traits_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY group_behavior_metrics ADD CONSTRAINT "group_behavior_metrics_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE ONLY group_cycle_contributions ADD CONSTRAINT "group_cycle_contributions_group_id_fkey" FOREIGN KEY (group_id) REFERENCES groups(id);
ALTER TABLE ONLY group_cycle_contributions ADD CONSTRAINT "group_cycle_contributions_member_id_fkey" FOREIGN KEY (member_id) REFERENCES group_members(id);
ALTER TABLE ONLY group_cycle_contributions ADD CONSTRAINT "group_cycle_contributions_transaction_id_fkey" FOREIGN KEY (transaction_id) REFERENCES transactions(id);
ALTER TABLE ONLY group_cycle_contributions ADD CONSTRAINT "group_cycle_contributions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY group_cycles ADD CONSTRAINT "group_cycles_group_id_fkey" FOREIGN KEY (group_id) REFERENCES groups(id);
ALTER TABLE ONLY group_cycles ADD CONSTRAINT "group_cycles_migration_checkpoint_id_fkey" FOREIGN KEY (migration_checkpoint_id) REFERENCES group_migration_checkpoints(id);
ALTER TABLE ONLY group_cycles ADD CONSTRAINT "group_cycles_payout_recipient_user_id_fkey" FOREIGN KEY (payout_recipient_user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY group_early_access_requests ADD CONSTRAINT "group_early_access_requests_group_id_fkey" FOREIGN KEY (group_id) REFERENCES groups(id);
ALTER TABLE ONLY group_early_access_requests ADD CONSTRAINT "group_early_access_requests_member_id_fkey" FOREIGN KEY (member_id) REFERENCES group_members(id);
ALTER TABLE ONLY group_emergency_fund_debt_repayments ADD CONSTRAINT "group_emergency_fund_debt_repayments_debt_id_fkey" FOREIGN KEY (debt_id) REFERENCES group_emergency_fund_debts(id);
ALTER TABLE ONLY group_emergency_fund_debt_repayments ADD CONSTRAINT "group_emergency_fund_debt_repayments_transaction_id_fkey" FOREIGN KEY (transaction_id) REFERENCES transactions(id);
ALTER TABLE ONLY group_emergency_fund_debts ADD CONSTRAINT "group_emergency_fund_debts_disbursement_transaction_id_fkey" FOREIGN KEY (disbursement_transaction_id) REFERENCES transactions(id);
ALTER TABLE ONLY group_emergency_fund_debts ADD CONSTRAINT "group_emergency_fund_debts_group_cycle_contribution_id_fkey" FOREIGN KEY (group_cycle_contribution_id) REFERENCES group_cycle_contributions(id);
ALTER TABLE ONLY group_emergency_fund_debts ADD CONSTRAINT "group_emergency_fund_debts_group_id_fkey" FOREIGN KEY (group_id) REFERENCES groups(id);
ALTER TABLE ONLY group_emergency_fund_debts ADD CONSTRAINT "group_emergency_fund_debts_member_id_fkey" FOREIGN KEY (member_id) REFERENCES group_members(id);
ALTER TABLE ONLY group_emergency_fund_debts ADD CONSTRAINT "group_emergency_fund_debts_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY group_health_snapshots ADD CONSTRAINT "group_health_snapshots_group_id_fkey" FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE;
ALTER TABLE ONLY group_invitation_links ADD CONSTRAINT "group_invitation_links_group_id_fkey" FOREIGN KEY (group_id) REFERENCES groups(id);
ALTER TABLE ONLY group_invitation_links ADD CONSTRAINT "group_invitation_links_issued_by_fkey" FOREIGN KEY (issued_by) REFERENCES auth.users(id);
ALTER TABLE ONLY group_members ADD CONSTRAINT "group_members_group_id_fkey" FOREIGN KEY (group_id) REFERENCES groups(id);
ALTER TABLE ONLY group_members ADD CONSTRAINT "group_members_migration_checkpoint_id_fkey" FOREIGN KEY (migration_checkpoint_id) REFERENCES group_migration_checkpoints(id);
ALTER TABLE ONLY group_members ADD CONSTRAINT "group_members_position_assigned_by_fkey" FOREIGN KEY (position_assigned_by) REFERENCES auth.users(id);
ALTER TABLE ONLY group_members ADD CONSTRAINT "group_members_removed_by_fkey" FOREIGN KEY (removed_by) REFERENCES auth.users(id);
ALTER TABLE ONLY group_members ADD CONSTRAINT "group_members_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY group_migration_checkpoints ADD CONSTRAINT "group_migration_checkpoints_designated_leader_user_id_fkey" FOREIGN KEY (designated_leader_user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY group_migration_checkpoints ADD CONSTRAINT "group_migration_checkpoints_group_id_fkey" FOREIGN KEY (group_id) REFERENCES groups(id);
ALTER TABLE ONLY group_migration_checkpoints ADD CONSTRAINT "group_migration_checkpoints_initiated_by_admin_id_fkey" FOREIGN KEY (initiated_by_admin_id) REFERENCES auth.users(id);
ALTER TABLE ONLY group_migration_members ADD CONSTRAINT "group_migration_members_checkpoint_id_fkey" FOREIGN KEY (checkpoint_id) REFERENCES group_migration_checkpoints(id);
ALTER TABLE ONLY group_migration_members ADD CONSTRAINT "group_migration_members_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY group_milestones ADD CONSTRAINT "group_milestones_group_id_fkey" FOREIGN KEY (group_id) REFERENCES groups(id);
ALTER TABLE ONLY group_milestones ADD CONSTRAINT "group_milestones_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY group_obligation_events ADD CONSTRAINT "group_obligation_events_recovers_seq_obligation_id_fkey" FOREIGN KEY (recovers_seq, obligation_id) REFERENCES group_obligation_events(seq, obligation_id);
ALTER TABLE ONLY group_rotation_members ADD CONSTRAINT "group_rotation_members_group_id_fkey" FOREIGN KEY (group_id) REFERENCES groups(id);
ALTER TABLE ONLY group_rotation_members ADD CONSTRAINT "group_rotation_members_rotation_id_fkey" FOREIGN KEY (rotation_id) REFERENCES group_rotations(id);
ALTER TABLE ONLY group_rotation_members ADD CONSTRAINT "group_rotation_members_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY group_rotations ADD CONSTRAINT "group_rotations_created_by_fkey" FOREIGN KEY (created_by) REFERENCES auth.users(id);
ALTER TABLE ONLY group_rotations ADD CONSTRAINT "group_rotations_group_id_fkey" FOREIGN KEY (group_id) REFERENCES groups(id);
ALTER TABLE ONLY groups ADD CONSTRAINT "groups_created_by_fkey" FOREIGN KEY (created_by) REFERENCES auth.users(id);
ALTER TABLE ONLY groups ADD CONSTRAINT "groups_migration_checkpoint_id_fkey" FOREIGN KEY (migration_checkpoint_id) REFERENCES group_migration_checkpoints(id);
ALTER TABLE ONLY identity_audit_logs ADD CONSTRAINT "identity_audit_logs_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id);
ALTER TABLE ONLY identity_claims ADD CONSTRAINT "identity_claims_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE ONLY identity_documents ADD CONSTRAINT "identity_documents_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY identity_verification ADD CONSTRAINT "identity_verification_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY inferred_obligation_fulfillments ADD CONSTRAINT "inferred_obligation_fulfillments_obligation_id_fkey" FOREIGN KEY (obligation_id) REFERENCES inferred_recurring_obligations(id);
ALTER TABLE ONLY inferred_obligation_fulfillments ADD CONSTRAINT "inferred_obligation_fulfillments_transaction_id_fkey" FOREIGN KEY (transaction_id) REFERENCES transactions(id);
ALTER TABLE ONLY inferred_recurring_obligations ADD CONSTRAINT "inferred_recurring_obligations_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY intelligence_activation_evaluations ADD CONSTRAINT "intelligence_activation_evaluations_activation_log_id_fkey" FOREIGN KEY (activation_log_id) REFERENCES intelligence_activation_log(id);
ALTER TABLE ONLY intent_classifications ADD CONSTRAINT "intent_classifications_event_id_fkey" FOREIGN KEY (event_id) REFERENCES events(id);
ALTER TABLE ONLY intent_classifications ADD CONSTRAINT "intent_classifications_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY kyc_profiles ADD CONSTRAINT "kyc_profiles_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY ledger_entries ADD CONSTRAINT "ledger_entries_account_id_fkey" FOREIGN KEY (account_id) REFERENCES accounts(id);
ALTER TABLE ONLY ledger_entries ADD CONSTRAINT "ledger_entries_transaction_id_fkey" FOREIGN KEY (transaction_id) REFERENCES transactions(id);
ALTER TABLE ONLY liquidity_events ADD CONSTRAINT "liquidity_events_treasury_account_id_fkey" FOREIGN KEY (treasury_account_id) REFERENCES treasury_accounts(id);
ALTER TABLE ONLY nin_checks ADD CONSTRAINT "nin_checks_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY notification_dead_letter ADD CONSTRAINT "notification_dead_letter_notification_id_fkey" FOREIGN KEY (notification_id) REFERENCES notifications(id);
ALTER TABLE ONLY notification_deliveries ADD CONSTRAINT "notification_deliveries_notification_id_fkey" FOREIGN KEY (notification_id) REFERENCES notifications(id);
ALTER TABLE ONLY notification_preferences ADD CONSTRAINT "notification_preferences_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE ONLY notification_push_receipts ADD CONSTRAINT "notification_push_receipts_delivery_id_fkey" FOREIGN KEY (delivery_id) REFERENCES notification_deliveries(id);
ALTER TABLE ONLY notification_suppressions ADD CONSTRAINT "notification_suppressions_event_id_fkey" FOREIGN KEY (event_id) REFERENCES events(id);
ALTER TABLE ONLY notification_suppressions ADD CONSTRAINT "notification_suppressions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE ONLY notifications ADD CONSTRAINT "notifications_event_id_fkey" FOREIGN KEY (event_id) REFERENCES events(id);
ALTER TABLE ONLY notifications ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE ONLY operational_outcomes ADD CONSTRAINT "operational_outcomes_event_id_fkey" FOREIGN KEY (event_id) REFERENCES events(id);
ALTER TABLE ONLY operational_outcomes ADD CONSTRAINT "operational_outcomes_resolved_by_fkey" FOREIGN KEY (resolved_by) REFERENCES auth.users(id);
ALTER TABLE ONLY operational_outcomes ADD CONSTRAINT "operational_outcomes_reversed_by_outcome_id_fkey" FOREIGN KEY (reversed_by_outcome_id) REFERENCES operational_outcomes(id);
ALTER TABLE ONLY operational_outcomes ADD CONSTRAINT "operational_outcomes_transaction_id_fkey" FOREIGN KEY (transaction_id) REFERENCES transactions(id);
ALTER TABLE ONLY payment_references ADD CONSTRAINT "payment_references_transaction_id_fkey" FOREIGN KEY (transaction_id) REFERENCES transactions(id);
ALTER TABLE ONLY phone_change_requests ADD CONSTRAINT "phone_change_requests_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY product_funnel_metrics ADD CONSTRAINT "product_funnel_metrics_funnel_id_fkey" FOREIGN KEY (funnel_id) REFERENCES product_funnels(id);
ALTER TABLE ONLY profiles ADD CONSTRAINT "profiles_referred_by_fkey" FOREIGN KEY (referred_by) REFERENCES auth.users(id);
ALTER TABLE ONLY profiles ADD CONSTRAINT "profiles_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY provider_statement_lines ADD CONSTRAINT "provider_statement_lines_batch_id_fkey" FOREIGN KEY (batch_id) REFERENCES provider_statement_batches(id);
ALTER TABLE ONLY provider_webhook_event_outcomes ADD CONSTRAINT "provider_webhook_event_outcomes_event_id_fkey" FOREIGN KEY (event_id) REFERENCES provider_webhook_events(id);
ALTER TABLE ONLY provider_webhook_events ADD CONSTRAINT "provider_webhook_events_duplicate_of_fkey" FOREIGN KEY (duplicate_of) REFERENCES provider_webhook_events(id);
ALTER TABLE ONLY reconciliation_items ADD CONSTRAINT "reconciliation_items_external_statement_id_fkey" FOREIGN KEY (external_statement_id) REFERENCES external_statements(id);
ALTER TABLE ONLY reconciliation_items ADD CONSTRAINT "reconciliation_items_ledger_entry_id_fkey" FOREIGN KEY (ledger_entry_id) REFERENCES ledger_entries(id);
ALTER TABLE ONLY reconciliation_items ADD CONSTRAINT "reconciliation_items_run_id_fkey" FOREIGN KEY (run_id) REFERENCES reconciliation_runs(id);
ALTER TABLE ONLY reconciliation_items ADD CONSTRAINT "reconciliation_items_transaction_id_fkey" FOREIGN KEY (transaction_id) REFERENCES transactions(id);
ALTER TABLE ONLY reconciliation_mismatches ADD CONSTRAINT "reconciliation_mismatches_run_id_fkey" FOREIGN KEY (run_id) REFERENCES reconciliation_runs(id);
ALTER TABLE ONLY reconciliation_mismatches ADD CONSTRAINT "reconciliation_mismatches_transaction_id_fkey" FOREIGN KEY (transaction_id) REFERENCES transactions(id);
ALTER TABLE ONLY referrals ADD CONSTRAINT "referrals_referred_user_id_fkey" FOREIGN KEY (referred_user_id) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY referrals ADD CONSTRAINT "referrals_referrer_user_id_fkey" FOREIGN KEY (referrer_user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY rule_appeals ADD CONSTRAINT "rule_appeals_execution_id_fkey" FOREIGN KEY (execution_id) REFERENCES rule_execution_log(id);
ALTER TABLE ONLY rule_appeals ADD CONSTRAINT "rule_appeals_reviewed_by_fkey" FOREIGN KEY (reviewed_by) REFERENCES auth.users(id);
ALTER TABLE ONLY rule_appeals ADD CONSTRAINT "rule_appeals_rule_id_fkey" FOREIGN KEY (rule_id) REFERENCES rule_definitions(id);
ALTER TABLE ONLY rule_appeals ADD CONSTRAINT "rule_appeals_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY rule_execution_log ADD CONSTRAINT "rule_execution_log_event_id_fkey" FOREIGN KEY (event_id) REFERENCES events(id);
ALTER TABLE ONLY rule_execution_log ADD CONSTRAINT "rule_execution_log_outcome_id_fkey" FOREIGN KEY (outcome_id) REFERENCES operational_outcomes(id);
ALTER TABLE ONLY rule_execution_log ADD CONSTRAINT "rule_execution_log_overridden_by_fkey" FOREIGN KEY (overridden_by) REFERENCES auth.users(id);
ALTER TABLE ONLY rule_execution_log ADD CONSTRAINT "rule_execution_log_rule_id_fkey" FOREIGN KEY (rule_id) REFERENCES rule_definitions(id);
ALTER TABLE ONLY rule_execution_log ADD CONSTRAINT "rule_execution_log_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY sanctions_checks ADD CONSTRAINT "sanctions_checks_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY scheduled_payments ADD CONSTRAINT "scheduled_payments_transaction_id_fkey" FOREIGN KEY (transaction_id) REFERENCES transactions(id);
ALTER TABLE ONLY scheduled_payments ADD CONSTRAINT "scheduled_payments_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY sessions ADD CONSTRAINT "sessions_device_id_fkey" FOREIGN KEY (device_id) REFERENCES devices(device_id);
ALTER TABLE ONLY sessions ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY settlement_forecasts ADD CONSTRAINT "settlement_forecasts_transaction_id_fkey" FOREIGN KEY (transaction_id) REFERENCES transactions(id);
ALTER TABLE ONLY settlement_states ADD CONSTRAINT "settlement_states_transaction_id_fkey" FOREIGN KEY (transaction_id) REFERENCES transactions(id);
ALTER TABLE ONLY staff_invitations ADD CONSTRAINT "staff_invitations_role_id_fkey" FOREIGN KEY (role_id) REFERENCES admin_roles(id);
ALTER TABLE ONLY statement_requests ADD CONSTRAINT "statement_requests_account_id_fkey" FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE ONLY statement_requests ADD CONSTRAINT "statement_requests_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY str_reports ADD CONSTRAINT "str_reports_reviewed_by_fkey" FOREIGN KEY (reviewed_by) REFERENCES auth.users(id);
ALTER TABLE ONLY str_reports ADD CONSTRAINT "str_reports_submitted_by_fkey" FOREIGN KEY (submitted_by) REFERENCES auth.users(id);
ALTER TABLE ONLY system_risk_clusters ADD CONSTRAINT "system_risk_clusters_resolved_by_fkey" FOREIGN KEY (resolved_by) REFERENCES auth.users(id);
ALTER TABLE ONLY system_state ADD CONSTRAINT "system_state_changed_by_fkey" FOREIGN KEY (changed_by) REFERENCES auth.users(id);
ALTER TABLE ONLY ticket_attachments ADD CONSTRAINT "ticket_attachments_ticket_id_fkey" FOREIGN KEY (ticket_id) REFERENCES support_tickets(id) ON DELETE CASCADE;
ALTER TABLE ONLY ticket_escalations ADD CONSTRAINT "ticket_escalations_ticket_id_fkey" FOREIGN KEY (ticket_id) REFERENCES support_tickets(id) ON DELETE CASCADE;
ALTER TABLE ONLY ticket_messages ADD CONSTRAINT "ticket_messages_ticket_id_fkey" FOREIGN KEY (ticket_id) REFERENCES support_tickets(id) ON DELETE CASCADE;
ALTER TABLE ONLY transaction_attempts ADD CONSTRAINT "transaction_attempts_transaction_id_fkey" FOREIGN KEY (transaction_id) REFERENCES transactions(id);
ALTER TABLE ONLY transaction_authorisations ADD CONSTRAINT "transaction_authorisations_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY transaction_biometric_keys ADD CONSTRAINT "transaction_biometric_keys_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY transactions ADD CONSTRAINT "transactions_settlement_batch_id_fkey" FOREIGN KEY (settlement_batch_id) REFERENCES settlement_batches(id);
ALTER TABLE ONLY trust_engine ADD CONSTRAINT "trust_engine_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE ONLY user_roles ADD CONSTRAINT "user_roles_role_id_fkey" FOREIGN KEY (role_id) REFERENCES roles(role_id) ON DELETE CASCADE;
ALTER TABLE ONLY user_roles ADD CONSTRAINT "user_roles_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY verification_attempts ADD CONSTRAINT "verification_attempts_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

-- ====================================================================================================
-- Indexes (those not created by a constraint)
-- ====================================================================================================
CREATE UNIQUE INDEX IF NOT EXISTS account_recovery_one_open_per_kind ON public.account_recovery_cases USING btree (user_id, kind) WHERE (status = ANY (ARRAY['pending'::text, 'approved'::text]));
CREATE INDEX IF NOT EXISTS account_recovery_status_idx ON public.account_recovery_cases USING btree (status, opened_at);
CREATE UNIQUE INDEX IF NOT EXISTS accounts_one_active_suspense ON public.accounts USING btree (account_type) WHERE ((account_type = 'suspense'::account_type) AND (account_status = 'active'::account_status));
CREATE INDEX IF NOT EXISTS audit_discrepancies_open_idx ON public.audit_discrepancies USING btree (status, kind, attempted_at) WHERE (status <> 'resolved'::text);
CREATE INDEX IF NOT EXISTS audit_discrepancies_tx_idx ON public.audit_discrepancies USING btree (transaction_id) WHERE (transaction_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS audit_logs_action_attempt_ref_idx ON public.audit_logs USING btree (action, ((metadata ->> 'attempt_ref'::text))) WHERE ((metadata ->> 'attempt_ref'::text) IS NOT NULL);
CREATE INDEX IF NOT EXISTS audit_logs_action_idx ON public.audit_logs USING btree (action, created_at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_action_request_idx ON public.audit_logs USING btree (action, request_id) WHERE (request_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS audit_logs_actor_idx ON public.audit_logs USING btree (actor_id, created_at DESC) WHERE (actor_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS audit_logs_correlation_idx ON public.audit_logs USING btree (correlation_id) WHERE (correlation_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS audit_logs_entity_idx ON public.audit_logs USING btree (entity_type, entity_id) WHERE (entity_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS audit_logs_subject_idx ON public.audit_logs USING btree (user_id, created_at DESC) WHERE (user_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS audit_logs_transaction_idx ON public.audit_logs USING btree (transaction_id) WHERE (transaction_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS auth_session_proofs_user_idx ON public.auth_session_proofs USING btree (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS decision_snapshot_candidates_rank_uniq ON public.decision_snapshot_candidates USING btree (snapshot_id, rank) WHERE (rank IS NOT NULL);
CREATE INDEX IF NOT EXISTS decision_snapshots_group_idx ON public.decision_snapshots USING btree (group_id, decision_type, decided_at DESC);
CREATE INDEX IF NOT EXISTS decision_snapshots_subject_idx ON public.decision_snapshots USING btree (subject_user_id, decision_type, decided_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS devices_one_bound_per_user ON public.devices USING btree (user_id) WHERE is_bound;
CREATE INDEX IF NOT EXISTS erasure_operations_subject_idx ON public.erasure_operations USING btree (subject_user_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS fee_rules_one_active_per_type ON public.fee_rules USING btree (applies_to) WHERE (is_active = true);
CREATE UNIQUE INDEX IF NOT EXISTS identity_claims_one_active_per_type_per_user ON public.identity_claims USING btree (user_id, identifier_type) WHERE (status = 'active'::text);
CREATE UNIQUE INDEX IF NOT EXISTS identity_conflict_one_open ON public.identity_conflict_cases USING btree (claimant_user_id, identifier_type, identifier_hash) WHERE (status = 'open'::text);
CREATE INDEX IF NOT EXISTS idx_accounts_owner_id ON public.accounts USING btree (owner_id);
CREATE INDEX IF NOT EXISTS idx_accounts_owner_type ON public.accounts USING btree (owner_type);
CREATE INDEX IF NOT EXISTS idx_accounts_status ON public.accounts USING btree (account_status);
CREATE INDEX IF NOT EXISTS idx_accounts_type ON public.accounts USING btree (account_type);
CREATE INDEX IF NOT EXISTS idx_admin_actions_actor_created ON public.admin_actions USING btree (actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_actions_org ON public.admin_actions USING btree (org_id);
CREATE INDEX IF NOT EXISTS idx_admin_actions_target ON public.admin_actions USING btree (target_entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_actions_type_created ON public.admin_actions USING btree (action_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_findings_created_at ON public.ai_findings USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_findings_domain_status ON public.ai_findings USING btree (domain, status);
CREATE INDEX IF NOT EXISTS idx_ai_findings_entity ON public.ai_findings USING btree (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_ai_findings_severity_status ON public.ai_findings USING btree (severity, status);
CREATE INDEX IF NOT EXISTS idx_ai_investigation_runs_domain_status ON public.ai_investigation_runs USING btree (domain, status);
CREATE INDEX IF NOT EXISTS idx_ai_investigation_runs_started_at ON public.ai_investigation_runs USING btree (started_at DESC);
CREATE INDEX IF NOT EXISTS idx_aml_cases_status ON public.aml_cases USING btree (case_status);
CREATE INDEX IF NOT EXISTS idx_aml_cases_user_id ON public.aml_cases USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_analytics_events_event_type ON public.analytics_events USING btree (event_type);
CREATE INDEX IF NOT EXISTS idx_analytics_events_org_time ON public.analytics_events USING btree (org_id, created_at);
CREATE INDEX IF NOT EXISTS idx_analytics_events_user ON public.analytics_events USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_appeals_created_at ON public.rule_appeals USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_appeals_execution ON public.rule_appeals USING btree (execution_id);
CREATE INDEX IF NOT EXISTS idx_appeals_status ON public.rule_appeals USING btree (appeal_status);
CREATE INDEX IF NOT EXISTS idx_appeals_user ON public.rule_appeals USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action_created ON public.audit_logs USING btree (action, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON public.audit_logs USING btree (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_behavioral_metrics_history_orig_id ON public.behavioral_metrics_history USING btree (id);
CREATE INDEX IF NOT EXISTS idx_behavioral_metrics_history_user ON public.behavioral_metrics_history USING btree (user_id, window_type, product_context, valid_to);
CREATE INDEX IF NOT EXISTS idx_behavioral_signals_decay ON public.behavioral_signals USING btree (created_at, signal_weight) WHERE (signal_weight > 0.2);
CREATE INDEX IF NOT EXISTS idx_behavioral_signals_direction ON public.behavioral_signals USING btree (user_id, signal_direction, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_behavioral_signals_enrichment ON public.behavioral_signals USING btree (user_id, created_at DESC) WHERE (free_rider_score IS NULL);
CREATE INDEX IF NOT EXISTS idx_behavioral_signals_group ON public.behavioral_signals USING btree (group_id, user_id, created_at DESC) WHERE (group_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_behavioral_signals_history_orig_id ON public.behavioral_signals_history USING btree (id);
CREATE INDEX IF NOT EXISTS idx_behavioral_signals_history_user ON public.behavioral_signals_history USING btree (user_id, valid_to);
CREATE UNIQUE INDEX IF NOT EXISTS idx_behavioral_signals_idempotency ON public.behavioral_signals USING btree (idempotency_key) WHERE (idempotency_key IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_behavioral_signals_rule ON public.behavioral_signals USING btree (rule_id, event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_behavioral_signals_saturation ON public.behavioral_signals USING btree (user_id, signal_core, created_at DESC) WHERE (saturation_applied = true);
CREATE INDEX IF NOT EXISTS idx_behavioral_signals_user_core ON public.behavioral_signals USING btree (user_id, signal_core, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_behavioral_signals_user_created ON public.behavioral_signals USING btree (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_capacity_band ON public.capacity_metrics USING btree (user_id, capacity_band);
CREATE INDEX IF NOT EXISTS idx_capacity_cold_start ON public.capacity_metrics USING btree (is_cold_start, minimum_transactions_reached);
CREATE INDEX IF NOT EXISTS idx_capacity_metrics_history_orig_id ON public.capacity_metrics_history USING btree (id);
CREATE INDEX IF NOT EXISTS idx_capacity_metrics_history_user ON public.capacity_metrics_history USING btree (user_id, window_type, valid_to);
CREATE INDEX IF NOT EXISTS idx_capacity_sacrifice ON public.capacity_metrics USING btree (user_id, sacrifice_ratio, window_type);
CREATE INDEX IF NOT EXISTS idx_capacity_trust_read ON public.capacity_metrics USING btree (user_id, window_type, capacity_score);
CREATE UNIQUE INDEX IF NOT EXISTS idx_capacity_unique ON public.capacity_metrics USING btree (user_id, window_type);
CREATE INDEX IF NOT EXISTS idx_capacity_user_window ON public.capacity_metrics USING btree (user_id, window_type);
CREATE INDEX IF NOT EXISTS idx_capacity_volatility ON public.capacity_metrics USING btree (user_id, volatility_band, window_type);
CREATE INDEX IF NOT EXISTS idx_capital_deployments_lot ON public.capital_deployments USING btree (capital_lot_id);
CREATE INDEX IF NOT EXISTS idx_capital_deployments_transaction ON public.capital_deployments USING btree (transaction_id);
CREATE INDEX IF NOT EXISTS idx_capital_deployments_user_time ON public.capital_deployments USING btree (user_id, deployed_at);
CREATE INDEX IF NOT EXISTS idx_capital_lots_open_by_account ON public.capital_lots USING btree (account_id, credited_at) WHERE (remaining_amount > (0)::numeric);
CREATE INDEX IF NOT EXISTS idx_capital_lots_transaction ON public.capital_lots USING btree (transaction_id);
CREATE INDEX IF NOT EXISTS idx_capital_lots_user ON public.capital_lots USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_capital_retention_user ON public.capital_retention_metrics USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_chargeback_transaction ON public.chargeback_cases USING btree (transaction_id);
CREATE INDEX IF NOT EXISTS idx_community_metrics_group ON public.community_metrics USING btree (group_id, date_bucket);
CREATE INDEX IF NOT EXISTS idx_community_metrics_region ON public.community_metrics USING btree (region);
CREATE INDEX IF NOT EXISTS idx_context_bands_expires_at ON public.context_bands USING btree (expires_at);
CREATE INDEX IF NOT EXISTS idx_context_user ON public.context_bands USING btree (user_id, is_current);
CREATE INDEX IF NOT EXISTS idx_cross_account_signals_primary_user ON public.cross_account_signals USING btree (primary_user_id, detected_at DESC);
CREATE INDEX IF NOT EXISTS idx_cross_account_signals_related_users ON public.cross_account_signals USING gin (related_user_ids);
CREATE INDEX IF NOT EXISTS idx_cross_account_signals_type ON public.cross_account_signals USING btree (signal_type);
CREATE UNIQUE INDEX IF NOT EXISTS idx_current_band ON public.context_bands USING btree (user_id) WHERE (is_current = true);
CREATE INDEX IF NOT EXISTS idx_dead_letter_unresolved ON public.notification_dead_letter USING btree (created_at) WHERE (resolved_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_declared_intents_user ON public.declared_intents USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_deliveries_notification ON public.notification_deliveries USING btree (notification_id);
CREATE INDEX IF NOT EXISTS idx_deliveries_retry_due ON public.notification_deliveries USING btree (next_retry_at) WHERE ((next_retry_at IS NOT NULL) AND (status = 'failed'::notification_delivery_status_type));
CREATE INDEX IF NOT EXISTS idx_device_request_nonces_expires_at ON public.device_request_nonces USING btree (expires_at);
CREATE INDEX IF NOT EXISTS idx_device_tokens_user_active ON public.device_tokens USING btree (user_id) WHERE (active = true);
CREATE INDEX IF NOT EXISTS idx_ecf_source ON public.evidence_capture_failures USING btree (source_table, source_pk);
CREATE INDEX IF NOT EXISTS idx_edf_run ON public.evidence_divergence_findings USING btree (run_id);
CREATE INDEX IF NOT EXISTS idx_ef_debt_repayments_debt ON public.group_emergency_fund_debt_repayments USING btree (debt_id);
CREATE INDEX IF NOT EXISTS idx_ef_debts_group_status ON public.group_emergency_fund_debts USING btree (group_id, status);
CREATE INDEX IF NOT EXISTS idx_ef_debts_member ON public.group_emergency_fund_debts USING btree (member_id);
CREATE INDEX IF NOT EXISTS idx_ef_debts_reminder_due ON public.group_emergency_fund_debts USING btree (last_reminder_sent_at) WHERE (status <> 'repaid'::text);
CREATE INDEX IF NOT EXISTS idx_ef_debts_user_status ON public.group_emergency_fund_debts USING btree (user_id, status);
CREATE INDEX IF NOT EXISTS idx_events_aggregate ON public.events USING btree (aggregate_id);
CREATE INDEX IF NOT EXISTS idx_events_aggregate_created ON public.events USING btree (aggregate_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_amount ON public.events USING btree (amount);
CREATE INDEX IF NOT EXISTS idx_events_correlation_id ON public.events USING btree (correlation_id);
CREATE INDEX IF NOT EXISTS idx_events_created_at ON public.events USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_status ON public.events USING btree (status);
CREATE INDEX IF NOT EXISTS idx_events_status_created ON public.events USING btree (status, created_at) WHERE (status = 'pending'::text);
CREATE INDEX IF NOT EXISTS idx_events_transaction_id ON public.events USING btree (transaction_id);
CREATE INDEX IF NOT EXISTS idx_events_transaction_type ON public.events USING btree (transaction_id, event_type) WHERE (transaction_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_events_type ON public.events USING btree (event_type);
CREATE INDEX IF NOT EXISTS idx_execution_created_at ON public.rule_execution_log USING btree (executed_at DESC);
CREATE INDEX IF NOT EXISTS idx_execution_decision ON public.rule_execution_log USING btree (decision);
CREATE INDEX IF NOT EXISTS idx_execution_event ON public.rule_execution_log USING btree (event_id);
CREATE INDEX IF NOT EXISTS idx_execution_free_rider ON public.rule_execution_log USING btree (free_rider_flagged, group_id);
CREATE INDEX IF NOT EXISTS idx_execution_rule ON public.rule_execution_log USING btree (rule_id);
CREATE INDEX IF NOT EXISTS idx_execution_severity ON public.rule_execution_log USING btree (risk_severity, executed_at DESC);
CREATE INDEX IF NOT EXISTS idx_execution_user ON public.rule_execution_log USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_experiment_assignments_experiment ON public.experiment_assignments USING btree (experiment_id);
CREATE INDEX IF NOT EXISTS idx_experiment_results_experiment ON public.experiment_results USING btree (experiment_id, date_bucket);
CREATE INDEX IF NOT EXISTS idx_fac_attribution ON public.failure_attribution_corrections USING btree (attribution_id, id);
CREATE INDEX IF NOT EXISTS idx_failure_attributions_subject ON public.failure_attributions USING btree (subject_type, transaction_id, id);
CREATE INDEX IF NOT EXISTS idx_financial_identities_class ON public.financial_identities USING btree (identity_class, trajectory);
CREATE INDEX IF NOT EXISTS idx_financial_identities_trust ON public.financial_identities USING btree (trust_score_at_computation, identity_class);
CREATE INDEX IF NOT EXISTS idx_financial_identities_user_id ON public.financial_identities USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_financial_identity_evidence_identity_id ON public.financial_identity_evidence USING btree (financial_identity_id);
CREATE INDEX IF NOT EXISTS idx_financial_identity_evidence_source ON public.financial_identity_evidence USING btree (source_layer, evidence_type);
CREATE INDEX IF NOT EXISTS idx_financial_identity_evidence_user ON public.financial_identity_evidence USING btree (user_id, source_layer);
CREATE INDEX IF NOT EXISTS idx_financial_identity_history_time ON public.financial_identity_history USING btree (user_id, effective_at DESC);
CREATE INDEX IF NOT EXISTS idx_financial_identity_history_user_id ON public.financial_identity_history USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_financial_identity_snapshots_class ON public.financial_identity_snapshots USING btree (identity_class, snapshot_date DESC);
CREATE INDEX IF NOT EXISTS idx_financial_identity_snapshots_date ON public.financial_identity_snapshots USING btree (user_id, snapshot_date DESC);
CREATE INDEX IF NOT EXISTS idx_financial_identity_snapshots_user_id ON public.financial_identity_snapshots USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_financial_identity_traits_identity_id ON public.financial_identity_traits USING btree (financial_identity_id);
CREATE INDEX IF NOT EXISTS idx_financial_identity_traits_user ON public.financial_identity_traits USING btree (user_id, trait_name);
CREATE INDEX IF NOT EXISTS idx_financial_metrics_org_date ON public.financial_metrics USING btree (org_id, date_bucket);
CREATE INDEX IF NOT EXISTS idx_financial_metrics_product ON public.financial_metrics USING btree (product_type);
CREATE INDEX IF NOT EXISTS idx_fraud_flags_created_at ON public.fraud_flags USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fraud_flags_status ON public.fraud_flags USING btree (status);
CREATE INDEX IF NOT EXISTS idx_fraud_flags_user_id ON public.fraud_flags USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_gbm_band ON public.group_behavior_metrics USING btree (user_id, group_trust_band);
CREATE INDEX IF NOT EXISTS idx_gbm_cold_start ON public.group_behavior_metrics USING btree (is_cold_start, minimum_group_data_reached);
CREATE INDEX IF NOT EXISTS idx_gbm_consistency_flag ON public.group_behavior_metrics USING btree (consistency_flag) WHERE (consistency_flag = true);
CREATE INDEX IF NOT EXISTS idx_gbm_cycle_multiplier ON public.group_behavior_metrics USING btree (user_id, circle_multiplier);
CREATE INDEX IF NOT EXISTS idx_gbm_leadership ON public.group_behavior_metrics USING btree (user_id, leadership_roles_held, groups_organized);
CREATE INDEX IF NOT EXISTS idx_gbm_payout_seeking ON public.group_behavior_metrics USING btree (payout_seeking_flag) WHERE (payout_seeking_flag = true);
CREATE INDEX IF NOT EXISTS idx_gbm_score ON public.group_behavior_metrics USING btree (user_id, group_behavior_score);
CREATE UNIQUE INDEX IF NOT EXISTS idx_gbm_unique ON public.group_behavior_metrics USING btree (user_id, window_type);
CREATE INDEX IF NOT EXISTS idx_gbm_user ON public.group_behavior_metrics USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_gmsh_member ON public.group_member_status_history USING btree (member_id, recorded_at);
CREATE INDEX IF NOT EXISTS idx_gmsh_user ON public.group_member_status_history USING btree (user_id, recorded_at);
CREATE INDEX IF NOT EXISTS idx_goe_ef_debt ON public.group_obligation_events USING btree (ef_debt_id) WHERE (ef_debt_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_goe_group_cycle ON public.group_obligation_events USING btree (group_id, cycle_number);
CREATE INDEX IF NOT EXISTS idx_goe_obligation ON public.group_obligation_events USING btree (obligation_id, seq);
CREATE INDEX IF NOT EXISTS idx_goe_user_time ON public.group_obligation_events USING btree (user_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_goex_obligation ON public.group_obligation_exemptions USING btree (obligation_id, recorded_at);
CREATE INDEX IF NOT EXISTS idx_group_behavior_metrics_history_orig_id ON public.group_behavior_metrics_history USING btree (id);
CREATE INDEX IF NOT EXISTS idx_group_behavior_metrics_history_user ON public.group_behavior_metrics_history USING btree (user_id, window_type, valid_to);
CREATE INDEX IF NOT EXISTS idx_group_cycle_contributions_lookup ON public.group_cycle_contributions USING btree (group_id, cycle_number, status);
CREATE INDEX IF NOT EXISTS idx_group_cycle_contributions_user ON public.group_cycle_contributions USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_group_cycles_group_status ON public.group_cycles USING btree (group_id, status);
CREATE INDEX IF NOT EXISTS idx_group_cycles_migration_checkpoint ON public.group_cycles USING btree (migration_checkpoint_id) WHERE (migration_checkpoint_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_group_early_access_requests_group_cycle ON public.group_early_access_requests USING btree (group_id, cycle_number);
CREATE INDEX IF NOT EXISTS idx_group_health_snapshots_group_time ON public.group_health_snapshots USING btree (group_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_group_invitation_links_group ON public.group_invitation_links USING btree (group_id);
CREATE INDEX IF NOT EXISTS idx_group_members_migration_checkpoint ON public.group_members USING btree (migration_checkpoint_id) WHERE (migration_checkpoint_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_group_migration_checkpoints_status ON public.group_migration_checkpoints USING btree (status);
CREATE INDEX IF NOT EXISTS idx_group_migration_members_checkpoint ON public.group_migration_members USING btree (checkpoint_id);
CREATE INDEX IF NOT EXISTS idx_group_migration_members_user ON public.group_migration_members USING btree (user_id) WHERE (user_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_group_milestones_user ON public.group_milestones USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_group_rotation_members_user ON public.group_rotation_members USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_groups_created_by ON public.groups USING btree (created_by);
CREATE INDEX IF NOT EXISTS idx_groups_invite_code ON public.groups USING btree (invite_code);
CREATE INDEX IF NOT EXISTS idx_groups_location ON public.groups USING btree (location);
CREATE INDEX IF NOT EXISTS idx_groups_migration_checkpoint ON public.groups USING btree (migration_checkpoint_id) WHERE (migration_checkpoint_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_groups_org ON public.group_admin_state USING btree (org_id);
CREATE INDEX IF NOT EXISTS idx_groups_status ON public.groups USING btree (status);
CREATE INDEX IF NOT EXISTS idx_groups_visibility ON public.groups USING btree (visibility, status);
CREATE INDEX IF NOT EXISTS idx_gse_entity ON public.group_schedule_events USING btree (entity, entity_id, seq);
CREATE INDEX IF NOT EXISTS idx_gse_group ON public.group_schedule_events USING btree (group_id, cycle_number);
CREATE INDEX IF NOT EXISTS idx_iae_consumer_time ON public.intelligence_activation_evaluations USING btree (consumer, evaluated_at DESC);
CREATE INDEX IF NOT EXISTS idx_ial_consumer ON public.intelligence_activation_log USING btree (consumer, id DESC);
CREATE INDEX IF NOT EXISTS idx_identity_documents_user ON public.identity_documents USING btree (user_id, uploaded_at DESC);
CREATE INDEX IF NOT EXISTS idx_identity_fraud ON public.financial_identities USING btree (fraud_risk_score, anomaly_flag) WHERE ((fraud_risk_score > (0)::numeric) OR (anomaly_flag = true));
CREATE INDEX IF NOT EXISTS idx_inferred_fulfillments_obligation ON public.inferred_obligation_fulfillments USING btree (obligation_id);
CREATE INDEX IF NOT EXISTS idx_inferred_obligations_next_expected ON public.inferred_recurring_obligations USING btree (next_expected_date);
CREATE INDEX IF NOT EXISTS idx_inferred_obligations_user ON public.inferred_recurring_obligations USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_intent_class ON public.intent_classifications USING btree (intent_class);
CREATE INDEX IF NOT EXISTS idx_intent_contribution_rate ON public.intent_classifications USING btree (user_id, contribution_rate);
CREATE INDEX IF NOT EXISTS idx_intent_event ON public.intent_classifications USING btree (event_id);
CREATE INDEX IF NOT EXISTS idx_intent_user ON public.intent_classifications USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_ledger_account_hash ON public.ledger_entries USING btree (account_id, created_at DESC) INCLUDE (entry_hash);
CREATE INDEX IF NOT EXISTS idx_ledger_account_id ON public.ledger_entries USING btree (account_id);
CREATE INDEX IF NOT EXISTS idx_ledger_created_at ON public.ledger_entries USING btree (created_at);
CREATE INDEX IF NOT EXISTS idx_ledger_transaction_id ON public.ledger_entries USING btree (transaction_id);
CREATE INDEX IF NOT EXISTS idx_lineage_event ON public.event_metric_lineage USING btree (event_id);
CREATE INDEX IF NOT EXISTS idx_liquidity_metrics_org_date ON public.liquidity_metrics USING btree (org_id, date_bucket);
CREATE INDEX IF NOT EXISTS idx_marketing_spend_period ON public.marketing_spend USING btree (period_start, period_end);
CREATE INDEX IF NOT EXISTS idx_members_group ON public.group_members USING btree (group_id);
CREATE INDEX IF NOT EXISTS idx_members_payout_position ON public.group_members USING btree (group_id, payout_position);
CREATE INDEX IF NOT EXISTS idx_members_status ON public.group_members USING btree (group_id, status);
CREATE INDEX IF NOT EXISTS idx_members_user ON public.group_members USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_members_user_groups ON public.group_members USING btree (user_id, status);
CREATE INDEX IF NOT EXISTS idx_metrics_cold_start ON public.behavioral_metrics USING btree (is_cold_start, minimum_signals_reached);
CREATE INDEX IF NOT EXISTS idx_metrics_context ON public.behavioral_metrics USING btree (user_id, product_context);
CREATE INDEX IF NOT EXISTS idx_metrics_decay ON public.behavioral_metrics USING btree (last_decay_applied_at, decay_factor_applied);
CREATE INDEX IF NOT EXISTS idx_metrics_group ON public.behavioral_metrics USING btree (group_id, window_type) WHERE (group_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_metrics_trust_read ON public.behavioral_metrics USING btree (user_id, window_type, behavioral_class);
CREATE UNIQUE INDEX IF NOT EXISTS idx_metrics_unique ON public.behavioral_metrics USING btree (user_id, window_type, product_context, group_id);
CREATE INDEX IF NOT EXISTS idx_metrics_user_window ON public.behavioral_metrics USING btree (user_id, window_type);
CREATE INDEX IF NOT EXISTS idx_notifications_event ON public.notifications USING btree (event_id) WHERE (event_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_notifications_high_created_id ON public.notifications USING btree (created_at, id) WHERE (priority = ANY (ARRAY['high'::notification_priority_type, 'critical'::notification_priority_type]));
CREATE INDEX IF NOT EXISTS idx_notifications_priority_status ON public.notifications USING btree (priority, status);
CREATE INDEX IF NOT EXISTS idx_notifications_queued ON public.notifications USING btree (created_at) WHERE (status = 'queued'::notification_decision_status_type);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON public.notifications USING btree (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON public.notifications USING btree (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON public.notifications USING btree (user_id, created_at DESC) WHERE (read_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_oo_friction_type ON public.operational_outcomes USING btree (friction_type);
CREATE INDEX IF NOT EXISTS idx_oo_happy_path ON public.operational_outcomes USING btree (happy_path);
CREATE INDEX IF NOT EXISTS idx_oo_operation_type ON public.operational_outcomes USING btree (operation_type);
CREATE INDEX IF NOT EXISTS idx_oo_product ON public.operational_outcomes USING btree (product);
CREATE INDEX IF NOT EXISTS idx_outcomes_correlation_id ON public.operational_outcomes USING btree (correlation_id);
CREATE INDEX IF NOT EXISTS idx_outcomes_created_at ON public.operational_outcomes USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_outcomes_event_id ON public.operational_outcomes USING btree (event_id);
CREATE INDEX IF NOT EXISTS idx_outcomes_status ON public.operational_outcomes USING btree (status);
CREATE INDEX IF NOT EXISTS idx_outcomes_status_created_at ON public.operational_outcomes USING btree (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_outcomes_transaction_id ON public.operational_outcomes USING btree (transaction_id);
CREATE INDEX IF NOT EXISTS idx_predictions_entity ON public.predictions USING btree (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_predictions_type_date ON public.predictions USING btree (prediction_type, predicted_at);
CREATE INDEX IF NOT EXISTS idx_predictions_unresolved ON public.predictions USING btree (prediction_type) WHERE (resolved_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_product_funnel_metrics_funnel ON public.product_funnel_metrics USING btree (funnel_id, date_bucket);
CREATE INDEX IF NOT EXISTS idx_product_metrics_dimension ON public.product_metrics USING btree (metric_type, dimension_key);
CREATE INDEX IF NOT EXISTS idx_product_metrics_org_date ON public.product_metrics USING btree (org_id, date_bucket);
CREATE INDEX IF NOT EXISTS idx_profiles_created_at ON public.profiles USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_referrals_referred_user ON public.referrals USING btree (referred_user_id) WHERE (referred_user_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_referrals_referrer ON public.referrals USING btree (referrer_user_id, status);
CREATE INDEX IF NOT EXISTS idx_risk_clusters_level ON public.system_risk_clusters USING btree (risk_level);
CREATE INDEX IF NOT EXISTS idx_risk_clusters_open_high ON public.system_risk_clusters USING btree (risk_level, status) WHERE ((status = ANY (ARRAY['open'::text, 'monitoring'::text])) AND (risk_level = ANY (ARRAY['high'::text, 'critical'::text])));
CREATE INDEX IF NOT EXISTS idx_risk_clusters_status ON public.system_risk_clusters USING btree (status);
CREATE INDEX IF NOT EXISTS idx_risk_clusters_type ON public.system_risk_clusters USING btree (cluster_type);
CREATE INDEX IF NOT EXISTS idx_risk_flags_org ON public.risk_flags USING btree (org_id);
CREATE INDEX IF NOT EXISTS idx_risk_profiles_state ON public.risk_profiles USING btree (risk_state);
CREATE INDEX IF NOT EXISTS idx_risk_profiles_user_id ON public.risk_profiles USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_risk_signals_created_at ON public.risk_signals USING btree (created_at);
CREATE INDEX IF NOT EXISTS idx_risk_signals_type ON public.risk_signals USING btree (signal_type);
CREATE INDEX IF NOT EXISTS idx_risk_signals_user_id ON public.risk_signals USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_rule_definitions_history_orig_id ON public.rule_definitions_history USING btree (id, valid_to);
CREATE INDEX IF NOT EXISTS idx_rule_effectivity ON public.rule_definitions USING btree (effective_from, effective_until) WHERE (is_active = true);
CREATE INDEX IF NOT EXISTS idx_rule_lookup ON public.rule_definitions USING btree (event_type, outcome_status, intent_class, is_active);
CREATE INDEX IF NOT EXISTS idx_rule_priority ON public.rule_definitions USING btree (priority, is_active);
CREATE INDEX IF NOT EXISTS idx_rule_scope ON public.rule_definitions USING btree (scope, is_active);
CREATE INDEX IF NOT EXISTS idx_scheduled_payments_due ON public.scheduled_payments USING btree (scheduled_for) WHERE (status = 'pending'::text);
CREATE INDEX IF NOT EXISTS idx_scheduled_payments_user ON public.scheduled_payments USING btree (user_id, scheduled_for DESC);
CREATE INDEX IF NOT EXISTS idx_scheduler_runs_job_started ON public.scheduler_runs USING btree (job_name, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_user_login_time ON public.sessions USING btree (user_id, login_time DESC);
CREATE INDEX IF NOT EXISTS idx_settlement_forecasts_transaction_id ON public.settlement_forecasts USING btree (transaction_id) WHERE (transaction_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_signal_core ON public.behavioral_signals USING btree (user_id, signal_core);
CREATE INDEX IF NOT EXISTS idx_signal_decay ON public.behavioral_signals USING btree (last_decayed_at, signal_weight);
CREATE INDEX IF NOT EXISTS idx_signal_direction ON public.behavioral_signals USING btree (user_id, signal_direction, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_signal_event ON public.behavioral_signals USING btree (event_id);
CREATE INDEX IF NOT EXISTS idx_signal_group ON public.behavioral_signals USING btree (group_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_signal_product ON public.behavioral_signals USING btree (user_id, product_type);
CREATE INDEX IF NOT EXISTS idx_signal_source ON public.behavioral_signals USING btree (signal_source, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_signal_user ON public.behavioral_signals USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_signal_user_core_time ON public.behavioral_signals USING btree (user_id, signal_core, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_state_events_created ON public.state_events USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_state_events_type ON public.state_events USING btree (event_type);
CREATE INDEX IF NOT EXISTS idx_state_history_created ON public.state_history USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_state_history_to_state ON public.state_history USING btree (to_state);
CREATE INDEX IF NOT EXISTS idx_statement_requests_user_status ON public.statement_requests USING btree (user_id, status);
CREATE INDEX IF NOT EXISTS idx_statement_requests_worker_queue ON public.statement_requests USING btree (status, requested_at) WHERE (status = 'pending'::text);
CREATE INDEX IF NOT EXISTS idx_support_tickets_org ON public.support_tickets USING btree (org_id);
CREATE INDEX IF NOT EXISTS idx_support_tickets_status ON public.support_tickets USING btree (status);
CREATE INDEX IF NOT EXISTS idx_support_tickets_user ON public.support_tickets USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_suppressions_user ON public.notification_suppressions USING btree (user_id, checked_at DESC);
CREATE INDEX IF NOT EXISTS idx_system_events_created_at ON public.system_events_aggregated USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_system_events_entity ON public.system_events_aggregated USING btree (entity_id);
CREATE INDEX IF NOT EXISTS idx_system_events_severity_time ON public.system_events_aggregated USING btree (severity, created_at DESC) WHERE (severity = ANY (ARRAY['high'::text, 'critical'::text]));
CREATE INDEX IF NOT EXISTS idx_system_events_source_layer ON public.system_events_aggregated USING btree (source_layer);
CREATE INDEX IF NOT EXISTS idx_system_events_type ON public.system_events_aggregated USING btree (event_type);
CREATE INDEX IF NOT EXISTS idx_system_metrics_updated ON public.system_state_metrics USING btree (last_updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_system_state_current ON public.system_state USING btree (current_state);
CREATE INDEX IF NOT EXISTS idx_ticket_attachments_ticket ON public.ticket_attachments USING btree (ticket_id);
CREATE INDEX IF NOT EXISTS idx_ticket_escalations_ticket ON public.ticket_escalations USING btree (ticket_id);
CREATE INDEX IF NOT EXISTS idx_ticket_messages_ticket ON public.ticket_messages USING btree (ticket_id);
CREATE INDEX IF NOT EXISTS idx_transactions_created_at ON public.transactions USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_initiator_created ON public.transactions USING btree (initiated_by, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_pending_created ON public.transactions USING btree (created_at) WHERE (status = 'pending'::transaction_status);
CREATE INDEX IF NOT EXISTS idx_transactions_reference ON public.transactions USING btree (reference) WHERE (reference IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_transactions_settlement_batch ON public.transactions USING btree (settlement_batch_id) WHERE (settlement_batch_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_transactions_type ON public.transactions USING btree (transaction_type);
CREATE INDEX IF NOT EXISTS idx_transactions_type_status_created ON public.transactions USING btree (transaction_type, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_trust_band ON public.trust_engine USING btree (user_id, trust_band);
CREATE INDEX IF NOT EXISTS idx_trust_cold_start ON public.trust_engine USING btree (is_cold_start, minimum_inputs_reached);
CREATE INDEX IF NOT EXISTS idx_trust_engine_history_orig_id ON public.trust_engine_history USING btree (id);
CREATE INDEX IF NOT EXISTS idx_trust_engine_history_user ON public.trust_engine_history USING btree (user_id, window_type, valid_to);
CREATE INDEX IF NOT EXISTS idx_trust_fraud ON public.trust_engine USING btree (fraud_review_triggered);
CREATE INDEX IF NOT EXISTS idx_trust_maturity ON public.trust_engine USING btree (user_id, maturity_stage);
CREATE INDEX IF NOT EXISTS idx_trust_metrics_region ON public.trust_metrics USING btree (region);
CREATE INDEX IF NOT EXISTS idx_trust_metrics_user ON public.trust_metrics USING btree (user_id, date_bucket);
CREATE INDEX IF NOT EXISTS idx_trust_operational ON public.trust_engine USING btree (user_id, early_payout, emergency_access);
CREATE INDEX IF NOT EXISTS idx_trust_recovery ON public.trust_engine USING btree (user_id, in_recovery_mode, clean_cycles_after_failure);
CREATE INDEX IF NOT EXISTS idx_trust_risk_state ON public.trust_engine USING btree (user_id, risk_state);
CREATE INDEX IF NOT EXISTS idx_trust_score_delta ON public.trust_engine USING btree (user_id, score_delta, computed_at DESC);
CREATE INDEX IF NOT EXISTS idx_trust_score_trend ON public.trust_engine USING btree (user_id, score_trend, computed_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_trust_unique ON public.trust_engine USING btree (user_id, window_type);
CREATE INDEX IF NOT EXISTS idx_trust_user ON public.trust_engine USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_trust_user_window ON public.trust_engine USING btree (user_id, window_type);
CREATE INDEX IF NOT EXISTS idx_trust_velocity ON public.trust_engine USING btree (user_id, velocity_cap_hit);
CREATE INDEX IF NOT EXISTS idx_user_metrics_channel ON public.user_metrics USING btree (acquisition_channel);
CREATE INDEX IF NOT EXISTS idx_user_metrics_org_date ON public.user_metrics USING btree (org_id, date_bucket);
CREATE INDEX IF NOT EXISTS idx_users_admin_state_org ON public.user_admin_state USING btree (org_id);
CREATE UNIQUE INDEX IF NOT EXISTS ledger_entries_movement_key_uniq ON public.ledger_entries USING btree (((metadata ->> 'movement_key'::text)), account_id, entry_type) WHERE (metadata ? 'movement_key'::text);
CREATE UNIQUE INDEX IF NOT EXISTS ledger_entries_no_duplicate_posting ON public.ledger_entries USING btree (transaction_id, account_id, entry_type) WHERE (created_at >= '2026-08-06 00:00:00+00'::timestamp with time zone);
CREATE INDEX IF NOT EXISTS legal_holds_active_idx ON public.legal_holds USING btree (scope_type, scope_id) WHERE (status = 'active'::text);
CREATE INDEX IF NOT EXISTS notification_push_receipts_delivery_idx ON public.notification_push_receipts USING btree (delivery_id);
CREATE INDEX IF NOT EXISTS notification_push_receipts_pending_idx ON public.notification_push_receipts USING btree (created_at) WHERE (status = 'pending'::text);
CREATE UNIQUE INDEX IF NOT EXISTS one_open_rotation_per_group ON public.group_rotations USING btree (group_id) WHERE (status = ANY (ARRAY['forming'::text, 'active'::text]));
CREATE UNIQUE INDEX IF NOT EXISTS phone_change_one_pending_per_phone ON public.phone_change_requests USING btree (new_phone) WHERE (status = ANY (ARRAY['pending'::text, 'confirmed'::text]));
CREATE UNIQUE INDEX IF NOT EXISTS phone_change_one_pending_per_user ON public.phone_change_requests USING btree (user_id) WHERE (status = ANY (ARRAY['pending'::text, 'confirmed'::text]));
CREATE INDEX IF NOT EXISTS provider_interactions_corr_idx ON public.provider_interactions USING btree (correlation_id) WHERE (correlation_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS provider_interactions_ref_idx ON public.provider_interactions USING btree (request_reference, operation) WHERE (request_reference IS NOT NULL);
CREATE INDEX IF NOT EXISTS provider_interactions_tx_idx ON public.provider_interactions USING btree (transaction_id) WHERE (transaction_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS provider_statement_lines_batch_idx ON public.provider_statement_lines USING btree (batch_id);
CREATE INDEX IF NOT EXISTS provider_statement_lines_ref_idx ON public.provider_statement_lines USING btree (provider, provider_ref, direction);
CREATE INDEX IF NOT EXISTS provider_webhook_event_outcomes_event_idx ON public.provider_webhook_event_outcomes USING btree (event_id, recorded_at);
CREATE INDEX IF NOT EXISTS provider_webhook_events_hash_idx ON public.provider_webhook_events USING btree (provider, body_sha256);
CREATE INDEX IF NOT EXISTS provider_webhook_events_ref_idx ON public.provider_webhook_events USING btree (provider, provider_reference, received_at);
CREATE INDEX IF NOT EXISTS provider_webhook_events_time_idx ON public.provider_webhook_events USING btree (received_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS reconciliation_runs_one_active ON public.reconciliation_runs USING btree ((1)) WHERE (status = 'running'::text);
CREATE INDEX IF NOT EXISTS recovery_notifications_failed_idx ON public.recovery_notifications USING btree (status, updated_at) WHERE (status = ANY (ARRAY['failed'::text, 'pending'::text]));
CREATE UNIQUE INDEX IF NOT EXISTS referral_reward_policies_one_active_per_type ON public.referral_reward_policies USING btree (policy_type) WHERE (is_active = true);
CREATE UNIQUE INDEX IF NOT EXISTS risk_policies_one_active_per_type ON public.risk_policies USING btree (policy_type) WHERE (is_active = true);
CREATE UNIQUE INDEX IF NOT EXISTS scheduler_runs_one_active_per_job ON public.scheduler_runs USING btree (job_name) WHERE (status = 'running'::text);
CREATE INDEX IF NOT EXISTS staff_invitations_status_idx ON public.staff_invitations USING btree (status, expires_at);
CREATE UNIQUE INDEX IF NOT EXISTS support_tickets_user_idempotency_key_uniq ON public.support_tickets USING btree (user_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);
CREATE INDEX IF NOT EXISTS transaction_authorisations_user_idx ON public.transaction_authorisations USING btree (user_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS transaction_biometric_one_active ON public.transaction_biometric_keys USING btree (user_id, device_id) WHERE (revoked_at IS NULL);
CREATE UNIQUE INDEX IF NOT EXISTS uq_fa_one_resolve_per_state ON public.failure_attributions USING btree (subject_type, transaction_id, conflict_basis_id) WHERE ((action = 'resolve'::text) AND (conflict_basis_id IS NOT NULL));
CREATE UNIQUE INDEX IF NOT EXISTS uq_fac_one_successor ON public.failure_attribution_corrections USING btree (supersedes_id) WHERE (supersedes_id IS NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS uq_fac_one_withdrawal ON public.failure_attribution_corrections USING btree (attribution_id) WHERE (kind = 'withdrawn'::text);
CREATE UNIQUE INDEX IF NOT EXISTS uq_failure_attributions_one_confirm ON public.failure_attributions USING btree (confirms_id) WHERE (action = 'confirm'::text);
CREATE UNIQUE INDEX IF NOT EXISTS uq_goe_one_recovery_per_miss ON public.group_obligation_events USING btree (recovers_seq) WHERE ((event_type = 'recovered'::text) AND (recovers_seq IS NOT NULL));
CREATE UNIQUE INDEX IF NOT EXISTS uq_goex_obligation_cause ON public.group_obligation_exemptions USING btree (obligation_id, cause);
CREATE UNIQUE INDEX IF NOT EXISTS uq_group_invitation_links_one_open_per_group ON public.group_invitation_links USING btree (group_id) WHERE (revoked_at IS NULL);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ial_first ON public.intelligence_activation_log USING btree (consumer) WHERE (previous_id IS NULL);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ial_successor ON public.intelligence_activation_log USING btree (consumer, previous_id) WHERE (previous_id IS NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS uq_outcomes_event_attempt ON public.operational_outcomes USING btree (event_id, attempt_number);

-- ====================================================================================================
-- Views
-- ====================================================================================================

-- ====================================================================================================
-- Functions and procedures
-- ====================================================================================================
CREATE OR REPLACE FUNCTION public.abort_lost_number_completion(p_case_id uuid, p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE n integer;
BEGIN
  UPDATE public.account_recovery_cases SET completion_state = NULL, completing_started_at = NULL WHERE id = p_case_id AND user_id = p_user_id AND status = 'approved' AND completion_state = 'completing';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 1 THEN
    INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at) VALUES ('lost_number_completion_aborted', p_user_id, p_case_id, 'account_recovery_case', '{}'::jsonb, now());
  END IF;
  RETURN jsonb_build_object('outcome', CASE WHEN n = 1 THEN 'released' ELSE 'nothing_to_release' END);
END;
$function$;
CREATE OR REPLACE FUNCTION public.accept_staff_invitation(p_token_hash text, p_user_id uuid, p_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE inv public.staff_invitations%ROWTYPE; adm uuid; org uuid;
BEGIN
  SELECT * INTO inv FROM public.staff_invitations WHERE token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'invalid'); END IF;
  IF inv.status = 'accepted' THEN RETURN jsonb_build_object('outcome', 'already_used'); END IF;
  IF inv.status = 'revoked' THEN RETURN jsonb_build_object('outcome', 'revoked'); END IF;
  IF inv.status = 'expired' OR inv.expires_at < now() THEN UPDATE public.staff_invitations SET status = 'expired' WHERE id = inv.id AND status = 'pending'; RETURN jsonb_build_object('outcome', 'expired'); END IF;
  IF lower(btrim(p_email)) IS DISTINCT FROM lower(btrim(inv.invited_email)) THEN RETURN jsonb_build_object('outcome', 'email_mismatch'); END IF;
  -- staff identity is separate from customer identity: a person with a wallet or a customer profile cannot be activated as staff with that account
  IF EXISTS (SELECT 1 FROM public.accounts WHERE owner_id = p_user_id AND owner_type = 'user') OR EXISTS (SELECT 1 FROM public.profiles WHERE user_id = p_user_id) THEN RETURN jsonb_build_object('outcome', 'customer_identity'); END IF;
  IF inv.position IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.founder_positions WHERE position = inv.position AND status IN ('unassigned', 'vacated') FOR UPDATE) THEN RETURN jsonb_build_object('outcome', 'position_taken'); END IF;
  SELECT org_id INTO org FROM public.admin_roles WHERE id = inv.role_id;
  SELECT id INTO adm FROM public.admin_users WHERE user_id = p_user_id ORDER BY created_at DESC LIMIT 1;
  IF adm IS NULL THEN INSERT INTO public.admin_users (org_id, user_id, role_id, is_active) VALUES (org, p_user_id, inv.role_id, true) RETURNING id INTO adm;
  ELSE UPDATE public.admin_users SET role_id = inv.role_id, is_active = true WHERE id = adm; END IF;
  IF inv.position IS NOT NULL THEN UPDATE public.founder_positions SET admin_user_id = adm, status = 'assigned', assigned_at = now(), assigned_by = inv.invited_by WHERE position = inv.position; END IF;
  UPDATE public.staff_invitations SET status = 'accepted', accepted_by = p_user_id, accepted_at = now() WHERE id = inv.id;
  INSERT INTO public.audit_logs (action, outcome, actor_type, actor_id, user_id, entity_type, entity_id, source, reason, after_state)
  VALUES ('staff_invitation_accepted', 'succeeded', 'staff', p_user_id, p_user_id, 'admin_user', adm, 'api', 'invitation redeemed by the invitee', jsonb_build_object('role_id', inv.role_id, 'position', inv.position, 'invited_by', inv.invited_by));
  INSERT INTO public.admin_actions (org_id, actor_id, action_type, target_entity_type, target_entity_id, after_state, reason)
  VALUES (org, p_user_id, 'accept_staff_invitation', 'admin_user', adm, jsonb_build_object('role_id', inv.role_id, 'is_active', true, 'position', inv.position), 'invited by ' || inv.invited_by::text);
  RETURN jsonb_build_object('outcome', 'accepted', 'admin_user_id', adm, 'role_id', inv.role_id, 'position', inv.position);
END;
$function$;
CREATE OR REPLACE FUNCTION public.activate_user_device(p_user_id uuid, p_fingerprint text, p_public_key text, p_device_type text, p_os_version text, p_session_id uuid, p_session_expires timestamp with time zone, p_ip text, p_location text, p_allow_replacement boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_bound      public.devices%ROWTYPE;
  v_existing   public.devices%ROWTYPE;
  v_ever       boolean;
  v_kind       text;
  v_outcome    text;
  v_device_id  uuid;
  v_previous   uuid;
  v_activated  timestamptz;
BEGIN
  PERFORM 1 FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'user_not_found');
  END IF;

  SELECT * INTO v_bound    FROM public.devices WHERE user_id = p_user_id AND is_bound;
  SELECT * INTO v_existing FROM public.devices WHERE user_id = p_user_id AND device_fingerprint = p_fingerprint;

  IF v_bound.device_id IS NOT NULL AND v_bound.device_fingerprint = p_fingerprint THEN
    UPDATE public.devices SET last_seen = now() WHERE device_id = v_bound.device_id;
    v_device_id := v_bound.device_id;
    v_kind      := v_bound.activation_kind;
    v_activated := v_bound.activated_at;
    v_outcome   := 'unchanged';
  ELSE
    SELECT EXISTS (
      SELECT 1 FROM public.devices WHERE user_id = p_user_id AND activated_at IS NOT NULL
    ) INTO v_ever;

    IF NOT v_ever THEN
      v_kind := 'first';
      v_outcome := 'bound_first';
    ELSE
      IF NOT p_allow_replacement THEN
        RETURN jsonb_build_object('outcome', 'verification_required');
      END IF;
      v_kind := 'replacement';
      v_outcome := 'replaced';
    END IF;

    IF v_bound.device_id IS NOT NULL THEN
      UPDATE public.devices SET is_bound = false, unbound_at = now() WHERE device_id = v_bound.device_id;
      v_previous := v_bound.device_id;
    END IF;

    v_activated := now();
    IF v_existing.device_id IS NOT NULL THEN
      UPDATE public.devices
         SET public_key = p_public_key, is_bound = true, activated_at = v_activated,
             activation_kind = v_kind, unbound_at = NULL, last_seen = now(), trusted = true,
             device_type = COALESCE(p_device_type, device_type),
             os_version  = COALESCE(p_os_version, os_version)
       WHERE device_id = v_existing.device_id
      RETURNING device_id INTO v_device_id;
    ELSE
      INSERT INTO public.devices
        (user_id, device_fingerprint, public_key, device_type, os_version, trusted,
         is_bound, activated_at, activation_kind)
      VALUES
        (p_user_id, p_fingerprint, p_public_key, p_device_type, p_os_version, true,
         true, v_activated, v_kind)
      RETURNING device_id INTO v_device_id;
    END IF;

    -- One device at a time: on a REPLACEMENT, every other tracked session of this
    -- user ends now — except the session being activated right now (it may
    -- already have a row from login tracking, and must survive).
    IF v_kind = 'replacement' THEN
      UPDATE public.sessions
         SET is_active = false
       WHERE user_id = p_user_id AND is_active
         AND device_id IS DISTINCT FROM v_device_id
         AND session_id IS DISTINCT FROM p_session_id;
    END IF;
  END IF;

  IF p_session_id IS NOT NULL THEN
    INSERT INTO public.sessions (session_id, user_id, device_id, ip_address, location, expiry_time, is_active)
    VALUES (p_session_id, p_user_id, v_device_id, p_ip, p_location, p_session_expires, true)
    ON CONFLICT (session_id) DO UPDATE
       SET device_id = EXCLUDED.device_id
     WHERE public.sessions.user_id = EXCLUDED.user_id AND public.sessions.is_active;
  END IF;

  RETURN jsonb_build_object(
    'outcome',            v_outcome,
    'device_id',          v_device_id,
    'activation_kind',    v_kind,
    'activated_at',       v_activated,
    'previous_device_id', v_previous
  );
END;
$function$;
CREATE OR REPLACE FUNCTION public.active_owner_count()
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT count(*)::integer FROM public.admin_users au JOIN public.admin_roles r ON r.id = au.role_id WHERE au.is_active AND public.is_wildcard_permissions(r.permissions);
$function$;
CREATE OR REPLACE FUNCTION public.admit_member_atomic(p_member_id uuid, p_user_id uuid, p_max_active_groups integer, p_increment_count boolean DEFAULT true)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_group_id      uuid;
  v_member_status text;
  v_member_user   uuid;
  v_group_status  text;
  v_count         integer;
  v_max           integer;
  v_active        integer;
BEGIN
  SELECT group_id, status::text, user_id
    INTO v_group_id, v_member_status, v_member_user
  FROM public.group_members
  WHERE id = p_member_id;

  IF NOT FOUND OR v_member_user IS DISTINCT FROM p_user_id THEN
    RETURN 'not_found';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  SELECT status::text, current_member_count, max_members
    INTO v_group_status, v_count, v_max
  FROM public.groups
  WHERE id = v_group_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;

  SELECT status::text INTO v_member_status
  FROM public.group_members
  WHERE id = p_member_id
  FOR UPDATE;

  IF v_member_status NOT IN ('invited', 'requested') THEN
    RETURN 'not_pending';
  END IF;

  IF v_group_status <> 'forming' THEN
    RETURN 'not_accepting';
  END IF;

  IF p_increment_count AND COALESCE(v_count, 0) >= v_max THEN
    RETURN 'full';
  END IF;

  SELECT count(*) INTO v_active
  FROM public.group_members gm
  JOIN public.groups g ON g.id = gm.group_id
  WHERE gm.user_id = p_user_id AND gm.status::text = 'active' AND g.status::text NOT IN ('dissolved', 'completed');

  IF v_active >= p_max_active_groups THEN
    RETURN 'group_limit';
  END IF;

  UPDATE public.group_members
  SET status = 'active', joined_at = NOW()
  WHERE id = p_member_id;

  IF p_increment_count THEN
    UPDATE public.groups
    SET current_member_count = COALESCE(current_member_count, 0) + 1
    WHERE id = v_group_id;
  END IF;

  RETURN 'ok';
END;
$function$;
CREATE OR REPLACE FUNCTION public.anonymise_personal_data(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE u integer; p integer; ph text := 'deleted-' || p_user_id::text;
BEGIN
  UPDATE public.users SET phone_number = ph, email = NULL WHERE id = p_user_id AND (phone_number IS DISTINCT FROM ph OR email IS NOT NULL); GET DIAGNOSTICS u = ROW_COUNT;
  UPDATE public.profiles SET full_name = NULL, date_of_birth = NULL, gender = NULL, address = NULL, profile_image_url = NULL, occupation = NULL, phone_number = ph
   WHERE user_id = p_user_id AND (full_name IS NOT NULL OR date_of_birth IS NOT NULL OR gender IS NOT NULL OR address IS NOT NULL OR profile_image_url IS NOT NULL OR occupation IS NOT NULL OR phone_number IS DISTINCT FROM ph); GET DIAGNOSTICS p = ROW_COUNT;
  RETURN jsonb_build_object('users', u, 'profiles', p);
END;
$function$;
CREATE OR REPLACE FUNCTION public.assert_balance_matches_ledger()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_last timestamptz; v_final numeric;
BEGIN
  SELECT max(e.created_at) INTO v_last FROM public.ledger_entries e WHERE e.account_id = NEW.id;
  IF v_last IS NULL THEN
    RAISE EXCEPTION 'account % balance changed from % to % but the ledger holds no entry for it: a balance is derived from the ledger and cannot be set directly', NEW.id, OLD.balance, NEW.balance USING ERRCODE = 'CG021';
  END IF;
  -- (1) the balance the account holds at commit must be the balance_after of its latest ledger entry
  SELECT a.balance INTO v_final FROM public.accounts a WHERE a.id = NEW.id;
  IF NOT EXISTS (SELECT 1 FROM public.ledger_entries e WHERE e.account_id = NEW.id AND e.created_at = v_last AND e.balance_after = v_final) THEN
    RAISE EXCEPTION 'account % balance % does not match its latest ledger entry: a balance is derived from the ledger and cannot be set directly (it changed from %)', NEW.id, v_final, OLD.balance USING ERRCODE = 'CG021';
  END IF;
  -- (2) the balance THIS update wrote must be backed by an entry: the latest one, or one this same transaction posted
  IF NOT EXISTS (SELECT 1 FROM public.ledger_entries e WHERE e.account_id = NEW.id AND e.balance_after = NEW.balance AND (e.created_at = v_last OR e.created_at >= transaction_timestamp())) THEN
    RAISE EXCEPTION 'account % balance % is not backed by any ledger entry of this transaction or by its latest entry: a balance is derived from the ledger and cannot be set directly (it changed from %)', NEW.id, NEW.balance, OLD.balance USING ERRCODE = 'CG021';
  END IF;
  -- (3) CONTINUITY: the entries THIS transaction posted to the account form an unbroken chain among themselves (each balance_before is the previous in-transaction balance_after). Only in-transaction entries are compared, so an account whose older history is already inconsistent is not newly blocked (Chiuba-dev holds two September 2026 test-fixture accounts like that). This is what stops a posting function that reads one
  --     balance twice (for example a transfer whose sender and recipient are the SAME account: both entries start from the same balance, so the balance_after values disagree) from minting money; the old check passed that case because
  --     both entries carry the same timestamp (verified 2026-11-17: balance 1000 became 1400).
  IF EXISTS (
    SELECT 1 FROM (
      SELECT e.balance_before, lag(e.balance_after) OVER (ORDER BY e.created_at, e.id) AS prev_after
      FROM public.ledger_entries e
      WHERE e.account_id = NEW.id AND e.created_at >= transaction_timestamp()
    ) s WHERE s.prev_after IS NOT NULL AND s.balance_before IS DISTINCT FROM s.prev_after
  ) THEN
    RAISE EXCEPTION 'account % ledger entries of this transaction are not a continuous chain (a balance_before differs from the previous balance_after): a posting read a stale balance', NEW.id USING ERRCODE = 'CG021';
  END IF;
  RETURN NULL;
END $function$;
CREATE OR REPLACE FUNCTION public.assert_new_account_is_empty()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF NEW.balance IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'a new account must start with balance 0 (got %): money enters an account only through a ledger posting', NEW.balance USING ERRCODE = 'CG022';
  END IF;
  RETURN NEW;
END $function$;
CREATE OR REPLACE FUNCTION public.assert_whole_naira(p_value numeric, p_label text DEFAULT 'amount'::text, p_allow_zero boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF p_value IS NULL OR p_value <> trunc(p_value) OR p_value < 0 OR (p_value = 0 AND NOT p_allow_zero) THEN
    RAISE EXCEPTION '% must be a positive whole number of naira (got %)', p_label, p_value USING ERRCODE = '22023';
  END IF;
END;
$function$;
CREATE OR REPLACE FUNCTION public.attempt_guard_reserve(p_bucket1 text, p_window1_ms integer, p_max1 integer, p_bucket2 text, p_window2_ms integer, p_max2 integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  h1 integer := 0; h2 integer := 0; e1 timestamptz; e2 timestamptz; retry integer := 0;
BEGIN
  IF p_bucket1 IS NULL OR p_bucket2 IS NULL OR p_window1_ms <= 0 OR p_window2_ms <= 0 OR p_max1 <= 0 OR p_max2 <= 0 THEN
    RAISE EXCEPTION 'attempt_guard_reserve: buckets, positive windows and positive limits are required';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_bucket1, 0));
  SELECT hits, window_ends_at INTO h1, e1 FROM public.rate_limit_counters WHERE bucket = p_bucket1 AND window_ends_at > now();
  SELECT hits, window_ends_at INTO h2, e2 FROM public.rate_limit_counters WHERE bucket = p_bucket2 AND window_ends_at > now();
  h1 := COALESCE(h1, 0); h2 := COALESCE(h2, 0);
  IF h1 >= p_max1 OR h2 >= p_max2 THEN
    IF h1 >= p_max1 THEN retry := GREATEST(retry, ceil(extract(epoch FROM (e1 - now())))::integer); END IF;
    IF h2 >= p_max2 THEN retry := GREATEST(retry, ceil(extract(epoch FROM (e2 - now())))::integer); END IF;
    RETURN jsonb_build_object('allowed', false, 'locked_now', false, 'retry_seconds', GREATEST(retry, 1));
  END IF;
  INSERT INTO public.rate_limit_counters AS c (bucket, window_ends_at, hits)
  VALUES (p_bucket1, now() + make_interval(secs => p_window1_ms / 1000.0), 1)
  ON CONFLICT (bucket) DO UPDATE SET
    hits = CASE WHEN c.window_ends_at <= now() THEN 1 ELSE c.hits + 1 END,
    window_ends_at = CASE WHEN c.window_ends_at <= now() THEN now() + make_interval(secs => p_window1_ms / 1000.0) ELSE c.window_ends_at END
  RETURNING c.hits, c.window_ends_at INTO h1, e1;
  INSERT INTO public.rate_limit_counters AS c (bucket, window_ends_at, hits)
  VALUES (p_bucket2, now() + make_interval(secs => p_window2_ms / 1000.0), 1)
  ON CONFLICT (bucket) DO UPDATE SET
    hits = CASE WHEN c.window_ends_at <= now() THEN 1 ELSE c.hits + 1 END,
    window_ends_at = CASE WHEN c.window_ends_at <= now() THEN now() + make_interval(secs => p_window2_ms / 1000.0) ELSE c.window_ends_at END
  RETURNING c.hits, c.window_ends_at INTO h2, e2;
  -- this attempt used the last allowance of a tier: it is judged, and the account is locked for whatever follows
  IF h1 >= p_max1 THEN retry := GREATEST(retry, ceil(extract(epoch FROM (e1 - now())))::integer); END IF;
  IF h2 >= p_max2 THEN retry := GREATEST(retry, ceil(extract(epoch FROM (e2 - now())))::integer); END IF;
  RETURN jsonb_build_object('allowed', true, 'locked_now', retry > 0, 'retry_seconds', retry);
END;
$function$;
CREATE OR REPLACE FUNCTION public.audit_attempt_has_outcome(p_attempt_action text, p_request_id text, p_attempt_ref text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.audit_logs o
     WHERE o.action = CASE p_attempt_action WHEN 'payment_attempted' THEN 'payment_outcome' ELSE 'system_payment_outcome' END
       AND ((p_attempt_ref IS NOT NULL AND o.metadata->>'attempt_ref' = p_attempt_ref) OR (p_attempt_ref IS NULL AND p_request_id IS NOT NULL AND o.request_id = p_request_id))
  );
$function$;
CREATE OR REPLACE FUNCTION public.audit_block_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  RAISE EXCEPTION 'audit_append_only: % of %.% is not permitted (add a new record instead)', TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME USING ERRCODE = 'AU001';
END;
$function$;
CREATE OR REPLACE FUNCTION public.audit_health_report(p_hours integer DEFAULT 24)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE since timestamptz := now() - make_interval(hours => GREATEST(p_hours, 1)); audit_started timestamptz;
BEGIN
  SELECT min(created_at) INTO audit_started FROM public.audit_logs WHERE action = 'payment_attempted';
  RETURN jsonb_build_object(
    'window_hours', GREATEST(p_hours, 1),
    -- a RECORDED failure: the audit write failed and we kept a note of it
    'recorded_audit_write_failures', (SELECT count(*) FROM public.evidence_capture_failures WHERE source_table = 'audit_logs' AND failed_at >= since),
    -- an UNRECORDED failure: money moved but no audit record names it (a failure the failure record itself could not catch)
    'transactions_without_audit_record', (SELECT count(*) FROM public.transactions t
        WHERE audit_started IS NOT NULL AND t.created_at >= GREATEST(since, audit_started) AND t.created_at < now() - interval '15 minutes'
          AND t.transaction_type IN ('transfer', 'withdrawal', 'airtime', 'data', 'bill', 'contribution', 'deposit') AND t.initiated_by IS NOT NULL AND t.idempotency_key LIKE '%:%'
          AND NOT EXISTS (SELECT 1 FROM public.audit_logs a WHERE a.action = 'payment_attempted' AND a.user_id = t.initiated_by AND t.idempotency_key = a.user_id::text || ':' || (a.metadata->'request'->>'idempotencyKey'))),
    -- a MISSING outcome and an UNCERTAIN outcome
    'open_attempts_without_outcome', (SELECT count(*) FROM public.audit_discrepancies WHERE kind = 'attempt_without_outcome' AND status <> 'resolved'),
    'open_unknown_outcomes', (SELECT count(*) FROM public.audit_discrepancies WHERE kind = 'unknown_outcome_unresolved' AND status <> 'resolved'),
    'oldest_open_discrepancy_minutes', (SELECT floor(extract(epoch FROM (now() - min(attempted_at))) / 60) FROM public.audit_discrepancies WHERE status <> 'resolved'),
    'in_flight_attempts', (SELECT count(*) FROM public.audit_logs a WHERE a.action IN ('payment_attempted', 'system_payment_attempted') AND a.created_at >= now() - interval '15 minutes'
        AND NOT public.audit_attempt_has_outcome(a.action, a.request_id, a.metadata->>'attempt_ref')),
    'unhandled_errors', (SELECT count(*) FROM public.audit_logs WHERE action = 'unhandled_error' AND created_at >= since),
    'trace_service_failures', (SELECT count(*) FROM public.audit_logs WHERE action = 'trace_service_failed' AND created_at >= since),
    'repeated_failures_by_kind', COALESCE((SELECT jsonb_object_agg(k, n) FROM (SELECT metadata->>'kind' AS k, count(*) AS n FROM public.audit_logs WHERE action IN ('payment_outcome', 'system_payment_outcome') AND outcome IN ('failed', 'unknown') AND created_at >= since GROUP BY 1 HAVING count(*) >= 5) f), '{}'::jsonb),
    'last_detector_run', (SELECT max(created_at) FROM public.audit_logs WHERE action = 'audit_outcome_check_run')
  );
END;
$function$;
CREATE OR REPLACE FUNCTION public.begin_lost_number_completion(p_case_id uuid, p_user_id uuid, p_replacement text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE r public.account_recovery_cases%ROWTYPE; v_phone text;
BEGIN
  SELECT * INTO r FROM public.account_recovery_cases WHERE id = p_case_id AND user_id = p_user_id AND kind = 'lost_number' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF r.status = 'completed' THEN RETURN jsonb_build_object('outcome', 'already_completed'); END IF;
  IF r.status <> 'approved' THEN RETURN jsonb_build_object('outcome', 'not_approved', 'status', r.status); END IF;
  IF jsonb_array_length(r.approvals) < 2 OR r.required_approvals < 2 THEN RETURN jsonb_build_object('outcome', 'not_approved'); END IF;                 -- belt and braces: two people, always
  IF r.approval_valid_until IS NULL OR r.approval_valid_until < now() THEN
    UPDATE public.account_recovery_cases SET status = 'expired' WHERE id = r.id;
    RETURN jsonb_build_object('outcome', 'expired');
  END IF;
  IF r.completion_state = 'completing' AND r.completing_started_at > now() - interval '10 minutes' THEN RETURN jsonb_build_object('outcome', 'in_progress'); END IF;
  IF p_replacement IS NULL OR p_replacement !~ '^\+234[0-9]{10}$' THEN RETURN jsonb_build_object('outcome', 'invalid_replacement'); END IF;
  IF r.replacement_phone IS NOT NULL AND r.replacement_phone <> p_replacement THEN RETURN jsonb_build_object('outcome', 'replacement_mismatch'); END IF;
  SELECT phone_number INTO v_phone FROM public.users WHERE id = p_user_id;
  IF v_phone IS NULL THEN RETURN jsonb_build_object('outcome', 'no_account'); END IF;
  IF r.phone_at_open IS NOT NULL AND r.phone_at_open <> v_phone AND v_phone <> p_replacement THEN RETURN jsonb_build_object('outcome', 'stale'); END IF;  -- the account's number changed since the case was opened
  IF v_phone = p_replacement THEN RETURN jsonb_build_object('outcome', 'same_number'); END IF;
  IF EXISTS (SELECT 1 FROM public.users WHERE phone_number IN (p_replacement, replace(p_replacement, '+', '')) AND id <> p_user_id)
     OR EXISTS (SELECT 1 FROM public.profiles WHERE phone_number IN (p_replacement, replace(p_replacement, '+', '')) AND user_id <> p_user_id) THEN
    RETURN jsonb_build_object('outcome', 'replacement_in_use');
  END IF;
  UPDATE public.account_recovery_cases SET completion_state = 'completing', completing_started_at = now(), replacement_phone = p_replacement, phone_at_open = COALESCE(phone_at_open, v_phone) WHERE id = r.id;
  INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
  VALUES ('lost_number_completion_started', p_user_id, r.id, 'account_recovery_case', jsonb_build_object('old_masked', left(v_phone, 4) || '******' || right(v_phone, 3), 'new_masked', left(p_replacement, 4) || '******' || right(p_replacement, 3)), now());
  RETURN jsonb_build_object('outcome', 'ready', 'old_phone', v_phone, 'replacement', p_replacement);
END;
$function$;
CREATE OR REPLACE FUNCTION public.begin_transaction_authorisation(p_user_id uuid, p_session_id uuid, p_device_id uuid, p_purpose text, p_payload_hash text, p_idempotency_key text, p_challenge text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_id uuid; v_exp timestamptz := now() + interval '120 seconds';
BEGIN
  UPDATE public.transaction_authorisations SET status = 'expired' WHERE user_id = p_user_id AND idempotency_key = p_idempotency_key AND status IN ('challenge', 'authorised');
  INSERT INTO public.transaction_authorisations (user_id, session_id, device_id, purpose, payload_hash, idempotency_key, challenge, expires_at)
  VALUES (p_user_id, p_session_id, p_device_id, p_purpose, p_payload_hash, p_idempotency_key, p_challenge, v_exp) RETURNING id INTO v_id;
  RETURN jsonb_build_object('outcome', 'started', 'id', v_id, 'expires_at', v_exp);
END;
$function$;
CREATE OR REPLACE FUNCTION public.block_financial_truncate()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  RAISE EXCEPTION 'TRUNCATE of %.% is not permitted: financial records are never bulk-erased (correct a discrepancy with compensating ledger entries)', TG_TABLE_SCHEMA, TG_TABLE_NAME USING ERRCODE = 'CG020';
END $function$;
CREATE OR REPLACE FUNCTION public.block_group_member_history_change()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  RAISE EXCEPTION 'group_member_status_history is append-only' USING ERRCODE = 'check_violation';
END;
$function$;
CREATE OR REPLACE FUNCTION public.canonical_transaction_outcome(p_transaction_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  t public.transactions%ROWTYPE;
  ne integer; deb integer; cre integer; net bigint;
  pref integer; pref_status text[]; attempts text[]; auth_status text; audit_outcome text;
  unknown_marker boolean; outcome text; anomalies text[] := ARRAY[]::text[]; comp bigint := 0;
BEGIN
  SELECT * INTO t FROM public.transactions WHERE id = p_transaction_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('found', false); END IF;

  SELECT count(*), count(*) FILTER (WHERE entry_type = 'debit'), count(*) FILTER (WHERE entry_type = 'credit'),
         COALESCE(sum(CASE WHEN entry_type = 'credit' THEN amount ELSE -amount END), 0)
    INTO ne, deb, cre, net FROM public.ledger_entries WHERE transaction_id = t.id;
  SELECT count(*), COALESCE(array_agg(DISTINCT status), ARRAY[]::text[]) INTO pref, pref_status FROM public.payment_references WHERE transaction_id = t.id;
  SELECT COALESCE(array_agg(status::text ORDER BY attempt_number), ARRAY[]::text[]) INTO attempts FROM public.transaction_attempts WHERE transaction_id = t.id;
  SELECT a.status INTO auth_status FROM public.transaction_authorisations a WHERE t.idempotency_key IS NOT NULL AND t.idempotency_key = a.user_id::text || ':' || a.idempotency_key ORDER BY a.created_at DESC LIMIT 1;
  SELECT o.outcome INTO audit_outcome FROM public.audit_logs o WHERE o.transaction_id = t.id AND o.action IN ('payment_outcome', 'system_payment_outcome') ORDER BY o.created_at DESC LIMIT 1;
  unknown_marker := COALESCE(t.metadata->>'providerOutcome', '') = 'unknown';
  -- a reversal does not edit the original: the compensating credit is posted on a separate 'reversal' transaction that points back at the original (reference_id, metadata.originalTransactionId)
  IF t.status::text = 'reversed' THEN
    SELECT COALESCE(sum(e.amount), 0) INTO comp FROM public.ledger_entries e WHERE e.entry_type = 'credit' AND (e.reference_id = t.id OR e.transaction_id IN (SELECT x.id FROM public.transactions x WHERE x.metadata->>'originalTransactionId' = t.id::text));
  END IF;

  IF t.status::text = 'reversed' THEN outcome := 'reversed';
  ELSIF t.status::text = 'failed' THEN outcome := 'failed';
  ELSIF t.status::text = 'success' THEN
    IF ne > 0 THEN outcome := 'succeeded'; ELSE outcome := 'unknown'; anomalies := array_append(anomalies, 'success_without_ledger'); END IF;
  ELSIF unknown_marker THEN outcome := 'unknown';
  ELSIF t.status::text = 'processing' THEN outcome := 'pending';
  ELSIF pref > 0 OR array_length(attempts, 1) > 0 THEN outcome := 'submitted';
  ELSIF ne > 0 THEN outcome := 'pending';
  ELSIF auth_status = 'consumed' THEN outcome := 'authorised';
  ELSE outcome := 'initiated';
  END IF;

  IF t.status::text = 'failed' AND ne > 0 AND net <> 0 THEN anomalies := array_append(anomalies, 'failed_with_net_movement'); END IF;
  IF t.status::text = 'reversed' AND net + comp < 0 THEN anomalies := array_append(anomalies, 'reversed_not_compensated'); END IF;
  IF t.status::text IN ('pending', 'processing') AND ne > 0 THEN anomalies := array_append(anomalies, 'pending_with_ledger_entries'); END IF;
  IF audit_outcome IS NOT NULL AND ((audit_outcome = 'succeeded' AND outcome IN ('failed', 'reversed')) OR (audit_outcome IN ('failed', 'reversed') AND outcome = 'succeeded')) THEN anomalies := array_append(anomalies, 'audit_outcome_disagrees'); END IF;

  RETURN jsonb_build_object('found', true, 'transaction_id', t.id, 'type', t.transaction_type, 'status', t.status::text, 'outcome', outcome, 'amount', t.total_amount,
    'ledger', jsonb_build_object('entries', ne, 'debits', deb, 'credits', cre, 'net', net, 'compensating_credits', comp),
    'evidence', jsonb_build_object('payment_references', pref, 'payment_reference_status', to_jsonb(pref_status), 'attempts', to_jsonb(attempts), 'authorisation', auth_status, 'audit_outcome', audit_outcome, 'provider_outcome_unknown', unknown_marker),
    'anomalies', to_jsonb(anomalies));
END;
$function$;
CREATE OR REPLACE FUNCTION public.capture_trust_change_snapshot()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  n jsonb; o jsonb;
  v_inputs jsonb; v_key text; v_hash text; v_id uuid;
  v_old_band text; v_new_band text; v_old_mat text; v_new_mat text;
  v_types text[] := ARRAY[]::text[]; v_t text;
  v_dir text; v_expl text; v_codes text[];
BEGIN
  -- Cheap exit first: the great majority of Trust writes change neither the band nor the maturity stage, and building JSON of the whole 85-column row for each
  -- of them would be wasted work on the hot Trust path.
  IF TG_OP = 'UPDATE' AND NEW.trust_band IS NOT DISTINCT FROM OLD.trust_band AND NEW.maturity_stage IS NOT DISTINCT FROM OLD.maturity_stage THEN RETURN NEW; END IF;
  n := to_jsonb(NEW); o := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE NULL END;
  v_new_band := n ->> 'trust_band'; v_new_mat := n ->> 'maturity_stage';
  v_old_band := o ->> 'trust_band'; v_old_mat := o ->> 'maturity_stage';
  IF v_new_band IS DISTINCT FROM v_old_band THEN v_types := array_append(v_types, 'trust_band_change'::text); END IF;
  -- (the initial seeding of a maturity stage is not a progression, so only UPDATEs count)
  IF TG_OP = 'UPDATE' AND v_new_mat IS DISTINCT FROM v_old_mat THEN v_types := array_append(v_types, 'trust_maturity_change'::text); END IF;
  IF cardinality(v_types) = 0 THEN RETURN NEW; END IF;

  -- The exact stored values the Trust computation produced (the whole row as written), minus free-text display fields and the bulky snapshot already stored elsewhere.
  v_inputs := n - 'display_message' - 'inputs_snapshot';
  FOREACH v_t IN ARRAY v_types LOOP
    BEGIN
      v_key := v_t || ':' || (n ->> 'user_id') || ':' || (n ->> 'window_type') || ':' || coalesce(n ->> 'computed_at', n ->> 'updated_at', n ->> 'id');
      IF v_t = 'trust_band_change' THEN
        v_dir := CASE WHEN v_old_band IS NULL THEN 'first_assignment'
                      WHEN array_position(ARRAY['emerging','known','trusted','respected','elder'], v_new_band) > array_position(ARRAY['emerging','known','trusted','respected','elder'], v_old_band) THEN 'promotion'
                      WHEN array_position(ARRAY['emerging','known','trusted','respected','elder'], v_new_band) < array_position(ARRAY['emerging','known','trusted','respected','elder'], v_old_band) THEN 'demotion'
                      ELSE 'change' END;
        v_codes := ARRAY['TRUST_BAND_' || upper(v_dir)];
        v_expl := format('Trust band %s: %s to %s. Stored trust score %s (raw %s), computed with model %s. The band follows the stored score; the inputs recorded here are the values the Trust computation wrote.',
                         v_dir, coalesce(v_old_band, 'none'), v_new_band, n ->> 'chiuba_trust_score', n ->> 'raw_trust_score', n ->> 'trust_model_version');
      ELSE
        v_dir := CASE WHEN v_old_mat IS NULL THEN 'first_assignment' ELSE 'change' END;
        v_codes := ARRAY['TRUST_MATURITY_' || upper(v_dir)];
        v_expl := format('Trust maturity stage %s: %s to %s (account age %s days, circles completed %s), model %s.',
                         v_dir, coalesce(v_old_mat, 'none'), v_new_mat, n ->> 'account_age_days', n ->> 'total_circles_completed', n ->> 'trust_model_version');
      END IF;
      INSERT INTO public.decision_snapshots (decision_key, category, decision_type, subject_user_id, decided_at, outcome, outcome_detail, inputs, evidence_refs, engine_version,
          policy_versions, thresholds, reason_codes, explanation, missing_evidence, source_timestamps, responsible_process, inputs_hash)
      VALUES (v_key, 'promotion', v_t, (n ->> 'user_id')::uuid, coalesce((n ->> 'computed_at')::timestamptz, clock_timestamp()),
          CASE WHEN v_t = 'trust_band_change' THEN v_dir ELSE 'maturity_' || v_dir END,
          jsonb_build_object('previous_band', v_old_band, 'new_band', v_new_band, 'previous_maturity_stage', v_old_mat, 'new_maturity_stage', v_new_mat,
                             'previous_trust_score', o ->> 'chiuba_trust_score', 'new_trust_score', n ->> 'chiuba_trust_score'),
          v_inputs, jsonb_build_array(jsonb_build_object('type', 'trust_engine', 'id', n ->> 'id', 'as_of', n ->> 'computed_at')),
          coalesce(n ->> 'trust_model_version', 'unknown'),
          jsonb_build_object('trust_model_version', n ->> 'trust_model_version', 'computation_version', n ->> 'computation_version'),
          jsonb_build_object('score_velocity_cap', n -> 'score_velocity_cap', 'max_single_drop', n -> 'max_single_drop', 'recovery_cap', n -> 'recovery_cap',
                             'velocity_cap_hit', n -> 'velocity_cap_hit', 'in_recovery_mode', n -> 'in_recovery_mode', 'severe_violation', n -> 'severe_violation',
                             'minimum_inputs_reached', n -> 'minimum_inputs_reached', 'is_cold_start', n -> 'is_cold_start'),
          v_codes, v_expl,
          CASE WHEN coalesce((n ->> 'minimum_inputs_reached')::boolean, true) THEN '[]'::jsonb
               ELSE jsonb_build_array(jsonb_build_object('item', 'trust_inputs', 'status', 'insufficient', 'detail', 'minimum inputs not reached')) END,
          jsonb_build_object('computed_at', n ->> 'computed_at', 'window_start', n ->> 'window_start', 'window_end', n ->> 'window_end'),
          'trust.computeTrust (database trigger capture_trust_change_snapshot)',
          md5(jsonb_build_object('inputs', v_inputs, 'outcome', v_dir)::text))
      ON CONFLICT (decision_key) DO NOTHING;
    EXCEPTION WHEN OTHERS THEN
      BEGIN
        INSERT INTO public.decision_snapshot_failures (decision_key, decision_type, source_table, sqlstate, error_message) VALUES (v_key, v_t, 'trust_engine', SQLSTATE, left(SQLERRM, 500));
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'decision snapshot capture AND its failure record both failed for %: %', v_key, SQLERRM;   -- still never blocks Trust; report_decision_snapshot_gaps() finds the gap from the Trust state
      END;
    END;
  END LOOP;
  RETURN NEW;
END $function$;
CREATE OR REPLACE FUNCTION public.change_staff_role(p_admin_user_id uuid, p_role_id uuid, p_actor uuid, p_reason text, p_actor_is_owner boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE au public.admin_users%ROWTYPE; newr public.admin_roles%ROWTYPE; oldr public.admin_roles%ROWTYPE;
BEGIN
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN RETURN jsonb_build_object('outcome', 'reason_required'); END IF;
  SELECT * INTO au FROM public.admin_users WHERE id = p_admin_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  SELECT * INTO newr FROM public.admin_roles WHERE id = p_role_id; IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'role_not_found'); END IF;
  SELECT * INTO oldr FROM public.admin_roles WHERE id = au.role_id;
  IF au.user_id = p_actor THEN RETURN jsonb_build_object('outcome', 'self_change_forbidden'); END IF;
  IF (public.is_wildcard_permissions(newr.permissions) OR public.is_wildcard_permissions(oldr.permissions)) AND NOT p_actor_is_owner THEN RETURN jsonb_build_object('outcome', 'owner_only'); END IF;
  IF public.is_wildcard_permissions(oldr.permissions) AND au.is_active AND NOT public.is_wildcard_permissions(newr.permissions) AND public.active_owner_count() <= 1 THEN RETURN jsonb_build_object('outcome', 'last_owner'); END IF;
  UPDATE public.admin_users SET role_id = p_role_id WHERE id = au.id;
  INSERT INTO public.audit_logs (action, outcome, actor_type, actor_id, user_id, entity_type, entity_id, source, reason, before_state, after_state)
  VALUES ('staff_role_changed', 'succeeded', 'staff', p_actor, au.user_id, 'admin_user', au.id, 'api', p_reason, jsonb_build_object('role', oldr.name, 'permissions', oldr.permissions), jsonb_build_object('role', newr.name, 'permissions', newr.permissions));
  INSERT INTO public.admin_actions (org_id, actor_id, action_type, target_entity_type, target_entity_id, before_state, after_state, reason)
  VALUES (au.org_id, p_actor, 'change_admin_role', 'user', au.user_id, jsonb_build_object('role_id', oldr.id, 'role', oldr.name), jsonb_build_object('role_id', newr.id, 'role', newr.name), p_reason);
  RETURN jsonb_build_object('outcome', 'changed');
END;
$function$;
CREATE OR REPLACE FUNCTION public.claim_identity(p_user_id uuid, p_type text, p_hash text, p_source text DEFAULT 'verify_identity'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE c public.identity_claims%ROWTYPE; v_id uuid; v_kind text;
BEGIN
  IF p_type NOT IN ('BVN', 'NIN') OR p_hash IS NULL OR length(p_hash) <> 64 OR p_user_id IS NULL THEN RETURN jsonb_build_object('outcome', 'invalid'); END IF;

  -- this account already holds a DIFFERENT identifier of this type -> review (never silently replaced)
  IF EXISTS (SELECT 1 FROM public.identity_claims WHERE user_id = p_user_id AND identifier_type = p_type AND status = 'active' AND identifier_hash <> p_hash) THEN
    v_kind := 'second_identifier_for_account';
  ELSE
    BEGIN
      INSERT INTO public.identity_claims (identifier_type, identifier_hash, user_id, status, source)
      VALUES (p_type, p_hash, p_user_id, 'active', p_source)
      ON CONFLICT ON CONSTRAINT identity_claims_one_owner_per_identifier DO NOTHING
      RETURNING id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
      v_id := NULL; v_kind := 'second_identifier_for_account';             -- a concurrent request gave this account a different identifier of this type
    END;
    IF v_id IS NULL AND v_kind IS NOT NULL THEN NULL;
    ELSIF v_id IS NOT NULL THEN
      INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
      VALUES ('identity_claimed', p_user_id, v_id, 'identity_claim', jsonb_build_object('type', p_type, 'source', p_source), now());
      RETURN jsonb_build_object('outcome', 'claimed');
    END IF;
    IF v_kind IS NULL THEN
      SELECT * INTO c FROM public.identity_claims WHERE identifier_type = p_type AND identifier_hash = p_hash;
      IF c.user_id = p_user_id THEN RETURN jsonb_build_object('outcome', 'already_yours'); END IF;
      v_kind := CASE WHEN c.status = 'held_for_review' THEN 'held_legacy_duplicate' ELSE 'already_claimed' END;
    END IF;
  END IF;

  INSERT INTO public.identity_conflict_cases (identifier_type, identifier_hash, claimant_user_id, kind)
  VALUES (p_type, p_hash, p_user_id, v_kind) ON CONFLICT DO NOTHING;
  INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
  VALUES ('identity_conflict_opened', p_user_id, p_user_id, 'user', jsonb_build_object('type', p_type, 'kind', v_kind), now());
  RETURN jsonb_build_object('outcome', 'conflict', 'kind', v_kind);
END;
$function$;
CREATE OR REPLACE FUNCTION public.claim_recovery_notification(p_dedupe_key text, p_case_id uuid, p_event text, p_audience text, p_destination_masked text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_id uuid; r public.recovery_notifications%ROWTYPE;
BEGIN
  INSERT INTO public.recovery_notifications (dedupe_key, case_id, event, audience, destination_masked) VALUES (p_dedupe_key, p_case_id, p_event, p_audience, p_destination_masked)
  ON CONFLICT (dedupe_key) DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NOT NULL THEN RETURN jsonb_build_object('outcome', 'claimed', 'id', v_id, 'attempt', 1); END IF;
  SELECT * INTO r FROM public.recovery_notifications WHERE dedupe_key = p_dedupe_key FOR UPDATE;
  IF (r.status = 'failed' OR (r.status = 'pending' AND r.updated_at < now() - interval '5 minutes')) AND r.attempts < 3 AND r.updated_at < now() - interval '1 minute' THEN
    UPDATE public.recovery_notifications SET status = 'pending', attempts = attempts + 1, updated_at = now(), destination_masked = COALESCE(p_destination_masked, destination_masked) WHERE id = r.id;
    RETURN jsonb_build_object('outcome', 'retry', 'id', r.id, 'attempt', r.attempts + 1);
  END IF;
  RETURN jsonb_build_object('outcome', 'duplicate', 'id', r.id, 'status', r.status);
END;
$function$;
CREATE OR REPLACE FUNCTION public.complete_account_recovery_case(p_case_id uuid, p_user_id uuid, p_device_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE r public.account_recovery_cases%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.account_recovery_cases WHERE id = p_case_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF r.status = 'completed' THEN RETURN jsonb_build_object('outcome', 'already_completed'); END IF;
  IF r.status <> 'approved' THEN RETURN jsonb_build_object('outcome', 'not_approved', 'status', r.status); END IF;
  IF r.approval_valid_until < now() THEN
    UPDATE public.account_recovery_cases SET status = 'expired' WHERE id = r.id;
    RETURN jsonb_build_object('outcome', 'expired');
  END IF;
  IF r.device_id IS DISTINCT FROM p_device_id THEN RETURN jsonb_build_object('outcome', 'wrong_device'); END IF;
  UPDATE public.account_recovery_cases SET status = 'completed', completed_at = now() WHERE id = r.id;
  INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
  VALUES ('account_recovery_completed', r.user_id, r.id, 'account_recovery_case', jsonb_build_object('kind', r.kind), now());
  RETURN jsonb_build_object('outcome', 'completed');
END;
$function$;
CREATE OR REPLACE FUNCTION public.complete_phone_change(p_request_id uuid, p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  r public.phone_change_requests%ROWTYPE;
  v_taken boolean;
  v_recent timestamptz;
BEGIN
  SELECT * INTO r FROM public.phone_change_requests WHERE id = p_request_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF r.status = 'completed' THEN RETURN jsonb_build_object('outcome', 'already_completed', 'phone', r.new_phone); END IF;
  IF r.status = 'pending' THEN RETURN jsonb_build_object('outcome', 'not_confirmed'); END IF;
  IF r.status <> 'confirmed' THEN RETURN jsonb_build_object('outcome', 'not_pending'); END IF;
  IF r.expires_at < now() THEN
    UPDATE public.phone_change_requests SET status = 'expired' WHERE id = r.id;
    RETURN jsonb_build_object('outcome', 'expired');
  END IF;

  SELECT max(completed_at) INTO v_recent FROM public.phone_change_requests WHERE user_id = p_user_id AND status = 'completed' AND id <> r.id;
  IF v_recent IS NOT NULL AND v_recent > now() - interval '24 hours' THEN
    RETURN jsonb_build_object('outcome', 'cooldown', 'retry_after', v_recent + interval '24 hours');
  END IF;

  SELECT EXISTS (SELECT 1 FROM public.users WHERE phone_number = r.new_phone AND id <> p_user_id) INTO v_taken;
  IF v_taken THEN
    UPDATE public.phone_change_requests SET status = 'cancelled' WHERE id = r.id;
    RETURN jsonb_build_object('outcome', 'unavailable');
  END IF;

  UPDATE public.users    SET phone_number = r.new_phone WHERE id = p_user_id;
  UPDATE public.profiles SET phone_number = r.new_phone WHERE user_id = p_user_id;
  UPDATE public.devices SET activation_kind = 'replacement', activated_at = now() WHERE user_id = p_user_id AND is_bound;
  UPDATE public.phone_change_requests SET status = 'completed', completed_at = now(), confirmed_at = COALESCE(confirmed_at, now()) WHERE id = r.id;
  INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
  VALUES ('phone_number_changed', p_user_id, p_user_id, 'user', jsonb_build_object('request_id', r.id, 'via', r.via, 'outflow_restriction_hours', 24, 'cooldown_hours', 24), now());
  RETURN jsonb_build_object('outcome', 'completed', 'phone', r.new_phone, 'old_phone', r.old_phone);
END;
$function$;
CREATE OR REPLACE FUNCTION public.consume_transaction_authorisation(p_auth_id uuid, p_user_id uuid, p_session_id uuid, p_device_id uuid, p_payload_hash text, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE r public.transaction_authorisations%ROWTYPE; v_tx_pin integer;
BEGIN
  SELECT * INTO r FROM public.transaction_authorisations WHERE id = p_auth_id FOR UPDATE;
  IF NOT FOUND OR r.user_id <> p_user_id THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF r.session_id <> p_session_id OR r.device_id <> p_device_id THEN RETURN jsonb_build_object('outcome', 'wrong_context'); END IF;
  IF r.payload_hash <> p_payload_hash OR r.idempotency_key <> p_idempotency_key THEN RETURN jsonb_build_object('outcome', 'mismatch'); END IF;
  IF r.status = 'consumed' THEN
    IF r.consumed_at > now() - interval '10 minutes' THEN RETURN jsonb_build_object('outcome', 'replay_of_same_request'); END IF;
    RETURN jsonb_build_object('outcome', 'already_consumed');
  END IF;
  IF r.status <> 'authorised' THEN RETURN jsonb_build_object('outcome', 'not_authorised', 'status', r.status); END IF;
  IF r.expires_at < now() THEN UPDATE public.transaction_authorisations SET status = 'expired' WHERE id = r.id; RETURN jsonb_build_object('outcome', 'expired'); END IF;
  -- the Transaction PIN may have been changed or reset since: a PIN authorisation made under an older version is void
  IF r.method = 'pin' THEN
    SELECT pin_version INTO v_tx_pin FROM public.account_transaction_pins WHERE user_id = r.user_id;
    IF v_tx_pin IS NULL OR v_tx_pin <> r.tx_pin_version THEN UPDATE public.transaction_authorisations SET status = 'expired' WHERE id = r.id; RETURN jsonb_build_object('outcome', 'credential_changed'); END IF;
  END IF;
  UPDATE public.transaction_authorisations SET status = 'consumed', consumed_at = now() WHERE id = r.id;
  RETURN jsonb_build_object('outcome', 'consumed', 'method', r.method);
END;
$function$;
CREATE OR REPLACE FUNCTION public.create_group_with_pool(p_group_id uuid, p_name text, p_created_by uuid, p_contribution_amount numeric, p_frequency text, p_max_members integer, p_start_date text, p_pool_account_number text, p_invite_code text, p_visibility text DEFAULT 'private'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
BEGIN
  INSERT INTO public.groups (
    id, name, created_by, contribution_amount, contribution_frequency,
    max_members, start_date, invite_code, visibility, status, current_member_count,
    total_cycles_planned
  ) VALUES (
    p_group_id, p_name, p_created_by,
    p_contribution_amount, p_frequency::public.contribution_frequency,
    p_max_members, p_start_date::date, p_invite_code,
    p_visibility::public.group_visibility, 'forming', 1,
    p_max_members
  );

  INSERT INTO public.accounts (
    account_number, account_type, owner_type, owner_id,
    balance, currency, account_status, label
  ) VALUES (
    p_pool_account_number, 'group_pool', 'group', p_group_id,
    0, 'NGN', 'active', p_name || ' — Pool'
  );

  INSERT INTO public.accounts (
    account_number, account_type, owner_type, owner_id,
    balance, currency, account_status, label
  ) VALUES (
    'EF' || p_pool_account_number, 'group_emergency_fund', 'group', p_group_id,
    0, 'NGN', 'active', p_name || ' — Emergency Fund'
  );

  INSERT INTO public.group_members (
    group_id, user_id, role, status, joined_at
  ) VALUES (
    p_group_id, p_created_by, 'leader', 'active', NOW()
  );
END;
$function$;
CREATE OR REPLACE FUNCTION public.create_group_with_pool(p_group_id uuid, p_name text, p_created_by uuid, p_contribution_amount numeric, p_frequency text, p_max_members integer, p_start_date text, p_pool_account_number text, p_invite_code text, p_visibility text DEFAULT 'private'::text, p_location text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
BEGIN
  INSERT INTO public.groups (
    id, name, location, created_by, contribution_amount, contribution_frequency,
    max_members, start_date, invite_code, visibility, status, current_member_count,
    total_cycles_planned
  ) VALUES (
    p_group_id, p_name, p_location, p_created_by,
    p_contribution_amount, p_frequency::public.contribution_frequency,
    p_max_members, p_start_date::date, p_invite_code,
    p_visibility::public.group_visibility, 'forming', 1,
    p_max_members
  );

  INSERT INTO public.accounts (
    account_number, account_type, owner_type, owner_id,
    balance, currency, account_status, label
  ) VALUES (
    p_pool_account_number, 'group_pool', 'group', p_group_id,
    0, 'NGN', 'active', p_name || ' — Pool'
  );

  INSERT INTO public.accounts (
    account_number, account_type, owner_type, owner_id,
    balance, currency, account_status, label
  ) VALUES (
    'EF' || p_pool_account_number, 'group_emergency_fund', 'group', p_group_id,
    0, 'NGN', 'active', p_name || ' — Emergency Fund'
  );

  INSERT INTO public.group_members (
    group_id, user_id, role, status, joined_at
  ) VALUES (
    p_group_id, p_created_by, 'leader', 'active', NOW()
  );
END;
$function$;
CREATE OR REPLACE FUNCTION public.create_migrated_group_with_pool(p_group_id uuid, p_checkpoint_id uuid, p_created_by uuid, p_name text, p_contribution_amount numeric, p_frequency text, p_max_members integer, p_start_date text, p_pool_account_number text, p_visibility text DEFAULT 'private'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
BEGIN
  INSERT INTO public.groups (
    id, name, created_by, contribution_amount, contribution_frequency,
    max_members, start_date, invite_code, visibility, status, current_member_count,
    total_cycles_planned, migration_checkpoint_id
  ) VALUES (
    p_group_id, p_name, p_created_by,
    p_contribution_amount, p_frequency::public.contribution_frequency,
    p_max_members, p_start_date::date, NULL,
    p_visibility::public.group_visibility, 'forming', 0,
    p_max_members, p_checkpoint_id
  );

  INSERT INTO public.accounts (
    account_number, account_type, owner_type, owner_id,
    balance, currency, account_status, label
  ) VALUES (
    p_pool_account_number, 'group_pool', 'group', p_group_id,
    0, 'NGN', 'active', p_name || ' — Pool'
  );

  INSERT INTO public.accounts (
    account_number, account_type, owner_type, owner_id,
    balance, currency, account_status, label
  ) VALUES (
    'EF' || p_pool_account_number, 'group_emergency_fund', 'group', p_group_id,
    0, 'NGN', 'active', p_name || ' — Emergency Fund'
  );

  UPDATE public.group_migration_checkpoints
  SET group_id = p_group_id, updated_at = now()
  WHERE id = p_checkpoint_id;
END;
$function$;
CREATE OR REPLACE FUNCTION public.create_user_onboarding(p_user_id uuid, p_phone text, p_email text, p_full_name text, p_account_number text, p_referral_code text, p_provider text DEFAULT NULL::text, p_provider_reference text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
BEGIN
  -- All of this is one transaction. Any failure = full rollback.

  INSERT INTO public.users (id, phone_number, email, status, identity_state)
  VALUES (p_user_id, p_phone, p_email, 'active', 'unverified');

  INSERT INTO public.profiles (user_id, full_name, phone_number, onboarding_completed, pin_set, referral_code)
  VALUES (p_user_id, p_full_name, p_phone, false, false, p_referral_code);

  INSERT INTO public.accounts (owner_id, owner_type, account_type, account_number, balance, currency, account_status, label, provider, provider_reference)
  VALUES (p_user_id, 'user', 'user_main', p_account_number, 0, 'NGN', 'active', 'Main Wallet', p_provider, p_provider_reference);

  INSERT INTO public.kyc_profiles (user_id, kyc_tier, kyc_status)
  VALUES (p_user_id, 0, 'not_started');

  INSERT INTO public.identity_verification (user_id, verification_level, verification_status, bvn_verified, nin_verified, phone_verified)
  VALUES (p_user_id, 0, 'pending', false, false, false);

  INSERT INTO public.authentication (user_id, biometric_enabled, otp_enabled)
  VALUES (p_user_id, false, true);

END;
$function$;
CREATE OR REPLACE FUNCTION public.decide_account_recovery_case(p_case_id uuid, p_reviewer uuid, p_decision text, p_reason text, p_checks jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE r public.account_recovery_cases%ROWTYPE; v_count integer;
BEGIN
  IF p_decision NOT IN ('approve', 'reject') THEN RETURN jsonb_build_object('outcome', 'invalid_decision'); END IF;
  IF p_reviewer IS NULL THEN RETURN jsonb_build_object('outcome', 'reviewer_required'); END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN RETURN jsonb_build_object('outcome', 'reason_required'); END IF;

  SELECT * INTO r FROM public.account_recovery_cases WHERE id = p_case_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF r.status <> 'pending' THEN RETURN jsonb_build_object('outcome', 'not_pending', 'status', r.status); END IF;      -- also stops a replayed decision
  IF r.expires_at < now() THEN
    UPDATE public.account_recovery_cases SET status = 'expired' WHERE id = r.id;
    RETURN jsonb_build_object('outcome', 'expired');
  END IF;
  IF p_reviewer = r.user_id THEN RETURN jsonb_build_object('outcome', 'self_review_forbidden'); END IF;
  IF r.opened_by_admin IS NOT NULL AND p_reviewer = r.opened_by_admin THEN RETURN jsonb_build_object('outcome', 'opener_cannot_review'); END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r.approvals) a WHERE (a->>'reviewer')::uuid = p_reviewer) THEN RETURN jsonb_build_object('outcome', 'duplicate_review'); END IF;

  IF p_decision = 'reject' THEN
    UPDATE public.account_recovery_cases SET status = 'rejected', decided_at = now(), decided_by = p_reviewer, decision_reason = p_reason, checks = COALESCE(p_checks, '{}'::jsonb) WHERE id = r.id;
    INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
    VALUES ('account_recovery_rejected', r.user_id, r.id, 'account_recovery_case', jsonb_build_object('reviewer', p_reviewer, 'reason', p_reason, 'kind', r.kind), now());
    RETURN jsonb_build_object('outcome', 'rejected');
  END IF;

  v_count := jsonb_array_length(r.approvals) + 1;
  IF v_count >= r.required_approvals THEN
    UPDATE public.account_recovery_cases
       SET approvals = approvals || jsonb_build_array(jsonb_build_object('reviewer', p_reviewer, 'at', now(), 'reason', p_reason)),
           checks = checks || COALESCE(p_checks, '{}'::jsonb), status = 'approved', decided_at = now(), decided_by = p_reviewer, decision_reason = p_reason,
           approval_valid_until = now() + interval '24 hours'
     WHERE id = r.id;
    INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
    VALUES ('account_recovery_approved', r.user_id, r.id, 'account_recovery_case', jsonb_build_object('reviewer', p_reviewer, 'reason', p_reason, 'kind', r.kind, 'approvals', v_count), now());
    RETURN jsonb_build_object('outcome', 'approved');
  END IF;

  UPDATE public.account_recovery_cases
     SET approvals = approvals || jsonb_build_array(jsonb_build_object('reviewer', p_reviewer, 'at', now(), 'reason', p_reason)), checks = checks || COALESCE(p_checks, '{}'::jsonb)
   WHERE id = r.id;
  INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
  VALUES ('account_recovery_first_approval', r.user_id, r.id, 'account_recovery_case', jsonb_build_object('reviewer', p_reviewer, 'reason', p_reason, 'kind', r.kind), now());
  RETURN jsonb_build_object('outcome', 'approved_partial', 'approvals', v_count, 'required', r.required_approvals);
END;
$function$;
CREATE OR REPLACE FUNCTION public.decision_payout_ranking_inputs(p_group_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
BEGIN
  RETURN (
    SELECT jsonb_build_object(
      'read_at', clock_timestamp(),
      'group_id', p_group_id,
      'migration_checkpoint_id', (SELECT g.migration_checkpoint_id FROM public.groups g WHERE g.id = p_group_id),
      'members', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'member_id', gm.id, 'user_id', gm.user_id,
          'made', gm.total_contributions_made, 'missed', gm.total_contributions_missed, 'joined_at', gm.joined_at,
          'trust_row_present', te.user_id IS NOT NULL, 'trust_score', te.chiuba_trust_score, 'trust_computed_at', te.computed_at,
          'behavior_row_present', gbm.user_id IS NOT NULL, 'behavior_score', gbm.group_behavior_score, 'behavior_computed_at', gbm.computed_at,
          'migration_paid_claim', EXISTS (SELECT 1 FROM public.group_migration_members mm
                                          WHERE mm.checkpoint_id = (SELECT g2.migration_checkpoint_id FROM public.groups g2 WHERE g2.id = p_group_id)
                                            AND mm.user_id = gm.user_id AND mm.claimed_payout_received),
          -- added by this migration (all optional for the reader) ------------------------------------------------------------------------------------------
          'trust_evidence_recorded', (te.inputs_snapshot -> 'evidence') IS NOT NULL,
          'trust_confidence_band',   CASE WHEN (te.inputs_snapshot -> 'evidence') IS NOT NULL THEN te.confidence_band::text END,
          'trust_confidence_score',  CASE WHEN (te.inputs_snapshot -> 'evidence') IS NOT NULL THEN te.confidence_score END,
          'trust_window_start',      CASE WHEN (te.inputs_snapshot -> 'evidence') IS NOT NULL THEN te.window_start END,
          'trust_window_end',        CASE WHEN (te.inputs_snapshot -> 'evidence') IS NOT NULL THEN te.window_end END,
          'trust_model_version',     CASE WHEN (te.inputs_snapshot -> 'evidence') IS NOT NULL THEN te.trust_model_version END,
          'trust_cold_start',        CASE WHEN (te.inputs_snapshot -> 'evidence') IS NOT NULL THEN te.is_cold_start END,
          'behavior_window_start', gbm.window_start, 'behavior_window_end', gbm.window_end
        ) ORDER BY gm.user_id)
        FROM public.group_members gm
        LEFT JOIN public.trust_engine te ON te.user_id = gm.user_id
        LEFT JOIN public.group_behavior_metrics gbm ON gbm.user_id = gm.user_id AND gbm.window_type = 'lifetime'
        WHERE gm.group_id = p_group_id AND gm.status = 'active'), '[]'::jsonb)));
END $function$;
CREATE OR REPLACE FUNCTION public.decision_snapshot_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
  RAISE EXCEPTION 'decision_snapshot_immutable: % of %.% is not permitted', TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME USING ERRCODE = 'DS403';
END $function$;
CREATE OR REPLACE FUNCTION public.delete_user_account(p_user_id uuid, p_tombstone_phone text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
BEGIN
  UPDATE profiles
  SET
    full_name         = 'Deleted User',
    bvn_hash          = NULL,
    nin_hash          = NULL,
    address           = NULL,
    date_of_birth     = NULL,
    occupation        = NULL,
    profile_image_url = NULL,
    updated_at        = now()
  WHERE user_id = p_user_id;

  UPDATE users
  SET
    email        = NULL,
    phone_number = p_tombstone_phone,
    status       = 'deleted',
    deleted_at   = now()
  WHERE id = p_user_id;

  UPDATE accounts
  SET
    account_status = 'closed',
    updated_at     = now()
  WHERE owner_id = p_user_id;
END;
$function$;
CREATE OR REPLACE FUNCTION public.detect_audit_discrepancies(p_grace interval DEFAULT '00:15:00'::interval, p_unknown_grace interval DEFAULT '02:00:00'::interval)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE new_missing uuid[]; new_unknown uuid[]; in_flight integer; closed integer;
BEGIN
  -- attempts older than the grace period with no outcome record (customer attempts pair by request id, system attempts by their attempt_ref)
  WITH missing AS (
    SELECT a.id, a.action, a.request_id, a.correlation_id, a.user_id, a.created_at, tx.id AS tx_id, tx.status::text AS tx_status
      FROM public.audit_logs a
      LEFT JOIN public.transactions tx ON tx.idempotency_key = a.user_id::text || ':' || (a.metadata->'request'->>'idempotencyKey')
     WHERE a.action IN ('payment_attempted', 'system_payment_attempted') AND a.created_at < now() - p_grace AND a.created_at > now() - interval '30 days'
       AND NOT public.audit_attempt_has_outcome(a.action, a.request_id, a.metadata->>'attempt_ref')
  ), ins AS (
    INSERT INTO public.audit_discrepancies AS d (kind, source_audit_id, attempt_action, request_id, correlation_id, subject_user_id, transaction_id, transaction_status, attempted_at)
    SELECT 'attempt_without_outcome', m.id, m.action, m.request_id, m.correlation_id, m.user_id, m.tx_id, m.tx_status, m.created_at FROM missing m
    ON CONFLICT (source_audit_id, kind) DO UPDATE SET last_seen_at = now(), detection_count = d.detection_count + 1, transaction_id = COALESCE(EXCLUDED.transaction_id, d.transaction_id), transaction_status = EXCLUDED.transaction_status
      WHERE d.status <> 'resolved'
    RETURNING d.id, (xmax = 0) AS inserted
  ) SELECT COALESCE(array_agg(id) FILTER (WHERE inserted), ARRAY[]::uuid[]) INTO new_missing FROM ins;

  -- outcomes that said "unknown" or "pending" long ago whose transaction is STILL pending: an uncertain financial outcome nobody has settled
  WITH unk AS (
    SELECT o.id, o.action, o.request_id, o.correlation_id, o.user_id, o.created_at, tx.id AS tx_id, tx.status::text AS tx_status
      FROM public.audit_logs o JOIN public.transactions tx ON tx.id = o.transaction_id
     WHERE o.action IN ('payment_outcome', 'system_payment_outcome') AND o.outcome IN ('unknown', 'pending') AND o.created_at < now() - p_unknown_grace AND o.created_at > now() - interval '30 days' AND tx.status = 'pending'
  ), ins AS (
    INSERT INTO public.audit_discrepancies AS d (kind, source_audit_id, attempt_action, request_id, correlation_id, subject_user_id, transaction_id, transaction_status, attempted_at)
    SELECT 'unknown_outcome_unresolved', u.id, u.action, u.request_id, u.correlation_id, u.user_id, u.tx_id, u.tx_status, u.created_at FROM unk u
    ON CONFLICT (source_audit_id, kind) DO UPDATE SET last_seen_at = now(), detection_count = d.detection_count + 1, transaction_status = EXCLUDED.transaction_status WHERE d.status <> 'resolved'
    RETURNING d.id, (xmax = 0) AS inserted
  ) SELECT COALESCE(array_agg(id) FILTER (WHERE inserted), ARRAY[]::uuid[]) INTO new_unknown FROM ins;

  -- late outcome: the missing record appeared after all (or the unknown transaction was settled): close the finding, and say so in the audit trail
  WITH c AS (
    UPDATE public.audit_discrepancies d SET status = 'resolved', resolution = 'outcome_recorded_late', resolved_at = now(), resolution_note = 'closed automatically: the outcome was recorded after the finding'
     WHERE d.status <> 'resolved' AND (
       (d.kind = 'attempt_without_outcome' AND EXISTS (SELECT 1 FROM public.audit_logs a WHERE a.id = d.source_audit_id AND public.audit_attempt_has_outcome(a.action, a.request_id, a.metadata->>'attempt_ref')))
    OR (d.kind = 'unknown_outcome_unresolved' AND NOT EXISTS (SELECT 1 FROM public.transactions t WHERE t.id = d.transaction_id AND t.status = 'pending')))
    RETURNING d.id, d.transaction_id
  ), logged AS (
    INSERT INTO public.audit_logs (action, outcome, actor_type, source, entity_type, entity_id, transaction_id, reason, metadata)
    SELECT 'audit_discrepancy_auto_resolved', 'succeeded', 'system', 'system', 'audit_discrepancy', c.id, c.transaction_id, 'outcome_recorded_late', '{}'::jsonb FROM c RETURNING 1
  ) SELECT count(*) INTO closed FROM logged;

  SELECT count(*) INTO in_flight FROM public.audit_logs a
   WHERE a.action IN ('payment_attempted', 'system_payment_attempted') AND a.created_at >= now() - p_grace
     AND NOT public.audit_attempt_has_outcome(a.action, a.request_id, a.metadata->>'attempt_ref');

  RETURN jsonb_build_object('new_attempts_without_outcome', to_jsonb(new_missing), 'new_unknown_outcomes', to_jsonb(new_unknown), 'in_flight_not_recorded', in_flight, 'closed_late', closed);
END;
$function$;
CREATE OR REPLACE FUNCTION public.detect_fan_concentration(p_window_days integer DEFAULT 7, p_min_counterparties integer DEFAULT 8)
 RETURNS TABLE(user_id uuid, direction text, counterparty_count bigint, total_amount numeric)
 LANGUAGE sql
 STABLE
AS $function$
  WITH transfers AS (
    SELECT
      (metadata->>'sender_account_id')::uuid AS sender_account,
      (metadata->>'recipient_account_id')::uuid AS recipient_account,
      total_amount
    FROM transactions
    WHERE transaction_type = 'transfer' AND status = 'success'
      AND created_at > now() - (p_window_days || ' days')::interval
      AND metadata ? 'sender_account_id' AND metadata ? 'recipient_account_id'
  ),
  resolved AS (
    SELECT sa.owner_id AS sender_user, ra.owner_id AS recipient_user, t.total_amount
    FROM transfers t
    JOIN accounts sa ON sa.id = t.sender_account
    JOIN accounts ra ON ra.id = t.recipient_account
    WHERE sa.owner_type = 'user' AND ra.owner_type = 'user' AND sa.owner_id <> ra.owner_id
  ),
  fan_out AS (
    SELECT sender_user AS user_id, 'fan_out'::text AS direction, count(DISTINCT recipient_user) AS counterparty_count, COALESCE(sum(total_amount), 0) AS total_amount
    FROM resolved GROUP BY sender_user
  ),
  fan_in AS (
    SELECT recipient_user AS user_id, 'fan_in'::text AS direction, count(DISTINCT sender_user) AS counterparty_count, COALESCE(sum(total_amount), 0) AS total_amount
    FROM resolved GROUP BY recipient_user
  )
  SELECT * FROM fan_out WHERE counterparty_count >= p_min_counterparties
  UNION ALL
  SELECT * FROM fan_in WHERE counterparty_count >= p_min_counterparties;
$function$;
CREATE OR REPLACE FUNCTION public.detect_reciprocal_transfer_pairs(p_window_days integer DEFAULT 30, p_min_each_direction integer DEFAULT 3)
 RETURNS TABLE(user_a uuid, user_b uuid, a_to_b_count bigint, b_to_a_count bigint, a_to_b_total numeric, b_to_a_total numeric)
 LANGUAGE sql
 STABLE
AS $function$
  WITH transfers AS (
    SELECT
      (metadata->>'sender_account_id')::uuid AS sender_account,
      (metadata->>'recipient_account_id')::uuid AS recipient_account,
      total_amount
    FROM transactions
    WHERE transaction_type = 'transfer' AND status = 'success'
      AND created_at > now() - (p_window_days || ' days')::interval
      AND metadata ? 'sender_account_id' AND metadata ? 'recipient_account_id'
  ),
  resolved AS (
    SELECT sa.owner_id AS sender_user, ra.owner_id AS recipient_user, t.total_amount
    FROM transfers t
    JOIN accounts sa ON sa.id = t.sender_account
    JOIN accounts ra ON ra.id = t.recipient_account
    WHERE sa.owner_type = 'user' AND ra.owner_type = 'user' AND sa.owner_id <> ra.owner_id
  ),
  pairs AS (
    SELECT LEAST(sender_user, recipient_user) AS user_a, GREATEST(sender_user, recipient_user) AS user_b,
      sender_user, total_amount
    FROM resolved
  )
  SELECT
    user_a, user_b,
    count(*) FILTER (WHERE sender_user = user_a) AS a_to_b_count,
    count(*) FILTER (WHERE sender_user = user_b) AS b_to_a_count,
    COALESCE(sum(total_amount) FILTER (WHERE sender_user = user_a), 0) AS a_to_b_total,
    COALESCE(sum(total_amount) FILTER (WHERE sender_user = user_b), 0) AS b_to_a_total
  FROM pairs
  GROUP BY user_a, user_b
  HAVING count(*) FILTER (WHERE sender_user = user_a) >= p_min_each_direction
     AND count(*) FILTER (WHERE sender_user = user_b) >= p_min_each_direction;
$function$;
CREATE OR REPLACE FUNCTION public.ef_disbursement_is_backed(p_transaction_id uuid, p_group_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM transactions t
     WHERE t.id = p_transaction_id
       AND t.status = 'success'
       AND t.transaction_type = 'emergency_fund_disbursement'
       AND t.total_amount > 0
       AND (SELECT COALESCE(SUM(e.amount), 0)
              FROM ledger_entries e JOIN accounts a ON a.id = e.account_id
             WHERE e.transaction_id = t.id AND e.entry_type = 'debit'
               AND a.account_type = 'group_emergency_fund' AND a.owner_id = p_group_id) = t.total_amount
       AND (SELECT COALESCE(SUM(e.amount), 0)
              FROM ledger_entries e JOIN accounts a ON a.id = e.account_id
             WHERE e.transaction_id = t.id AND e.entry_type = 'credit'
               AND a.account_type = 'group_pool' AND a.owner_id = p_group_id) = t.total_amount
  );
$function$;
CREATE OR REPLACE FUNCTION public.enforce_ef_debt_integrity()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'group_emergency_fund_debts is append-only: it cannot be truncated'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'group_emergency_fund_debts is append-only: debt % cannot be deleted', OLD.id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NOT ef_disbursement_is_backed(NEW.disbursement_transaction_id, NEW.group_id) THEN
      RAISE EXCEPTION 'An Emergency Fund debt needs a successful, ledger-backed disbursement; transaction % is not one', NEW.disbursement_transaction_id
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE: a debt's identity never changes.
  IF NEW.group_id IS DISTINCT FROM OLD.group_id
     OR NEW.cycle_number IS DISTINCT FROM OLD.cycle_number
     OR NEW.member_id IS DISTINCT FROM OLD.member_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.group_cycle_contribution_id IS DISTINCT FROM OLD.group_cycle_contribution_id THEN
    RAISE EXCEPTION 'Emergency Fund debt % cannot change its group, cycle, member, user or contribution', OLD.id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  -- Re-pointing the debt at another disbursement (the application refreshes it) is allowed only to a proven one.
  IF NEW.disbursement_transaction_id IS DISTINCT FROM OLD.disbursement_transaction_id
     AND NOT ef_disbursement_is_backed(NEW.disbursement_transaction_id, NEW.group_id) THEN
    RAISE EXCEPTION 'Emergency Fund debt % cannot point at transaction %: not a successful, ledger-backed disbursement', OLD.id, NEW.disbursement_transaction_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  -- A debt that is not proven cannot be repaid further (this refuses the repayment functions' update and rolls their ledger
  -- postings back with it). Reducing nothing, deleting nothing: existing rows are untouched.
  IF NEW.repaid_amount > OLD.repaid_amount
     AND NOT ef_disbursement_is_backed(NEW.disbursement_transaction_id, NEW.group_id) THEN
    RAISE EXCEPTION 'Emergency Fund debt % is not payable: its disbursement % is not proven by the ledger', OLD.id, NEW.disbursement_transaction_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.enforce_leadership_cap()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_cap integer := TG_ARGV[0]::integer;
  v_other integer;
  v_group_status text;
BEGIN
  -- Already an active leader in this very row: nothing is changing about leadership.
  IF TG_OP = 'UPDATE' AND OLD.role::text = 'leader' AND OLD.status::text = 'active' THEN
    RETURN NEW;
  END IF;

  -- SHARE-lock the group row (same order as the RPCs) so this cannot race a revival of the group, and read its status.
  SELECT g.status::text INTO v_group_status FROM public.groups g WHERE g.id = NEW.group_id FOR SHARE;

  -- A dissolved group consumes no slot, so there is nothing to limit.
  IF v_group_status = 'dissolved' THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.user_id::text, 1));  -- seed 1: leadership (admission uses seed 0)

  SELECT count(*) INTO v_other
    FROM public.group_members gm
    JOIN public.groups g ON g.id = gm.group_id
   WHERE gm.user_id = NEW.user_id
     AND gm.role::text = 'leader'
     AND gm.status::text = 'active'
     AND gm.id <> NEW.id
     AND g.status::text <> 'dissolved';

  IF v_other >= v_cap THEN
    RAISE EXCEPTION 'leadership_limit: user % already leads % live group(s), the limit is %', NEW.user_id, v_other, v_cap
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.enforce_leadership_cap_on_group_revival()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_cap integer := TG_ARGV[0]::integer;
  v_leader record;
  v_other integer;
BEGIN
  -- The group is leaving 'dissolved' (the WHEN clause guarantees it), so its leader(s) go back on the live-led count.
  -- Locked in a fixed order (by user id) so two revivals touching the same people cannot deadlock each other.
  FOR v_leader IN
    SELECT DISTINCT gm.user_id
      FROM public.group_members gm
     WHERE gm.group_id = NEW.id AND gm.role::text = 'leader' AND gm.status::text = 'active'
     ORDER BY gm.user_id
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(v_leader.user_id::text, 1));  -- the same per-person lock as above

    SELECT count(*) INTO v_other
      FROM public.group_members gm
      JOIN public.groups g ON g.id = gm.group_id
     WHERE gm.user_id = v_leader.user_id
       AND gm.role::text = 'leader'
       AND gm.status::text = 'active'
       AND g.id <> NEW.id
       AND g.status::text <> 'dissolved';

    IF v_other >= v_cap THEN
      RAISE EXCEPTION 'leadership_limit: user % already leads % live group(s), the limit is %; group % cannot be reactivated',
        v_leader.user_id, v_other, v_cap, NEW.id
        USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.enforce_ledger_entry_integrity()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_balance bigint;
BEGIN
  IF NEW.amount IS NULL OR NEW.amount <= 0 THEN
    RAISE EXCEPTION 'Ledger entry amount must be positive (got %)', NEW.amount;
  END IF;
  IF NEW.entry_type = 'credit' AND NEW.balance_after <> NEW.balance_before + NEW.amount THEN
    RAISE EXCEPTION 'Ledger credit does not add up: % + % <> %', NEW.balance_before, NEW.amount, NEW.balance_after;
  END IF;
  IF NEW.entry_type = 'debit' AND NEW.balance_after <> NEW.balance_before - NEW.amount THEN
    RAISE EXCEPTION 'Ledger debit does not add up: % - % <> %', NEW.balance_before, NEW.amount, NEW.balance_after;
  END IF;
  -- The money functions hold FOR UPDATE on the account and insert the entry BEFORE they update the balance, so the
  -- balance an entry starts from must equal the account's current balance.
  SELECT balance INTO v_balance FROM accounts WHERE id = NEW.account_id;
  IF v_balance IS DISTINCT FROM NEW.balance_before THEN
    RAISE EXCEPTION 'Ledger entry starts from % but the account balance is %', NEW.balance_before, v_balance;
  END IF;
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.enforce_ledger_fund_segregation()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_type text; v_acct text; v_ok text[];
BEGIN
  SELECT transaction_type::text INTO v_type FROM transactions WHERE id = NEW.transaction_id;
  v_ok := CASE
    WHEN v_type = 'fee'                         AND NEW.entry_type = 'debit'  THEN ARRAY['user_main']
    WHEN v_type = 'fee'                         AND NEW.entry_type = 'credit' THEN ARRAY['chiuba_operating']
    WHEN v_type IN ('fee_reversal', 'reward')   AND NEW.entry_type = 'debit'  THEN ARRAY['chiuba_operating']
    WHEN v_type IN ('fee_reversal', 'reward')   AND NEW.entry_type = 'credit' THEN ARRAY['user_main']
    WHEN v_type = 'refund'                      AND NEW.entry_type = 'debit'  THEN ARRAY['chiuba_operating', 'suspense', 'group_pool']   -- group_pool: an admin-dissolved group refunds its members from the pool
    WHEN v_type = 'refund'                      AND NEW.entry_type = 'credit' THEN ARRAY['user_main']
    WHEN v_type = 'contribution'                AND NEW.entry_type = 'debit'  THEN ARRAY['user_main']
    WHEN v_type = 'contribution'                AND NEW.entry_type = 'credit' THEN ARRAY['group_pool', 'group_emergency_fund']
    WHEN v_type = 'payout'                      AND NEW.entry_type = 'debit'  THEN ARRAY['group_pool']
    WHEN v_type = 'payout'                      AND NEW.entry_type = 'credit' THEN ARRAY['user_main', 'group_emergency_fund']
    WHEN v_type = 'emergency_fund_disbursement' AND NEW.entry_type = 'debit'  THEN ARRAY['group_emergency_fund']
    WHEN v_type = 'emergency_fund_disbursement' AND NEW.entry_type = 'credit' THEN ARRAY['group_pool']
    WHEN v_type = 'emergency_fund_repayment'    AND NEW.entry_type = 'debit'  THEN ARRAY['user_main']
    WHEN v_type = 'emergency_fund_repayment'    AND NEW.entry_type = 'credit' THEN ARRAY['group_emergency_fund']
    ELSE NULL END;
  IF v_ok IS NULL THEN RETURN NEW; END IF;
  SELECT account_type::text INTO v_acct FROM accounts WHERE id = NEW.account_id;
  IF NOT (v_acct = ANY (v_ok)) THEN
    RAISE EXCEPTION 'Fund segregation: a % transaction cannot % a % account (allowed: %)', v_type, NEW.entry_type, v_acct, array_to_string(v_ok, ', ');
  END IF;
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.enforce_membership_limit()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_cap integer := TG_ARGV[0]::integer;
  v_other integer;
  v_group_status text;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status::text = 'active' THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.user_id::text, 0));

  SELECT g.status::text INTO v_group_status FROM public.groups g WHERE g.id = NEW.group_id FOR SHARE;
  IF v_group_status IN ('dissolved', 'completed') THEN
    RETURN NEW;  -- a finished or dissolved group consumes no slot
  END IF;

  SELECT count(*) INTO v_other
    FROM public.group_members gm
    JOIN public.groups g ON g.id = gm.group_id
   WHERE gm.user_id = NEW.user_id
     AND gm.status::text = 'active'
     AND gm.id <> NEW.id
     AND g.status::text NOT IN ('dissolved', 'completed');

  IF v_other >= v_cap THEN
    RAISE EXCEPTION 'membership_limit: user % is already in % live group(s), the limit is %', NEW.user_id, v_other, v_cap
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.enforce_membership_limit_on_group_revival()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_cap integer := TG_ARGV[0]::integer;
  v_member record;
  v_other integer;
BEGIN
  FOR v_member IN
    SELECT DISTINCT gm.user_id
      FROM public.group_members gm
     WHERE gm.group_id = NEW.id AND gm.status::text = 'active'
     ORDER BY gm.user_id
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(v_member.user_id::text, 0));

    SELECT count(*) INTO v_other
      FROM public.group_members gm
      JOIN public.groups g ON g.id = gm.group_id
     WHERE gm.user_id = v_member.user_id
       AND gm.status::text = 'active'
       AND g.id <> NEW.id
       AND g.status::text NOT IN ('dissolved', 'completed');

    IF v_other >= v_cap THEN
      RAISE EXCEPTION 'membership_limit: user % is already in % live group(s), the limit is %; group % cannot be reactivated',
        v_member.user_id, v_other, v_cap, NEW.id
        USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.enforce_new_device_outflow_cap()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  c_cap       CONSTANT numeric := 20000;
  v_activated timestamptz;
  v_used      numeric;
BEGIN
  IF NEW.idempotency_key IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.transactions WHERE idempotency_key = NEW.idempotency_key) THEN
    RETURN NEW;
  END IF;

  SELECT activated_at INTO v_activated
    FROM public.devices
   WHERE user_id = NEW.initiated_by
     AND is_bound
     AND activation_kind = 'replacement'
     AND activated_at > now() - interval '24 hours';

  IF v_activated IS NULL THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('new_device_outflow_cap:' || NEW.initiated_by::text, 0));

  IF NEW.idempotency_key IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.transactions WHERE idempotency_key = NEW.idempotency_key) THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(SUM(total_amount), 0) INTO v_used
    FROM public.transactions
   WHERE initiated_by = NEW.initiated_by
     AND transaction_type IN ('withdrawal', 'airtime', 'data', 'bill', 'transfer')
     AND status::text IN ('pending', 'success')
     AND created_at >= v_activated;

  IF v_used + NEW.total_amount > c_cap THEN
    RAISE EXCEPTION 'NEW_DEVICE_CAP_EXCEEDED'
      USING ERRCODE = 'P0001',
            DETAIL  = format('used=%s requested=%s cap=%s', v_used, NEW.total_amount, c_cap);
  END IF;

  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.enforce_security_alerts_not_fully_disabled()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  other_channel notification_channel_type;
  other_enabled boolean;
BEGIN
  IF NEW.category != 'security_alerts' OR NEW.enabled != false THEN
    RETURN NEW;
  END IF;

  IF NEW.channel NOT IN ('push', 'sms') THEN
    RETURN NEW;
  END IF;

  other_channel := CASE WHEN NEW.channel = 'push' THEN 'sms' ELSE 'push' END;

  SELECT enabled INTO other_enabled
  FROM notification_preferences
  WHERE user_id = NEW.user_id AND category = 'security_alerts' AND channel = other_channel;

  -- No row for the other channel means it's still on the enabled-by-default
  -- path (Section 3's sparse-override model) — safe to allow.
  IF other_enabled IS NOT NULL AND other_enabled = false THEN
    RAISE EXCEPTION 'Security Alerts cannot be fully disabled — at least one of push or sms must stay enabled (Section 8, Preference Gate)'
      USING ERRCODE = '23514'; -- check_violation
  END IF;

  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.erasure_blockers(p_user_id uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE b text[] := ARRAY[]::text[];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user_id) THEN RETURN ARRAY['subject_not_found']; END IF;
  IF EXISTS (SELECT 1 FROM public.legal_holds h WHERE h.status = 'active' AND (h.scope_type = 'all_evidence' OR (h.scope_type = 'user' AND h.scope_id = p_user_id)
        OR (h.scope_type = 'transaction' AND h.scope_id IN (SELECT id FROM public.transactions WHERE initiated_by = p_user_id)))) THEN b := array_append(b, 'legal_hold'::text); END IF;
  IF EXISTS (SELECT 1 FROM public.accounts WHERE owner_id = p_user_id AND owner_type = 'user' AND balance <> 0) THEN b := array_append(b, 'non_zero_balance'::text); END IF;
  IF EXISTS (SELECT 1 FROM public.transactions WHERE initiated_by = p_user_id AND status = 'pending') THEN b := array_append(b, 'transaction_in_flight'::text); END IF;
  IF EXISTS (SELECT 1 FROM public.aml_cases WHERE user_id = p_user_id AND case_status NOT IN ('closed', 'dismissed', 'resolved')) THEN b := array_append(b, 'open_compliance_case'::text); END IF;
  IF EXISTS (SELECT 1 FROM public.str_reports WHERE user_id = p_user_id) THEN b := array_append(b, 'regulatory_report_on_file'::text); END IF;
  IF EXISTS (SELECT 1 FROM public.audit_discrepancies WHERE subject_user_id = p_user_id AND status <> 'resolved') THEN b := array_append(b, 'open_audit_discrepancy'::text); END IF;
  IF EXISTS (SELECT 1 FROM public.account_recovery_cases WHERE user_id = p_user_id AND status IN ('pending', 'approved')) THEN b := array_append(b, 'open_recovery_case'::text); END IF;
  RETURN b;
END;
$function$;
CREATE OR REPLACE FUNCTION public.events_protect()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'events_protected: DELETE of public.events is not permitted' USING ERRCODE = 'AU002';
  END IF;
  IF (to_jsonb(NEW) - 'status' - 'processed_at') IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'processed_at') THEN
    RAISE EXCEPTION 'events_protected: only status and processed_at of public.events may change' USING ERRCODE = 'AU002';
  END IF;
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.evidence_block_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
  RAISE EXCEPTION 'evidence_immutable: % of %.% is not permitted', TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'EV002';
END;
$function$;
CREATE OR REPLACE FUNCTION public.evidence_check_cycles(p_run uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE v_n integer;
BEGIN
  WITH last_state AS (
    SELECT DISTINCT ON (e.entity_id) e.entity_id, e.seq, e.event_type, e.after, e.occurred_at
      FROM public.group_schedule_events e WHERE e.entity = 'cycle' ORDER BY e.entity_id, e.seq DESC),
  src AS (SELECT c.id, public.gse_cycle_tracked(c) AS tracked FROM public.group_cycles c),
  diffs AS (
    SELECT s.id::text AS pk, 'state'::text AS why, l.after AS expected, s.tracked AS observed, l.seq AS last_seq, l.occurred_at AS last_at
      FROM src s LEFT JOIN last_state l ON l.entity_id = s.id
     WHERE l.entity_id IS NULL OR l.event_type = 'cycle_deleted' OR l.after IS DISTINCT FROM s.tracked
    UNION ALL
    SELECT l.entity_id::text, 'event_without_source', l.after, NULL::jsonb, l.seq, l.occurred_at
      FROM last_state l WHERE l.event_type <> 'cycle_deleted' AND NOT EXISTS (SELECT 1 FROM public.group_cycles c WHERE c.id = l.entity_id)),
  ins AS (
    INSERT INTO public.evidence_divergence_findings (run_id, source_table, source_pk, kind, expected, observed, last_event_seq, failure_id)
    SELECT p_run, 'group_cycles', d.pk,
           CASE WHEN d.why = 'event_without_source' THEN 'event_without_source' WHEN f.id IS NOT NULL THEN 'known_capture_failure' ELSE 'unexplained_divergence' END,
           d.expected, d.observed, d.last_seq, f.id
      FROM diffs d
      LEFT JOIN LATERAL (SELECT cf.id FROM public.evidence_capture_failures cf
                          WHERE cf.source_table = 'group_cycles' AND cf.source_pk = d.pk
                            AND (d.last_at IS NULL OR cf.failed_at >= d.last_at) ORDER BY cf.id DESC LIMIT 1) f ON true
    RETURNING 1)
  SELECT count(*) INTO v_n FROM ins;
  RETURN v_n;
END;
$function$;
CREATE OR REPLACE FUNCTION public.evidence_check_debts(p_run uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE v_n integer; v_m integer; v_installed timestamptz;
BEGIN
  WITH last_state AS (
    SELECT DISTINCT ON (e.ef_debt_id) e.ef_debt_id, e.seq, e.after, e.occurred_at
      FROM public.group_obligation_events e
     WHERE e.ef_debt_id IS NOT NULL AND e.event_type IN ('baseline','ef_debt_opened','ef_debt_link_changed','ef_debt_status_changed')
     ORDER BY e.ef_debt_id, e.seq DESC),
  src AS (SELECT d.id, public.goe_ef_tracked(d) AS tracked FROM public.group_emergency_fund_debts d),
  diffs AS (
    SELECT s.id::text AS pk, l.after AS expected, s.tracked AS observed, l.seq AS last_seq, l.occurred_at AS last_at
      FROM src s LEFT JOIN last_state l ON l.ef_debt_id = s.id
     WHERE l.ef_debt_id IS NULL OR l.after IS DISTINCT FROM s.tracked),
  ins AS (
    INSERT INTO public.evidence_divergence_findings (run_id, source_table, source_pk, kind, expected, observed, last_event_seq, failure_id)
    SELECT p_run, 'group_emergency_fund_debts', d.pk, CASE WHEN f.id IS NOT NULL THEN 'known_capture_failure' ELSE 'unexplained_divergence' END,
           d.expected, d.observed, d.last_seq, f.id
      FROM diffs d
      LEFT JOIN LATERAL (SELECT cf.id FROM public.evidence_capture_failures cf
                          WHERE cf.source_table = 'group_emergency_fund_debts' AND cf.source_pk = d.pk
                            AND (d.last_at IS NULL OR cf.failed_at >= d.last_at) ORDER BY cf.id DESC LIMIT 1) f ON true
    RETURNING 1)
  SELECT count(*) INTO v_n FROM ins;

  -- repayments recorded after installation must each have an event naming their transaction
  SELECT min(e.occurred_at) INTO v_installed FROM public.group_obligation_events e WHERE e.provenance = 'baseline' AND e.ef_debt_id IS NOT NULL;
  IF v_installed IS NOT NULL THEN
    WITH missing AS (
      SELECT r.id::text AS pk FROM public.group_emergency_fund_debt_repayments r
       WHERE r.created_at > v_installed
         AND NOT EXISTS (SELECT 1 FROM public.group_obligation_events e
                          WHERE e.event_type = 'ef_repayment_recorded' AND e.ef_debt_id = r.debt_id AND e.ef_repayment_transaction_id = r.transaction_id)),
    ins2 AS (
      INSERT INTO public.evidence_divergence_findings (run_id, source_table, source_pk, kind, expected, observed)
      SELECT p_run, 'group_emergency_fund_debt_repayments', m.pk,
             CASE WHEN EXISTS (SELECT 1 FROM public.evidence_capture_failures cf WHERE cf.source_table = 'group_emergency_fund_debt_repayments' AND cf.source_pk = m.pk)
                  THEN 'known_capture_failure' ELSE 'unexplained_divergence' END,
             NULL, jsonb_build_object('repayment_without_event', true)
        FROM missing m RETURNING 1)
    SELECT count(*) INTO v_m FROM ins2;
    v_n := v_n + v_m;
  END IF;
  RETURN v_n;
END;
$function$;
CREATE OR REPLACE FUNCTION public.evidence_check_members(p_run uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE v_n integer;
BEGIN
  WITH last_state AS (
    SELECT DISTINCT ON (e.entity_id) e.entity_id, e.seq, e.after, e.occurred_at
      FROM public.group_schedule_events e WHERE e.entity = 'member' ORDER BY e.entity_id, e.seq DESC),
  diffs AS (
    SELECT m.id::text AS pk,
           COALESCE(l.after, jsonb_build_object('payout_position', NULL, 'payout_collected', false, 'payout_collected_at', NULL, 'payout_amount', 0)) AS expected,
           public.gse_member_tracked(m) AS observed, l.seq AS last_seq, l.occurred_at AS last_at
      FROM public.group_members m LEFT JOIN last_state l ON l.entity_id = m.id
     WHERE CASE
             -- a member with NO event is expected to be in the state a new row is created in: nothing assigned, nothing collected. payout_amount
             -- defaults to 0, and a row can equally carry NULL, so both mean "no payout recorded".
             WHEN l.after IS NULL THEN NOT (m.payout_position IS NULL AND m.payout_collected IS NOT TRUE AND m.payout_collected_at IS NULL AND COALESCE(m.payout_amount, 0) = 0)
             ELSE l.after IS DISTINCT FROM public.gse_member_tracked(m)
           END),
  ins AS (
    INSERT INTO public.evidence_divergence_findings (run_id, source_table, source_pk, kind, expected, observed, last_event_seq, failure_id)
    SELECT p_run, 'group_members', d.pk, CASE WHEN f.id IS NOT NULL THEN 'known_capture_failure' ELSE 'unexplained_divergence' END,
           d.expected, d.observed, d.last_seq, f.id
      FROM diffs d
      LEFT JOIN LATERAL (SELECT cf.id FROM public.evidence_capture_failures cf
                          WHERE cf.source_table = 'group_members' AND cf.source_pk = d.pk
                            AND (d.last_at IS NULL OR cf.failed_at >= d.last_at) ORDER BY cf.id DESC LIMIT 1) f ON true
    RETURNING 1)
  SELECT count(*) INTO v_n FROM ins;
  RETURN v_n;
END;
$function$;
CREATE OR REPLACE FUNCTION public.evidence_check_obligations(p_run uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE v_n integer;
BEGIN
  WITH last_state AS (
    SELECT DISTINCT ON (e.obligation_id) e.obligation_id, e.seq, e.event_type, e.after, e.occurred_at
      FROM public.group_obligation_events e
     WHERE e.ef_debt_id IS NULL
     ORDER BY e.obligation_id, e.seq DESC),
  src AS (SELECT c.id, public.goe_tracked(c) AS tracked FROM public.group_cycle_contributions c),
  diffs AS (
    SELECT s.id::text AS pk, 'obligation_without_event_or_state_differs'::text AS why, l.after AS expected, s.tracked AS observed, l.seq AS last_seq, l.occurred_at AS last_at
      FROM src s LEFT JOIN last_state l ON l.obligation_id = s.id
     WHERE l.obligation_id IS NULL OR l.event_type = 'deleted' OR l.after IS DISTINCT FROM s.tracked
    UNION ALL
    SELECT l.obligation_id::text, 'event_without_source', l.after, NULL::jsonb, l.seq, l.occurred_at
      FROM last_state l
     WHERE l.event_type <> 'deleted' AND NOT EXISTS (SELECT 1 FROM public.group_cycle_contributions c WHERE c.id = l.obligation_id)),
  ins AS (
    INSERT INTO public.evidence_divergence_findings (run_id, source_table, source_pk, kind, expected, observed, last_event_seq, failure_id)
    SELECT p_run, 'group_cycle_contributions', d.pk,
           CASE WHEN d.why = 'event_without_source' THEN 'event_without_source'
                WHEN f.id IS NOT NULL THEN 'known_capture_failure' ELSE 'unexplained_divergence' END,
           d.expected, d.observed, d.last_seq, f.id
      FROM diffs d
      LEFT JOIN LATERAL (SELECT cf.id FROM public.evidence_capture_failures cf
                          WHERE cf.source_table = 'group_cycle_contributions' AND cf.source_pk = d.pk
                            AND (d.last_at IS NULL OR cf.failed_at >= d.last_at) ORDER BY cf.id DESC LIMIT 1) f ON true
    RETURNING 1)
  SELECT count(*) INTO v_n FROM ins;
  RETURN v_n;
END;
$function$;
CREATE OR REPLACE FUNCTION public.evidence_is_abort_condition(p_sqlstate text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  -- Conditions that must reach the caller instead of being recorded as an evidence-capture failure: query cancellation and statement timeout (57014),
  -- lock timeout (55P03), the whole transaction-rollback class (40: deadlock 40P01, serialization failure 40001), insufficient resources (53: out of memory,
  -- disk full), operator intervention / shutdown (57), idle-in-transaction and transaction timeouts (25P03, 25P04).
  SELECT p_sqlstate IN ('55P03', '25P03', '25P04') OR p_sqlstate LIKE '40%' OR p_sqlstate LIKE '53%' OR p_sqlstate LIKE '57%'
$function$;
CREATE OR REPLACE FUNCTION public.evidence_note_obligation_divergence(p_obligation uuid, p_note text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  c public.group_cycle_contributions; l record; v_seq bigint; v_new jsonb; v_changes jsonb := '{}'::jsonb; v_k text;
BEGIN
  SELECT * INTO c FROM public.group_cycle_contributions WHERE id = p_obligation FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'evidence: obligation % not found', p_obligation; END IF;
  SELECT e.seq, e.after INTO l FROM public.group_obligation_events e
   WHERE e.obligation_id = c.id AND e.ef_debt_id IS NULL ORDER BY e.seq DESC LIMIT 1;
  v_new := public.goe_tracked(c);
  FOR v_k IN SELECT jsonb_object_keys(v_new) LOOP
    IF (l.after -> v_k) IS DISTINCT FROM (v_new -> v_k) THEN
      v_changes := v_changes || jsonb_build_object(v_k, jsonb_build_object('old', l.after -> v_k, 'new', v_new -> v_k));
    END IF;
  END LOOP;
  INSERT INTO public.group_obligation_events
    (obligation_id, group_id, cycle_number, member_id, user_id, event_type, provenance, from_status, to_status, changes, after,
     transaction_id, row_paid_at, recorded_at, detail)
  VALUES (c.id, c.group_id, c.cycle_number, c.member_id, c.user_id, 'divergence_noted', 'reconciled', l.after ->> 'status', c.status,
          v_changes, v_new, c.transaction_id, c.paid_at, c.updated_at,
          jsonb_build_object('note', p_note, 'transition_time', 'unknown', 'previous_event_seq', l.seq, 'observed_at', public.evidence_ts(now())))
  RETURNING seq INTO v_seq;
  RETURN v_seq;
END;
$function$;
CREATE OR REPLACE FUNCTION public.evidence_record_failure(p_table text, p_pk text, p_op text, p_sqlstate text, p_message text, p_attempted jsonb, p_fail_closed boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
  IF p_fail_closed THEN
    RAISE EXCEPTION 'evidence_capture_failed: % (% on %, pk %)', p_message, p_op, p_table, p_pk USING ERRCODE = 'EV001';
  END IF;
  BEGIN
    INSERT INTO public.evidence_capture_failures (source_table, source_pk, operation, sqlstate, error_message, attempted_event)
    VALUES (p_table, p_pk, p_op, p_sqlstate, p_message, p_attempted);
  EXCEPTION
    WHEN OTHERS THEN
      IF public.evidence_is_abort_condition(SQLSTATE) THEN RAISE; END IF;
      RAISE WARNING 'evidence_capture_unrecorded: % on % pk % (capture error: %; failure-ledger error: %)', p_op, p_table, p_pk, p_message, SQLERRM;
  END;
END;
$function$;
CREATE OR REPLACE FUNCTION public.evidence_ts(p timestamp with time zone)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$ SELECT to_char(p AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') $function$;
CREATE OR REPLACE FUNCTION public.execute_erasure(p_user_id uuid, p_requested_by uuid, p_approved_by uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE blockers text[]; plan jsonb; res jsonb; op uuid;
BEGIN
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN RETURN jsonb_build_object('outcome', 'reason_required'); END IF;
  IF p_requested_by IS NULL OR p_approved_by IS NULL OR p_requested_by = p_approved_by THEN RETURN jsonb_build_object('outcome', 'two_different_people_required'); END IF;
  PERFORM 1 FROM public.users WHERE id = p_user_id FOR UPDATE;
  blockers := public.erasure_blockers(p_user_id); plan := public.plan_erasure(p_user_id);
  IF cardinality(blockers) > 0 THEN
    INSERT INTO public.erasure_operations (subject_user_id, status, blocked_reasons, requested_by, reason, plan) VALUES (p_user_id, 'blocked', blockers, p_requested_by, p_reason, plan) RETURNING id INTO op;
    INSERT INTO public.audit_logs (action, outcome, actor_type, actor_id, user_id, entity_type, entity_id, source, reason, metadata) VALUES ('erasure_blocked', 'rejected', 'staff', p_requested_by, p_user_id, 'erasure_operation', op, 'api', array_to_string(blockers, ','), '{}'::jsonb);
    RETURN jsonb_build_object('outcome', 'blocked', 'blockers', to_jsonb(blockers), 'operation_id', op);
  END IF;
  res := public.anonymise_personal_data(p_user_id);
  INSERT INTO public.erasure_operations (subject_user_id, status, requested_by, approved_by, reason, plan, result, completed_at) VALUES (p_user_id, 'completed', p_requested_by, p_approved_by, p_reason, plan, res, now()) RETURNING id INTO op;
  INSERT INTO public.audit_logs (action, outcome, actor_type, actor_id, user_id, entity_type, entity_id, source, reason, after_state) VALUES ('erasure_completed', 'succeeded', 'staff', p_approved_by, p_user_id, 'erasure_operation', op, 'api', p_reason, jsonb_build_object('rows_anonymised', res, 'requested_by', p_requested_by));
  RETURN jsonb_build_object('outcome', 'completed', 'operation_id', op, 'rows_anonymised', res);
END;
$function$;
CREATE OR REPLACE FUNCTION public.failure_attribution_correction_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE target public.failure_attributions%ROWTYPE; prev public.failure_attribution_corrections%ROWTYPE;
BEGIN
  SELECT * INTO target FROM public.failure_attributions WHERE id = NEW.attribution_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'failure_attribution_corrections: the finding being corrected does not exist'; END IF;
  IF target.cause <> 'member' OR target.action NOT IN ('record','confirm') THEN RAISE EXCEPTION 'failure_attribution_corrections: only a member-responsibility record or confirmation can be corrected'; END IF;
  -- only a finding that actually took effect (confirmed) is overturned this way; an unconfirmed member record never counted, so there is nothing to withdraw
  IF NOT EXISTS (SELECT 1 FROM public.failure_attributions c WHERE c.action = 'confirm' AND (c.id = NEW.attribution_id OR c.confirms_id = NEW.attribution_id)) THEN
    RAISE EXCEPTION 'failure_attribution_corrections: the member finding was never confirmed, so it has no effect to withdraw';
  END IF;
  IF NEW.supersedes_id IS NOT NULL THEN
    SELECT * INTO prev FROM public.failure_attribution_corrections WHERE id = NEW.supersedes_id;
    IF NOT FOUND OR prev.attribution_id <> NEW.attribution_id THEN RAISE EXCEPTION 'failure_attribution_corrections: supersedes_id must be an earlier correction of the same finding'; END IF;
  ELSIF EXISTS (SELECT 1 FROM public.failure_attribution_corrections p WHERE p.attribution_id = NEW.attribution_id AND p.kind = 'corrected') AND NEW.kind = 'corrected' THEN
    RAISE EXCEPTION 'failure_attribution_corrections: this finding already has a correction; supersede it explicitly';
  END IF;
  RETURN NEW;
END $function$;
CREATE OR REPLACE FUNCTION public.failure_attribution_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE target public.failure_attributions%ROWTYPE; latest bigint;
BEGIN
  IF NEW.action = 'confirm' THEN
    SELECT * INTO target FROM public.failure_attributions WHERE id = NEW.confirms_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'failure_attributions: the record being confirmed does not exist'; END IF;
    IF target.action <> 'record' OR target.cause <> 'member' OR NEW.cause <> 'member' THEN RAISE EXCEPTION 'failure_attributions: only a member-responsibility record can be confirmed, as member'; END IF;
    IF target.transaction_id <> NEW.transaction_id OR target.subject_type <> NEW.subject_type THEN RAISE EXCEPTION 'failure_attributions: a confirmation must concern the same subject'; END IF;
    IF NEW.recorded_by IS NULL OR NEW.recorded_by = target.recorded_by THEN RAISE EXCEPTION 'failure_attributions: a member finding cannot be confirmed by the person who recorded it'; END IF;
  ELSIF NEW.action = 'resolve' THEN
    IF NEW.cause = 'member' AND EXISTS (SELECT 1 FROM public.failure_attributions f WHERE f.transaction_id = NEW.transaction_id AND f.subject_type = NEW.subject_type AND f.cause = 'member' AND f.action IN ('record','confirm') AND f.recorded_by = NEW.recorded_by) THEN
      RAISE EXCEPTION 'failure_attributions: a reviewer who took part in the member finding cannot resolve it to member';
    END IF;
    IF NEW.conflict_basis_id IS NULL THEN RAISE EXCEPTION 'failure_attributions: a resolution must state the latest state it saw (conflict_basis_id)'; END IF;
    SELECT max(id) INTO latest FROM public.failure_attributions WHERE transaction_id = NEW.transaction_id AND subject_type = NEW.subject_type;
    IF latest IS DISTINCT FROM NEW.conflict_basis_id THEN
      RAISE EXCEPTION 'failure_attributions: the attribution changed since you looked (latest row %, you saw %); reload and decide again', latest, NEW.conflict_basis_id USING ERRCODE = 'serialization_failure';
    END IF;
  END IF;
  RETURN NEW;
END $function$;
CREATE OR REPLACE FUNCTION public.financial_integrity_findings(p_accepted_accounts text[] DEFAULT '{}'::text[], p_accepted_keys text[] DEFAULT '{}'::text[])
 RETURNS TABLE(finding_key text, domain text, severity text, category text, subject text, expected text, observed text, amount numeric, first_observed timestamp with time zone, detected_at timestamp with time zone, evidence text, recommended_action text, blocks_launch boolean, human_approval_required boolean, disposition text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT f ->> 'finding_key', f ->> 'domain', f ->> 'severity', f ->> 'category', f ->> 'subject', f ->> 'expected', f ->> 'observed', (f ->> 'amount')::numeric, (f ->> 'first_observed')::timestamptz, (f ->> 'detected_at')::timestamptz, f ->> 'evidence', f ->> 'recommended_action',
         (f ->> 'blocks_launch')::boolean, (f ->> 'human_approval_required')::boolean, f ->> 'disposition'
  FROM jsonb_array_elements(public.financial_integrity_report(p_accepted_accounts, 1000000, p_accepted_keys) -> 'findings') f
$function$;
CREATE OR REPLACE FUNCTION public.financial_integrity_report(p_accepted_accounts text[] DEFAULT '{}'::text[], p_limit_per_check integer DEFAULT 200, p_accepted_keys text[] DEFAULT '{}'::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  c record; v_sql text; v_t0 timestamptz; v_n int; v_checks jsonb := '[]'; v_findings jsonb := '[]'; v_err text; v_declared int := 0; v_executed int := 0; v_failed int := 0;
  v_arr jsonb; v_c bigint; v_h bigint; v_m bigint; v_a bigint; v_crit bigint := 0; v_high bigint := 0; v_med bigint := 0; v_acc bigint := 0; v_total bigint := 0;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('F01','ledger','critical','critical_integrity',true,true, $q$
      SELECT 'F01:' || a.id AS finding_key, a.account_number AS subject, 'balance equals credits minus debits of the account''s ledger entries' AS expected, 'balance ' || a.balance || ', ledger-derived ' || d.derived AS observed,
             abs(a.balance - d.derived)::numeric AS amount, a.updated_at AS first_observed, 'accounts vs ledger_entries' AS evidence, 'Investigate the movement that left the difference; never edit the balance: correct only with a compensating entry through the authorised workflow' AS recommended_action, NULL::text AS sev
      FROM public.accounts a CROSS JOIN LATERAL (SELECT coalesce(sum(CASE WHEN e.entry_type = 'credit' THEN e.amount ELSE -e.amount END), 0) AS derived FROM public.ledger_entries e WHERE e.account_id = a.id) d WHERE a.balance <> d.derived $q$),
    ('F02','ledger','critical','critical_integrity',true,true, $q$
      SELECT 'F02:' || s.id, s.account_number, 'each entry starts from the previous entry''s balance_after', 'entry ' || s.id || ' starts from ' || s.balance_before || ' but the previous entry ended at ' || s.prev_after, abs(s.balance_before - s.prev_after)::numeric, s.created_at, 'ledger_entries chain', 'Investigate how a posting read a stale balance (OW-64); compare with F01 and the hash-chain check', NULL::text
      FROM (SELECT e.id, a.account_number, e.balance_before, e.created_at, lag(e.balance_after) OVER (PARTITION BY e.account_id ORDER BY e.created_at, e.id) AS prev_after FROM public.ledger_entries e JOIN public.accounts a ON a.id = e.account_id) s
      WHERE s.prev_after IS NOT NULL AND s.balance_before <> s.prev_after $q$),
    ('F03','ledger','critical','critical_integrity',true,true, $q$
      SELECT 'F03:' || g.transaction_id || ':' || g.account_id, a.account_number, 'a transaction posts to one account from one consistent balance', g.n || ' entries of transaction ' || g.transaction_id || ' were written to this account at the same instant', 0::numeric, g.created_at, 'ledger_entries', 'The self-transfer / equal-account signature (OW-64): treat as possible money creation and investigate immediately', NULL::text
      FROM (SELECT transaction_id, account_id, created_at, count(*) AS n FROM public.ledger_entries GROUP BY transaction_id, account_id, created_at HAVING count(*) > 1) g JOIN public.accounts a ON a.id = g.account_id $q$),
    ('F04','transactions','high','reconciliation',true,true, $q$
      SELECT 'F04:' || t.id, t.reference, 'a successful transaction has ledger entries', 'status success, amount ' || t.total_amount || ', no ledger entry', t.total_amount::numeric, t.created_at, 'transactions vs ledger_entries', 'Establish whether money moved; if not, close it as failed through the recovery workflow', NULL::text
      FROM public.transactions t WHERE t.status = 'success' AND t.total_amount > 0 AND NOT EXISTS (SELECT 1 FROM public.ledger_entries e WHERE e.transaction_id = t.id) $q$),
    ('F05','transactions','critical','critical_integrity',true,true, $q$
      SELECT 'F05:' || t.id, t.reference, 'a failed transaction moved no money', 'status failed but ' || c.n || ' ledger entries exist', t.total_amount::numeric, t.created_at, 'transactions vs ledger_entries', 'Money moved under a failed status: confirm whether it was reversed; correct the status only through the authorised workflow', NULL::text
      FROM public.transactions t CROSS JOIN LATERAL (SELECT count(*) AS n FROM public.ledger_entries e WHERE e.transaction_id = t.id) c WHERE t.status = 'failed' AND c.n > 0 $q$),
    ('F06','database controls','critical','security_authorisation',true,true, $q$
      SELECT 'F06:' || r.tbl || '.' || r.trg, r.tbl || '.' || r.trg, 'guard trigger present and enabled', CASE WHEN x.tgname IS NULL THEN 'missing' ELSE 'disabled (' || x.tgenabled::text || ')' END, 0::numeric, NULL::timestamptz, 'pg_trigger', 'Restore the guard (Launch Trigger Register); find who disabled it', NULL::text
      FROM (VALUES ('accounts','trg_accounts_balance_matches_ledger'), ('accounts','trg_accounts_born_empty'), ('accounts','trg_accounts_no_truncate'), ('ledger_entries','trg_ledger_no_truncate'), ('ledger_entries','trg_prevent_ledger_mutation'),
                   ('ledger_entries','trg_enforce_ledger_entry_integrity'), ('transactions','trg_guard_success_requires_ledger'), ('audit_logs','trg_audit_logs_append_only')) AS r(tbl, trg)
      LEFT JOIN pg_trigger x ON x.tgname = r.trg AND x.tgrelid = ('public.' || r.tbl)::regclass AND NOT x.tgisinternal WHERE x.tgname IS NULL OR x.tgenabled NOT IN ('O', 'A') $q$),
    ('F07','permissions','critical','security_authorisation',true,true, $q$
      SELECT 'F07:' || p.what, p.what, 'service_role does not hold this privilege', 'service_role holds it', 0::numeric, NULL::timestamptz, 'has_table_privilege / has_column_privilege', 'Revoke it (migration 20261116120000 removed it); find what re-granted it', NULL::text
      FROM (VALUES ('UPDATE accounts.balance', has_column_privilege('service_role','public.accounts','balance','UPDATE')), ('INSERT accounts', has_table_privilege('service_role','public.accounts','INSERT')), ('DELETE accounts', has_table_privilege('service_role','public.accounts','DELETE')),
                   ('TRUNCATE accounts', has_table_privilege('service_role','public.accounts','TRUNCATE')), ('INSERT ledger_entries', has_table_privilege('service_role','public.ledger_entries','INSERT')), ('UPDATE ledger_entries', has_table_privilege('service_role','public.ledger_entries','UPDATE')),
                   ('DELETE ledger_entries', has_table_privilege('service_role','public.ledger_entries','DELETE')), ('TRUNCATE ledger_entries', has_table_privilege('service_role','public.ledger_entries','TRUNCATE')), ('UPDATE audit_logs', has_table_privilege('service_role','public.audit_logs','UPDATE')),
                   ('DELETE audit_logs', has_table_privilege('service_role','public.audit_logs','DELETE')), ('anon table privilege on profiles', has_table_privilege('anon','public.profiles','UPDATE')), ('authenticated UPDATE profiles.kyc_tier', has_column_privilege('authenticated','public.profiles','kyc_tier','UPDATE'))) AS p(what, held) WHERE p.held
      UNION ALL
      SELECT 'F07:EXECUTE ' || pr.proname, pr.oid::regprocedure::text, 'anon and authenticated cannot execute a SECURITY DEFINER function in public', 'executable by ' || concat_ws(',', CASE WHEN has_function_privilege('anon', pr.oid, 'EXECUTE') THEN 'anon' END, CASE WHEN has_function_privilege('authenticated', pr.oid, 'EXECUTE') THEN 'authenticated' END),
             0::numeric, NULL::timestamptz, 'has_function_privilege', 'Re-run the R-053 restriction; rls_auto_enable is the one documented exception', NULL::text
      FROM pg_proc pr JOIN pg_namespace n ON n.oid = pr.pronamespace WHERE n.nspname = 'public' AND pr.prosecdef AND pr.proname <> 'rls_auto_enable' AND (has_function_privilege('anon', pr.oid, 'EXECUTE') OR has_function_privilege('authenticated', pr.oid, 'EXECUTE')) $q$),
    ('F08','treasury','high','reconciliation',true,true, $q$
      SELECT 'F08:' || ta.id, ta.account_type, 'stored balance equals the net of its liquidity events', 'stored ' || ta.balance || ', events net ' || ev.net, abs(ta.balance - ev.net)::numeric, NULL::timestamptz, 'treasury_float_vs_events.sql', 'Do not adjust the balance: trace the event window (OW-63); open balances only through the approved opening-balance procedure', NULL::text
      FROM public.treasury_accounts ta CROSS JOIN LATERAL (SELECT coalesce(sum(CASE WHEN e.event_type IN ('deposit_received','reversal_credit','reserve_funded','settlement_received','provider_charge_reversal','opening_balance','manual_adjustment_credit') THEN e.amount WHEN e.event_type IN ('withdrawal_processed','utility_payment_processed','reserve_released','settlement_sent','provider_charge','manual_adjustment_debit') THEN -e.amount ELSE 0 END), 0) AS net
                        FROM public.liquidity_events e WHERE e.treasury_account_id = ta.id) ev WHERE ta.balance <> ev.net $q$),
    ('F09','mfb_mirror','medium','reconciliation',false,true, $q$
      SELECT 'F09:mfb_mirror', a.account_number, 'a verified opening balance entry exists once the mirror holds entries', 'mirror holds ' || (SELECT count(*) FROM public.ledger_entries WHERE account_id = a.id) || ' entries and no mirror_opening_balance entry', a.balance::numeric, NULL::timestamptz, 'ledger_entries metadata mirror_opening_balance', 'Establish the opening balance through the authorised, evidenced procedure (OW-65); never invent it', NULL::text
      FROM public.accounts a WHERE a.account_type = 'mfb_mirror' AND EXISTS (SELECT 1 FROM public.ledger_entries e WHERE e.account_id = a.id) AND NOT EXISTS (SELECT 1 FROM public.ledger_entries e WHERE e.metadata ->> 'mirror_opening_balance' = 'true') $q$),
    ('F10','transactions','medium','reconciliation',false,false, $q$
      SELECT 'F10:' || d.reference, d.reference, 'a transaction reference is unique', d.n || ' transactions share this reference', 0::numeric, NULL::timestamptz, 'transactions', 'Establish whether a movement was duplicated', NULL::text
      FROM (SELECT reference, count(*) AS n FROM public.transactions WHERE reference IS NOT NULL GROUP BY reference HAVING count(*) > 1) d $q$),
    ('F13','group savings','high','reconciliation',true,true, $q$
      SELECT 'F13:' || g.id, 'group ' || left(md5(g.group_id::text), 8) || ' cycle ' || g.cycle_number, 'a paid contribution is backed by a transaction with ledger entries', 'paid_at set; transaction ' || coalesce(g.transaction_id::text, 'none') || ' has no ledger entries', coalesce((SELECT total_amount FROM public.transactions WHERE id = g.transaction_id), 0)::numeric, g.paid_at, 'group_cycle_contributions vs ledger_entries', 'Establish whether the contribution moved money; pool and obligations may be inconsistent', NULL::text
      FROM public.group_cycle_contributions g WHERE g.paid_at IS NOT NULL AND (g.transaction_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.ledger_entries e WHERE e.transaction_id = g.transaction_id)) $q$),
    ('F14','provider callbacks','high','reconciliation',true,true, $q$
      SELECT 'F14:' || d.provider || ':' || d.provider_reference, d.provider || ' ' || d.provider_reference, 'one provider reference maps to one payment record', d.n || ' payment records (' || d.tx || ' transactions) share this provider reference', 0::numeric, d.first_seen, 'payment_references', 'A duplicated provider callback may have credited twice: compare the ledger entries of the transactions', NULL::text
      FROM (SELECT provider, provider_reference, count(*) AS n, count(DISTINCT transaction_id) AS tx, min(created_at) AS first_seen FROM public.payment_references WHERE provider_reference IS NOT NULL GROUP BY provider, provider_reference HAVING count(*) > 1) d $q$),
    ('F15','settlement','medium','reconciliation',false,false, $q$
      SELECT 'F15:' || b.id, 'batch ' || b.batch_date, 'a settlement batch total equals the sum of its transactions', 'batch total ' || b.total_amount || ', transactions sum ' || s.total, abs(b.total_amount - s.total)::numeric, b.created_at, 'settlement_batches vs transactions', 'Investigate before the batch is reported as settled', NULL::text
      FROM public.settlement_batches b CROSS JOIN LATERAL (SELECT coalesce(sum(t.total_amount), 0) AS total FROM public.transactions t WHERE t.settlement_batch_id = b.id) s WHERE b.total_amount <> s.total $q$),
    ('F16','transactions','high','critical_integrity',true,true, $q$
      SELECT 'F16:' || z.id, z.reference, 'a successful transfer debits and credits its full amount', 'debits ' || z.d || ', credits ' || z.c || ', amount ' || z.total_amount, abs(z.d - z.c)::numeric, z.created_at, 'transactions vs ledger_entries', 'Unbalanced transfer: investigate which leg is missing or wrong', NULL::text
      FROM (SELECT t.id, t.reference, t.total_amount, t.created_at, sum(CASE WHEN e.entry_type = 'debit' THEN e.amount ELSE 0 END) AS d, sum(CASE WHEN e.entry_type = 'credit' THEN e.amount ELSE 0 END) AS c
            FROM public.transactions t JOIN public.ledger_entries e ON e.transaction_id = t.id WHERE t.transaction_type = 'transfer' AND t.status = 'success' GROUP BY t.id, t.reference, t.total_amount, t.created_at) z WHERE z.d <> z.c OR z.d <> z.total_amount $q$),
    ('F17','identity','medium','security_authorisation',false,true, $q$
      SELECT 'F17:' || left(md5(p.user_id::text), 12), 'user ' || left(md5(p.user_id::text), 12), 'profiles.kyc_tier equals the tier of the verification record (kyc_profiles)', 'profiles tier ' || p.kyc_tier || ', verification record tier ' || k.kyc_tier || ' (' || k.kyc_status || ')', 0::numeric, NULL::timestamptz,
             'profiles vs kyc_profiles', 'Two sources of truth disagree. A tier above the verified record is an authorisation question; a tier below it locks out a verified user. Both need the authorised workflow, never a direct edit', NULL::text
      FROM public.profiles p JOIN public.kyc_profiles k ON k.user_id = p.user_id WHERE p.kyc_tier IS DISTINCT FROM k.kyc_tier $q$),
    ('F20','database controls','critical','security_authorisation',true,true, $q$
      SELECT 'F20:' || r.idx, r.idx, 'required uniqueness index present and valid', CASE WHEN i.indexrelid IS NULL THEN 'missing' ELSE 'invalid' END, 0::numeric, NULL::timestamptz, 'pg_index', 'Restore the index; without it duplicate postings, keys or reversals are possible', NULL::text
      FROM (VALUES ('transactions_idempotency_key_key'), ('ledger_entries_no_duplicate_posting'), ('ledger_entries_movement_key_uniq'), ('transaction_reversals_transaction_id_unique')) r(idx)
      LEFT JOIN pg_class cl ON cl.relname = r.idx AND cl.relnamespace = 'public'::regnamespace LEFT JOIN pg_index i ON i.indexrelid = cl.oid AND i.indisvalid WHERE i.indexrelid IS NULL $q$),
    ('F21','monitor','medium','reconciliation',true,false, $q$
      SELECT 'F21:monitor_run', 'financial_integrity', 'a completed financial_integrity run is recorded in the last 36 hours', 'no completed run is recorded in the last 36 hours (the monitor is not scheduled, or its scheduled job is failing)', 0::numeric, NULL::timestamptz, 'reconciliation_runs', 'Check the scheduled job and the reconciliation coverage watchdog: a monitor that leaves no run record is not an operating control', NULL::text
      WHERE NOT EXISTS (SELECT 1 FROM public.reconciliation_runs r WHERE r.run_type = 'financial_integrity' AND r.status = 'completed' AND r.completed_at > now() - interval '36 hours') $q$),
    ('R01','reconciliation','high','reconciliation',true,true, $q$
      SELECT 'R01:' || k.v, 'money_integrity_report', 'money_integrity_report has nothing needing attention', 'money_integrity_report flags ' || k.v, 0::numeric, NULL::timestamptz, 'public.money_integrity_report', 'See the report section for this key (existing definitions)',
             CASE WHEN k.v IN ('balance_differs_from_ledger','entry_arithmetic_broken','hash_chain_broken','balance_differs_from_last_entry') THEN 'critical' WHEN k.v IN ('reconciliation_not_run_in_36h') THEN 'medium' ELSE NULL END AS sev
      FROM jsonb_array_elements_text(public.money_integrity_report(1440, 3, false) -> 'needs_attention') k(v) $q$)
  ) AS x(key, domain, severity, category, blocks_launch, approval, q)
  LOOP
    v_declared := v_declared + 1; v_t0 := clock_timestamp(); v_n := 0; v_err := NULL; v_arr := '[]'::jsonb;
    BEGIN
      -- one SQL statement per check: findings are aggregated in the database (no per-row appends, which were quadratic), severities are counted BEFORE the row limit, and at most p_limit_per_check rows are returned (ordered by finding_key; the totals stay exact)
      v_sql := $dyn1$WITH q AS (SELECT t.*, coalesce(t.sev, $3) AS sv, (($6 AND t.subject = ANY ($5)) OR ($10 AND t.finding_key = ANY ($11))) AS acc FROM ($dyn1$ || c.q || $dyn2$) AS t(finding_key, subject, expected, observed, amount, first_observed, evidence, recommended_action, sev))
        SELECT coalesce((SELECT jsonb_agg(o) FROM (SELECT jsonb_build_object('finding_key', finding_key, 'check', $1, 'domain', $2, 'severity', sv, 'category', CASE WHEN acc THEN 'known_exception' ELSE $4 END, 'subject', subject, 'expected', expected, 'observed', observed,
                 'amount', amount, 'first_observed', first_observed, 'detected_at', clock_timestamp(), 'evidence', evidence, 'recommended_action', recommended_action, 'blocks_launch', ($7 AND NOT acc), 'human_approval_required', $8,
                 'disposition', CASE WHEN acc THEN 'accepted_known_exception' ELSE 'open' END) AS o FROM q ORDER BY finding_key LIMIT $9) z), '[]'::jsonb),
               (SELECT count(*) FROM q), (SELECT count(*) FROM q WHERE sv = 'critical' AND NOT acc), (SELECT count(*) FROM q WHERE sv = 'high' AND NOT acc), (SELECT count(*) FROM q WHERE sv = 'medium' AND NOT acc), (SELECT count(*) FROM q WHERE acc)$dyn2$;
      EXECUTE v_sql INTO v_arr, v_n, v_c, v_h, v_m, v_a USING c.key, c.domain, c.severity, c.category, p_accepted_accounts, (c.key IN ('F01', 'F02')), c.blocks_launch, c.approval, p_limit_per_check, (c.key IN ('F01', 'F02', 'F04', 'F13', 'F16', 'F17')), p_accepted_keys;
      v_executed := v_executed + 1; v_crit := v_crit + v_c; v_high := v_high + v_h; v_med := v_med + v_m; v_acc := v_acc + v_a; v_total := v_total + v_n; v_findings := v_findings || v_arr;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_err = MESSAGE_TEXT; v_err := SQLSTATE || ': ' || v_err; v_failed := v_failed + 1; v_crit := v_crit + 1; v_total := v_total + 1;
      v_findings := v_findings || jsonb_build_object('finding_key', 'MON:' || c.key, 'check', c.key, 'domain', 'monitor', 'severity', 'critical', 'category', 'critical_integrity', 'subject', 'check ' || c.key, 'expected', 'the check executes',
        'observed', 'the check could not run: ' || v_err, 'amount', 0, 'first_observed', NULL, 'detected_at', clock_timestamp(), 'evidence', 'financial_integrity_report', 'recommended_action', 'Fix the cause; until this check runs the system must NOT be considered verified', 'blocks_launch', true, 'human_approval_required', true, 'disposition', 'open');
    END;
    v_checks := v_checks || jsonb_build_object('key', c.key, 'domain', c.domain, 'severity', c.severity, 'executed', v_err IS NULL, 'error', v_err, 'findings', CASE WHEN v_err IS NULL THEN v_n ELSE NULL END, 'returned', CASE WHEN v_err IS NULL THEN jsonb_array_length(v_arr) ELSE NULL END,
      'truncated', CASE WHEN v_err IS NULL THEN v_n > jsonb_array_length(v_arr) ELSE NULL END, 'ms', round(extract(epoch FROM clock_timestamp() - v_t0) * 1000));
  END LOOP;
  RETURN jsonb_build_object('generated_at', now(), 'complete', (v_failed = 0 AND v_executed = v_declared), 'declared_checks', v_declared, 'executed_checks', v_executed, 'failed_checks', v_failed,
    'verdict', CASE WHEN v_failed > 0 OR v_executed <> v_declared THEN 'incomplete' WHEN v_crit > 0 THEN 'critical' WHEN v_high > 0 OR v_med > 0 THEN 'attention' WHEN v_total > 0 THEN 'known_exceptions_only' ELSE 'clean' END,
    'limit_per_check', p_limit_per_check, 'counts', jsonb_build_object('open_critical', v_crit, 'open_high', v_high, 'open_medium', v_med, 'accepted_known_exceptions', v_acc, 'total', v_total),
    'checks', v_checks, 'findings', v_findings);
END $function$;
CREATE OR REPLACE FUNCTION public.financial_trace(p_transaction_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  t public.transactions%ROWTYPE;
  corr uuid[];
  result jsonb;
BEGIN
  SELECT * INTO t FROM public.transactions WHERE id = p_transaction_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('found', false, 'transaction_id', p_transaction_id); END IF;
  SELECT COALESCE(array_agg(DISTINCT c), ARRAY[]::uuid[]) INTO corr FROM (
    SELECT correlation_id AS c FROM public.audit_logs WHERE transaction_id = p_transaction_id AND correlation_id IS NOT NULL
    UNION SELECT correlation_id FROM public.events WHERE transaction_id = p_transaction_id AND correlation_id IS NOT NULL
  ) x;
  result := jsonb_build_object(
    'found', true,
    'transaction', to_jsonb(t),
    'attempts', COALESCE((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.created_at) FROM public.transaction_attempts a WHERE a.transaction_id = p_transaction_id), '[]'::jsonb),
    'provider_references', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'provider', p.provider, 'provider_reference', p.provider_reference, 'status', p.status, 'created_at', p.created_at, 'response_recorded', p.response_payload IS NOT NULL) ORDER BY p.created_at) FROM public.payment_references p WHERE p.transaction_id = p_transaction_id), '[]'::jsonb),
    'provider_interactions', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'provider', i.provider, 'operation', i.operation, 'mode', i.mode, 'request_reference', i.request_reference, 'response_reference', i.response_reference, 'requested_at', i.requested_at, 'responded_at', i.responded_at, 'latency_ms', i.latency_ms, 'provider_status', i.provider_status, 'timed_out', i.timed_out, 'attempt_number', i.attempt_number, 'outcome', i.outcome, 'correlation_id', i.correlation_id) ORDER BY i.requested_at, i.id)
                                 FROM public.provider_interactions i WHERE i.transaction_id = p_transaction_id OR (i.correlation_id = ANY(corr) AND i.transaction_id IS NULL)), '[]'::jsonb),
    'ledger_entries', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'account_id', l.account_id, 'entry_type', l.entry_type, 'amount', l.amount, 'balance_before', l.balance_before, 'balance_after', l.balance_after, 'reference_type', l.reference_type, 'created_at', l.created_at, 'entry_hash', l.entry_hash) ORDER BY l.created_at, l.id) FROM public.ledger_entries l WHERE l.transaction_id = p_transaction_id), '[]'::jsonb),
    'events', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'event_type', e.event_type, 'status', e.status, 'source', e.source, 'correlation_id', e.correlation_id, 'created_at', e.created_at, 'hash', e.hash) ORDER BY e.created_at) FROM public.events e WHERE e.transaction_id = p_transaction_id), '[]'::jsonb),
    'audit', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'action', a.action, 'outcome', a.outcome, 'actor_type', a.actor_type, 'actor_id', a.actor_id, 'user_id', a.user_id, 'reason', a.reason, 'correlation_id', a.correlation_id, 'request_id', a.request_id, 'source', a.source, 'metadata', a.metadata, 'created_at', a.created_at) ORDER BY a.created_at, a.id)
                         FROM public.audit_logs a WHERE a.transaction_id = p_transaction_id OR (a.entity_id = p_transaction_id) OR (a.correlation_id = ANY(corr) AND (a.transaction_id IS NULL OR a.transaction_id = p_transaction_id))), '[]'::jsonb),
    'authorisation', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', z.id, 'purpose', z.purpose, 'status', z.status, 'method', z.method, 'device_id', z.device_id, 'session_id', z.session_id, 'created_at', z.created_at, 'authorised_at', z.authorised_at, 'consumed_at', z.consumed_at)) FROM public.transaction_authorisations z WHERE t.idempotency_key IS NOT NULL AND z.user_id = t.initiated_by AND t.idempotency_key = z.user_id::text || ':' || z.idempotency_key), '[]'::jsonb),
    'operational_outcomes', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'status', o.status, 'failure_reason', o.failure_reason, 'is_final', o.is_final, 'attempt_number', o.attempt_number, 'mfb_status', o.mfb_status, 'created_at', o.created_at)) FROM public.operational_outcomes o WHERE o.transaction_id = p_transaction_id), '[]'::jsonb),
    'reversals', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'reversed_by', r.reversed_by, 'reason', r.reason, 'created_at', r.created_at)) FROM public.transaction_reversals r WHERE r.transaction_id = p_transaction_id), '[]'::jsonb),
    'discrepancies', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'status', d.status, 'resolution', d.resolution, 'first_detected_at', d.first_detected_at, 'resolved_at', d.resolved_at)) FROM public.audit_discrepancies d WHERE d.transaction_id = p_transaction_id), '[]'::jsonb),
    'signals', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'signal_type', s.signal_type, 'severity', s.severity, 'created_at', s.created_at)) FROM public.risk_signals s WHERE s.metadata->'evidence_refs'->'transaction_ids' ? p_transaction_id::text), '[]'::jsonb)
  );
  RETURN result;
END;
$function$;
CREATE OR REPLACE FUNCTION public.find_auth_user_by_phone(p_phone text)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE v uuid;
BEGIN
  SELECT id INTO v FROM auth.users WHERE phone IN (p_phone, replace(p_phone, '+', '')) LIMIT 1;
  RETURN v;
END;
$function$;
CREATE OR REPLACE FUNCTION public.finish_lost_number_completion(p_case_id uuid, p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE r public.account_recovery_cases%ROWTYPE; v_old text; v_rows integer;
BEGIN
  SELECT * INTO r FROM public.account_recovery_cases WHERE id = p_case_id AND user_id = p_user_id AND kind = 'lost_number' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF r.status = 'completed' THEN RETURN jsonb_build_object('outcome', 'already_completed'); END IF;
  IF r.status <> 'approved' OR r.completion_state IS DISTINCT FROM 'completing' OR r.replacement_phone IS NULL THEN RETURN jsonb_build_object('outcome', 'not_completing'); END IF;
  SELECT phone_number INTO v_old FROM public.users WHERE id = p_user_id FOR UPDATE;
  UPDATE public.users SET phone_number = r.replacement_phone WHERE id = p_user_id;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN RAISE EXCEPTION 'LOST_NUMBER_USER_NOT_UPDATED'; END IF;
  UPDATE public.profiles SET phone_number = r.replacement_phone WHERE user_id = p_user_id;
  -- every sign-in session of this account must prove itself again (code + PIN); the PIN itself is untouched
  UPDATE public.auth_session_proofs SET pin_verified_at = NULL, pin_version = NULL, otp_verified_at = NULL, updated_at = now() WHERE user_id = p_user_id;
  UPDATE public.phone_change_requests SET status = 'cancelled' WHERE user_id = p_user_id AND status IN ('pending', 'confirmed');
  UPDATE public.account_recovery_cases SET status = 'completed', completed_at = now(), completion_state = 'applied', applied_at = now(), phone_after = r.replacement_phone WHERE id = r.id;
  INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
  VALUES ('lost_number_recovery_completed', p_user_id, r.id, 'account_recovery_case',
          jsonb_build_object('old_masked', left(v_old, 4) || '******' || right(v_old, 3), 'new_masked', left(r.replacement_phone, 4) || '******' || right(r.replacement_phone, 3), 'approvals', r.approvals), now());
  RETURN jsonb_build_object('outcome', 'completed', 'old_phone', v_old, 'new_phone', r.replacement_phone);
END;
$function$;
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
CREATE OR REPLACE FUNCTION public.goe_capture()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  r            public.group_cycle_contributions;
  v_type       text;
  v_old        jsonb;
  v_new        jsonb;
  v_changes    jsonb := '{}'::jsonb;
  v_k          text;
  v_from       text;
  v_to         text;
  v_recovers   bigint;
  v_due        timestamptz;
  v_grace      timestamptz;
  v_pay_at     timestamptz;
  v_tx_created timestamptz;
  v_detail     jsonb := '{}'::jsonb;
  v_flags      text[] := ARRAY[]::text[];
  v_tx         record;
  v_opened     timestamptz;
  v_attempted  jsonb;
BEGIN
  -- Only column reads happen out here. Every derivation query below runs INSIDE the block whose handler records the failure.
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  v_attempted := jsonb_build_object('obligation_id', r.id, 'provenance', 'live', 'detail', jsonb_build_object('stage', 'derivation_incomplete', 'tg_op', TG_OP));

  BEGIN
  IF TG_OP = 'INSERT' THEN
    r := NEW; v_old := NULL; v_new := public.goe_tracked(NEW);
    v_type := 'opened'; v_from := NULL; v_to := NEW.status;
  ELSIF TG_OP = 'UPDATE' THEN
    r := NEW; v_old := public.goe_tracked(OLD); v_new := public.goe_tracked(NEW);
    v_type := public.goe_classify(OLD, NEW);
    IF v_type IS NULL THEN RETURN NULL; END IF;   -- nothing tracked changed: no event
    v_from := OLD.status; v_to := NEW.status;
  ELSE
    r := OLD; v_old := public.goe_tracked(OLD); v_new := NULL;
    v_type := 'deleted'; v_from := OLD.status; v_to := NULL;
  END IF;

  FOR v_k IN SELECT jsonb_object_keys(COALESCE(v_new, v_old)) LOOP
    IF (v_old -> v_k) IS DISTINCT FROM (v_new -> v_k) THEN
      v_changes := v_changes || jsonb_build_object(v_k, jsonb_build_object('old', v_old -> v_k, 'new', v_new -> v_k));
    END IF;
  END LOOP;
  IF TG_OP = 'UPDATE' AND v_changes = '{}'::jsonb THEN RETURN NULL; END IF;

  -- schedule clocks (copied at the time)
  SELECT gc.due_date, gc.grace_ends_at INTO v_due, v_grace
    FROM public.group_cycles gc WHERE gc.group_id = r.group_id AND gc.cycle_number = r.cycle_number;

  IF v_type IN ('paid','recovered','payment_claimed') AND r.transaction_id IS NOT NULL THEN
    SELECT t.status::text AS status, t.transaction_type AS ttype, t.initiated_by, t.metadata, t.created_at
      INTO v_tx FROM public.transactions t WHERE t.id = r.transaction_id;
    IF NOT FOUND THEN
      v_flags := array_append(v_flags, 'tx_missing');
    ELSE
      v_tx_created := v_tx.created_at;
      IF v_type IN ('paid','recovered') THEN
        IF v_tx.status IS DISTINCT FROM 'success' THEN v_flags := array_append(v_flags, 'tx_not_success'); END IF;
        IF v_tx.ttype IS DISTINCT FROM 'contribution' THEN v_flags := array_append(v_flags, 'tx_wrong_type'); END IF;
        IF v_tx.initiated_by IS DISTINCT FROM r.user_id THEN v_flags := array_append(v_flags, 'tx_wrong_user'); END IF;
        IF (v_tx.metadata ->> 'group_id') IS DISTINCT FROM r.group_id::text
           OR (v_tx.metadata ->> 'cycle') IS DISTINCT FROM r.cycle_number::text
           OR (v_tx.metadata ->> 'member_id') IS DISTINCT FROM r.member_id::text THEN
          v_flags := array_append(v_flags, 'tx_mismatch');
        END IF;
      END IF;
    END IF;
  END IF;

  IF v_type IN ('paid','recovered') THEN
    IF r.transaction_id IS NULL THEN
      v_flags := array_append(v_flags, 'no_transaction');
    ELSE
      SELECT min(le.created_at) INTO v_pay_at FROM public.ledger_entries le WHERE le.transaction_id = r.transaction_id;
      IF v_pay_at IS NULL THEN v_flags := array_append(v_flags, 'ledger_missing'); END IF;
    END IF;
    IF v_pay_at IS NOT NULL AND r.paid_at IS NOT NULL THEN
      v_detail := v_detail || jsonb_build_object('skew_ms', round(extract(epoch FROM (r.paid_at - v_pay_at)) * 1000));
    END IF;
    IF v_pay_at IS NOT NULL AND v_pay_at > clock_timestamp() THEN v_flags := array_append(v_flags, 'payment_after_record'); END IF;
    SELECT e.occurred_at INTO v_opened FROM public.group_obligation_events e
      WHERE e.obligation_id = r.id AND e.event_type = 'opened' AND e.provenance = 'live' ORDER BY e.seq LIMIT 1;
    IF v_opened IS NULL THEN
      v_detail := v_detail || jsonb_build_object('opened_check', 'n/a');
    ELSIF v_pay_at IS NOT NULL AND v_pay_at < v_opened THEN
      v_flags := array_append(v_flags, 'payment_before_obligation_opened');
    END IF;
    v_detail := v_detail || jsonb_build_object('validation', to_jsonb(v_flags));
  END IF;

  IF v_type = 'recovered' THEN
    SELECT e.seq INTO v_recovers FROM public.group_obligation_events e
      WHERE e.obligation_id = r.id AND e.to_status = 'missed' AND e.from_status IS DISTINCT FROM 'missed'   -- a miss anchor = the status BECAME missed (a claim on a missed row is not a new miss)
        AND NOT EXISTS (SELECT 1 FROM public.group_obligation_events x WHERE x.recovers_seq = e.seq)
      ORDER BY e.seq DESC LIMIT 1;
    IF v_recovers IS NULL THEN v_detail := v_detail || jsonb_build_object('no_unrecovered_miss', true); END IF;
  END IF;
  IF v_type = 'missed' AND r.transaction_id IS NOT NULL THEN
    v_detail := v_detail || jsonb_build_object('claim_in_flight', true);
  END IF;
  IF v_type = 'deleted' THEN v_new := jsonb_build_object('deleted', true); END IF;
  v_detail := v_detail || jsonb_build_object('request_role', current_setting('role', true));

  v_attempted := jsonb_build_object(
    'obligation_id', r.id, 'event_type', v_type, 'provenance', 'live', 'from_status', v_from, 'to_status', v_to,
    'changes', v_changes, 'after', v_new, 'transaction_id', r.transaction_id, 'payment_at_ledger', v_pay_at, 'detail', v_detail);

    INSERT INTO public.group_obligation_events
      (obligation_id, group_id, cycle_number, member_id, user_id, event_type, provenance, from_status, to_status, changes, after,
       transaction_id, due_at, grace_ends_at, payment_at_ledger, tx_created_at, row_paid_at, recorded_at, recovers_seq, detail)
    VALUES
      (r.id, r.group_id, r.cycle_number, r.member_id, r.user_id, v_type, 'live', v_from, v_to, v_changes, COALESCE(v_new, '{}'::jsonb),
       r.transaction_id, v_due, v_grace, v_pay_at, v_tx_created, r.paid_at, r.updated_at, v_recovers, v_detail);
  EXCEPTION
    WHEN OTHERS THEN
      -- cancellations, timeouts and transaction-aborting conditions are never turned into a recorded failure
      IF public.evidence_is_abort_condition(SQLSTATE) THEN RAISE; END IF;
      PERFORM public.evidence_record_failure('group_cycle_contributions', r.id::text, TG_OP, SQLSTATE, SQLERRM, v_attempted, false);
  END;
  RETURN NULL;
END;
$function$;
CREATE OR REPLACE FUNCTION public.goe_classify(o group_cycle_contributions, n group_cycle_contributions)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
  IF o.group_id IS DISTINCT FROM n.group_id OR o.cycle_number IS DISTINCT FROM n.cycle_number
     OR o.member_id IS DISTINCT FROM n.member_id OR o.user_id IS DISTINCT FROM n.user_id THEN
    RETURN 'anomalous_transition';
  END IF;
  IF o.transaction_id IS NOT NULL AND n.transaction_id IS NOT NULL AND o.transaction_id IS DISTINCT FROM n.transaction_id THEN
    RETURN 'anomalous_transition';
  END IF;
  IF o.paid_at IS NOT NULL AND o.paid_at IS DISTINCT FROM n.paid_at THEN
    RETURN 'anomalous_transition';
  END IF;
  IF o.status IS DISTINCT FROM n.status THEN
    IF o.status = 'pending' AND n.status = 'missed' THEN RETURN 'missed'; END IF;
    IF o.status = 'pending' AND n.status IN ('paid_early','paid_on_time','paid_late') THEN RETURN 'paid'; END IF;
    IF o.status = 'missed' AND n.status IN ('recovered','paid_early','paid_on_time','paid_late') THEN RETURN 'recovered'; END IF;
    RETURN 'anomalous_transition';
  END IF;
  IF o.paid_at IS DISTINCT FROM n.paid_at THEN RETURN 'anomalous_transition'; END IF;
  IF o.transaction_id IS DISTINCT FROM n.transaction_id THEN
    IF o.transaction_id IS NULL THEN RETURN 'payment_claimed'; END IF;
    IF n.transaction_id IS NULL THEN RETURN 'claim_released'; END IF;
    RETURN 'anomalous_transition';
  END IF;
  IF o.ef_coverage_claimed_at IS DISTINCT FROM n.ef_coverage_claimed_at THEN
    IF o.ef_coverage_claimed_at IS NULL THEN RETURN 'ef_coverage_claimed'; END IF;
    IF n.ef_coverage_claimed_at IS NULL THEN RETURN 'ef_coverage_released'; END IF;
    RETURN 'anomalous_transition';
  END IF;
  RETURN NULL;
END;
$function$;
CREATE OR REPLACE FUNCTION public.goe_ef_capture_debt()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_type text; v_old jsonb; v_new jsonb := public.goe_ef_tracked(NEW); v_changes jsonb := '{}'::jsonb; v_k text; v_attempted jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_type := 'ef_debt_opened'; v_old := NULL;
  ELSE
    v_old := public.goe_ef_tracked(OLD);
    IF OLD.disbursement_transaction_id IS DISTINCT FROM NEW.disbursement_transaction_id
       OR OLD.original_amount IS DISTINCT FROM NEW.original_amount
       OR OLD.reconciliation_note IS DISTINCT FROM NEW.reconciliation_note
       OR OLD.group_cycle_contribution_id IS DISTINCT FROM NEW.group_cycle_contribution_id THEN
      v_type := 'ef_debt_link_changed';
    ELSIF OLD.status IS DISTINCT FROM NEW.status THEN
      v_type := 'ef_debt_status_changed';
    ELSE
      RETURN NULL;   -- nothing tracked changed (repaid_amount / remaining_amount / reminder timestamps are caches)
    END IF;
  END IF;
  FOR v_k IN SELECT jsonb_object_keys(v_new) LOOP
    IF (v_old -> v_k) IS DISTINCT FROM (v_new -> v_k) THEN
      v_changes := v_changes || jsonb_build_object(v_k, jsonb_build_object('old', v_old -> v_k, 'new', v_new -> v_k));
    END IF;
  END LOOP;
  IF TG_OP = 'UPDATE' AND v_changes = '{}'::jsonb THEN RETURN NULL; END IF;

  v_attempted := jsonb_build_object('event_type', v_type, 'ef_debt_id', NEW.id, 'obligation_id', NEW.group_cycle_contribution_id, 'changes', v_changes, 'after', v_new);
  BEGIN
    INSERT INTO public.group_obligation_events
      (obligation_id, group_id, cycle_number, member_id, user_id, event_type, provenance, changes, after, ef_debt_id,
       ef_disbursement_transaction_id, ef_original_amount, detail)
    VALUES
      (NEW.group_cycle_contribution_id, NEW.group_id, NEW.cycle_number, NEW.member_id, NEW.user_id, v_type, 'live', v_changes, v_new, NEW.id,
       NEW.disbursement_transaction_id,
       CASE WHEN v_type IN ('ef_debt_opened','ef_debt_link_changed') THEN NEW.original_amount END,
       jsonb_build_object('request_role', current_setting('role', true)));
  EXCEPTION
    WHEN OTHERS THEN
      -- cancellations, timeouts, resource and shutdown conditions keep their own error; only ordinary failures become EV001
      IF public.evidence_is_abort_condition(SQLSTATE) THEN RAISE; END IF;
      PERFORM public.evidence_record_failure('group_emergency_fund_debts', NEW.id::text, TG_OP, SQLSTATE, SQLERRM, v_attempted, true);
  END;
  RETURN NULL;
END;
$function$;
CREATE OR REPLACE FUNCTION public.goe_ef_capture_repayment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE d public.group_emergency_fund_debts; v_after jsonb; v_attempted jsonb;
BEGIN
  SELECT * INTO d FROM public.group_emergency_fund_debts WHERE id = NEW.debt_id;
  v_after := jsonb_build_object('repayment_id', NEW.id, 'transaction_id', NEW.transaction_id, 'repayment_type', NEW.repayment_type);
  v_attempted := jsonb_build_object('event_type', 'ef_repayment_recorded', 'ef_debt_id', NEW.debt_id, 'after', v_after);
  BEGIN
    IF NOT FOUND THEN RAISE EXCEPTION 'repayment % references a debt that does not exist', NEW.id; END IF;
    INSERT INTO public.group_obligation_events
      (obligation_id, group_id, cycle_number, member_id, user_id, event_type, provenance, changes, after, ef_debt_id,
       ef_disbursement_transaction_id, ef_repayment_transaction_id, transaction_id, detail)
    VALUES
      (d.group_cycle_contribution_id, d.group_id, d.cycle_number, d.member_id, d.user_id, 'ef_repayment_recorded', 'live', v_after, v_after, NEW.debt_id,
       d.disbursement_transaction_id, NEW.transaction_id, NEW.transaction_id,
       jsonb_build_object('repayment_type', NEW.repayment_type, 'repayment_id', NEW.id, 'request_role', current_setting('role', true)));
  EXCEPTION
    WHEN OTHERS THEN
      -- cancellations, timeouts, resource and shutdown conditions keep their own error; only ordinary failures become EV001
      IF public.evidence_is_abort_condition(SQLSTATE) THEN RAISE; END IF;
      PERFORM public.evidence_record_failure('group_emergency_fund_debt_repayments', NEW.id::text, TG_OP, SQLSTATE, SQLERRM, v_attempted, true);
  END;
  RETURN NULL;
END;
$function$;
CREATE OR REPLACE FUNCTION public.goe_ef_tracked(d group_emergency_fund_debts)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object('status', d.status, 'disbursement_transaction_id', d.disbursement_transaction_id,
                            'original_amount', d.original_amount, 'reconciliation_note', d.reconciliation_note,
                            'group_cycle_contribution_id', d.group_cycle_contribution_id)
$function$;
CREATE OR REPLACE FUNCTION public.goe_tracked(r group_cycle_contributions)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object(
    'status', r.status, 'transaction_id', r.transaction_id, 'paid_at', public.evidence_ts(r.paid_at),
    'ef_coverage_claimed_at', public.evidence_ts(r.ef_coverage_claimed_at),
    'group_id', r.group_id, 'cycle_number', r.cycle_number, 'member_id', r.member_id, 'user_id', r.user_id)
$function$;
CREATE OR REPLACE FUNCTION public.gse_capture_cycle()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  r public.group_cycles;
  v_type text; v_old jsonb; v_new jsonb; v_changes jsonb := '{}'::jsonb; v_k text;
  v_rotation integer; v_payout_tx uuid; v_detail jsonb := '{}'::jsonb; v_fail_closed boolean; v_attempted jsonb;
  v_old_rec uuid; v_new_rec uuid; v_old_pos integer; v_new_pos integer;
  v_old_due timestamptz; v_new_due timestamptz; v_old_grace timestamptz; v_new_grace timestamptz;
  v_old_status text; v_new_status text;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    v_old_rec := OLD.payout_recipient_user_id; v_old_pos := OLD.payout_position; v_old_due := OLD.due_date; v_old_grace := OLD.grace_ends_at; v_old_status := OLD.status;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    v_new_rec := NEW.payout_recipient_user_id; v_new_pos := NEW.payout_position; v_new_due := NEW.due_date; v_new_grace := NEW.grace_ends_at; v_new_status := NEW.status;
  END IF;

  IF TG_OP = 'INSERT' THEN
    r := NEW; v_type := 'scheduled';
  ELSIF TG_OP = 'DELETE' THEN
    r := OLD; v_type := 'cycle_deleted';
  ELSE
    r := NEW;
    IF OLD.payout_recipient_user_id IS DISTINCT FROM NEW.payout_recipient_user_id OR OLD.payout_position IS DISTINCT FROM NEW.payout_position THEN
      v_type := 'recipient_changed';
    ELSIF OLD.status IS DISTINCT FROM NEW.status THEN
      v_type := 'cycle_status_changed';
    ELSIF OLD.due_date IS DISTINCT FROM NEW.due_date OR OLD.grace_ends_at IS DISTINCT FROM NEW.grace_ends_at THEN
      v_type := 'cycle_dates_changed';
    ELSE
      RETURN NULL;   -- nothing tracked changed
    END IF;
  END IF;

  v_fail_closed := (v_type <> 'cycle_status_changed');
  v_attempted := jsonb_build_object('event_type', v_type, 'entity_id', r.id, 'detail', jsonb_build_object('stage', 'derivation_incomplete', 'tg_op', TG_OP));

  BEGIN
  IF TG_OP <> 'INSERT' THEN v_old := public.gse_cycle_tracked(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN v_new := public.gse_cycle_tracked(NEW); END IF;
  FOR v_k IN SELECT jsonb_object_keys(COALESCE(v_new, v_old)) LOOP
    IF (v_old -> v_k) IS DISTINCT FROM (v_new -> v_k) THEN
      v_changes := v_changes || jsonb_build_object(v_k, jsonb_build_object('old', v_old -> v_k, 'new', v_new -> v_k));
    END IF;
  END LOOP;
  IF TG_OP = 'UPDATE' AND v_changes = '{}'::jsonb THEN RETURN NULL; END IF;

  SELECT gr.rotation_number INTO v_rotation FROM public.group_rotations gr WHERE gr.group_id = r.group_id ORDER BY gr.rotation_number DESC LIMIT 1;
  IF v_type = 'cycle_status_changed' AND v_new_status = 'completed' THEN
    SELECT t.id INTO v_payout_tx FROM public.transactions t WHERE t.idempotency_key = 'group-payout-' || r.group_id::text || '-cycle-' || r.cycle_number::text;
    IF v_payout_tx IS NULL THEN v_detail := v_detail || jsonb_build_object('payout_tx', 'deferred'); END IF;
  END IF;
  v_detail := v_detail || jsonb_build_object('request_role', current_setting('role', true));
  v_attempted := jsonb_build_object('event_type', v_type, 'entity_id', r.id, 'changes', v_changes, 'after', v_new);

    INSERT INTO public.group_schedule_events
      (entity, entity_id, group_id, cycle_number, rotation_number, event_type, provenance,
       old_recipient_user_id, new_recipient_user_id, old_payout_position, new_payout_position,
       old_due_date, new_due_date, old_grace_ends_at, new_grace_ends_at, old_status, new_status,
       payout_transaction_id, recorded_at, changes, after, detail)
    VALUES
      ('cycle', r.id, r.group_id, r.cycle_number, v_rotation, v_type, 'live',
       v_old_rec, v_new_rec, v_old_pos, v_new_pos, v_old_due, v_new_due, v_old_grace, v_new_grace, v_old_status, v_new_status,
       v_payout_tx, r.updated_at, v_changes, COALESCE(v_new, jsonb_build_object('deleted', true)), v_detail);
  EXCEPTION
    WHEN OTHERS THEN
      -- cancellations, timeouts and transaction-aborting conditions are never turned into a recorded failure
      IF public.evidence_is_abort_condition(SQLSTATE) THEN RAISE; END IF;
      PERFORM public.evidence_record_failure('group_cycles', r.id::text, TG_OP, SQLSTATE, SQLERRM, v_attempted, v_fail_closed);
  END;
  RETURN NULL;
END;
$function$;
CREATE OR REPLACE FUNCTION public.gse_capture_member()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_old jsonb; v_new jsonb;
  v_changes jsonb := '{}'::jsonb; v_k text; v_type text; v_rotation integer; v_detail jsonb := '{}'::jsonb; v_attempted jsonb; v_fail_closed boolean;
BEGIN
  IF OLD.payout_collected IS DISTINCT FROM NEW.payout_collected THEN
    v_type := CASE WHEN NEW.payout_collected THEN 'payout_recorded' ELSE 'payout_flags_cleared' END;
  ELSIF OLD.payout_position IS DISTINCT FROM NEW.payout_position THEN
    v_type := CASE WHEN NEW.payout_position IS NULL THEN 'position_cleared' ELSE 'position_assigned' END;
  ELSIF NEW.payout_collected IS NOT TRUE AND OLD.payout_collected IS NOT TRUE AND (NEW.payout_collected_at IS NULL AND NEW.payout_amount IS NULL) THEN
    v_type := 'payout_flags_cleared';
  ELSE
    v_type := 'payout_recorded';
  END IF;

  v_fail_closed := (v_type <> 'payout_recorded');
  v_attempted := jsonb_build_object('event_type', v_type, 'entity_id', NEW.id, 'detail', jsonb_build_object('stage', 'derivation_incomplete', 'tg_op', TG_OP));

  BEGIN
  v_old := public.gse_member_tracked(OLD); v_new := public.gse_member_tracked(NEW);
  FOR v_k IN SELECT jsonb_object_keys(v_new) LOOP
    IF (v_old -> v_k) IS DISTINCT FROM (v_new -> v_k) THEN
      v_changes := v_changes || jsonb_build_object(v_k, jsonb_build_object('old', v_old -> v_k, 'new', v_new -> v_k));
    END IF;
  END LOOP;
  IF v_changes = '{}'::jsonb THEN RETURN NULL; END IF;

  SELECT gr.rotation_number INTO v_rotation FROM public.group_rotations gr WHERE gr.group_id = NEW.group_id ORDER BY gr.rotation_number DESC LIMIT 1;
  IF v_type = 'payout_flags_cleared' AND v_rotation IS NOT NULL THEN
    v_detail := v_detail || jsonb_build_object('cleared_belongs_to_rotation', v_rotation - 1, 'note', 'rotation_number is the rotation in force when the reset ran (a renewal inserts the new rotation first)');
  END IF;
  IF v_type = 'payout_recorded' THEN v_detail := v_detail || jsonb_build_object('payout_tx', 'deferred'); END IF;
  v_detail := v_detail || jsonb_build_object('request_role', current_setting('role', true));
  v_attempted := jsonb_build_object('event_type', v_type, 'entity_id', NEW.id, 'changes', v_changes, 'after', v_new);

    INSERT INTO public.group_schedule_events
      (entity, entity_id, group_id, user_id, rotation_number, event_type, provenance,
       old_payout_position, new_payout_position, old_payout_collected, new_payout_collected,
       old_payout_collected_at, new_payout_collected_at, old_payout_amount, new_payout_amount, recorded_at, changes, after, detail)
    VALUES
      ('member', NEW.id, NEW.group_id, NEW.user_id, v_rotation, v_type, 'live',
       OLD.payout_position, NEW.payout_position, OLD.payout_collected, NEW.payout_collected,
       OLD.payout_collected_at, NEW.payout_collected_at, OLD.payout_amount, NEW.payout_amount, NEW.updated_at, v_changes, v_new, v_detail);
  EXCEPTION
    WHEN OTHERS THEN
      -- cancellations, timeouts and transaction-aborting conditions are never turned into a recorded failure
      IF public.evidence_is_abort_condition(SQLSTATE) THEN RAISE; END IF;
      PERFORM public.evidence_record_failure('group_members', NEW.id::text, TG_OP, SQLSTATE, SQLERRM, v_attempted, v_fail_closed);
  END;
  RETURN NULL;
END;
$function$;
CREATE OR REPLACE FUNCTION public.gse_cycle_tracked(c group_cycles)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object('payout_recipient_user_id', c.payout_recipient_user_id, 'payout_position', c.payout_position, 'status', c.status,
                            'due_date', public.evidence_ts(c.due_date), 'grace_ends_at', public.evidence_ts(c.grace_ends_at))
$function$;
CREATE OR REPLACE FUNCTION public.gse_member_tracked(m group_members)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object('payout_position', m.payout_position, 'payout_collected', m.payout_collected,
                            'payout_collected_at', public.evidence_ts(m.payout_collected_at), 'payout_amount', m.payout_amount)
$function$;
CREATE OR REPLACE FUNCTION public.guard_profile_test_origin()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN NEW.is_test_origin := false; RETURN NEW; END IF;      -- an account always starts as a real account; marking is a separate, audited act
  IF NEW.is_test_origin IS DISTINCT FROM OLD.is_test_origin AND COALESCE(current_setting('chiuba.test_origin_marking', true), '') <> 'on' THEN
    RAISE EXCEPTION 'the test-origin marker is system-controlled and cannot be changed here' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;
CREATE OR REPLACE FUNCTION public.guard_success_requires_ledger()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.status::text = 'success' AND OLD.status::text IS DISTINCT FROM 'success'
     AND NEW.transaction_type::text IN ('deposit', 'withdrawal', 'transfer', 'contribution', 'payout', 'airtime', 'data', 'bill', 'emergency_fund_disbursement', 'emergency_fund_repayment')
     AND NOT EXISTS (SELECT 1 FROM public.ledger_entries WHERE transaction_id = NEW.id) THEN
    RAISE EXCEPTION 'transaction % (%) cannot be marked successful: the ledger holds no entry for it', NEW.id, NEW.transaction_type USING ERRCODE = 'CG005';
  END IF;
  RETURN NEW;
END $function$;
CREATE OR REPLACE FUNCTION public.guard_test_origin_policy()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN RAISE EXCEPTION 'the test-origin policy row cannot be removed' USING ERRCODE = '42501'; END IF;
  IF NEW.allow_test_origin IS DISTINCT FROM OLD.allow_test_origin THEN
    NEW.changed_at := now();
    INSERT INTO public.audit_logs (action, entity_type, actor_type, outcome, source, reason, before_state, after_state)
    VALUES ('test_origin_policy_changed', 'test_origin_policy', 'system', 'succeeded', 'system', COALESCE(NEW.note, 'policy changed'),
            jsonb_build_object('allow_test_origin', OLD.allow_test_origin), jsonb_build_object('allow_test_origin', NEW.allow_test_origin));
  END IF;
  RETURN NEW;
END $function$;
CREATE OR REPLACE FUNCTION public.guard_transaction_for_movement(p_transaction_id uuid, p_expected_type text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE v_status text; v_type text; v_meta jsonb;
BEGIN
  SELECT status::text, transaction_type, coalesce(metadata, '{}'::jsonb) INTO v_status, v_type, v_meta
    FROM public.transactions WHERE id = p_transaction_id FOR UPDATE;               -- the lock is the whole point: held until the caller's transaction ends
  IF NOT FOUND THEN RAISE EXCEPTION 'transaction % not found', p_transaction_id USING ERRCODE = 'CG001'; END IF;
  IF p_expected_type IS NOT NULL AND v_type IS DISTINCT FROM p_expected_type THEN RAISE EXCEPTION 'transaction % is a % not a %', p_transaction_id, v_type, p_expected_type USING ERRCODE = 'CG002'; END IF;
  IF v_status NOT IN ('pending', 'processing') THEN RAISE EXCEPTION 'transaction % is % and cannot start a money movement', p_transaction_id, v_status USING ERRCODE = 'CG002'; END IF;
  IF coalesce((v_meta ->> 'requiresManualReview')::boolean, false) THEN RAISE EXCEPTION 'transaction % is held for manual review', p_transaction_id USING ERRCODE = 'CG003'; END IF;
  IF EXISTS (SELECT 1 FROM public.ledger_entries WHERE transaction_id = p_transaction_id) THEN RAISE EXCEPTION 'transaction % already moved money', p_transaction_id USING ERRCODE = 'CG004'; END IF;
END $function$;
CREATE OR REPLACE FUNCTION public.guard_transaction_status_transition()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF OLD.status = 'reversed' THEN
    RAISE EXCEPTION 'transaction % is reversed and its status can never change again (got %)', NEW.id, NEW.status USING ERRCODE = 'CG030';
  END IF;
  IF OLD.status = 'success' AND NEW.status IN ('pending', 'processing', 'failed') AND EXISTS (SELECT 1 FROM public.ledger_entries e WHERE e.transaction_id = NEW.id) THEN
    RAISE EXCEPTION 'transaction % moved money and is successful: it cannot become % (correct it with a reversal)', NEW.id, NEW.status USING ERRCODE = 'CG030';
  END IF;
  RETURN NEW;
END $function$;
CREATE OR REPLACE FUNCTION public.guard_transaction_test_origin()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- the marker comes from the initiating account, never from the caller
    NEW.is_test_origin := COALESCE((SELECT p.is_test_origin FROM public.profiles p WHERE p.user_id = NEW.initiated_by), false);
    IF NEW.is_test_origin AND NOT public.test_origin_allowed() THEN
      RAISE EXCEPTION 'test-origin instructions are not accepted in this environment' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.is_test_origin IS DISTINCT FROM OLD.is_test_origin AND COALESCE(current_setting('chiuba.test_origin_marking', true), '') <> 'on' THEN
    RAISE EXCEPTION 'the test-origin marker is system-controlled and cannot be changed here' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;
CREATE OR REPLACE FUNCTION public.guarded_process_emergency_fund_debt_voluntary_repayment(p_member_account_id uuid, p_ef_account_id uuid, p_transaction_id uuid, p_debt_id uuid, p_amount numeric, p_description text DEFAULT 'Emergency Fund debt repayment'::text)
 RETURNS TABLE(member_balance_before numeric, member_balance_after numeric, ef_balance_before numeric, ef_balance_after numeric, applied_amount numeric, debt_remaining_after numeric, debt_status_after text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
BEGIN
  PERFORM public.guard_transaction_for_movement(p_transaction_id, 'emergency_fund_repayment');
  RETURN QUERY SELECT * FROM public.process_emergency_fund_debt_voluntary_repayment(p_member_account_id, p_ef_account_id, p_transaction_id, p_debt_id, p_amount, p_description);
END $function$;
CREATE OR REPLACE FUNCTION public.guarded_process_group_contribution_split(p_sender_account_id uuid, p_pool_account_id uuid, p_ef_account_id uuid, p_transaction_id uuid, p_total_amount numeric, p_pool_amount numeric, p_ef_amount numeric, p_description text DEFAULT 'Group contribution'::text)
 RETURNS TABLE(sender_balance_before numeric, sender_balance_after numeric, pool_balance_before numeric, pool_balance_after numeric, ef_balance_before numeric, ef_balance_after numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
BEGIN
  PERFORM public.guard_transaction_for_movement(p_transaction_id, 'contribution');
  RETURN QUERY SELECT * FROM public.process_group_contribution_split(p_sender_account_id, p_pool_account_id, p_ef_account_id, p_transaction_id, p_total_amount, p_pool_amount, p_ef_amount, p_description);
END $function$;
CREATE OR REPLACE FUNCTION public.guarded_process_group_payout_with_debt_repayment(p_pool_account_id uuid, p_recipient_account_id uuid, p_ef_account_id uuid, p_transaction_id uuid, p_payout_amount numeric, p_debt_ids uuid[], p_description text DEFAULT 'Group payout'::text)
 RETURNS TABLE(pool_balance_before numeric, pool_balance_after numeric, recipient_balance_before numeric, recipient_balance_after numeric, ef_balance_before numeric, ef_balance_after numeric, recipient_net_amount numeric, total_deducted numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
BEGIN
  PERFORM public.guard_transaction_for_movement(p_transaction_id, 'payout');
  RETURN QUERY SELECT * FROM public.process_group_payout_with_debt_repayment(p_pool_account_id, p_recipient_account_id, p_ef_account_id, p_transaction_id, p_payout_amount, p_debt_ids, p_description);
END $function$;
CREATE OR REPLACE FUNCTION public.guarded_process_ledger_debit_first(p_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text DEFAULT NULL::text, p_reference_id uuid DEFAULT NULL::uuid, p_reference_type text DEFAULT NULL::text, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS TABLE(balance_before numeric, balance_after numeric, entry_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE v_type text;
BEGIN
  PERFORM public.guard_transaction_for_movement(p_transaction_id, NULL);          -- locks the transaction row; CG001 / CG002 / CG003 / CG004
  SELECT transaction_type INTO v_type FROM public.transactions WHERE id = p_transaction_id;   -- the row is locked: this cannot change under us
  IF v_type IS NULL OR v_type NOT IN ('withdrawal', 'airtime', 'data', 'bill') THEN
    RAISE EXCEPTION 'transaction % is a % and is not an outward payment that may start with a debit', p_transaction_id, coalesce(v_type, 'unknown') USING ERRCODE = 'CG002';
  END IF;
  RETURN QUERY SELECT * FROM public.process_ledger_debit(p_account_id, p_transaction_id, p_amount, p_description, p_reference_id, p_reference_type, p_metadata);
END $function$;
CREATE OR REPLACE FUNCTION public.guarded_process_wallet_transfer(p_sender_account_id uuid, p_recipient_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text DEFAULT 'Wallet transfer'::text)
 RETURNS TABLE(sender_balance_before numeric, sender_balance_after numeric, recipient_balance_before numeric, recipient_balance_after numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
BEGIN
  PERFORM public.guard_transaction_for_movement(p_transaction_id, NULL);   -- any type: this one primitive moves transfers, payouts without debts, Emergency Fund cover and suspense resolutions
  RETURN QUERY SELECT * FROM public.process_wallet_transfer(p_sender_account_id, p_recipient_account_id, p_transaction_id, p_amount, p_description);
END $function$;
CREATE OR REPLACE FUNCTION public.intelligence_activation_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE latest bigint;
BEGIN
  SELECT max(id) INTO latest FROM public.intelligence_activation_log WHERE consumer = NEW.consumer;
  IF latest IS DISTINCT FROM NEW.previous_id THEN
    RAISE EXCEPTION 'intelligence_activation_log: % has moved on (latest row %, you followed %); re-read and evaluate again', NEW.consumer, latest, NEW.previous_id USING ERRCODE = 'serialization_failure';
  END IF;
  RETURN NEW;
END $function$;
CREATE OR REPLACE FUNCTION public.invalidate_transaction_authorisations(p_user_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE n integer;
BEGIN
  UPDATE public.transaction_authorisations SET status = 'expired' WHERE user_id = p_user_id AND status IN ('challenge', 'authorised');
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$function$;
CREATE OR REPLACE FUNCTION public.is_wildcard_permissions(p jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT COALESCE(jsonb_typeof(p) = 'object' AND (p -> '*' = 'true'::jsonb OR p -> 'all' = 'true'::jsonb), false);
$function$;
CREATE OR REPLACE FUNCTION public.join_group_atomic(p_group_id uuid, p_user_id uuid, p_member_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_status public.groups.status%TYPE;
  v_current_count public.groups.current_member_count%TYPE;
  v_max_members public.groups.max_members%TYPE;
  v_existing_id uuid;
  v_existing_status text;
  v_active_rows integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  SELECT status, current_member_count, max_members
    INTO v_status, v_current_count, v_max_members
  FROM public.groups
  WHERE id = p_group_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;

  -- Past the activation boundary (or finished / dissolved): never reopened, for a first join or a rejoin.
  IF v_status::text IN ('active', 'paused', 'completed') THEN
    RETURN 'already_started';
  END IF;
  IF v_status::text <> 'forming' THEN
    RETURN 'not_accepting';
  END IF;

  -- A genuinely free seat: the stored count and the real rows must both be below the target.
  SELECT count(*) INTO v_active_rows
  FROM public.group_members
  WHERE group_id = p_group_id AND status::text = 'active';

  IF GREATEST(COALESCE(v_current_count, 0), v_active_rows) >= v_max_members THEN
    RETURN 'full';
  END IF;

  SELECT id, status::text INTO v_existing_id, v_existing_status
  FROM public.group_members
  WHERE group_id = p_group_id AND user_id = p_user_id
  LIMIT 1;

  IF FOUND AND v_existing_status <> 'left' THEN
    RETURN 'already_member';
  END IF;

  IF FOUND THEN
    UPDATE public.group_members
    SET status = 'active', role = 'member', joined_at = NOW(), left_at = NULL
    WHERE id = v_existing_id;
  ELSE
    INSERT INTO public.group_members (id, group_id, user_id, role, status, joined_at)
    VALUES (p_member_id, p_group_id, p_user_id, 'member', 'active', NOW());
  END IF;

  UPDATE public.groups
  SET current_member_count = COALESCE(current_member_count, 0) + 1
  WHERE id = p_group_id;

  RETURN 'ok';
END;
$function$;
CREATE OR REPLACE FUNCTION public.leave_group_with_succession_atomic(p_group_id uuid, p_leaving_member_id uuid, p_successor_member_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_leaving_role public.group_members.role%TYPE;
  v_leaving_status public.group_members.status%TYPE;
  v_successor_group public.group_members.group_id%TYPE;
  v_successor_status public.group_members.status%TYPE;
  v_current_count public.groups.current_member_count%TYPE;
BEGIN
  SELECT current_member_count INTO v_current_count
  FROM public.groups WHERE id = p_group_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;

  SELECT role, status INTO v_leaving_role, v_leaving_status
  FROM public.group_members WHERE id = p_leaving_member_id FOR UPDATE;

  IF NOT FOUND OR v_leaving_role::text <> 'leader' OR v_leaving_status::text <> 'active' THEN
    RETURN 'leaving_not_leader';
  END IF;

  SELECT group_id, status INTO v_successor_group, v_successor_status
  FROM public.group_members WHERE id = p_successor_member_id FOR UPDATE;

  IF NOT FOUND OR v_successor_group <> p_group_id
     OR v_successor_status::text <> 'active'
     OR p_successor_member_id = p_leaving_member_id THEN
    RETURN 'successor_not_eligible';
  END IF;

  UPDATE public.group_members SET role = 'leader' WHERE id = p_successor_member_id;
  UPDATE public.group_members
    SET status = 'left', role = 'member', left_at = NOW()
    WHERE id = p_leaving_member_id;

  UPDATE public.groups
    SET current_member_count = GREATEST(COALESCE(v_current_count, 1) - 1, 0)
    WHERE id = p_group_id;

  RETURN 'ok';
END;
$function$;
CREATE OR REPLACE FUNCTION public.link_decision_snapshots(p_from uuid, p_to uuid, p_type text, p_note text DEFAULT NULL::text, p_actor uuid DEFAULT NULL::uuid)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE v_id bigint;
BEGIN
  INSERT INTO public.decision_snapshot_links (from_snapshot_id, to_snapshot_id, link_type, note, actor_id) VALUES (p_from, p_to, p_type, p_note, p_actor) RETURNING id INTO v_id;
  RETURN v_id;
END $function$;
CREATE OR REPLACE FUNCTION public.list_stale_capital_intelligence_accounts()
 RETURNS TABLE(account_id uuid)
 LANGUAGE sql
 STABLE
AS $function$
  SELECT a.id
  FROM accounts a
  JOIN ledger_entries le ON le.account_id = a.id
  LEFT JOIN capital_intelligence_cursor c ON c.account_id = a.id
  WHERE a.owner_type = 'user' AND a.account_status = 'active'
  GROUP BY a.id, c.last_processed_entry_created_at
  HAVING max(le.created_at) > COALESCE(c.last_processed_entry_created_at, '-infinity'::timestamptz);
$function$;
CREATE OR REPLACE FUNCTION public.mark_account_test_origin(p_user_id uuid, p_reason text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_marked boolean;
BEGIN
  IF NOT public.test_origin_allowed() THEN RAISE EXCEPTION 'test-origin accounts are not allowed in this environment' USING ERRCODE = '42501'; END IF;
  IF COALESCE(btrim(p_reason), '') = '' THEN RAISE EXCEPTION 'a reason is required to mark an account as test-origin' USING ERRCODE = '22023'; END IF;
  SELECT is_test_origin INTO v_marked FROM public.profiles WHERE user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such account' USING ERRCODE = '02000'; END IF;
  IF v_marked THEN RETURN false; END IF;                                          -- already marked: nothing to do
  IF EXISTS (SELECT 1 FROM public.transactions t WHERE t.initiated_by = p_user_id)
     OR EXISTS (SELECT 1 FROM public.ledger_entries e JOIN public.accounts a ON a.id = e.account_id WHERE a.owner_id = p_user_id) THEN
    RAISE EXCEPTION 'an account that already has money history cannot be re-marked as test-origin' USING ERRCODE = '42501';
  END IF;
  PERFORM set_config('chiuba.test_origin_marking', 'on', true);
  UPDATE public.profiles SET is_test_origin = true WHERE user_id = p_user_id;
  PERFORM set_config('chiuba.test_origin_marking', 'off', true);
  INSERT INTO public.audit_logs (action, user_id, entity_type, entity_id, actor_type, outcome, source, reason, after_state)
  VALUES ('test_origin_marked', p_user_id, 'profile', p_user_id, 'system', 'succeeded', 'system', p_reason, jsonb_build_object('is_test_origin', true));
  RETURN true;
END $function$;
CREATE OR REPLACE FUNCTION public.mark_transaction_authorised(p_auth_id uuid, p_user_id uuid, p_session_id uuid, p_device_id uuid, p_method text, p_tx_pin_version integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE r public.transaction_authorisations%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.transaction_authorisations WHERE id = p_auth_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF r.session_id <> p_session_id OR r.device_id <> p_device_id THEN RETURN jsonb_build_object('outcome', 'wrong_context'); END IF;
  IF r.status <> 'challenge' THEN RETURN jsonb_build_object('outcome', 'not_pending', 'status', r.status); END IF;
  IF r.expires_at < now() THEN UPDATE public.transaction_authorisations SET status = 'expired' WHERE id = r.id; RETURN jsonb_build_object('outcome', 'expired'); END IF;
  UPDATE public.transaction_authorisations SET status = 'authorised', method = p_method, tx_pin_version = p_tx_pin_version, authorised_at = now(), expires_at = now() + interval '120 seconds' WHERE id = r.id;
  RETURN jsonb_build_object('outcome', 'authorised', 'expires_at', now() + interval '120 seconds');
END;
$function$;
CREATE OR REPLACE FUNCTION public.money_integrity_report(p_overdue_minutes integer DEFAULT 60, p_sample integer DEFAULT 10, p_exclude_test_fixtures boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  overdue interval := make_interval(mins => GREATEST(p_overdue_minutes, 1));
  lim integer := LEAST(GREATEST(p_sample, 0), 50);
  r jsonb := '{}'::jsonb;
  v_bal jsonb; v_arith bigint; v_chain bigint; v_dup bigint; v_orphan bigint; v_last bigint;
  v_swl jsonb; v_fnm jsonb; v_rnc jsonb; v_pwl jsonb; v_overdue jsonb; v_unknown bigint; v_dupkey bigint; v_dupref bigint;
  v_ef jsonb; v_susp jsonb; v_rec jsonb; v_by_status jsonb; blocking text[] := ARRAY[]::text[];
  n bigint;
BEGIN
  -- ledger against balances
  WITH net AS (SELECT account_id, sum(CASE WHEN entry_type = 'credit' THEN amount ELSE -amount END) n FROM public.ledger_entries GROUP BY account_id),
       d AS (SELECT a.id, a.account_type::text AS t, a.balance, COALESCE(n.n, 0) AS ledger_net FROM public.accounts a LEFT JOIN net n ON n.account_id = a.id WHERE (NOT p_exclude_test_fixtures OR (a.owner_id NOT IN (SELECT user_id FROM public.profiles WHERE (full_name ILIKE 'ZZ_TEST%' OR is_test_origin)) AND a.owner_id NOT IN (SELECT id FROM public.groups WHERE name ILIKE 'ZZ_TEST%'))) AND a.balance <> COALESCE(n.n, 0))
  SELECT jsonb_build_object('accounts_diverging', count(*), 'total_difference', COALESCE(sum(balance - ledger_net), 0),
           'sample', COALESCE((SELECT jsonb_agg(jsonb_build_object('account_id', id, 'type', t, 'balance', balance, 'ledger_net', ledger_net)) FROM (SELECT * FROM d ORDER BY abs(balance - ledger_net) DESC LIMIT lim) x), '[]'::jsonb))
    INTO v_bal FROM d;
  SELECT count(*) INTO v_last FROM (SELECT DISTINCT ON (e.account_id) e.account_id, e.balance_after FROM public.ledger_entries e ORDER BY e.account_id, e.created_at DESC, e.id DESC) l JOIN public.accounts a ON a.id = l.account_id WHERE (NOT p_exclude_test_fixtures OR (a.owner_id NOT IN (SELECT user_id FROM public.profiles WHERE (full_name ILIKE 'ZZ_TEST%' OR is_test_origin)) AND a.owner_id NOT IN (SELECT id FROM public.groups WHERE name ILIKE 'ZZ_TEST%'))) AND a.balance <> l.balance_after;
  SELECT count(*) INTO v_arith FROM public.ledger_entries e JOIN public.accounts sa ON sa.id = e.account_id WHERE (NOT p_exclude_test_fixtures OR (sa.owner_id NOT IN (SELECT user_id FROM public.profiles WHERE (full_name ILIKE 'ZZ_TEST%' OR is_test_origin)) AND sa.owner_id NOT IN (SELECT id FROM public.groups WHERE name ILIKE 'ZZ_TEST%'))) AND e.balance_after <> e.balance_before + CASE WHEN e.entry_type = 'credit' THEN e.amount ELSE -e.amount END;
  SELECT count(*) INTO v_chain FROM (SELECT x.previous_hash, lag(x.entry_hash) OVER (PARTITION BY x.account_id ORDER BY x.created_at, x.id) ph, row_number() OVER (PARTITION BY x.account_id ORDER BY x.created_at, x.id) rn FROM public.ledger_entries x JOIN public.accounts sa ON sa.id = x.account_id WHERE (NOT p_exclude_test_fixtures OR (sa.owner_id NOT IN (SELECT user_id FROM public.profiles WHERE (full_name ILIKE 'ZZ_TEST%' OR is_test_origin)) AND sa.owner_id NOT IN (SELECT id FROM public.groups WHERE name ILIKE 'ZZ_TEST%')))) c WHERE c.rn > 1 AND c.previous_hash IS DISTINCT FROM c.ph;
  SELECT count(*) INTO v_dup FROM (SELECT e.transaction_id, e.account_id, e.entry_type FROM public.ledger_entries e JOIN public.accounts sa ON sa.id = e.account_id WHERE (NOT p_exclude_test_fixtures OR (sa.owner_id NOT IN (SELECT user_id FROM public.profiles WHERE (full_name ILIKE 'ZZ_TEST%' OR is_test_origin)) AND sa.owner_id NOT IN (SELECT id FROM public.groups WHERE name ILIKE 'ZZ_TEST%'))) GROUP BY 1, 2, 3 HAVING count(*) > 1) d;
  SELECT count(*) INTO v_orphan FROM public.ledger_entries e LEFT JOIN public.transactions t ON t.id = e.transaction_id WHERE t.id IS NULL;

  -- transactions against the ledger
  WITH tl AS (SELECT t.id, t.transaction_type tt, t.status::text st, t.total_amount amt, t.created_at,
                     (SELECT count(*) FROM public.ledger_entries e WHERE e.transaction_id = t.id) ne,
                     (SELECT COALESCE(sum(CASE WHEN e.entry_type = 'credit' THEN e.amount ELSE -e.amount END), 0) FROM public.ledger_entries e WHERE e.transaction_id = t.id) net,
                     t.metadata
                FROM public.transactions t WHERE NOT p_exclude_test_fixtures OR t.initiated_by IS NULL OR t.initiated_by NOT IN (SELECT user_id FROM public.profiles WHERE (full_name ILIKE 'ZZ_TEST%' OR is_test_origin)))
  SELECT
    (SELECT jsonb_build_object('count', COALESCE(sum(c), 0), 'by_type', COALESCE(jsonb_object_agg(tt, c) FILTER (WHERE tt IS NOT NULL), '{}'::jsonb), 'sample', COALESCE((SELECT jsonb_agg(id) FROM (SELECT id FROM tl WHERE st IN ('success') AND ne = 0 ORDER BY created_at DESC LIMIT lim) q), '[]'::jsonb)) FROM (SELECT tt, count(*) c FROM tl WHERE st = 'success' AND ne = 0 GROUP BY tt) g),
    (SELECT jsonb_build_object('count', count(*), 'sample', COALESCE(jsonb_agg(id) FILTER (WHERE rn <= lim), '[]'::jsonb)) FROM (SELECT id, row_number() OVER (ORDER BY created_at DESC) rn FROM tl WHERE st = 'failed' AND ne > 0 AND net <> 0) q),
    (SELECT jsonb_build_object('count', count(*), 'amount', COALESCE(sum(-net), 0), 'sample', COALESCE(jsonb_agg(id) FILTER (WHERE rn <= lim), '[]'::jsonb)) FROM (SELECT id, net, row_number() OVER (ORDER BY created_at DESC) rn FROM tl WHERE st = 'reversed' AND net < 0 AND net + (SELECT COALESCE(sum(e.amount), 0) FROM public.ledger_entries e WHERE e.entry_type = 'credit' AND (e.reference_id = tl.id OR e.transaction_id IN (SELECT x.id FROM public.transactions x WHERE x.metadata->>'originalTransactionId' = tl.id::text))) < 0) q),
    (SELECT jsonb_build_object('count', count(*), 'amount', COALESCE(sum(amt), 0), 'sample', COALESCE(jsonb_agg(id) FILTER (WHERE rn <= lim), '[]'::jsonb)) FROM (SELECT id, amt, row_number() OVER (ORDER BY created_at) rn FROM tl WHERE st IN ('pending', 'processing') AND ne > 0 AND created_at < now() - overdue) q),
    (SELECT jsonb_build_object('count', count(*), 'oldest_minutes', COALESCE(floor(extract(epoch FROM (now() - min(created_at))) / 60), 0), 'by_type', COALESCE((SELECT jsonb_object_agg(tt, c) FROM (SELECT tt, count(*) c FROM tl WHERE st IN ('pending', 'processing') AND created_at < now() - overdue GROUP BY tt) g), '{}'::jsonb)) FROM tl WHERE st IN ('pending', 'processing') AND created_at < now() - overdue),
    (SELECT count(*) FROM tl WHERE st IN ('pending', 'processing') AND COALESCE(metadata->>'providerOutcome', '') = 'unknown'),
    (SELECT COALESCE(jsonb_object_agg(st, c), '{}'::jsonb) FROM (SELECT st, count(*) c FROM tl GROUP BY st) g)
  INTO v_swl, v_fnm, v_rnc, v_pwl, v_overdue, v_unknown, v_by_status;
  SELECT count(*) INTO v_dupkey FROM (SELECT idempotency_key FROM public.transactions WHERE idempotency_key IS NOT NULL GROUP BY 1 HAVING count(*) > 1) d;
  SELECT count(*) INTO v_dupref FROM (SELECT provider, provider_reference FROM public.payment_references WHERE provider_reference IS NOT NULL GROUP BY 1, 2 HAVING count(*) > 1) d;

  -- Emergency Fund debts must be backed by a real disbursement and agree with their repayments
  SELECT jsonb_build_object(
    'debts', (SELECT count(*) FROM public.group_emergency_fund_debts),
    'unproven_disbursement', (SELECT count(*) FROM public.group_emergency_fund_debts d WHERE d.disbursement_transaction_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.ledger_entries e WHERE e.transaction_id = d.disbursement_transaction_id)),
    'repaid_vs_repayments_mismatch', (SELECT count(*) FROM (SELECT d.id FROM public.group_emergency_fund_debts d LEFT JOIN public.group_emergency_fund_debt_repayments r ON r.debt_id = d.id GROUP BY d.id, d.repaid_amount HAVING d.repaid_amount <> COALESCE(sum(r.amount), 0)) x),
    'repayments_without_ledger', (SELECT count(*) FROM public.group_emergency_fund_debt_repayments r WHERE r.transaction_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.ledger_entries e WHERE e.transaction_id = r.transaction_id)))
  INTO v_ef;

  -- Suspense: money held for a sender nobody has matched
  SELECT jsonb_build_object('balance', COALESCE((SELECT sum(balance) FROM public.accounts WHERE account_type = 'suspense'), 0),
    'held_credits', (SELECT count(*) FROM public.ledger_entries e JOIN public.accounts a ON a.id = e.account_id AND a.account_type = 'suspense' WHERE e.entry_type = 'credit'),
    'oldest_credit_hours', (SELECT COALESCE(floor(extract(epoch FROM (now() - min(e.created_at))) / 3600), 0) FROM public.ledger_entries e JOIN public.accounts a ON a.id = e.account_id AND a.account_type = 'suspense' WHERE e.entry_type = 'credit'))
  INTO v_susp;

  -- reconciliation: has it run recently and what is open
  SELECT jsonb_build_object('last_completed_run', (SELECT max(completed_at) FROM public.reconciliation_runs WHERE status = 'completed'),
    'hours_since_last_completed_run', (SELECT floor(extract(epoch FROM (now() - max(completed_at))) / 3600) FROM public.reconciliation_runs WHERE status = 'completed'),
    'open_findings', (SELECT count(*) FROM public.reconciliation_mismatches WHERE NOT resolved),
    'open_by_severity', COALESCE((SELECT jsonb_object_agg(severity, c) FROM (SELECT severity, count(*) c FROM public.reconciliation_mismatches WHERE NOT resolved GROUP BY 1) g), '{}'::jsonb),
    'oldest_open_finding_days', (SELECT floor(extract(epoch FROM (now() - min(created_at))) / 86400) FROM public.reconciliation_mismatches WHERE NOT resolved))
  INTO v_rec;

  -- what needs a person (a non-zero count on any of these)
  IF (v_bal->>'accounts_diverging')::bigint > 0 THEN blocking := array_append(blocking, 'balance_differs_from_ledger'); END IF;
  IF v_last > 0 THEN blocking := array_append(blocking, 'balance_differs_from_last_entry'); END IF;
  IF v_arith > 0 THEN blocking := array_append(blocking, 'entry_arithmetic_broken'); END IF;
  IF v_chain > 0 THEN blocking := array_append(blocking, 'hash_chain_broken'); END IF;
  IF v_dup > 0 THEN blocking := array_append(blocking, 'duplicate_ledger_postings'); END IF;
  IF v_orphan > 0 THEN blocking := array_append(blocking, 'ledger_entry_without_transaction'); END IF;
  IF (v_swl->>'count')::bigint > 0 THEN blocking := array_append(blocking, 'success_without_ledger'); END IF;
  IF (v_fnm->>'count')::bigint > 0 THEN blocking := array_append(blocking, 'failed_transaction_with_net_movement'); END IF;
  IF (v_rnc->>'count')::bigint > 0 THEN blocking := array_append(blocking, 'reversed_without_full_compensation'); END IF;
  IF (v_pwl->>'count')::bigint > 0 THEN blocking := array_append(blocking, 'overdue_pending_with_ledger_entries'); END IF;
  IF (v_overdue->>'count')::bigint > 0 THEN blocking := array_append(blocking, 'overdue_pending_transactions'); END IF;
  IF v_unknown > 0 THEN blocking := array_append(blocking, 'unknown_provider_outcomes'); END IF;
  IF v_dupkey > 0 THEN blocking := array_append(blocking, 'duplicate_idempotency_keys'); END IF;
  IF v_dupref > 0 THEN blocking := array_append(blocking, 'duplicate_provider_references'); END IF;
  IF (v_ef->>'unproven_disbursement')::bigint > 0 THEN blocking := array_append(blocking, 'ef_debt_without_proven_disbursement'); END IF;
  IF (v_ef->>'repaid_vs_repayments_mismatch')::bigint > 0 THEN blocking := array_append(blocking, 'ef_repaid_amount_differs_from_repayments'); END IF;
  IF (v_ef->>'repayments_without_ledger')::bigint > 0 THEN blocking := array_append(blocking, 'ef_repayment_without_ledger'); END IF;
  IF (v_susp->>'balance')::bigint <> 0 THEN blocking := array_append(blocking, 'suspense_balance_held'); END IF;
  IF v_rec->>'hours_since_last_completed_run' IS NULL OR (v_rec->>'hours_since_last_completed_run')::numeric > 36 THEN blocking := array_append(blocking, 'reconciliation_not_run_in_36h'); END IF;
  IF (v_rec->>'open_findings')::bigint > 0 THEN blocking := array_append(blocking, 'open_reconciliation_findings'); END IF;

  SELECT count(*) INTO n FROM public.ledger_entries;
  RETURN jsonb_build_object('generated_at', now(), 'scope', jsonb_build_object('exclude_test_fixtures', p_exclude_test_fixtures, 'overdue_minutes', p_overdue_minutes),
    'ledger', jsonb_build_object('entries', n, 'accounts_checked', (SELECT count(*) FROM public.accounts sa WHERE (NOT p_exclude_test_fixtures OR (sa.owner_id NOT IN (SELECT user_id FROM public.profiles WHERE (full_name ILIKE 'ZZ_TEST%' OR is_test_origin)) AND sa.owner_id NOT IN (SELECT id FROM public.groups WHERE name ILIKE 'ZZ_TEST%')))), 'balance_vs_ledger', v_bal, 'balance_vs_last_entry', v_last, 'entry_arithmetic_breaks', v_arith, 'hash_chain_breaks', v_chain, 'duplicate_postings', v_dup, 'entries_without_transaction', v_orphan),
    'transactions', jsonb_build_object('by_status', v_by_status, 'success_without_ledger', v_swl, 'failed_with_net_movement', v_fnm, 'reversed_not_compensated', v_rnc, 'pending_with_ledger_entries_overdue', v_pwl, 'overdue_pending', v_overdue, 'unknown_provider_outcome', v_unknown, 'duplicate_idempotency_keys', v_dupkey, 'duplicate_provider_references', v_dupref),
    'emergency_fund', v_ef, 'suspense', v_susp, 'reconciliation', v_rec,
    'needs_attention', to_jsonb(blocking), 'verdict', CASE WHEN cardinality(blocking) = 0 THEN 'clean' ELSE 'attention' END);
END;
$function$;
CREATE OR REPLACE FUNCTION public.notify_event()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  perform pg_notify('analytics_events_channel', new.id::text);
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION public.open_account_recovery_case(p_user_id uuid, p_kind text, p_session_id uuid, p_device_id uuid, p_established boolean, p_admin uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE r public.account_recovery_cases%ROWTYPE; v_new uuid;
BEGIN
  IF p_kind NOT IN ('forgot_pin', 'lost_number', 'forgot_transaction_pin') THEN RETURN jsonb_build_object('outcome', 'invalid_kind'); END IF;
  UPDATE public.account_recovery_cases SET status = 'expired' WHERE user_id = p_user_id AND kind = p_kind AND status = 'pending' AND expires_at < now();
  UPDATE public.account_recovery_cases SET status = 'expired' WHERE user_id = p_user_id AND kind = p_kind AND status = 'approved' AND approval_valid_until < now();
  SELECT * INTO r FROM public.account_recovery_cases WHERE user_id = p_user_id AND kind = p_kind AND status IN ('pending', 'approved');
  IF FOUND THEN RETURN jsonb_build_object('outcome', 'existing', 'case_id', r.id, 'status', r.status); END IF;
  IF EXISTS (SELECT 1 FROM public.account_recovery_cases WHERE user_id = p_user_id AND kind = p_kind AND status = 'rejected' AND decided_at > now() - interval '24 hours') THEN
    RETURN jsonb_build_object('outcome', 'recently_rejected');
  END IF;
  INSERT INTO public.account_recovery_cases (user_id, kind, opened_by_admin, session_id, device_id, device_established_in_session, required_approvals, expires_at, phone_at_open)
  VALUES (p_user_id, p_kind, p_admin, p_session_id, p_device_id, COALESCE(p_established, false), CASE WHEN p_kind = 'lost_number' THEN 2 ELSE 1 END, now() + interval '7 days',
          (SELECT phone_number FROM public.users WHERE id = p_user_id))
  RETURNING id INTO v_new;
  INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
  VALUES ('account_recovery_opened', p_user_id, v_new, 'account_recovery_case', jsonb_build_object('kind', p_kind, 'by_admin', p_admin, 'device_established_in_session', COALESCE(p_established, false)), now());
  RETURN jsonb_build_object('outcome', 'opened', 'case_id', v_new, 'status', 'pending');
END;
$function$;
CREATE OR REPLACE FUNCTION public.open_lost_number_request(p_user_id uuid, p_replacement text, p_identity_match boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE r public.account_recovery_cases%ROWTYPE; v_id uuid; v_phone text; v_open jsonb; v_recent integer;
BEGIN
  IF p_replacement IS NULL OR p_replacement !~ '^\+234[0-9]{10}$' THEN RETURN jsonb_build_object('outcome', 'invalid_replacement'); END IF;
  SELECT phone_number INTO v_phone FROM public.users WHERE id = p_user_id;
  IF v_phone IS NULL THEN RETURN jsonb_build_object('outcome', 'no_account'); END IF;
  IF v_phone = p_replacement THEN RETURN jsonb_build_object('outcome', 'same_number'); END IF;
  IF EXISTS (SELECT 1 FROM public.users WHERE phone_number IN (p_replacement, replace(p_replacement, '+', '')) AND id <> p_user_id)
     OR EXISTS (SELECT 1 FROM public.profiles WHERE phone_number IN (p_replacement, replace(p_replacement, '+', '')) AND user_id <> p_user_id) THEN
    RETURN jsonb_build_object('outcome', 'replacement_in_use');
  END IF;
  SELECT count(*) INTO v_recent FROM public.account_recovery_cases WHERE user_id = p_user_id AND kind = 'lost_number' AND opened_by_admin IS NULL AND opened_at > now() - interval '24 hours';
  SELECT * INTO r FROM public.account_recovery_cases WHERE user_id = p_user_id AND kind = 'lost_number' AND status IN ('pending', 'approved') FOR UPDATE;
  IF FOUND THEN
    IF r.status = 'pending' AND jsonb_array_length(r.approvals) = 0 AND r.completion_state IS NULL THEN
      UPDATE public.account_recovery_cases SET replacement_phone = p_replacement, replacement_verified_at = now(), checks = checks || jsonb_build_object('identity_number_matches', COALESCE(p_identity_match, false)) WHERE id = r.id;
    ELSIF r.replacement_phone IS NULL AND r.completion_state IS NULL THEN
      UPDATE public.account_recovery_cases SET replacement_phone = p_replacement, replacement_verified_at = now() WHERE id = r.id;     -- a staff-opened case learns the verified number
    END IF;
    RETURN jsonb_build_object('outcome', 'existing', 'case_id', r.id, 'status', r.status);
  END IF;
  IF v_recent >= 3 THEN RETURN jsonb_build_object('outcome', 'rate_limited'); END IF;
  IF EXISTS (SELECT 1 FROM public.account_recovery_cases WHERE user_id = p_user_id AND kind = 'lost_number' AND status = 'rejected' AND decided_at > now() - interval '24 hours') THEN
    RETURN jsonb_build_object('outcome', 'recently_rejected');
  END IF;
  v_open := public.open_account_recovery_case(p_user_id, 'lost_number', NULL, NULL, false, NULL);
  v_id := (v_open->>'case_id')::uuid;
  UPDATE public.account_recovery_cases SET replacement_phone = p_replacement, replacement_verified_at = now(), checks = checks || jsonb_build_object('identity_number_matches', COALESCE(p_identity_match, false)) WHERE id = v_id;
  INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
  VALUES ('lost_number_requested', p_user_id, v_id, 'account_recovery_case', jsonb_build_object('replacement_masked', left(p_replacement, 4) || '******' || right(p_replacement, 3), 'identity_number_matches', COALESCE(p_identity_match, false)), now());
  RETURN jsonb_build_object('outcome', 'opened', 'case_id', v_id, 'status', 'pending');
END;
$function$;
CREATE OR REPLACE FUNCTION public.ops_balances()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
  WITH test_users AS (SELECT user_id FROM profiles WHERE (full_name ILIKE 'ZZ_TEST%' OR is_test_origin)),
  b AS (SELECT account_type, balance, owner_id FROM accounts WHERE account_status = 'active')
  SELECT jsonb_build_object(
    'byType', COALESCE((SELECT jsonb_object_agg(account_type, jsonb_build_object('accounts', n, 'balance', s))
                        FROM (SELECT account_type, count(*) AS n, COALESCE(sum(balance), 0) AS s FROM b GROUP BY 1) x), '{}'::jsonb),
    'userWallets', jsonb_build_object(
      'accounts', (SELECT count(*) FROM b WHERE account_type = 'user_main' AND owner_id NOT IN (SELECT user_id FROM test_users)),
      'balance',  COALESCE((SELECT sum(balance) FROM b WHERE account_type = 'user_main' AND owner_id NOT IN (SELECT user_id FROM test_users)), 0))
  )
$function$;
CREATE OR REPLACE FUNCTION public.ops_cohort_matrix(p_months integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
  WITH test_users AS (SELECT user_id FROM profiles WHERE (full_name ILIKE 'ZZ_TEST%' OR is_test_origin)),
  c AS (
    SELECT user_id, date_trunc('month', timezone('Africa/Lagos', created_at)) AS m FROM profiles
    WHERE timezone('Africa/Lagos', created_at) >= date_trunc('month', timezone('Africa/Lagos', now())) - make_interval(months => p_months - 1)
      AND user_id NOT IN (SELECT user_id FROM test_users)
  ),
  a AS (
    SELECT initiated_by AS uid, date_trunc('month', timezone('Africa/Lagos', created_at)) AS am FROM transactions
    WHERE status = 'success' AND transaction_type = ANY (ops_tpv_types()) AND initiated_by IS NOT NULL
      AND initiated_by IN (SELECT user_id FROM c)
    GROUP BY 1, 2
  ),
  sizes AS (SELECT m, count(*) AS size FROM c GROUP BY m),
  act AS (
    SELECT c.m, ((extract(year FROM a.am) - extract(year FROM c.m)) * 12 + (extract(month FROM a.am) - extract(month FROM c.m)))::int AS k, count(*) AS n
    FROM c JOIN a ON a.uid = c.user_id AND a.am >= c.m GROUP BY 1, 2
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'cohort', to_char(s.m, 'YYYY-MM'), 'size', s.size,
    'active', COALESCE((SELECT jsonb_object_agg(k::text, n) FROM act WHERE act.m = s.m), '{}'::jsonb)
  ) ORDER BY s.m), '[]'::jsonb) FROM sizes s
$function$;
CREATE OR REPLACE FUNCTION public.ops_daily_series(p_from_date date, p_to_date date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
  WITH test_users AS (SELECT user_id FROM profiles WHERE (full_name ILIKE 'ZZ_TEST%' OR is_test_origin)),
  days AS (SELECT d::date AS day FROM generate_series(p_from_date, p_to_date, interval '1 day') d),
  bounds AS (SELECT day, (day::timestamp AT TIME ZONE 'Africa/Lagos') AS s, ((day + 1)::timestamp AT TIME ZONE 'Africa/Lagos') AS e FROM days),
  op AS (SELECT id FROM accounts WHERE account_type = 'chiuba_operating' AND account_status = 'active' LIMIT 1)
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'date', to_char(b.day, 'YYYY-MM-DD'),
    'tpv', (SELECT COALESCE(sum(total_amount), 0) FROM transactions t WHERE t.created_at >= b.s AND t.created_at < b.e AND t.status = 'success' AND t.transaction_type = ANY (ops_tpv_types()) AND (t.initiated_by IS NULL OR t.initiated_by NOT IN (SELECT user_id FROM test_users))),
    'transactions', (SELECT count(*) FROM transactions t WHERE t.created_at >= b.s AND t.created_at < b.e AND t.status = 'success' AND t.transaction_type = ANY (ops_tpv_types()) AND (t.initiated_by IS NULL OR t.initiated_by NOT IN (SELECT user_id FROM test_users))),
    'revenue', (SELECT COALESCE(sum(le.amount), 0) FROM transactions t JOIN ledger_entries le ON le.transaction_id = t.id AND le.entry_type = 'credit' JOIN op ON le.account_id = op.id
                WHERE t.transaction_type = 'fee' AND t.status = 'success' AND t.created_at >= b.s AND t.created_at < b.e AND (t.initiated_by IS NULL OR t.initiated_by NOT IN (SELECT user_id FROM test_users))),
    'newUsers', (SELECT count(*) FROM profiles p WHERE p.created_at >= b.s AND p.created_at < b.e AND p.user_id NOT IN (SELECT user_id FROM test_users))
  ) ORDER BY b.day), '[]'::jsonb) FROM bounds b
$function$;
CREATE OR REPLACE FUNCTION public.ops_group_summary(p_from timestamp with time zone, p_to timestamp with time zone, p_prev_from timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
  WITH g AS (SELECT id, name, status, created_at, updated_at, current_member_count, location FROM groups WHERE name NOT ILIKE 'ZZ%'),
  active_groups AS (
    SELECT g.id, g.current_member_count FROM g
    WHERE g.status = 'active' AND EXISTS (
      SELECT 1 FROM group_cycle_contributions c
      WHERE c.group_id = g.id AND c.status IN ('paid_on_time','paid_early','paid_late','recovered') AND c.paid_at >= p_to - interval '30 days')
  ),
  cyc AS (
    SELECT gc.group_id, gc.cycle_number, gc.status FROM group_cycles gc JOIN g ON g.id = gc.group_id
    WHERE gc.due_date >= p_from AND gc.due_date < p_to AND gc.due_date < now()
  ),
  contrib AS (
    SELECT c.status FROM group_cycle_contributions c JOIN cyc ON cyc.group_id = c.group_id AND cyc.cycle_number = c.cycle_number
  ),
  paid AS (
    SELECT c.group_id, t.total_amount, c.user_id FROM group_cycle_contributions c JOIN g ON g.id = c.group_id
    JOIN transactions t ON t.id = c.transaction_id AND t.status = 'success'
    WHERE c.paid_at >= p_from AND c.paid_at < p_to
  ),
  payouts AS (
    SELECT status::text AS status FROM transactions WHERE transaction_type = 'payout' AND created_at >= p_from AND created_at < p_to
  ),
  top_groups AS (
    SELECT p.group_id, g.name, g.current_member_count, sum(p.total_amount) AS volume, count(*) AS contributions
    FROM paid p JOIN g ON g.id = p.group_id GROUP BY 1, 2, 3 ORDER BY volume DESC LIMIT 10
  )
  SELECT jsonb_build_object(
    'activeGroups',        (SELECT count(*) FROM active_groups),
    'membersInActiveGroups', COALESCE((SELECT sum(current_member_count) FROM active_groups), 0),
    'groupsByStatus',      COALESCE((SELECT jsonb_object_agg(status, n) FROM (SELECT status, count(*) AS n FROM g GROUP BY status) s), '{}'::jsonb),
    'newGroups',           (SELECT count(*) FROM g WHERE created_at >= p_from AND created_at < p_to),
    'newGroupsPrev',       (SELECT count(*) FROM g WHERE created_at >= p_prev_from AND created_at < p_from),
    'newGroupsActivated',  (SELECT count(*) FROM g WHERE created_at >= p_from AND created_at < p_to AND status <> 'forming'),
    'contributionsOnTime', (SELECT count(*) FROM contrib WHERE status IN ('paid_on_time','paid_early')),
    'contributionsLate',   (SELECT count(*) FROM contrib WHERE status IN ('paid_late','recovered')),
    'contributionsMissed', (SELECT count(*) FROM contrib WHERE status = 'missed'),
    'contributionsOpen',   (SELECT count(*) FROM contrib WHERE status = 'pending'),
    'cyclesDue',           (SELECT count(*) FROM cyc),
    'cyclesCompleted',     (SELECT count(*) FROM cyc WHERE status = 'completed'),
    'contributionVolume',  COALESCE((SELECT sum(total_amount) FROM paid), 0),
    'contributionCount',   (SELECT count(*) FROM paid),
    'contributingMembers', (SELECT count(DISTINCT user_id) FROM paid),
    'completedInWindow',   (SELECT count(*) FROM g WHERE status = 'completed' AND updated_at >= p_from AND updated_at < p_to),
    'dissolvedInWindow',   (SELECT count(*) FROM g WHERE status = 'dissolved' AND updated_at >= p_from AND updated_at < p_to),
    'avgLifetimeDaysCompleted', (SELECT avg(extract(epoch FROM (updated_at - created_at)) / 86400.0) FROM g WHERE status = 'completed'),
    'avgLifetimeDaysDissolved', (SELECT avg(extract(epoch FROM (updated_at - created_at)) / 86400.0) FROM g WHERE status = 'dissolved'),
    'payoutsSucceeded',    (SELECT count(*) FROM payouts WHERE status = 'success'),
    'payoutsFailed',       (SELECT count(*) FROM payouts WHERE status = 'failed'),
    'payoutsPending',      (SELECT count(*) FROM payouts WHERE status = 'pending'),
    'locations',           COALESCE((SELECT jsonb_agg(jsonb_build_object('location', location, 'groups', n) ORDER BY n DESC)
                                     FROM (SELECT COALESCE(NULLIF(trim(location), ''), 'Not stated') AS location, count(*) AS n FROM g WHERE status IN ('active','forming') GROUP BY 1 ORDER BY n DESC LIMIT 10) l), '[]'::jsonb),
    'topGroups',           COALESCE((SELECT jsonb_agg(to_jsonb(tg) ORDER BY tg.volume DESC) FROM top_groups tg), '[]'::jsonb)
  )
$function$;
CREATE OR REPLACE FUNCTION public.ops_growth(p_from timestamp with time zone, p_to timestamp with time zone, p_prev_from timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
  WITH test_users AS (SELECT user_id FROM profiles WHERE (full_name ILIKE 'ZZ_TEST%' OR is_test_origin)),
  u AS (SELECT user_id, created_at FROM profiles WHERE user_id NOT IN (SELECT user_id FROM test_users)),
  first_dep AS (
    SELECT initiated_by AS uid, min(created_at) AS f FROM transactions
    WHERE transaction_type = 'deposit' AND status = 'success' AND initiated_by IS NOT NULL
      AND initiated_by NOT IN (SELECT user_id FROM test_users) GROUP BY 1
  ),
  first_tx AS (
    SELECT initiated_by AS uid, min(created_at) AS f FROM transactions
    WHERE transaction_type = ANY (ops_tpv_types()) AND status = 'success' AND initiated_by IS NOT NULL
      AND initiated_by NOT IN (SELECT user_id FROM test_users) GROUP BY 1
  )
  SELECT jsonb_build_object(
    'totalUsers',    (SELECT count(*) FROM u),
    'newUsers',      (SELECT count(*) FROM u WHERE created_at >= p_from AND created_at < p_to),
    'newUsersPrev',  (SELECT count(*) FROM u WHERE created_at >= p_prev_from AND created_at < p_from),
    'verifiedUsers', (SELECT count(*) FROM kyc_profiles k WHERE k.kyc_status LIKE 'tier%' AND k.user_id IN (SELECT user_id FROM u)),
    'activated',     (SELECT count(*) FROM first_dep WHERE f >= p_from AND f < p_to),
    'activatedPrev', (SELECT count(*) FROM first_dep WHERE f >= p_prev_from AND f < p_from),
    'everFunded',    (SELECT count(*) FROM first_dep),
    'everTransacted',(SELECT count(*) FROM first_tx),
    'timeToFirstTxMedianHours', (
       SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (ft.f - u2.created_at)) / 3600.0)
       FROM first_tx ft JOIN u u2 ON u2.user_id = ft.uid
       WHERE u2.created_at >= p_from AND u2.created_at < p_to),
    'cohortWithFirstTx', (SELECT count(*) FROM first_tx ft JOIN u u2 ON u2.user_id = ft.uid WHERE u2.created_at >= p_from AND u2.created_at < p_to)
  )
$function$;
CREATE OR REPLACE FUNCTION public.ops_money_summary(p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
  WITH test_users AS (SELECT user_id FROM profiles WHERE (full_name ILIKE 'ZZ_TEST%' OR is_test_origin)),
  t AS (
    SELECT transaction_type, status::text AS status, total_amount
    FROM transactions
    WHERE created_at >= p_from AND created_at < p_to
      AND transaction_type = ANY (ops_tpv_types())
      AND (initiated_by IS NULL OR initiated_by NOT IN (SELECT user_id FROM test_users))
  ),
  by_type AS (
    SELECT transaction_type,
      count(*) FILTER (WHERE status = 'success')                        AS success_count,
      COALESCE(sum(total_amount) FILTER (WHERE status = 'success'), 0)  AS success_volume,
      count(*) FILTER (WHERE status = 'failed')                         AS failed_count,
      COALESCE(sum(total_amount) FILTER (WHERE status = 'failed'), 0)   AS failed_value,
      count(*) FILTER (WHERE status = 'pending')                        AS pending_count,
      COALESCE(sum(total_amount) FILTER (WHERE status = 'pending'), 0)  AS pending_value,
      count(*) FILTER (WHERE status = 'reversed')                       AS reversed_count,
      COALESCE(sum(total_amount) FILTER (WHERE status = 'reversed'), 0) AS reversed_value,
      count(*)                                                          AS attempted
    FROM t GROUP BY transaction_type
  )
  SELECT jsonb_build_object(
    'byType',        COALESCE((SELECT jsonb_object_agg(transaction_type, to_jsonb(b) - 'transaction_type') FROM by_type b), '{}'::jsonb),
    'tpv',           COALESCE((SELECT sum(success_volume)  FROM by_type), 0),
    'successCount',  COALESCE((SELECT sum(success_count)   FROM by_type), 0),
    'failedCount',   COALESCE((SELECT sum(failed_count)    FROM by_type), 0),
    'failedValue',   COALESCE((SELECT sum(failed_value)    FROM by_type), 0),
    'pendingCount',  COALESCE((SELECT sum(pending_count)   FROM by_type), 0),
    'pendingValue',  COALESCE((SELECT sum(pending_value)   FROM by_type), 0),
    'reversedCount', COALESCE((SELECT sum(reversed_count)  FROM by_type), 0),
    'attempted',     COALESCE((SELECT sum(attempted)       FROM by_type), 0)
  )
$function$;
CREATE OR REPLACE FUNCTION public.ops_repeat_activity(p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
  WITH test_users AS (SELECT user_id FROM profiles WHERE (full_name ILIKE 'ZZ_TEST%' OR is_test_origin)),
  per_user AS (
    SELECT initiated_by AS uid, count(*) AS n, sum(total_amount) AS v FROM transactions
    WHERE status = 'success' AND transaction_type = ANY (ops_tpv_types()) AND initiated_by IS NOT NULL
      AND created_at >= p_from AND created_at < p_to AND initiated_by NOT IN (SELECT user_id FROM test_users)
    GROUP BY 1
  )
  SELECT jsonb_build_object(
    'activeUsers', (SELECT count(*) FROM per_user),
    'repeatUsers', (SELECT count(*) FROM per_user WHERE n >= 2),
    'transactions', COALESCE((SELECT sum(n) FROM per_user), 0)
  )
$function$;
CREATE OR REPLACE FUNCTION public.ops_retention(p_days integer, p_now timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
  WITH test_users AS (SELECT user_id FROM profiles WHERE (full_name ILIKE 'ZZ_TEST%' OR is_test_origin)),
  cohort AS (
    SELECT user_id, created_at FROM profiles
    WHERE created_at >= p_now - make_interval(days => p_days + 30) AND created_at < p_now - make_interval(days => p_days)
      AND user_id NOT IN (SELECT user_id FROM test_users)
  )
  SELECT jsonb_build_object(
    'days', p_days,
    'cohort', (SELECT count(*) FROM cohort),
    'retained', (SELECT count(*) FROM cohort c WHERE EXISTS (
        SELECT 1 FROM transactions t
        WHERE t.initiated_by = c.user_id AND t.status = 'success' AND t.transaction_type = ANY (ops_tpv_types())
          AND t.created_at >= c.created_at + make_interval(days => p_days) AND t.created_at < p_now))
  )
$function$;
CREATE OR REPLACE FUNCTION public.ops_revenue(p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
  WITH test_users AS (SELECT user_id FROM profiles WHERE (full_name ILIKE 'ZZ_TEST%' OR is_test_origin)),
  op AS (SELECT id FROM accounts WHERE account_type = 'chiuba_operating' AND account_status = 'active' LIMIT 1),
  rev AS (
    SELECT t.id, t.initiated_by, COALESCE(t.metadata->>'reason', 'unspecified') AS reason,
           CASE WHEN t.metadata->>'group_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (t.metadata->>'group_id')::uuid END AS group_id,
           le.amount
    FROM transactions t
    JOIN ledger_entries le ON le.transaction_id = t.id AND le.entry_type = 'credit'
    JOIN op ON le.account_id = op.id
    WHERE t.transaction_type = 'fee' AND t.status = 'success' AND t.created_at >= p_from AND t.created_at < p_to
      AND (t.initiated_by IS NULL OR t.initiated_by NOT IN (SELECT user_id FROM test_users))
  ),
  reversed AS (
    SELECT COALESCE(sum(le.amount), 0) AS amt, count(*) AS n FROM ledger_entries le JOIN op ON le.account_id = op.id
    WHERE le.entry_type = 'debit' AND le.description ILIKE '%revenue reversed%' AND le.created_at >= p_from AND le.created_at < p_to
  ),
  costs AS (
    SELECT COALESCE(t.transaction_type, 'unknown') AS typ, sum(le.amount) AS amt, count(*) AS n
    FROM ledger_entries le JOIN op ON le.account_id = op.id LEFT JOIN transactions t ON t.id = le.transaction_id
    WHERE le.entry_type = 'debit' AND (le.description IS NULL OR le.description NOT ILIKE '%revenue reversed%')
      AND le.created_at >= p_from AND le.created_at < p_to
    GROUP BY 1
  ),
  payers AS (SELECT initiated_by, sum(amount) AS amt FROM rev WHERE initiated_by IS NOT NULL GROUP BY 1 ORDER BY amt DESC LIMIT 10),
  by_group AS (SELECT group_id, sum(amount) AS amt FROM rev WHERE group_id IS NOT NULL GROUP BY 1 ORDER BY amt DESC LIMIT 10)
  SELECT jsonb_build_object(
    'operatingAccountFound', EXISTS (SELECT 1 FROM op),
    'gross',        COALESCE((SELECT sum(amount) FROM rev), 0),
    'feeCount',     (SELECT count(*) FROM rev),
    'byReason',     COALESCE((SELECT jsonb_object_agg(reason, amt) FROM (SELECT reason, sum(amount) AS amt FROM rev GROUP BY 1) r), '{}'::jsonb),
    'feeReversals', (SELECT to_jsonb(r) FROM reversed r),
    'platformCosts', jsonb_build_object(
        'total', COALESCE((SELECT sum(amt) FROM costs), 0),
        'byType', COALESCE((SELECT jsonb_object_agg(typ, amt) FROM costs), '{}'::jsonb)),
    'topPayersShareOfGross', CASE WHEN COALESCE((SELECT sum(amount) FROM rev), 0) = 0 THEN NULL
                                  ELSE COALESCE((SELECT sum(amt) FROM payers), 0)::numeric / (SELECT sum(amount) FROM rev) END,
    'payingUsers',  (SELECT count(DISTINCT initiated_by) FROM rev),
    'byGroup',      COALESCE((SELECT jsonb_agg(jsonb_build_object('groupId', group_id, 'revenue', amt)) FROM by_group), '[]'::jsonb)
  )
$function$;
CREATE OR REPLACE FUNCTION public.ops_tpv_types()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT ARRAY['deposit','withdrawal','transfer','contribution','payout','airtime','data','bill']
$function$;
CREATE OR REPLACE FUNCTION public.ops_trust_summary(p_from timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
  WITH test_users AS (SELECT user_id FROM profiles WHERE (full_name ILIKE 'ZZ_TEST%' OR is_test_origin)),
  now_band AS (SELECT user_id, trust_band::text AS trust_band, COALESCE(updated_at, computed_at) AS since FROM trust_engine WHERE window_type = '30_day' AND user_id NOT IN (SELECT user_id FROM test_users)),
  start_hist AS (
    SELECT DISTINCT ON (user_id) user_id, trust_band::text AS trust_band FROM trust_engine_history
    WHERE window_type = '30_day' AND valid_from <= p_from AND valid_to > p_from AND user_id NOT IN (SELECT user_id FROM test_users)
    ORDER BY user_id, valid_to DESC
  ),
  start_band AS (
    SELECT n.user_id, COALESCE(h.trust_band, CASE WHEN n.since <= p_from THEN n.trust_band END) AS trust_band
    FROM now_band n LEFT JOIN start_hist h ON h.user_id = n.user_id
  ),
  moves AS (SELECT s.trust_band AS from_band, n.trust_band AS to_band, count(*) AS users
            FROM now_band n JOIN start_band s ON s.user_id = n.user_id GROUP BY 1, 2)
  SELECT jsonb_build_object(
    'distribution', COALESCE((SELECT jsonb_object_agg(trust_band, n) FROM (SELECT trust_band, count(*) AS n FROM now_band GROUP BY 1) d), '{}'::jsonb),
    'usersWithTrustRecord', (SELECT count(*) FROM now_band),
    'financialIdentities', (SELECT count(*) FROM financial_identities fi WHERE fi.user_id NOT IN (SELECT user_id FROM test_users)),
    'identityClasses', COALESCE((SELECT jsonb_object_agg(identity_class, n) FROM (SELECT identity_class, count(*) AS n FROM financial_identities fi WHERE fi.user_id NOT IN (SELECT user_id FROM test_users) GROUP BY 1) c), '{}'::jsonb),
    'bandMovement', COALESCE((SELECT jsonb_agg(jsonb_build_object('from', COALESCE(from_band, 'new'), 'to', to_band, 'users', users)) FROM moves), '[]'::jsonb),
    'usersWithHistory', (SELECT count(DISTINCT user_id) FROM trust_engine_history WHERE window_type = '30_day' AND user_id NOT IN (SELECT user_id FROM test_users))
  )
$function$;
CREATE OR REPLACE FUNCTION public.ops_user_activity(p_now timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
  WITH test_users AS (SELECT user_id FROM profiles WHERE (full_name ILIKE 'ZZ_TEST%' OR is_test_origin)),
  act AS (
    SELECT initiated_by AS uid, created_at FROM transactions
    WHERE status = 'success' AND transaction_type = ANY (ops_tpv_types()) AND initiated_by IS NOT NULL
      AND created_at >= p_now - interval '60 days' AND created_at < p_now
      AND initiated_by NOT IN (SELECT user_id FROM test_users)
  ),
  recent AS (SELECT DISTINCT uid FROM act WHERE created_at >= p_now - interval '30 days'),
  prior  AS (SELECT DISTINCT uid FROM act WHERE created_at <  p_now - interval '30 days')
  SELECT jsonb_build_object(
    'dau', (SELECT count(DISTINCT uid) FROM act WHERE created_at >= p_now - interval '1 day'),
    'wau', (SELECT count(DISTINCT uid) FROM act WHERE created_at >= p_now - interval '7 days'),
    'mau', (SELECT count(*) FROM recent),
    'priorMau', (SELECT count(*) FROM prior),
    'priorActiveStillActive', (SELECT count(*) FROM prior WHERE uid IN (SELECT uid FROM recent))
  )
$function$;
CREATE OR REPLACE FUNCTION public.plan_erasure(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE blockers text[] := public.erasure_blockers(p_user_id);
BEGIN
  RETURN jsonb_build_object(
    'subject_user_id', p_user_id, 'blocked', cardinality(blockers) > 0, 'blockers', to_jsonb(blockers),
    'will_anonymise', jsonb_build_object('users', ARRAY['phone_number', 'email'], 'profiles', ARRAY['full_name', 'date_of_birth', 'gender', 'address', 'profile_image_url', 'occupation', 'phone_number']),
    'will_retain', jsonb_build_object(
      'ledger_entries_and_transactions', 'financial records are never erased (provisional 5-year minimum, legal confirmation required)',
      'audit_logs_admin_actions_events_provider_interactions', 'append-only evidence; holds no credentials and only masked identifiers',
      'bvn_hash_nin_hash', 'one-way hashes kept for duplicate-identity and fraud prevention pending a legal decision (not erased by this operation)'),
    'rows', jsonb_build_object('users', (SELECT count(*) FROM public.users WHERE id = p_user_id), 'profiles', (SELECT count(*) FROM public.profiles WHERE user_id = p_user_id)));
END;
$function$;
CREATE OR REPLACE FUNCTION public.prevent_ledger_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  RAISE EXCEPTION 'ledger_entries is immutable — % is not permitted on any row (attempted on id=%)',
    TG_OP, COALESCE(OLD.id, NULL);
END;
$function$;
CREATE OR REPLACE FUNCTION public.prevent_state_history_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  RAISE EXCEPTION 'state_history is immutable — % is not permitted on any row (attempted on id=%)',
    TG_OP, COALESCE(OLD.id, NULL);
END;
$function$;
CREATE OR REPLACE FUNCTION public.process_capital_intelligence_ingestion(p_account_id uuid)
 RETURNS TABLE(lots_created integer, deployments_created integer, entries_processed integer)
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_user_id                uuid;
  v_owner_type              text;
  v_cursor_last_created_at timestamptz;
  v_cursor_last_id         uuid;
  v_entry                  RECORD;
  v_lot                    RECORD;
  v_remaining               numeric;
  v_take                    numeric;
  v_lots_created            integer := 0;
  v_deployments_created     integer := 0;
  v_entries_processed       integer := 0;
  v_tx_status               text;
  v_tx_type                 text;
  v_tx_metadata              jsonb;
  v_source_class             text;
  v_dest_class                text;
  v_dest_subclass             text;
  v_inserted_lot_id            uuid;
  v_inserted_deployment_id     uuid;
BEGIN
  SELECT owner_id, owner_type INTO v_user_id, v_owner_type FROM accounts WHERE id = p_account_id;
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'process_capital_intelligence_ingestion: unknown account_id %', p_account_id;
  END IF;
  -- Phase 1 v1 scope decision: user-owned wallets only. accounts.owner_id is
  -- polymorphic (auth.users for owner_type='user', groups for owner_type=
  -- 'group') — capital_lots.user_id has a real FK to auth.users, so this
  -- guard is enforced at the data layer, not just trusted from the caller.
  IF v_owner_type <> 'user' THEN
    RAISE EXCEPTION 'process_capital_intelligence_ingestion: account % is owner_type=%, not "user" — out of Phase 1 v1 scope', p_account_id, v_owner_type;
  END IF;

  -- Ensure the cursor row exists, then lock it for the rest of this call.
  INSERT INTO capital_intelligence_cursor (account_id)
  VALUES (p_account_id)
  ON CONFLICT (account_id) DO NOTHING;

  SELECT last_processed_entry_created_at, last_processed_entry_id
  INTO v_cursor_last_created_at, v_cursor_last_id
  FROM capital_intelligence_cursor
  WHERE account_id = p_account_id
  FOR UPDATE;

  FOR v_entry IN
    SELECT le.id, le.transaction_id, le.entry_type, le.amount, le.created_at
    FROM ledger_entries le
    WHERE le.account_id = p_account_id
      AND (
        v_cursor_last_created_at IS NULL
        OR le.created_at > v_cursor_last_created_at
        OR (le.created_at = v_cursor_last_created_at AND le.id > v_cursor_last_id)
      )
    ORDER BY le.created_at ASC, le.id ASC
  LOOP
    v_entries_processed := v_entries_processed + 1;

    SELECT t.status, t.transaction_type, t.metadata
    INTO v_tx_status, v_tx_type, v_tx_metadata
    FROM transactions t
    WHERE t.id = v_entry.transaction_id;

    IF v_entry.entry_type = 'credit' THEN
      v_source_class := CASE v_tx_type
        WHEN 'deposit'                     THEN 'external_deposit'
        WHEN 'transfer'                    THEN 'internal_transfer_in'
        WHEN 'payout'                      THEN 'group_payout'
        WHEN 'emergency_fund_disbursement' THEN 'emergency_fund_disbursement'
        WHEN 'reward'                      THEN 'reward'
        WHEN 'refund'                      THEN 'refund'
        WHEN 'fee_reversal'                THEN 'fee_reversal'
        WHEN 'reversal'                    THEN 'reversal'
        WHEN 'suspense_credit'             THEN 'suspense_resolution'
        ELSE 'other'
      END;

      INSERT INTO capital_lots (
        account_id, user_id, ledger_entry_id, transaction_id,
        source_classification, original_amount, remaining_amount, credited_at
      )
      VALUES (
        p_account_id, v_user_id, v_entry.id, v_entry.transaction_id,
        v_source_class, v_entry.amount, v_entry.amount, v_entry.created_at
      )
      ON CONFLICT (ledger_entry_id) DO NOTHING
      RETURNING id INTO v_inserted_lot_id;

      IF v_inserted_lot_id IS NOT NULL THEN
        v_lots_created := v_lots_created + 1;
      END IF;

    ELSIF v_entry.entry_type = 'debit' THEN
      v_dest_class := CASE v_tx_type
        WHEN 'withdrawal'               THEN CASE WHEN v_tx_status = 'reversed' THEN 'withdrawal_reversed' ELSE 'external_withdrawal' END
        WHEN 'transfer'                 THEN CASE WHEN v_tx_status = 'reversed' THEN 'transfer_reversed' ELSE 'internal_transfer_out' END
        WHEN 'bill'                     THEN 'bill_payment'
        WHEN 'airtime'                  THEN 'airtime'
        WHEN 'data'                     THEN 'data'
        WHEN 'contribution'             THEN 'group_contribution'
        WHEN 'emergency_fund_repayment' THEN 'group_obligation_repayment'
        WHEN 'fee'                      THEN 'fee'
        ELSE 'other'
      END;

      v_dest_subclass := CASE v_tx_type
        WHEN 'bill'    THEN v_tx_metadata ->> 'billType'
        WHEN 'airtime' THEN v_tx_metadata ->> 'network'
        WHEN 'data'    THEN v_tx_metadata ->> 'network'
        ELSE NULL
      END;

      v_remaining := v_entry.amount;

      FOR v_lot IN
        SELECT id, remaining_amount, credited_at
        FROM capital_lots
        WHERE account_id = p_account_id AND remaining_amount > 0
        ORDER BY credited_at ASC, id ASC
      LOOP
        EXIT WHEN v_remaining <= 0;
        v_take := LEAST(v_lot.remaining_amount, v_remaining);

        INSERT INTO capital_deployments (
          capital_lot_id, debit_ledger_entry_id, transaction_id, account_id, user_id,
          amount_allocated, dwell_time_seconds, destination_classification, destination_subclass, deployed_at
        )
        VALUES (
          v_lot.id, v_entry.id, v_entry.transaction_id, p_account_id, v_user_id,
          v_take, EXTRACT(EPOCH FROM (v_entry.created_at - v_lot.credited_at)),
          v_dest_class, v_dest_subclass, v_entry.created_at
        )
        ON CONFLICT (debit_ledger_entry_id, capital_lot_id) DO NOTHING
        RETURNING id INTO v_inserted_deployment_id;

        IF v_inserted_deployment_id IS NOT NULL THEN
          v_deployments_created := v_deployments_created + 1;

          UPDATE capital_lots
          SET remaining_amount = remaining_amount - v_take,
              is_fully_consumed = (remaining_amount - v_take) <= 0,
              updated_at = now()
          WHERE id = v_lot.id;

          v_remaining := v_remaining - v_take;
        ELSE
          -- Already processed (idempotent replay) — this lot's remaining_amount
          -- already reflects this deployment, don't re-decrement it or re-count
          -- it toward v_remaining, and don't consume further lots for this entry.
          v_remaining := 0;
        END IF;
      END LOOP;
      -- If v_remaining > 0 here, this debit exceeds every currently-open lot —
      -- expected only on an account's very first ingestion run (pre-existing
      -- balance from before Capital Intelligence was deployed / before backfill
      -- ran). Not an error: there is nothing further to attribute, so the
      -- excess is simply unattributed pre-launch capital, not silently invented.
    END IF;

    UPDATE capital_intelligence_cursor
    SET last_processed_entry_id = v_entry.id,
        last_processed_entry_created_at = v_entry.created_at,
        updated_at = now()
    WHERE account_id = p_account_id;
  END LOOP;

  RETURN QUERY SELECT v_lots_created, v_deployments_created, v_entries_processed;
END;
$function$;
CREATE OR REPLACE FUNCTION public.process_chargeback_refund(p_case_id uuid, p_admin_id uuid, p_notes text)
 RETURNS TABLE(refund_transaction_id uuid, reference text, amount bigint, recipient_user_id uuid, recipient_account_id uuid, replayed boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_case public.chargeback_cases%ROWTYPE;
  v_disputed public.transactions%ROWTYPE;
  v_accounts uuid[]; v_account uuid; v_operating uuid[];
  v_key text; v_tx_id uuid; v_tx_status text; v_ref text; v_has_entries boolean := false; v_replayed boolean := false; v_n int;
BEGIN
  IF p_notes IS NULL OR btrim(p_notes) = '' THEN RAISE EXCEPTION 'resolution notes are required' USING ERRCODE = 'CB004'; END IF;
  IF p_admin_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = p_admin_id AND is_active) THEN
    RAISE EXCEPTION 'the caller is not an active admin' USING ERRCODE = 'CB008';
  END IF;

  -- 1. lock the case for the whole operation (concurrent callers wait here, then see the committed result)
  SELECT * INTO v_case FROM public.chargeback_cases WHERE id = p_case_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'chargeback case not found' USING ERRCODE = 'CB001'; END IF;
  IF v_case.status = 'refunded' THEN RAISE EXCEPTION 'chargeback is already refunded' USING ERRCODE = 'CB005'; END IF;
  IF v_case.status IN ('denied', 'closed') THEN RAISE EXCEPTION 'chargeback is already % (terminal)', v_case.status USING ERRCODE = 'CB002'; END IF;

  -- 2. the disputed transaction is the authority for the recipient and the ceiling of the amount
  SELECT * INTO v_disputed FROM public.transactions WHERE id = v_case.transaction_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'the disputed transaction was not found' USING ERRCODE = 'CB003'; END IF;
  IF v_disputed.initiated_by IS NULL THEN RAISE EXCEPTION 'the disputed transaction has no customer to refund' USING ERRCODE = 'CB003'; END IF;
  IF v_disputed.initiated_by = p_admin_id THEN RAISE EXCEPTION 'an admin cannot refund their own transaction' USING ERRCODE = 'CB007'; END IF;
  IF v_disputed.status::text = 'reversed' OR EXISTS (SELECT 1 FROM public.transaction_reversals WHERE transaction_id = v_disputed.id) THEN
    RAISE EXCEPTION 'the disputed transaction has already been reversed' USING ERRCODE = 'CB006';
  END IF;
  IF v_case.amount IS NULL OR v_case.amount <= 0 OR v_case.amount > v_disputed.total_amount OR v_case.amount <> trunc(v_case.amount) THEN
    RAISE EXCEPTION 'invalid refund amount % for a disputed transaction of %', v_case.amount, v_disputed.total_amount USING ERRCODE = 'CB004';
  END IF;

  -- 3. recipient account: exactly one active user account (mirrors the application's getUserAccount)
  v_accounts := ARRAY(SELECT id FROM public.accounts WHERE owner_id = v_disputed.initiated_by AND owner_type = 'user' AND account_status = 'active');
  IF coalesce(array_length(v_accounts, 1), 0) <> 1 THEN RAISE EXCEPTION 'the customer does not have exactly one active account' USING ERRCODE = 'CB003'; END IF;
  v_account := v_accounts[1];
  v_operating := ARRAY(SELECT id FROM public.accounts WHERE account_type = 'chiuba_operating' AND account_status = 'active');
  IF coalesce(array_length(v_operating, 1), 0) <> 1 THEN RAISE EXCEPTION 'the operating account is missing or ambiguous' USING ERRCODE = 'CB010'; END IF;

  -- 4. the refund transaction: reuse one that already exists for this case (an older half-finished attempt), otherwise create it PENDING
  v_key := 'chargeback-refund-' || p_case_id::text;
  SELECT id, status::text INTO v_tx_id, v_tx_status FROM public.transactions WHERE idempotency_key = v_key;
  IF FOUND THEN
    IF v_tx_status NOT IN ('pending', 'success') THEN RAISE EXCEPTION 'the existing refund transaction is %', v_tx_status USING ERRCODE = 'CB009'; END IF;
    v_has_entries := EXISTS (SELECT 1 FROM public.ledger_entries WHERE transaction_id = v_tx_id);
    v_replayed := true;
  ELSE
    v_tx_id := gen_random_uuid();
    v_ref := 'REF-' || (extract(epoch FROM clock_timestamp()) * 1000)::bigint::text || '-' || upper(substr(md5(random()::text), 1, 6));
    INSERT INTO public.transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key, metadata)
    VALUES (v_tx_id, v_ref, 'refund', 'pending', v_case.amount::bigint, 'NGN', p_admin_id, v_key,
            jsonb_build_object('chargebackCaseId', p_case_id, 'originalTransactionId', v_disputed.id, 'beneficiary_user_id', v_disputed.initiated_by, 'account_id', v_account, 'adminActorId', p_admin_id));
  END IF;
  SELECT t.reference INTO v_ref FROM public.transactions t WHERE t.id = v_tx_id;

  -- 5. the customer credit, funded from chiuba_operating, through the EXISTING atomic ledger function (no new posting mechanism)
  IF NOT v_has_entries THEN
    PERFORM 1 FROM public.process_platform_expense(v_operating[1], v_account, v_tx_id, v_case.amount, 'Chargeback refund');
  END IF;

  -- 6. only now: the transaction is successful and the case is refunded
  IF v_tx_status IS DISTINCT FROM 'success' THEN
    UPDATE public.transactions SET status = 'success', updated_at = now() WHERE id = v_tx_id;
    GET DIAGNOSTICS v_n = ROW_COUNT; IF v_n <> 1 THEN RAISE EXCEPTION 'could not mark the refund transaction successful' USING ERRCODE = 'CB009'; END IF;
  END IF;
  UPDATE public.chargeback_cases SET status = 'refunded', resolution_notes = p_notes, resolved_at = now(), resolved_by = p_admin_id WHERE id = p_case_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; IF v_n <> 1 THEN RAISE EXCEPTION 'could not mark the case refunded' USING ERRCODE = 'CB009'; END IF;

  RETURN QUERY SELECT v_tx_id, v_ref, v_case.amount::bigint, v_disputed.initiated_by, v_account, v_replayed;
END $function$;
CREATE OR REPLACE FUNCTION public.process_emergency_fund_debt_voluntary_repayment(p_member_account_id uuid, p_ef_account_id uuid, p_transaction_id uuid, p_debt_id uuid, p_amount numeric, p_description text DEFAULT 'Emergency Fund debt repayment'::text)
 RETURNS TABLE(member_balance_before numeric, member_balance_after numeric, ef_balance_before numeric, ef_balance_after numeric, applied_amount numeric, debt_remaining_after numeric, debt_status_after text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_member_balance NUMERIC; v_ef_balance NUMERIC;
  v_member_after   NUMERIC; v_ef_after   NUMERIC;
  v_member_prev_hash TEXT;  v_ef_prev_hash TEXT;
  v_member_hash    TEXT;    v_ef_hash    TEXT;
  v_now            TIMESTAMPTZ;
  v_now_epoch      TEXT;
  v_ids            uuid[];
  v_remaining      NUMERIC;
  v_apply          NUMERIC;
  v_new_status     TEXT;
BEGIN
  -- Money amounts are whole naira (the ledger columns are bigint). Refuse anything else instead of letting the
  -- assignment to bigint round it silently, which could create or destroy money.
  PERFORM public.assert_whole_naira(p_amount, 'repayment amount');
  v_ids := ARRAY(SELECT unnest(ARRAY[p_member_account_id, p_ef_account_id]) ORDER BY 1);
  PERFORM 1 FROM accounts WHERE id = v_ids[1] FOR UPDATE;
  PERFORM 1 FROM accounts WHERE id = v_ids[2] FOR UPDATE;

  SELECT balance INTO v_member_balance FROM accounts WHERE id = p_member_account_id;
  SELECT balance INTO v_ef_balance     FROM accounts WHERE id = p_ef_account_id;
  IF v_member_balance IS NULL THEN RAISE EXCEPTION 'Member account not found'; END IF;
  IF v_ef_balance     IS NULL THEN RAISE EXCEPTION 'Emergency fund account not found'; END IF;

  SELECT remaining_amount INTO v_remaining FROM group_emergency_fund_debts WHERE id = p_debt_id FOR UPDATE;
  IF v_remaining IS NULL THEN RAISE EXCEPTION 'Debt not found'; END IF;

  v_apply := LEAST(p_amount, v_remaining);
  IF v_apply <= 0 THEN
    RAISE EXCEPTION 'Debt already fully repaid';
  END IF;
  IF v_member_balance < v_apply THEN RAISE EXCEPTION 'Insufficient funds'; END IF;

  v_member_after := v_member_balance - v_apply;
  v_ef_after     := v_ef_balance + v_apply;
  v_now          := clock_timestamp();
  v_now_epoch    := extract(epoch from v_now)::TEXT;

  SELECT entry_hash INTO v_member_prev_hash FROM ledger_entries WHERE account_id = p_member_account_id ORDER BY created_at DESC LIMIT 1;
  SELECT entry_hash INTO v_ef_prev_hash     FROM ledger_entries WHERE account_id = p_ef_account_id     ORDER BY created_at DESC LIMIT 1;
  IF v_member_prev_hash IS NULL THEN v_member_prev_hash := 'GENESIS'; END IF;
  IF v_ef_prev_hash     IS NULL THEN v_ef_prev_hash     := 'GENESIS'; END IF;

  v_member_hash := encode(digest(p_member_account_id::TEXT || ':' || p_transaction_id::TEXT || ':debit:'  || v_apply::TEXT || ':' || v_member_balance::TEXT || ':' || v_member_after::TEXT || ':' || v_member_prev_hash || ':' || v_now_epoch, 'sha256'), 'hex');
  v_ef_hash     := encode(digest(p_ef_account_id::TEXT     || ':' || p_transaction_id::TEXT || ':credit:' || v_apply::TEXT || ':' || v_ef_balance::TEXT     || ':' || v_ef_after::TEXT     || ':' || v_ef_prev_hash     || ':' || v_now_epoch, 'sha256'), 'hex');

  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_member_account_id, p_transaction_id, 'debit', v_apply, v_member_balance, v_member_after, 'NGN', p_description, v_member_hash, v_member_prev_hash, v_now);
  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_ef_account_id, p_transaction_id, 'credit', v_apply, v_ef_balance, v_ef_after, 'NGN', p_description, v_ef_hash, v_ef_prev_hash, v_now);

  UPDATE accounts SET balance = v_member_after, updated_at = now() WHERE id = p_member_account_id;
  UPDATE accounts SET balance = v_ef_after,     updated_at = now() WHERE id = p_ef_account_id;

  v_new_status := CASE WHEN v_apply >= v_remaining THEN 'repaid' ELSE 'partially_repaid' END;
  UPDATE group_emergency_fund_debts
  SET repaid_amount = repaid_amount + v_apply,
      status = v_new_status,
      repaid_at = CASE WHEN v_new_status = 'repaid' THEN v_now ELSE repaid_at END,
      updated_at = v_now
  WHERE id = p_debt_id;

  INSERT INTO group_emergency_fund_debt_repayments (debt_id, amount, repayment_type, transaction_id, created_at)
  VALUES (p_debt_id, v_apply, 'voluntary', p_transaction_id, v_now)
  ON CONFLICT (transaction_id, debt_id) DO NOTHING;

  RETURN QUERY SELECT v_member_balance, v_member_after, v_ef_balance, v_ef_after, v_apply, (v_remaining - v_apply), v_new_status;
END;
$function$;
CREATE OR REPLACE FUNCTION public.process_group_contribution_split(p_sender_account_id uuid, p_pool_account_id uuid, p_ef_account_id uuid, p_transaction_id uuid, p_total_amount numeric, p_pool_amount numeric, p_ef_amount numeric, p_description text DEFAULT 'Group contribution'::text)
 RETURNS TABLE(sender_balance_before numeric, sender_balance_after numeric, pool_balance_before numeric, pool_balance_after numeric, ef_balance_before numeric, ef_balance_after numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_sender_balance NUMERIC; v_pool_balance NUMERIC; v_ef_balance NUMERIC;
  v_sender_after NUMERIC;   v_pool_after NUMERIC;    v_ef_after NUMERIC;
  v_sender_prev_hash TEXT;  v_pool_prev_hash TEXT;   v_ef_prev_hash TEXT;
  v_sender_hash TEXT;       v_pool_hash TEXT;        v_ef_hash TEXT;
  v_now TIMESTAMPTZ;
  v_now_epoch TEXT;
  v_ids uuid[];
BEGIN
  -- Money amounts are whole naira (the ledger columns are bigint). Refuse anything else instead of letting the
  -- assignment to bigint round it silently, which could create or destroy money.
  PERFORM public.assert_whole_naira(p_total_amount, 'total amount');
  PERFORM public.assert_whole_naira(p_pool_amount, 'pool amount');
  PERFORM public.assert_whole_naira(p_ef_amount, 'emergency fund amount');
  IF p_pool_amount + p_ef_amount != p_total_amount THEN
    RAISE EXCEPTION 'Split amounts must sum to total: % + % != %', p_pool_amount, p_ef_amount, p_total_amount;
  END IF;

  -- Deadlock-safe ordered locking across all 3 accounts (same principle as
  -- process_wallet_transfer's 2-account ordering, extended to 3).
  v_ids := ARRAY(SELECT unnest(ARRAY[p_sender_account_id, p_pool_account_id, p_ef_account_id]) ORDER BY 1);
  PERFORM 1 FROM accounts WHERE id = v_ids[1] FOR UPDATE;
  PERFORM 1 FROM accounts WHERE id = v_ids[2] FOR UPDATE;
  PERFORM 1 FROM accounts WHERE id = v_ids[3] FOR UPDATE;

  SELECT balance INTO v_sender_balance FROM accounts WHERE id = p_sender_account_id;
  SELECT balance INTO v_pool_balance   FROM accounts WHERE id = p_pool_account_id;
  SELECT balance INTO v_ef_balance     FROM accounts WHERE id = p_ef_account_id;

  IF v_sender_balance IS NULL THEN RAISE EXCEPTION 'Sender account not found'; END IF;
  IF v_pool_balance   IS NULL THEN RAISE EXCEPTION 'Pool account not found'; END IF;
  IF v_ef_balance     IS NULL THEN RAISE EXCEPTION 'Emergency fund account not found'; END IF;
  IF v_sender_balance < p_total_amount THEN RAISE EXCEPTION 'Insufficient funds'; END IF;

  v_sender_after := v_sender_balance - p_total_amount;
  v_pool_after   := v_pool_balance   + p_pool_amount;
  v_ef_after     := v_ef_balance     + p_ef_amount;
  v_now          := clock_timestamp();
  v_now_epoch    := extract(epoch from v_now)::TEXT;

  SELECT entry_hash INTO v_sender_prev_hash FROM ledger_entries WHERE account_id = p_sender_account_id ORDER BY created_at DESC LIMIT 1;
  SELECT entry_hash INTO v_pool_prev_hash   FROM ledger_entries WHERE account_id = p_pool_account_id   ORDER BY created_at DESC LIMIT 1;
  SELECT entry_hash INTO v_ef_prev_hash     FROM ledger_entries WHERE account_id = p_ef_account_id     ORDER BY created_at DESC LIMIT 1;
  IF v_sender_prev_hash IS NULL THEN v_sender_prev_hash := 'GENESIS'; END IF;
  IF v_pool_prev_hash   IS NULL THEN v_pool_prev_hash   := 'GENESIS'; END IF;
  IF v_ef_prev_hash     IS NULL THEN v_ef_prev_hash     := 'GENESIS'; END IF;

  v_sender_hash := encode(digest(p_sender_account_id::TEXT || ':' || p_transaction_id::TEXT || ':debit:'  || p_total_amount::TEXT || ':' || v_sender_balance::TEXT || ':' || v_sender_after::TEXT || ':' || v_sender_prev_hash || ':' || v_now_epoch, 'sha256'), 'hex');
  v_pool_hash   := encode(digest(p_pool_account_id::TEXT   || ':' || p_transaction_id::TEXT || ':credit:' || p_pool_amount::TEXT   || ':' || v_pool_balance::TEXT   || ':' || v_pool_after::TEXT   || ':' || v_pool_prev_hash   || ':' || v_now_epoch, 'sha256'), 'hex');
  v_ef_hash     := encode(digest(p_ef_account_id::TEXT     || ':' || p_transaction_id::TEXT || ':credit:' || p_ef_amount::TEXT     || ':' || v_ef_balance::TEXT     || ':' || v_ef_after::TEXT     || ':' || v_ef_prev_hash     || ':' || v_now_epoch, 'sha256'), 'hex');

  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_sender_account_id, p_transaction_id, 'debit', p_total_amount, v_sender_balance, v_sender_after, 'NGN', p_description, v_sender_hash, v_sender_prev_hash, v_now);
  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_pool_account_id, p_transaction_id, 'credit', p_pool_amount, v_pool_balance, v_pool_after, 'NGN', p_description, v_pool_hash, v_pool_prev_hash, v_now);
  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_ef_account_id, p_transaction_id, 'credit', p_ef_amount, v_ef_balance, v_ef_after, 'NGN', 'Emergency fund contribution (3%)', v_ef_hash, v_ef_prev_hash, v_now);

  UPDATE accounts SET balance = v_sender_after, updated_at = now() WHERE id = p_sender_account_id;
  UPDATE accounts SET balance = v_pool_after,   updated_at = now() WHERE id = p_pool_account_id;
  UPDATE accounts SET balance = v_ef_after,     updated_at = now() WHERE id = p_ef_account_id;

  RETURN QUERY SELECT v_sender_balance, v_sender_after, v_pool_balance, v_pool_after, v_ef_balance, v_ef_after;
END;
$function$;
CREATE OR REPLACE FUNCTION public.process_group_payout_with_debt_repayment(p_pool_account_id uuid, p_recipient_account_id uuid, p_ef_account_id uuid, p_transaction_id uuid, p_payout_amount numeric, p_debt_ids uuid[], p_description text DEFAULT 'Group payout'::text)
 RETURNS TABLE(pool_balance_before numeric, pool_balance_after numeric, recipient_balance_before numeric, recipient_balance_after numeric, ef_balance_before numeric, ef_balance_after numeric, recipient_net_amount numeric, total_deducted numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_pool_balance      NUMERIC; v_recipient_balance NUMERIC; v_ef_balance NUMERIC;
  v_pool_after        NUMERIC; v_recipient_after   NUMERIC; v_ef_after   NUMERIC;
  v_pool_prev_hash    TEXT;    v_recipient_prev_hash TEXT;  v_ef_prev_hash TEXT;
  v_pool_hash         TEXT;    v_recipient_hash    TEXT;    v_ef_hash    TEXT;
  v_now               TIMESTAMPTZ;
  v_now_epoch         TEXT;
  v_ids               uuid[];
  v_total_outstanding NUMERIC := 0;
  v_deduction         NUMERIC;
  v_net               NUMERIC;
  v_deduction_left     NUMERIC;
  v_debt_id           uuid;
  v_debt_remaining    NUMERIC;
  v_alloc             NUMERIC;
  v_new_status        TEXT;
BEGIN
  -- Money amounts are whole naira (the ledger columns are bigint). Refuse anything else instead of letting the
  -- assignment to bigint round it silently, which could create or destroy money.
  PERFORM public.assert_whole_naira(p_payout_amount, 'payout amount');
  -- Deadlock-safe ordered locking across the 3 accounts.
  v_ids := ARRAY(SELECT unnest(ARRAY[p_pool_account_id, p_recipient_account_id, p_ef_account_id]) ORDER BY 1);
  PERFORM 1 FROM accounts WHERE id = v_ids[1] FOR UPDATE;
  PERFORM 1 FROM accounts WHERE id = v_ids[2] FOR UPDATE;
  PERFORM 1 FROM accounts WHERE id = v_ids[3] FOR UPDATE;

  SELECT balance INTO v_pool_balance      FROM accounts WHERE id = p_pool_account_id;
  SELECT balance INTO v_recipient_balance FROM accounts WHERE id = p_recipient_account_id;
  SELECT balance INTO v_ef_balance        FROM accounts WHERE id = p_ef_account_id;

  IF v_pool_balance      IS NULL THEN RAISE EXCEPTION 'Pool account not found'; END IF;
  IF v_recipient_balance IS NULL THEN RAISE EXCEPTION 'Recipient account not found'; END IF;
  IF v_ef_balance        IS NULL THEN RAISE EXCEPTION 'Emergency fund account not found'; END IF;
  IF v_pool_balance < p_payout_amount THEN RAISE EXCEPTION 'Insufficient funds'; END IF;

  -- Lock every debt row this payout might repay, in a deterministic order,
  -- then recompute outstanding debt from the FRESHLY LOCKED rows — never
  -- from anything the caller computed before this lock was acquired. A debt
  -- already fully repaid by a concurrent voluntary repayment simply
  -- contributes 0 here, it is not an error. Postgres disallows FOR UPDATE
  -- combined with an aggregate in the same SELECT, so the lock and the sum
  -- are two separate statements — the sum is still safe to read without its
  -- own FOR UPDATE, since this transaction already holds the row locks.
  IF array_length(p_debt_ids, 1) > 0 THEN
    PERFORM 1 FROM group_emergency_fund_debts WHERE id = ANY(p_debt_ids) ORDER BY id FOR UPDATE;
    SELECT COALESCE(SUM(remaining_amount), 0) INTO v_total_outstanding
    FROM group_emergency_fund_debts
    WHERE id = ANY(p_debt_ids);
  END IF;

  v_deduction := LEAST(v_total_outstanding, p_payout_amount);
  v_net       := p_payout_amount - v_deduction;
  IF v_net < 0 THEN
    RAISE EXCEPTION 'Deduction % exceeds payout amount %', v_deduction, p_payout_amount;
  END IF;

  v_pool_after      := v_pool_balance - p_payout_amount;
  v_recipient_after := v_recipient_balance + v_net;
  v_ef_after        := v_ef_balance + v_deduction;
  v_now             := clock_timestamp();
  v_now_epoch       := extract(epoch from v_now)::TEXT;

  SELECT entry_hash INTO v_pool_prev_hash      FROM ledger_entries WHERE account_id = p_pool_account_id      ORDER BY created_at DESC LIMIT 1;
  SELECT entry_hash INTO v_recipient_prev_hash FROM ledger_entries WHERE account_id = p_recipient_account_id ORDER BY created_at DESC LIMIT 1;
  SELECT entry_hash INTO v_ef_prev_hash        FROM ledger_entries WHERE account_id = p_ef_account_id        ORDER BY created_at DESC LIMIT 1;
  IF v_pool_prev_hash      IS NULL THEN v_pool_prev_hash      := 'GENESIS'; END IF;
  IF v_recipient_prev_hash IS NULL THEN v_recipient_prev_hash := 'GENESIS'; END IF;
  IF v_ef_prev_hash        IS NULL THEN v_ef_prev_hash        := 'GENESIS'; END IF;

  v_pool_hash := encode(digest(p_pool_account_id::TEXT || ':' || p_transaction_id::TEXT || ':debit:' || p_payout_amount::TEXT || ':' || v_pool_balance::TEXT || ':' || v_pool_after::TEXT || ':' || v_pool_prev_hash || ':' || v_now_epoch, 'sha256'), 'hex');
  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_pool_account_id, p_transaction_id, 'debit', p_payout_amount, v_pool_balance, v_pool_after, 'NGN', p_description, v_pool_hash, v_pool_prev_hash, v_now);
  UPDATE accounts SET balance = v_pool_after, updated_at = now() WHERE id = p_pool_account_id;

  IF v_net > 0 THEN
    v_recipient_hash := encode(digest(p_recipient_account_id::TEXT || ':' || p_transaction_id::TEXT || ':credit:' || v_net::TEXT || ':' || v_recipient_balance::TEXT || ':' || v_recipient_after::TEXT || ':' || v_recipient_prev_hash || ':' || v_now_epoch, 'sha256'), 'hex');
    INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
    VALUES (p_recipient_account_id, p_transaction_id, 'credit', v_net, v_recipient_balance, v_recipient_after, 'NGN', p_description, v_recipient_hash, v_recipient_prev_hash, v_now);
    UPDATE accounts SET balance = v_recipient_after, updated_at = now() WHERE id = p_recipient_account_id;
  ELSE
    v_recipient_after := v_recipient_balance;
  END IF;

  IF v_deduction > 0 THEN
    v_ef_hash := encode(digest(p_ef_account_id::TEXT || ':' || p_transaction_id::TEXT || ':credit:' || v_deduction::TEXT || ':' || v_ef_balance::TEXT || ':' || v_ef_after::TEXT || ':' || v_ef_prev_hash || ':' || v_now_epoch, 'sha256'), 'hex');
    INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
    VALUES (p_ef_account_id, p_transaction_id, 'credit', v_deduction, v_ef_balance, v_ef_after, 'NGN', 'Emergency Fund debt repayment (payout deduction)', v_ef_hash, v_ef_prev_hash, v_now);
    UPDATE accounts SET balance = v_ef_after, updated_at = now() WHERE id = p_ef_account_id;

    -- Allocate the deduction across the given debts in caller-supplied
    -- (FIFO) order until exhausted.
    v_deduction_left := v_deduction;
    FOREACH v_debt_id IN ARRAY p_debt_ids LOOP
      EXIT WHEN v_deduction_left <= 0;

      SELECT remaining_amount INTO v_debt_remaining FROM group_emergency_fund_debts WHERE id = v_debt_id;
      IF v_debt_remaining IS NULL OR v_debt_remaining <= 0 THEN
        CONTINUE; -- already fully repaid (e.g. by a concurrent voluntary repayment) — nothing to allocate here
      END IF;

      v_alloc := LEAST(v_debt_remaining, v_deduction_left);
      v_new_status := CASE WHEN v_alloc >= v_debt_remaining THEN 'repaid' ELSE 'partially_repaid' END;

      UPDATE group_emergency_fund_debts
      SET repaid_amount = repaid_amount + v_alloc,
          status = v_new_status,
          repaid_at = CASE WHEN v_new_status = 'repaid' THEN v_now ELSE repaid_at END,
          updated_at = v_now
      WHERE id = v_debt_id;

      INSERT INTO group_emergency_fund_debt_repayments (debt_id, amount, repayment_type, transaction_id, created_at)
      VALUES (v_debt_id, v_alloc, 'payout_deduction', p_transaction_id, v_now)
      ON CONFLICT (transaction_id, debt_id) DO NOTHING;

      v_deduction_left := v_deduction_left - v_alloc;
    END LOOP;
  END IF;

  RETURN QUERY SELECT v_pool_balance, v_pool_after, v_recipient_balance, v_recipient_after, v_ef_balance, v_ef_after, v_net, v_deduction;
END;
$function$;
CREATE OR REPLACE FUNCTION public.process_ledger_credit(p_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text DEFAULT NULL::text, p_reference_id uuid DEFAULT NULL::uuid, p_reference_type text DEFAULT NULL::text, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS TABLE(balance_before numeric, balance_after numeric, entry_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_balance NUMERIC;
  v_prev_hash TEXT;
  v_balance_after NUMERIC;
  v_hash TEXT;
  v_entry_id UUID;
  v_now TIMESTAMPTZ;
  v_epoch TEXT;
BEGIN
  -- Money amounts are whole naira (the ledger columns are bigint). Refuse anything else instead of letting the
  -- assignment to bigint round it silently, which could create or destroy money.
  PERFORM public.assert_whole_naira(p_amount, 'amount');
  SELECT balance INTO v_balance FROM accounts WHERE id = p_account_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Account not found: %', p_account_id; END IF;
  SELECT entry_hash INTO v_prev_hash FROM ledger_entries WHERE account_id = p_account_id ORDER BY created_at DESC LIMIT 1;
  IF v_prev_hash IS NULL THEN v_prev_hash := 'GENESIS'; END IF;
  v_balance_after := v_balance + p_amount;
  v_now := clock_timestamp();
  v_epoch := extract(epoch from v_now)::TEXT;
  v_hash := encode(digest(p_account_id::TEXT || ':' || p_transaction_id::TEXT || ':credit:' || p_amount::TEXT || ':' || v_balance::TEXT || ':' || v_balance_after::TEXT || ':' || v_prev_hash || ':' || v_epoch, 'sha256'), 'hex');
  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, reference_id, reference_type, entry_hash, previous_hash, metadata, created_at)
  VALUES (p_account_id, p_transaction_id, 'credit', p_amount, v_balance, v_balance_after, 'NGN', p_description, p_reference_id, p_reference_type, v_hash, v_prev_hash, p_metadata, v_now)
  RETURNING id INTO v_entry_id;
  UPDATE accounts SET balance = v_balance_after, updated_at = now() WHERE id = p_account_id;
  RETURN QUERY SELECT v_balance, v_balance_after, v_entry_id;
END;
$function$;
CREATE OR REPLACE FUNCTION public.process_ledger_debit(p_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text DEFAULT NULL::text, p_reference_id uuid DEFAULT NULL::uuid, p_reference_type text DEFAULT NULL::text, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS TABLE(balance_before numeric, balance_after numeric, entry_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_balance NUMERIC;
  v_prev_hash TEXT;
  v_balance_after NUMERIC;
  v_hash TEXT;
  v_entry_id UUID;
  v_now TIMESTAMPTZ;
  v_epoch TEXT;
BEGIN
  -- Money amounts are whole naira (the ledger columns are bigint). Refuse anything else instead of letting the
  -- assignment to bigint round it silently, which could create or destroy money.
  PERFORM public.assert_whole_naira(p_amount, 'amount');
  SELECT balance INTO v_balance FROM accounts WHERE id = p_account_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Account not found: %', p_account_id; END IF;
  IF v_balance < p_amount THEN RAISE EXCEPTION 'Insufficient funds'; END IF;
  SELECT entry_hash INTO v_prev_hash FROM ledger_entries WHERE account_id = p_account_id ORDER BY created_at DESC LIMIT 1;
  IF v_prev_hash IS NULL THEN v_prev_hash := 'GENESIS'; END IF;
  v_balance_after := v_balance - p_amount;
  v_now := clock_timestamp();
  v_epoch := extract(epoch from v_now)::TEXT;
  v_hash := encode(digest(p_account_id::TEXT || ':' || p_transaction_id::TEXT || ':debit:' || p_amount::TEXT || ':' || v_balance::TEXT || ':' || v_balance_after::TEXT || ':' || v_prev_hash || ':' || v_epoch, 'sha256'), 'hex');
  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, reference_id, reference_type, entry_hash, previous_hash, metadata, created_at)
  VALUES (p_account_id, p_transaction_id, 'debit', p_amount, v_balance, v_balance_after, 'NGN', p_description, p_reference_id, p_reference_type, v_hash, v_prev_hash, p_metadata, v_now)
  RETURNING id INTO v_entry_id;
  UPDATE accounts SET balance = v_balance_after, updated_at = now() WHERE id = p_account_id;
  RETURN QUERY SELECT v_balance, v_balance_after, v_entry_id;
END;
$function$;
CREATE OR REPLACE FUNCTION public.process_platform_expense(p_operating_account_id uuid, p_recipient_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text DEFAULT 'Platform expense'::text)
 RETURNS TABLE(operating_balance_before numeric, operating_balance_after numeric, recipient_balance_before numeric, recipient_balance_after numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_operating_balance NUMERIC; v_recipient_balance NUMERIC;
  v_operating_after NUMERIC;   v_recipient_after NUMERIC;
  v_operating_prev_hash TEXT;  v_recipient_prev_hash TEXT;
  v_operating_hash TEXT;       v_recipient_hash TEXT;
  v_now TIMESTAMPTZ;
  v_now_epoch TEXT;
  v_ids uuid[];
BEGIN
  -- Money amounts are whole naira (the ledger columns are bigint). Refuse anything else instead of letting the
  -- assignment to bigint round it silently, which could create or destroy money.
  PERFORM public.assert_whole_naira(p_amount, 'expense amount');
  v_ids := ARRAY(SELECT unnest(ARRAY[p_operating_account_id, p_recipient_account_id]) ORDER BY 1);
  PERFORM 1 FROM accounts WHERE id = v_ids[1] FOR UPDATE;
  PERFORM 1 FROM accounts WHERE id = v_ids[2] FOR UPDATE;

  SELECT balance INTO v_operating_balance FROM accounts WHERE id = p_operating_account_id;
  SELECT balance INTO v_recipient_balance FROM accounts WHERE id = p_recipient_account_id;

  IF v_operating_balance IS NULL THEN RAISE EXCEPTION 'Operating account not found'; END IF;
  IF v_recipient_balance IS NULL THEN RAISE EXCEPTION 'Recipient account not found'; END IF;

  v_operating_after := v_operating_balance - p_amount;  -- deliberately unchecked
  v_recipient_after := v_recipient_balance + p_amount;  -- a credit, always allowed
  v_now             := clock_timestamp();
  v_now_epoch       := extract(epoch from v_now)::TEXT;

  SELECT entry_hash INTO v_operating_prev_hash FROM ledger_entries WHERE account_id = p_operating_account_id ORDER BY created_at DESC LIMIT 1;
  SELECT entry_hash INTO v_recipient_prev_hash FROM ledger_entries WHERE account_id = p_recipient_account_id ORDER BY created_at DESC LIMIT 1;
  IF v_operating_prev_hash IS NULL THEN v_operating_prev_hash := 'GENESIS'; END IF;
  IF v_recipient_prev_hash IS NULL THEN v_recipient_prev_hash := 'GENESIS'; END IF;

  v_operating_hash := encode(digest(p_operating_account_id::TEXT || ':' || p_transaction_id::TEXT || ':debit:'  || p_amount::TEXT || ':' || v_operating_balance::TEXT || ':' || v_operating_after::TEXT || ':' || v_operating_prev_hash || ':' || v_now_epoch, 'sha256'), 'hex');
  v_recipient_hash := encode(digest(p_recipient_account_id::TEXT || ':' || p_transaction_id::TEXT || ':credit:' || p_amount::TEXT || ':' || v_recipient_balance::TEXT || ':' || v_recipient_after::TEXT || ':' || v_recipient_prev_hash || ':' || v_now_epoch, 'sha256'), 'hex');

  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_operating_account_id, p_transaction_id, 'debit', p_amount, v_operating_balance, v_operating_after, 'NGN', p_description, v_operating_hash, v_operating_prev_hash, v_now);
  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_recipient_account_id, p_transaction_id, 'credit', p_amount, v_recipient_balance, v_recipient_after, 'NGN', p_description, v_recipient_hash, v_recipient_prev_hash, v_now);

  UPDATE accounts SET balance = v_operating_after, updated_at = now() WHERE id = p_operating_account_id;
  UPDATE accounts SET balance = v_recipient_after, updated_at = now() WHERE id = p_recipient_account_id;

  RETURN QUERY SELECT v_operating_balance, v_operating_after, v_recipient_balance, v_recipient_after;
END;
$function$;
CREATE OR REPLACE FUNCTION public.process_platform_fee_charge(p_payer_account_id uuid, p_operating_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text DEFAULT 'Platform fee'::text)
 RETURNS TABLE(payer_balance_before numeric, payer_balance_after numeric, operating_balance_before numeric, operating_balance_after numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_payer_balance NUMERIC; v_operating_balance NUMERIC;
  v_payer_after NUMERIC;   v_operating_after NUMERIC;
  v_payer_prev_hash TEXT;  v_operating_prev_hash TEXT;
  v_payer_hash TEXT;       v_operating_hash TEXT;
  v_now TIMESTAMPTZ;
  v_now_epoch TEXT;
  v_ids uuid[];
BEGIN
  -- Money amounts are whole naira (the ledger columns are bigint). Refuse anything else instead of letting the
  -- assignment to bigint round it silently, which could create or destroy money.
  PERFORM public.assert_whole_naira(p_amount, 'fee amount');
  -- Deadlock-safe ordered locking, same principle as process_wallet_transfer.
  v_ids := ARRAY(SELECT unnest(ARRAY[p_payer_account_id, p_operating_account_id]) ORDER BY 1);
  PERFORM 1 FROM accounts WHERE id = v_ids[1] FOR UPDATE;
  PERFORM 1 FROM accounts WHERE id = v_ids[2] FOR UPDATE;

  SELECT balance INTO v_payer_balance     FROM accounts WHERE id = p_payer_account_id;
  SELECT balance INTO v_operating_balance FROM accounts WHERE id = p_operating_account_id;

  IF v_payer_balance IS NULL THEN RAISE EXCEPTION 'Payer account not found'; END IF;
  IF v_operating_balance IS NULL THEN RAISE EXCEPTION 'Operating account not found'; END IF;
  IF v_payer_balance < p_amount THEN RAISE EXCEPTION 'Insufficient funds'; END IF;

  v_payer_after     := v_payer_balance - p_amount;
  v_operating_after := v_operating_balance + p_amount;  -- always allowed — a credit
  v_now             := clock_timestamp();
  v_now_epoch       := extract(epoch from v_now)::TEXT;

  SELECT entry_hash INTO v_payer_prev_hash     FROM ledger_entries WHERE account_id = p_payer_account_id     ORDER BY created_at DESC LIMIT 1;
  SELECT entry_hash INTO v_operating_prev_hash FROM ledger_entries WHERE account_id = p_operating_account_id ORDER BY created_at DESC LIMIT 1;
  IF v_payer_prev_hash IS NULL THEN v_payer_prev_hash := 'GENESIS'; END IF;
  IF v_operating_prev_hash IS NULL THEN v_operating_prev_hash := 'GENESIS'; END IF;

  v_payer_hash     := encode(digest(p_payer_account_id::TEXT     || ':' || p_transaction_id::TEXT || ':debit:'  || p_amount::TEXT || ':' || v_payer_balance::TEXT     || ':' || v_payer_after::TEXT     || ':' || v_payer_prev_hash     || ':' || v_now_epoch, 'sha256'), 'hex');
  v_operating_hash := encode(digest(p_operating_account_id::TEXT || ':' || p_transaction_id::TEXT || ':credit:' || p_amount::TEXT || ':' || v_operating_balance::TEXT || ':' || v_operating_after::TEXT || ':' || v_operating_prev_hash || ':' || v_now_epoch, 'sha256'), 'hex');

  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_payer_account_id, p_transaction_id, 'debit', p_amount, v_payer_balance, v_payer_after, 'NGN', p_description, v_payer_hash, v_payer_prev_hash, v_now);
  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_operating_account_id, p_transaction_id, 'credit', p_amount, v_operating_balance, v_operating_after, 'NGN', 'Platform fee revenue', v_operating_hash, v_operating_prev_hash, v_now);

  UPDATE accounts SET balance = v_payer_after,     updated_at = now() WHERE id = p_payer_account_id;
  UPDATE accounts SET balance = v_operating_after, updated_at = now() WHERE id = p_operating_account_id;

  RETURN QUERY SELECT v_payer_balance, v_payer_after, v_operating_balance, v_operating_after;
END;
$function$;
CREATE OR REPLACE FUNCTION public.process_platform_fee_reversal(p_payer_account_id uuid, p_operating_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text DEFAULT 'Platform fee reversal'::text)
 RETURNS TABLE(payer_balance_before numeric, payer_balance_after numeric, operating_balance_before numeric, operating_balance_after numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_payer_balance NUMERIC; v_operating_balance NUMERIC;
  v_payer_after NUMERIC;   v_operating_after NUMERIC;
  v_payer_prev_hash TEXT;  v_operating_prev_hash TEXT;
  v_payer_hash TEXT;       v_operating_hash TEXT;
  v_now TIMESTAMPTZ;
  v_now_epoch TEXT;
  v_ids uuid[];
BEGIN
  -- Money amounts are whole naira (the ledger columns are bigint). Refuse anything else instead of letting the
  -- assignment to bigint round it silently, which could create or destroy money.
  PERFORM public.assert_whole_naira(p_amount, 'fee reversal amount');
  v_ids := ARRAY(SELECT unnest(ARRAY[p_payer_account_id, p_operating_account_id]) ORDER BY 1);
  PERFORM 1 FROM accounts WHERE id = v_ids[1] FOR UPDATE;
  PERFORM 1 FROM accounts WHERE id = v_ids[2] FOR UPDATE;

  SELECT balance INTO v_payer_balance     FROM accounts WHERE id = p_payer_account_id;
  SELECT balance INTO v_operating_balance FROM accounts WHERE id = p_operating_account_id;

  IF v_payer_balance IS NULL THEN RAISE EXCEPTION 'Payer account not found'; END IF;
  IF v_operating_balance IS NULL THEN RAISE EXCEPTION 'Operating account not found'; END IF;

  v_payer_after     := v_payer_balance + p_amount;      -- a credit, always allowed
  v_operating_after := v_operating_balance - p_amount;  -- deliberately unchecked
  v_now             := clock_timestamp();
  v_now_epoch       := extract(epoch from v_now)::TEXT;

  SELECT entry_hash INTO v_payer_prev_hash     FROM ledger_entries WHERE account_id = p_payer_account_id     ORDER BY created_at DESC LIMIT 1;
  SELECT entry_hash INTO v_operating_prev_hash FROM ledger_entries WHERE account_id = p_operating_account_id ORDER BY created_at DESC LIMIT 1;
  IF v_payer_prev_hash IS NULL THEN v_payer_prev_hash := 'GENESIS'; END IF;
  IF v_operating_prev_hash IS NULL THEN v_operating_prev_hash := 'GENESIS'; END IF;

  v_payer_hash     := encode(digest(p_payer_account_id::TEXT     || ':' || p_transaction_id::TEXT || ':credit:' || p_amount::TEXT || ':' || v_payer_balance::TEXT     || ':' || v_payer_after::TEXT     || ':' || v_payer_prev_hash     || ':' || v_now_epoch, 'sha256'), 'hex');
  v_operating_hash := encode(digest(p_operating_account_id::TEXT || ':' || p_transaction_id::TEXT || ':debit:'  || p_amount::TEXT || ':' || v_operating_balance::TEXT || ':' || v_operating_after::TEXT || ':' || v_operating_prev_hash || ':' || v_now_epoch, 'sha256'), 'hex');

  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_payer_account_id, p_transaction_id, 'credit', p_amount, v_payer_balance, v_payer_after, 'NGN', p_description, v_payer_hash, v_payer_prev_hash, v_now);
  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_operating_account_id, p_transaction_id, 'debit', p_amount, v_operating_balance, v_operating_after, 'NGN', 'Platform fee revenue reversed', v_operating_hash, v_operating_prev_hash, v_now);

  UPDATE accounts SET balance = v_payer_after,     updated_at = now() WHERE id = p_payer_account_id;
  UPDATE accounts SET balance = v_operating_after, updated_at = now() WHERE id = p_operating_account_id;

  RETURN QUERY SELECT v_payer_balance, v_payer_after, v_operating_balance, v_operating_after;
END;
$function$;
CREATE OR REPLACE FUNCTION public.process_wallet_transfer(p_sender_account_id uuid, p_recipient_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text DEFAULT 'Wallet transfer'::text)
 RETURNS TABLE(sender_balance_before numeric, sender_balance_after numeric, recipient_balance_before numeric, recipient_balance_after numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_sender_balance NUMERIC; v_recipient_balance NUMERIC;
  v_sender_after NUMERIC;   v_recipient_after NUMERIC;
  v_sender_prev_hash TEXT;  v_recip_prev_hash TEXT;
  v_sender_hash TEXT;       v_recip_hash TEXT;
  v_now TIMESTAMPTZ;
  v_now_epoch TEXT;
BEGIN
  -- OW-64 (2026-11-17): a transfer from an account to itself reads one balance twice and writes both sides from it (balance 1000, transfer 400 -> 1400): refuse it here, whatever the caller checks.
  IF p_sender_account_id = p_recipient_account_id THEN
    RAISE EXCEPTION 'a wallet transfer needs two different accounts (sender and recipient are both %)', p_sender_account_id USING ERRCODE = 'CG023';
  END IF;
  -- Money amounts are whole naira (the ledger columns are bigint). Refuse anything else instead of letting the
  -- assignment to bigint round it silently, which could create or destroy money.
  PERFORM public.assert_whole_naira(p_amount, 'amount');
  IF p_sender_account_id < p_recipient_account_id THEN
    SELECT balance INTO v_sender_balance    FROM accounts WHERE id = p_sender_account_id    FOR UPDATE;
    SELECT balance INTO v_recipient_balance FROM accounts WHERE id = p_recipient_account_id FOR UPDATE;
  ELSE
    SELECT balance INTO v_recipient_balance FROM accounts WHERE id = p_recipient_account_id FOR UPDATE;
    SELECT balance INTO v_sender_balance    FROM accounts WHERE id = p_sender_account_id    FOR UPDATE;
  END IF;
  IF v_sender_balance IS NULL    THEN RAISE EXCEPTION 'Sender account not found';    END IF;
  IF v_recipient_balance IS NULL THEN RAISE EXCEPTION 'Recipient account not found'; END IF;
  IF v_sender_balance < p_amount THEN RAISE EXCEPTION 'Insufficient funds';          END IF;
  v_sender_after    := v_sender_balance - p_amount;
  v_recipient_after := v_recipient_balance + p_amount;
  v_now             := clock_timestamp();
  v_now_epoch       := extract(epoch from v_now)::TEXT;
  SELECT entry_hash INTO v_sender_prev_hash FROM ledger_entries WHERE account_id = p_sender_account_id    ORDER BY created_at DESC LIMIT 1;
  SELECT entry_hash INTO v_recip_prev_hash  FROM ledger_entries WHERE account_id = p_recipient_account_id ORDER BY created_at DESC LIMIT 1;
  IF v_sender_prev_hash IS NULL THEN v_sender_prev_hash := 'GENESIS'; END IF;
  IF v_recip_prev_hash  IS NULL THEN v_recip_prev_hash  := 'GENESIS'; END IF;
  v_sender_hash := encode(digest(p_sender_account_id::TEXT || ':' || p_transaction_id::TEXT || ':debit:'  || p_amount::TEXT || ':' || v_sender_balance::TEXT    || ':' || v_sender_after::TEXT    || ':' || v_sender_prev_hash || ':' || v_now_epoch, 'sha256'), 'hex');
  v_recip_hash  := encode(digest(p_recipient_account_id::TEXT || ':' || p_transaction_id::TEXT || ':credit:' || p_amount::TEXT || ':' || v_recipient_balance::TEXT || ':' || v_recipient_after::TEXT || ':' || v_recip_prev_hash  || ':' || v_now_epoch, 'sha256'), 'hex');
  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_sender_account_id,    p_transaction_id, 'debit',  p_amount, v_sender_balance,    v_sender_after,    'NGN', p_description, v_sender_hash, v_sender_prev_hash, v_now);
  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_recipient_account_id, p_transaction_id, 'credit', p_amount, v_recipient_balance, v_recipient_after, 'NGN', p_description, v_recip_hash,  v_recip_prev_hash,  v_now);
  UPDATE accounts SET balance = v_sender_after,    updated_at = now() WHERE id = p_sender_account_id;
  UPDATE accounts SET balance = v_recipient_after, updated_at = now() WHERE id = p_recipient_account_id;
  RETURN QUERY SELECT v_sender_balance, v_sender_after, v_recipient_balance, v_recipient_after;
END;
$function$;
CREATE OR REPLACE FUNCTION public.rate_limit_hit(p_bucket text, p_window_ms integer)
 RETURNS TABLE(total_hits integer, reset_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF p_bucket IS NULL OR length(p_bucket) = 0 OR p_window_ms IS NULL OR p_window_ms <= 0 THEN
    RAISE EXCEPTION 'rate_limit_hit: bucket and a positive window are required';
  END IF;
  -- housekeeping: about 1 call in 100 removes counters that ended over an hour ago, so the table stays small without a scheduled job
  IF random() < 0.01 THEN
    DELETE FROM public.rate_limit_counters WHERE window_ends_at < now() - interval '1 hour';
  END IF;
  RETURN QUERY
  INSERT INTO public.rate_limit_counters AS c (bucket, window_ends_at, hits)
  VALUES (p_bucket, now() + make_interval(secs => p_window_ms / 1000.0), 1)
  ON CONFLICT (bucket) DO UPDATE SET
    hits           = CASE WHEN c.window_ends_at <= now() THEN 1 ELSE c.hits + 1 END,
    window_ends_at = CASE WHEN c.window_ends_at <= now() THEN now() + make_interval(secs => p_window_ms / 1000.0) ELSE c.window_ends_at END
  RETURNING c.hits, c.window_ends_at;
END;
$function$;
CREATE OR REPLACE FUNCTION public.rate_limit_peek(p_bucket text)
 RETURNS TABLE(total_hits integer, reset_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT c.hits, c.window_ends_at FROM public.rate_limit_counters c WHERE c.bucket = p_bucket AND c.window_ends_at > now();
$function$;
CREATE OR REPLACE FUNCTION public.rate_limit_release(p_bucket text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  UPDATE public.rate_limit_counters SET hits = greatest(hits - 1, 0) WHERE bucket = p_bucket;
$function$;
CREATE OR REPLACE FUNCTION public.rate_limit_reset(p_bucket text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  DELETE FROM public.rate_limit_counters WHERE bucket = p_bucket;
$function$;
CREATE OR REPLACE FUNCTION public.reapply_erasures()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE r record; n integer := 0; touched integer := 0; res jsonb;
BEGIN
  FOR r IN SELECT DISTINCT subject_user_id FROM public.erasure_operations WHERE status = 'completed' LOOP
    res := public.anonymise_personal_data(r.subject_user_id); n := n + 1; touched := touched + COALESCE((res->>'users')::int, 0) + COALESCE((res->>'profiles')::int, 0);
  END LOOP;
  IF touched > 0 THEN INSERT INTO public.audit_logs (action, outcome, actor_type, source, entity_type, reason, metadata) VALUES ('erasures_reapplied_after_restore', 'succeeded', 'system', 'system', 'erasure_operation', 'personal data that reappeared from a backup was anonymised again', jsonb_build_object('subjects', n, 'rows', touched)); END IF;
  RETURN jsonb_build_object('subjects_checked', n, 'rows_anonymised_again', touched);
END;
$function$;
CREATE OR REPLACE FUNCTION public.reconcile_fail_transaction_if_no_ledger(p_transaction_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE v_status text;
BEGIN
  SELECT status::text INTO v_status FROM public.transactions WHERE id = p_transaction_id FOR UPDATE;
  IF NOT FOUND OR v_status <> 'pending' THEN RETURN 'not_pending'; END IF;
  IF EXISTS (SELECT 1 FROM public.ledger_entries WHERE transaction_id = p_transaction_id) THEN RETURN 'has_ledger'; END IF;
  UPDATE public.transactions SET status = 'failed', updated_at = now() WHERE id = p_transaction_id AND status = 'pending';
  RETURN 'failed';
END $function$;
CREATE OR REPLACE FUNCTION public.reconcile_provider_statement(p_batch_id uuid, p_grace interval DEFAULT '02:00:00'::interval)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  b public.provider_statement_batches%ROWTYPE; run_id uuid; n_lines integer; n_matched integer; n_new bigint := 0; k bigint;
BEGIN
  SELECT * INTO b FROM public.provider_statement_batches WHERE id = p_batch_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'batch_not_found'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('provider_statement:' || p_batch_id::text));              -- one run per batch at a time

  INSERT INTO public.reconciliation_runs (run_type, status, started_at, metadata) VALUES ('provider_statement', 'running', now(), jsonb_build_object('batch_id', b.id, 'provider', b.provider, 'mode', b.mode)) RETURNING id INTO run_id;

  DROP TABLE IF EXISTS _ps_match; DROP TABLE IF EXISTS _ps_find;       -- re-runnable inside one transaction
  CREATE TEMP TABLE _ps_match ON COMMIT DROP AS
  SELECT l.id AS line_id, l.provider, l.provider_ref, l.session_id, l.direction, l.amount AS p_amount, l.status_class, l.occurred_at,
         x.tx_id, x.matched_by, t.transaction_type AS t_type, t.status::text AS t_status, t.total_amount AS t_total,
         COALESCE((SELECT sum(e.amount) FROM public.ledger_entries e JOIN public.accounts a ON a.id = e.account_id WHERE e.transaction_id = x.tx_id AND e.entry_type = 'credit' AND a.account_type <> 'mfb_mirror'), 0) AS credited
    FROM public.provider_statement_lines l
    LEFT JOIN LATERAL (
      SELECT c.tx_id, c.matched_by FROM (
        SELECT pr.transaction_id AS tx_id, 'payment_reference' AS matched_by, 1 AS pri FROM public.payment_references pr WHERE pr.provider = l.provider AND pr.provider_reference = l.provider_ref
        UNION ALL SELECT t1.id, 'transaction_reference', 2 FROM public.transactions t1 WHERE t1.reference = l.provider_ref
        UNION ALL SELECT t2.id, 'metadata_providerReference', 3 FROM public.transactions t2 WHERE t2.metadata->>'providerReference' = l.provider_ref
        UNION ALL SELECT t3.id, 'metadata_sessionId', 4 FROM public.transactions t3 WHERE l.session_id IS NOT NULL AND t3.metadata->>'sessionId' = l.session_id
      ) c ORDER BY c.pri LIMIT 1) x ON true
    LEFT JOIN public.transactions t ON t.id = x.tx_id
   WHERE l.batch_id = p_batch_id;

  SELECT count(*), count(*) FILTER (WHERE tx_id IS NOT NULL) INTO n_lines, n_matched FROM _ps_match;

  -- classify each line into at most one finding (the most serious applicable)
  CREATE TEMP TABLE _ps_find ON COMMIT DROP AS
  SELECT m.*, f.kind, f.severity, f.detail FROM _ps_match m
  CROSS JOIN LATERAL (SELECT
    CASE
      WHEN m.tx_id IS NULL AND m.direction = 'inflow'  THEN 'provider_only_inflow'
      WHEN m.tx_id IS NULL AND m.direction = 'outflow' THEN 'provider_only_outflow'
      WHEN m.direction = 'inflow'  AND m.t_type NOT IN ('deposit', 'suspense_credit') THEN 'provider_direction_mismatch'
      WHEN m.direction = 'outflow' AND m.t_type NOT IN ('withdrawal', 'airtime', 'data', 'bill', 'transfer') THEN 'provider_direction_mismatch'
      WHEN m.direction = 'inflow'  AND m.p_amount <> (CASE WHEN m.credited > 0 THEN m.credited ELSE m.t_total END) THEN 'provider_amount_mismatch'
      WHEN m.direction = 'outflow' AND m.p_amount <> m.t_total THEN 'provider_amount_mismatch'
      WHEN m.status_class = 'success' AND m.t_status IN ('failed', 'reversed') THEN 'provider_status_mismatch'
      WHEN m.status_class = 'failed'  AND m.t_status = 'success' THEN 'provider_status_mismatch'
      WHEN m.status_class = 'success' AND m.t_status IN ('pending', 'processing') THEN 'provider_confirmed_internal_pending'
      WHEN m.status_class IN ('pending', 'unknown') AND m.t_status = 'success' THEN 'provider_not_final'
      ELSE NULL END AS kind,
    CASE
      WHEN m.tx_id IS NULL AND m.direction = 'inflow' THEN 'critical' WHEN m.tx_id IS NULL THEN 'high'
      WHEN m.direction = 'inflow'  AND m.t_type NOT IN ('deposit', 'suspense_credit') THEN 'high'
      WHEN m.direction = 'outflow' AND m.t_type NOT IN ('withdrawal', 'airtime', 'data', 'bill', 'transfer') THEN 'high'
      WHEN m.direction = 'inflow'  AND m.p_amount <> (CASE WHEN m.credited > 0 THEN m.credited ELSE m.t_total END) THEN 'critical'
      WHEN m.direction = 'outflow' AND m.p_amount <> m.t_total THEN 'critical'
      WHEN m.status_class IN ('success', 'failed') AND ((m.status_class = 'success' AND m.t_status IN ('failed', 'reversed')) OR (m.status_class = 'failed' AND m.t_status = 'success')) THEN 'critical'
      WHEN m.status_class = 'success' AND m.t_status IN ('pending', 'processing') THEN 'high'
      WHEN m.status_class IN ('pending', 'unknown') AND m.t_status = 'success' THEN 'medium'
      ELSE NULL END AS severity,
    format('%s %s of %s on %s (provider status %s) vs ours: %s', m.direction, m.provider_ref, m.p_amount, m.occurred_at::date, m.status_class,
           CASE WHEN m.tx_id IS NULL THEN 'no record' ELSE format('%s %s %s (credited %s), matched by %s', m.t_type, m.t_total, m.t_status, m.credited, m.matched_by) END) AS detail
  ) f;

  -- duplicate provider lines: the same reference twice in the same direction (within the batch or already seen in another batch)
  INSERT INTO _ps_find (line_id, provider, provider_ref, session_id, direction, p_amount, status_class, occurred_at, tx_id, matched_by, t_type, t_status, t_total, credited, kind, severity, detail)
  SELECT DISTINCT ON (l.provider, l.provider_ref, l.direction) l.id, l.provider, l.provider_ref, l.session_id, l.direction, l.amount, l.status_class, l.occurred_at, NULL, NULL, NULL, NULL, NULL, 0,
         'provider_duplicate_line', 'high', format('%s %s appears %s times in the provider statements', l.direction, l.provider_ref, d.n)
    FROM public.provider_statement_lines l
    JOIN (SELECT provider, provider_ref, direction, count(*) n FROM public.provider_statement_lines GROUP BY 1, 2, 3 HAVING count(*) > 1) d USING (provider, provider_ref, direction)
   WHERE l.batch_id = p_batch_id ORDER BY l.provider, l.provider_ref, l.direction, l.id;

  -- OUR side with no provider evidence: only inside the period this statement covers, and only after the grace window (a late statement is not a finding)
  INSERT INTO _ps_find (line_id, provider, provider_ref, session_id, direction, p_amount, status_class, occurred_at, tx_id, matched_by, t_type, t_status, t_total, credited, kind, severity, detail)
  SELECT NULL, b.provider, COALESCE(t.reference, t.id::text), NULL, CASE WHEN t.transaction_type IN ('deposit', 'suspense_credit') THEN 'inflow' ELSE 'outflow' END, 0, 'unknown', t.created_at, t.id, NULL, t.transaction_type, t.status::text, t.total_amount, 0,
         'internal_only_no_provider_evidence', 'high',
         format('our %s %s of %s on %s is marked success and appears in no provider statement for %s..%s', t.transaction_type, COALESCE(t.reference, t.id::text), t.total_amount, t.created_at::date, b.period_from::date, b.period_to::date)
    FROM public.transactions t
   WHERE b.mode = 'live' AND t.status = 'success' AND t.created_at >= b.period_from AND t.created_at <= b.period_to - p_grace
     AND t.transaction_type IN ('deposit', 'suspense_credit', 'withdrawal', 'airtime', 'data', 'bill')
     AND (t.transaction_type IN ('withdrawal', 'airtime', 'data', 'bill') OR EXISTS (SELECT 1 FROM public.payment_references pr WHERE pr.transaction_id = t.id AND pr.provider = b.provider))
     AND NOT EXISTS (SELECT 1 FROM public.provider_statement_lines l WHERE l.provider = b.provider AND (l.provider_ref = t.reference OR l.provider_ref IN (SELECT pr.provider_reference FROM public.payment_references pr WHERE pr.transaction_id = t.id) OR l.provider_ref = t.metadata->>'providerReference'));

  -- one item per provider line (the match picture), one finding per (type, subject), ever
  -- the match picture: one item per provider line (matched, or the kind of finding), plus one per internal-only finding
  INSERT INTO public.reconciliation_items (run_id, transaction_id, match_status, variance_amount, notes)
  SELECT run_id, m.tx_id, COALESCE(f.kind, 'matched'), CASE WHEN m.tx_id IS NOT NULL THEN (m.p_amount - CASE WHEN m.direction = 'inflow' AND m.credited > 0 THEN m.credited ELSE m.t_total END)::bigint END,
         left(COALESCE(f.detail, format('%s %s matched by %s', m.direction, m.provider_ref, m.matched_by)), 400)
    FROM _ps_match m LEFT JOIN _ps_find f ON f.line_id = m.line_id AND f.kind IS NOT NULL
  UNION ALL
  SELECT run_id, f.tx_id, f.kind, NULL, left(f.detail, 400) FROM _ps_find f WHERE f.line_id IS NULL AND f.kind IS NOT NULL;

  INSERT INTO public.reconciliation_mismatches (run_id, transaction_id, issue_type, severity, description, resolved)
  SELECT run_id, f.tx_id, f.kind, f.severity, left('[' || b.mode || ' ' || b.provider || '] ' || f.detail, 900) || ' [subject=pstmt:' || f.kind || ':' || f.direction || ':' || f.provider_ref || ']', false
    FROM _ps_find f
   WHERE f.kind IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.reconciliation_mismatches x WHERE x.issue_type = f.kind AND strpos(x.description, '[subject=pstmt:' || f.kind || ':' || f.direction || ':' || f.provider_ref || ']') > 0);
  GET DIAGNOSTICS n_new = ROW_COUNT;

  UPDATE public.reconciliation_runs SET status = 'completed', completed_at = now(),
         metadata = metadata || jsonb_build_object('lines', n_lines, 'matched', n_matched, 'new_findings', n_new, 'findings_by_kind', COALESCE((SELECT jsonb_object_agg(kind, c) FROM (SELECT kind, count(*) c FROM _ps_find WHERE kind IS NOT NULL GROUP BY 1) q), '{}'::jsonb))
   WHERE id = run_id;
  RETURN jsonb_build_object('outcome', 'completed', 'run_id', run_id, 'lines', n_lines, 'matched', n_matched, 'new_findings', n_new,
    'findings_by_kind', COALESCE((SELECT jsonb_object_agg(kind, c) FROM (SELECT kind, count(*) c FROM _ps_find WHERE kind IS NOT NULL GROUP BY 1) q), '{}'::jsonb), 'mode', b.mode);
END;
$function$;
CREATE OR REPLACE FUNCTION public.reconcile_trust_snapshot_gap(p_user uuid, p_window text DEFAULT '30_day'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE n jsonb; v_id uuid; v_key text;
BEGIN
  SELECT to_jsonb(t) INTO n FROM public.trust_engine t WHERE t.user_id = p_user AND t.window_type::text = p_window;
  IF n IS NULL THEN RAISE EXCEPTION 'decision_snapshot_invalid: no Trust row for user %', p_user USING ERRCODE = 'DS400'; END IF;
  v_key := 'trust_band_change_late:' || p_user || ':' || p_window || ':' || coalesce(n ->> 'computed_at', n ->> 'id');
  INSERT INTO public.decision_snapshots (decision_key, category, decision_type, subject_user_id, decided_at, outcome, outcome_detail, inputs, evidence_refs, engine_version, policy_versions,
      thresholds, reason_codes, explanation, missing_evidence, source_timestamps, responsible_process, inputs_hash)
  VALUES (v_key, 'promotion', 'trust_band_change', p_user, coalesce((n ->> 'computed_at')::timestamptz, clock_timestamp()), 'late_capture',
      jsonb_build_object('new_band', n ->> 'trust_band', 'new_maturity_stage', n ->> 'maturity_stage', 'new_trust_score', n ->> 'chiuba_trust_score', 'captured_late', true),
      n - 'display_message' - 'inputs_snapshot', jsonb_build_array(jsonb_build_object('type', 'trust_engine', 'id', n ->> 'id', 'as_of', n ->> 'computed_at')),
      coalesce(n ->> 'trust_model_version', 'unknown'), jsonb_build_object('trust_model_version', n ->> 'trust_model_version', 'computation_version', n ->> 'computation_version'), '{}'::jsonb,
      ARRAY['TRUST_BAND_CAPTURED_LATE'],
      'Captured late by reconciliation from the CURRENT stored Trust row because the original change had no snapshot. The time and inputs of the original change are not known.',
      jsonb_build_array(jsonb_build_object('item', 'original_capture', 'status', 'failed_or_missing')), jsonb_build_object('captured_at', clock_timestamp()),
      'reconcile_trust_snapshot_gap', md5(n::text))
  ON CONFLICT (decision_key) DO NOTHING RETURNING id INTO v_id;
  RETURN v_id;
END $function$;
CREATE OR REPLACE FUNCTION public.record_decision_snapshot(p_header jsonb, p_candidates jsonb DEFAULT '[]'::jsonb)
 RETURNS TABLE(snapshot_id uuid, replayed boolean, inputs_hash text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_key text := p_header ->> 'decision_key';
  v_hash text;
  v_id uuid;
  v_existing_hash text;
  v_reasons text[];
  c jsonb;
BEGIN
  IF jsonb_typeof(p_header) IS DISTINCT FROM 'object' OR jsonb_typeof(coalesce(p_candidates, '[]'::jsonb)) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'decision_snapshot_invalid: header must be an object and candidates an array' USING ERRCODE = 'DS400';
  END IF;
  IF v_key IS NULL OR length(v_key) < 8 THEN RAISE EXCEPTION 'decision_snapshot_invalid: decision_key is required' USING ERRCODE = 'DS400'; END IF;
  IF jsonb_typeof(p_header -> 'inputs') IS DISTINCT FROM 'object' OR jsonb_typeof(p_header -> 'outcome_detail') IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'decision_snapshot_invalid: inputs and outcome_detail must be objects' USING ERRCODE = 'DS400';
  END IF;
  v_reasons := ARRAY(SELECT jsonb_array_elements_text(coalesce(p_header -> 'reason_codes', '[]'::jsonb)));
  v_hash := md5(jsonb_build_object('inputs', p_header -> 'inputs', 'outcome', p_header -> 'outcome_detail', 'candidates', coalesce(p_candidates, '[]'::jsonb))::text);

  INSERT INTO public.decision_snapshots (decision_key, category, decision_type, subject_user_id, group_id, rotation_number, cycle_number, decided_at, outcome, outcome_detail,
      inputs, evidence_refs, engine_version, policy_versions, thresholds, reason_codes, explanation, missing_evidence, source_timestamps, responsible_process, inputs_hash)
  VALUES (v_key, p_header ->> 'category', p_header ->> 'decision_type', (p_header ->> 'subject_user_id')::uuid, (p_header ->> 'group_id')::uuid,
      (p_header ->> 'rotation_number')::int, (p_header ->> 'cycle_number')::int, (p_header ->> 'decided_at')::timestamptz, p_header ->> 'outcome', p_header -> 'outcome_detail',
      p_header -> 'inputs', coalesce(p_header -> 'evidence_refs', '[]'::jsonb), p_header ->> 'engine_version', coalesce(p_header -> 'policy_versions', '{}'::jsonb),
      coalesce(p_header -> 'thresholds', '{}'::jsonb), v_reasons, p_header ->> 'explanation', coalesce(p_header -> 'missing_evidence', '[]'::jsonb),
      coalesce(p_header -> 'source_timestamps', '{}'::jsonb), p_header ->> 'responsible_process', v_hash)
  ON CONFLICT (decision_key) DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    SELECT s.id, s.inputs_hash INTO v_id, v_existing_hash FROM public.decision_snapshots s WHERE s.decision_key = v_key;
    IF v_existing_hash IS DISTINCT FROM v_hash THEN
      RAISE EXCEPTION 'decision_snapshot_conflict: key % already holds a different decision', v_key USING ERRCODE = 'DS409';
    END IF;
    RETURN QUERY SELECT v_id, true, v_hash;
    RETURN;
  END IF;

  FOR c IN SELECT * FROM jsonb_array_elements(coalesce(p_candidates, '[]'::jsonb)) LOOP
    INSERT INTO public.decision_snapshot_candidates (snapshot_id, subject_user_id, member_id, eligible, exclusion_reasons, inputs, criteria, draw_key, rank)
    VALUES (v_id, (c ->> 'subject_user_id')::uuid, (c ->> 'member_id')::uuid, (c ->> 'eligible')::boolean, coalesce(c -> 'exclusion_reasons', '[]'::jsonb),
            c -> 'inputs', coalesce(c -> 'criteria', '[]'::jsonb), c -> 'draw_key', (c ->> 'rank')::int);
  END LOOP;
  RETURN QUERY SELECT v_id, false, v_hash;
END $function$;
CREATE OR REPLACE FUNCTION public.record_group_member_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status::text IS NOT DISTINCT FROM NEW.status::text THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.group_member_status_history
    (member_id, group_id, user_id, from_status, to_status, role, joined_at, left_at, removed_at, removal_reason)
  VALUES
    (NEW.id, NEW.group_id, NEW.user_id,
     CASE WHEN TG_OP = 'UPDATE' THEN OLD.status::text END, NEW.status::text, NEW.role::text,
     NEW.joined_at, NEW.left_at, NEW.removed_at, NEW.removal_reason);
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.record_recovery_notification_result(p_id uuid, p_status text, p_provider_reference text, p_mock boolean, p_error text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  UPDATE public.recovery_notifications SET status = p_status, provider_reference = p_provider_reference, provider_mock = COALESCE(p_mock, false), last_error = left(p_error, 300), updated_at = now()
   WHERE id = p_id AND status = 'pending' AND p_status IN ('provider_accepted', 'failed', 'skipped');
$function$;
CREATE OR REPLACE FUNCTION public.refuse_webhook_evidence_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
  RAISE EXCEPTION 'provider webhook evidence is append-only: % on % is not allowed', TG_OP, TG_TABLE_NAME USING ERRCODE = 'CG006';
END $function$;
CREATE OR REPLACE FUNCTION public.register_transaction_biometric_key(p_user_id uuid, p_device_id uuid, p_public_key text, p_platform text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_id uuid;
BEGIN
  UPDATE public.transaction_biometric_keys SET revoked_at = now(), revoked_reason = 'replaced_by_new_registration' WHERE user_id = p_user_id AND device_id = p_device_id AND revoked_at IS NULL;
  INSERT INTO public.transaction_biometric_keys (user_id, device_id, public_key, platform) VALUES (p_user_id, p_device_id, p_public_key, p_platform) RETURNING id INTO v_id;
  INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at) VALUES ('transaction_biometric_enabled', p_user_id, v_id, 'transaction_biometric_key', jsonb_build_object('platform', p_platform), now());
  RETURN jsonb_build_object('outcome', 'registered', 'id', v_id);
END;
$function$;
CREATE OR REPLACE FUNCTION public.remove_leader_with_succession_atomic(p_group_id uuid, p_removed_member_id uuid, p_successor_member_id uuid, p_removal_reason text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_removed_status public.group_members.status%TYPE;
  v_current_count public.groups.current_member_count%TYPE;
  v_total_defaults public.groups.total_defaults%TYPE;
  v_successor_group public.group_members.group_id%TYPE;
  v_successor_status public.group_members.status%TYPE;
BEGIN
  SELECT current_member_count, total_defaults INTO v_current_count, v_total_defaults
  FROM public.groups WHERE id = p_group_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;

  SELECT status INTO v_removed_status
  FROM public.group_members WHERE id = p_removed_member_id FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;

  -- Idempotent replay: already removed by an earlier/concurrent call — safe no-op.
  IF v_removed_status::text <> 'active' THEN
    RETURN 'already_removed';
  END IF;

  IF p_successor_member_id IS NOT NULL THEN
    SELECT group_id, status INTO v_successor_group, v_successor_status
    FROM public.group_members WHERE id = p_successor_member_id FOR UPDATE;

    IF NOT FOUND OR v_successor_group <> p_group_id
       OR v_successor_status::text <> 'active'
       OR p_successor_member_id = p_removed_member_id THEN
      RETURN 'successor_not_eligible';
    END IF;

    UPDATE public.group_members SET role = 'leader' WHERE id = p_successor_member_id;
  END IF;
  -- p_successor_member_id NULL => no eligible successor (caller's own
  -- rankPayoutOrder() already determined this) — group becomes explicitly
  -- leaderless, never invented.

  UPDATE public.group_members
    SET status = 'removed', role = 'member', removed_at = NOW(), removed_by = NULL, removal_reason = p_removal_reason
    WHERE id = p_removed_member_id;

  UPDATE public.groups
    SET current_member_count = GREATEST(COALESCE(v_current_count, 1) - 1, 0),
        total_defaults = COALESCE(v_total_defaults, 0) + 1
    WHERE id = p_group_id;

  RETURN 'ok';
END;
$function$;
CREATE OR REPLACE FUNCTION public.report_decision_snapshot_gaps(p_since timestamp with time zone)
 RETURNS TABLE(gap_type text, subject_user_id uuid, detail jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
BEGIN
  RETURN QUERY
    SELECT 'capture_failure'::text, NULL::uuid, jsonb_build_object('decision_key', f.decision_key, 'decision_type', f.decision_type, 'sqlstate', f.sqlstate, 'at', f.created_at)
      FROM public.decision_snapshot_failures f WHERE f.created_at >= p_since;
  RETURN QUERY
    SELECT 'trust_band_without_snapshot'::text, te.user_id,
           jsonb_build_object('current_band', te.trust_band::text, 'expected_previous_band', e.band, 'computed_at', te.computed_at)
      FROM public.trust_engine te
      CROSS JOIN LATERAL (SELECT coalesce(
          (SELECT s.outcome_detail ->> 'new_band' FROM public.decision_snapshots s
            WHERE s.subject_user_id = te.user_id AND s.decision_type = 'trust_band_change' ORDER BY s.decided_at DESC, s.recorded_at DESC LIMIT 1),
          (SELECT h.trust_band::text FROM public.trust_engine_history h WHERE h.user_id = te.user_id AND h.computed_at < p_since ORDER BY h.computed_at DESC LIMIT 1)) AS band) e
     WHERE te.computed_at >= p_since AND e.band IS NOT NULL AND e.band IS DISTINCT FROM te.trust_band::text;
END $function$;
CREATE OR REPLACE FUNCTION public.report_repeated_ledger_movements()
 RETURNS TABLE(transaction_id uuid, account_id uuid, account_type text, entry_type text, entries bigint, amounts text, first_at timestamp with time zone, last_at timestamp with time zone, has_movement_key boolean, known_historic_case boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
  SELECT le.transaction_id, le.account_id, a.account_type::text, le.entry_type::text, count(*), string_agg(le.amount::text, ',' ORDER BY le.created_at, le.id),
         min(le.created_at), max(le.created_at), bool_or(le.metadata ? 'movement_key'),
         -- The three investigated 2026-08-05 test cases (docs/stage1-review/FINAL_REMEDIATION_REPORT.md): a double mfb_mirror credit and a hand-tested fee transaction.
         (le.transaction_id IN ('448a4ebe-50bb-4705-8b09-641869fc9355', '970df537-d84c-4383-a0e7-0624408cee7a'))
    FROM public.ledger_entries le JOIN public.accounts a ON a.id = le.account_id
   GROUP BY le.transaction_id, le.account_id, a.account_type, le.entry_type
  HAVING count(*) > 1
   ORDER BY min(le.created_at);
$function$;
CREATE OR REPLACE FUNCTION public.resolve_identity_conflict(p_case_id uuid, p_reviewer uuid, p_outcome text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE k public.identity_conflict_cases%ROWTYPE; c public.identity_claims%ROWTYPE;
BEGIN
  IF p_outcome NOT IN ('keep_existing', 'assign_held_to_claimant') THEN RETURN jsonb_build_object('outcome', 'invalid_outcome'); END IF;
  IF p_reviewer IS NULL THEN RETURN jsonb_build_object('outcome', 'reviewer_required'); END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN RETURN jsonb_build_object('outcome', 'reason_required'); END IF;
  SELECT * INTO k FROM public.identity_conflict_cases WHERE id = p_case_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF k.status <> 'open' THEN RETURN jsonb_build_object('outcome', 'already_resolved'); END IF;                    -- replay-safe
  IF p_reviewer = k.claimant_user_id THEN RETURN jsonb_build_object('outcome', 'self_review_forbidden'); END IF;

  IF p_outcome = 'assign_held_to_claimant' THEN
    SELECT * INTO c FROM public.identity_claims WHERE identifier_type = k.identifier_type AND identifier_hash = k.identifier_hash FOR UPDATE;
    IF NOT FOUND OR c.status <> 'held_for_review' THEN RETURN jsonb_build_object('outcome', 'not_held'); END IF;      -- only an unowned held identifier can be assigned; an owned one is never moved
    IF EXISTS (SELECT 1 FROM public.identity_claims WHERE user_id = k.claimant_user_id AND identifier_type = k.identifier_type AND status = 'active') THEN RETURN jsonb_build_object('outcome', 'claimant_already_has_one'); END IF;
    UPDATE public.identity_claims SET user_id = k.claimant_user_id, status = 'active', source = 'reviewed_assignment' WHERE id = c.id;
  END IF;
  UPDATE public.identity_conflict_cases SET status = 'resolved', outcome = p_outcome, resolved_at = now(), resolved_by = p_reviewer, resolution_reason = p_reason WHERE id = k.id;
  INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
  VALUES ('identity_conflict_resolved', k.claimant_user_id, k.id, 'identity_conflict_case', jsonb_build_object('reviewer', p_reviewer, 'outcome', p_outcome, 'reason', p_reason, 'type', k.identifier_type), now());
  RETURN jsonb_build_object('outcome', 'resolved', 'applied', p_outcome);
END;
$function$;
CREATE OR REPLACE FUNCTION public.revoke_staff_access(p_admin_user_id uuid, p_actor uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE au public.admin_users%ROWTYPE; is_owner boolean;
BEGIN
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN RETURN jsonb_build_object('outcome', 'reason_required'); END IF;
  SELECT * INTO au FROM public.admin_users WHERE id = p_admin_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF au.user_id = p_actor THEN RETURN jsonb_build_object('outcome', 'self_revocation_forbidden'); END IF;
  IF NOT au.is_active THEN RETURN jsonb_build_object('outcome', 'already_revoked'); END IF;
  SELECT public.is_wildcard_permissions(r.permissions) INTO is_owner FROM public.admin_roles r WHERE r.id = au.role_id;
  IF is_owner AND public.active_owner_count() <= 1 THEN RETURN jsonb_build_object('outcome', 'last_owner'); END IF;
  UPDATE public.admin_users SET is_active = false WHERE id = au.id;
  UPDATE public.founder_positions SET admin_user_id = NULL, status = 'vacated' WHERE admin_user_id = au.id;
  INSERT INTO public.audit_logs (action, outcome, actor_type, actor_id, user_id, entity_type, entity_id, source, reason, before_state, after_state)
  VALUES ('staff_access_revoked', 'succeeded', 'staff', p_actor, au.user_id, 'admin_user', au.id, 'api', p_reason, jsonb_build_object('is_active', true, 'role_id', au.role_id), jsonb_build_object('is_active', false));
  INSERT INTO public.admin_actions (org_id, actor_id, action_type, target_entity_type, target_entity_id, before_state, after_state, reason)
  VALUES (au.org_id, p_actor, 'revoke_admin', 'user', au.user_id, jsonb_build_object('is_active', true), jsonb_build_object('is_active', false), p_reason);
  RETURN jsonb_build_object('outcome', 'revoked', 'user_id', au.user_id);
END;
$function$;
CREATE OR REPLACE FUNCTION public.revoke_transaction_biometric_keys(p_user_id uuid, p_device_id uuid, p_except_device_id uuid, p_reason text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE n integer;
BEGIN
  UPDATE public.transaction_biometric_keys SET revoked_at = now(), revoked_reason = p_reason
   WHERE user_id = p_user_id AND revoked_at IS NULL AND (p_device_id IS NULL OR device_id = p_device_id) AND (p_except_device_id IS NULL OR device_id <> p_except_device_id);
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at) VALUES ('transaction_biometric_revoked', p_user_id, p_user_id, 'user', jsonb_build_object('count', n, 'reason', p_reason), now()); END IF;
  RETURN n;
END;
$function$;
CREATE OR REPLACE FUNCTION public.revoke_user_sessions(p_user_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE n integer;
BEGIN
  DELETE FROM auth.sessions WHERE user_id = p_user_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$function$;
CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$;
CREATE OR REPLACE FUNCTION public.run_evidence_divergence_check()
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE v_run uuid := gen_random_uuid(); v_f text;
BEGIN
  PERFORM public.evidence_check_obligations(v_run);
  FOREACH v_f IN ARRAY ARRAY['evidence_check_debts','evidence_check_cycles','evidence_check_members'] LOOP
    IF to_regprocedure('public.' || v_f || '(uuid)') IS NOT NULL THEN
      EXECUTE format('SELECT public.%I($1)', v_f) USING v_run;
    END IF;
  END LOOP;
  RETURN v_run;
END;
$function$;
CREATE OR REPLACE FUNCTION public.set_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.test_origin_allowed()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE((SELECT allow_test_origin FROM public.test_origin_policy WHERE id), false);
$function$;
CREATE OR REPLACE FUNCTION public.test_origin_summary()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object(
    'policy_allows_test_origin', public.test_origin_allowed(),
    'marked_accounts', (SELECT count(*) FROM public.profiles WHERE is_test_origin),
    'marked_transactions', (SELECT count(*) FROM public.transactions WHERE is_test_origin),
    'marked_transaction_amount', (SELECT COALESCE(sum(total_amount), 0) FROM public.transactions WHERE is_test_origin),
    'marked_ledger_entries', (SELECT count(*) FROM public.ledger_entries e JOIN public.transactions t ON t.id = e.transaction_id WHERE t.is_test_origin),
    'marked_audit_records', (SELECT count(*) FROM public.audit_logs a WHERE a.transaction_id IN (SELECT id FROM public.transactions WHERE is_test_origin) OR a.user_id IN (SELECT user_id FROM public.profiles WHERE is_test_origin)),
    'legacy_name_prefix_accounts_not_marked', (SELECT count(*) FROM public.profiles WHERE full_name ILIKE 'ZZ_TEST%' AND NOT is_test_origin),
    'legacy_name_prefix_transactions_not_marked', (SELECT count(*) FROM public.transactions t JOIN public.profiles p ON p.user_id = t.initiated_by WHERE p.full_name ILIKE 'ZZ_TEST%' AND NOT t.is_test_origin),
    'unmarked_accounts_total', (SELECT count(*) FROM public.profiles WHERE NOT is_test_origin),
    -- transactions with no initiator cannot inherit a marker at insert; these two numbers show how many there are and how many touch a marked account through the ledger
    'transactions_without_initiator', (SELECT count(*) FROM public.transactions WHERE initiated_by IS NULL),
    'transactions_without_initiator_touching_marked_accounts', (SELECT count(DISTINCT t.id) FROM public.transactions t JOIN public.ledger_entries e ON e.transaction_id = t.id JOIN public.accounts a ON a.id = e.account_id JOIN public.profiles p ON p.user_id = a.owner_id WHERE t.initiated_by IS NULL AND p.is_test_origin)
  );
$function$;
CREATE OR REPLACE FUNCTION public.transfer_group_leadership_atomic(p_group_id uuid, p_from_member_id uuid, p_to_member_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_from_role public.group_members.role%TYPE;
  v_from_status public.group_members.status%TYPE;
  v_to_status public.group_members.status%TYPE;
  v_to_group public.group_members.group_id%TYPE;
BEGIN
  PERFORM 1 FROM public.groups WHERE id = p_group_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;

  SELECT role, status INTO v_from_role, v_from_status
  FROM public.group_members WHERE id = p_from_member_id FOR UPDATE;

  IF NOT FOUND OR v_from_role::text <> 'leader' OR v_from_status::text <> 'active' THEN
    RETURN 'from_not_leader';
  END IF;

  SELECT group_id, status INTO v_to_group, v_to_status
  FROM public.group_members WHERE id = p_to_member_id FOR UPDATE;

  IF NOT FOUND OR v_to_group <> p_group_id OR v_to_status::text <> 'active' THEN
    RETURN 'to_not_eligible';
  END IF;

  UPDATE public.group_members SET role = 'member' WHERE id = p_from_member_id;
  UPDATE public.group_members SET role = 'leader' WHERE id = p_to_member_id;

  RETURN 'ok';
END;
$function$;
CREATE OR REPLACE FUNCTION public.update_role_permissions(p_role_id uuid, p_permissions jsonb, p_actor uuid, p_reason text, p_actor_is_owner boolean, p_actor_permissions jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE r public.admin_roles%ROWTYPE; k text;
BEGIN
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN RETURN jsonb_build_object('outcome', 'reason_required'); END IF;
  IF jsonb_typeof(p_permissions) <> 'object' THEN RETURN jsonb_build_object('outcome', 'invalid_permissions'); END IF;
  SELECT * INTO r FROM public.admin_roles WHERE id = p_role_id FOR UPDATE; IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'role_not_found'); END IF;
  IF (public.is_wildcard_permissions(r.permissions) OR public.is_wildcard_permissions(p_permissions)) AND NOT p_actor_is_owner THEN RETURN jsonb_build_object('outcome', 'owner_only'); END IF;
  -- least privilege: nobody can hand out a permission they do not hold themselves (the owner wildcard may grant anything)
  IF NOT p_actor_is_owner THEN
    FOR k IN SELECT key FROM jsonb_each(p_permissions) WHERE value = 'true'::jsonb LOOP
      IF NOT COALESCE((p_actor_permissions->>k)::boolean, false) THEN RETURN jsonb_build_object('outcome', 'cannot_grant_unheld_permission', 'permission', k); END IF;
    END LOOP;
  END IF;
  UPDATE public.admin_roles SET permissions = p_permissions WHERE id = r.id;
  INSERT INTO public.audit_logs (action, outcome, actor_type, actor_id, entity_type, entity_id, source, reason, before_state, after_state)
  VALUES ('role_permissions_changed', 'succeeded', 'staff', p_actor, 'admin_role', r.id, 'api', p_reason, jsonb_build_object('role', r.name, 'permissions', r.permissions), jsonb_build_object('role', r.name, 'permissions', p_permissions));
  INSERT INTO public.admin_actions (org_id, actor_id, action_type, target_entity_type, target_entity_id, before_state, after_state, reason)
  VALUES (r.org_id, p_actor, 'update_role_permissions', 'admin_role', r.id, jsonb_build_object('permissions', r.permissions), jsonb_build_object('permissions', p_permissions), p_reason);
  RETURN jsonb_build_object('outcome', 'updated');
END;
$function$;
CREATE OR REPLACE FUNCTION public.verify_ledger_chain_integrity(p_account_id uuid)
 RETURNS TABLE(entry_id uuid, entry_created_at timestamp with time zone, chain_link_valid boolean, hash_valid boolean, issue text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  r RECORD;
  v_prev_hash TEXT := 'GENESIS';
  v_expected_hash TEXT;
  v_chain_ok BOOLEAN;
  v_hash_ok BOOLEAN;
  v_hash_checkable BOOLEAN;
  v_issue TEXT;
BEGIN
  FOR r IN
    SELECT id, account_id, transaction_id, entry_type, amount, balance_before,
           balance_after, entry_hash, previous_hash, created_at
    FROM ledger_entries
    WHERE account_id = p_account_id
    ORDER BY created_at ASC, id ASC
  LOOP
    v_chain_ok := (r.previous_hash = v_prev_hash);

    -- Rows written before the 20260725 fix cannot be content-verified —
    -- their hash timestamp was never persisted. Cut over cleanly: any row
    -- whose recomputed hash (using its own created_at) doesn't match AND
    -- predates the fix is "unverifiable", not "tampered".
    v_expected_hash := encode(digest(
      r.account_id::TEXT || ':' || r.transaction_id::TEXT || ':' || r.entry_type::TEXT || ':' ||
      r.amount::TEXT || ':' || r.balance_before::TEXT || ':' || r.balance_after::TEXT || ':' ||
      r.previous_hash || ':' || extract(epoch from r.created_at)::TEXT,
      'sha256'), 'hex');

    IF v_expected_hash = r.entry_hash THEN
      v_hash_ok := TRUE;
      v_hash_checkable := TRUE;
    ELSIF r.created_at < '2026-07-16 20:12:00+00'::timestamptz THEN
      v_hash_ok := NULL; -- not verifiable, not a tamper verdict
      v_hash_checkable := FALSE;
    ELSE
      v_hash_ok := FALSE;
      v_hash_checkable := TRUE;
    END IF;

    v_issue := NULL;
    IF NOT v_chain_ok THEN
      v_issue := 'previous_hash mismatch — chain broken, reordered, or an entry is missing';
    ELSIF v_hash_checkable AND NOT v_hash_ok THEN
      v_issue := 'entry_hash does not match recomputed value — row content was altered after insert';
    ELSIF NOT v_hash_checkable THEN
      v_issue := 'predates the hash-reproducibility fix (2026-07-16) — chain link checked, content not verifiable';
    END IF;

    entry_id         := r.id;
    entry_created_at := r.created_at;
    chain_link_valid := v_chain_ok;
    hash_valid        := v_hash_ok;
    issue             := v_issue;
    RETURN NEXT;

    v_prev_hash := r.entry_hash;
  END LOOP;
  RETURN;
END;
$function$;

-- ====================================================================================================
-- Triggers
-- ====================================================================================================
CREATE CONSTRAINT TRIGGER trg_accounts_balance_matches_ledger AFTER UPDATE OF balance ON public.accounts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN ((old.balance IS DISTINCT FROM new.balance)) EXECUTE FUNCTION assert_balance_matches_ledger();
CREATE TRIGGER trg_accounts_born_empty BEFORE INSERT ON public.accounts FOR EACH ROW EXECUTE FUNCTION assert_new_account_is_empty();
CREATE TRIGGER trg_accounts_no_truncate BEFORE TRUNCATE ON public.accounts FOR EACH STATEMENT EXECUTE FUNCTION block_financial_truncate();
CREATE TRIGGER trg_admin_actions_append_only BEFORE DELETE OR UPDATE ON public.admin_actions FOR EACH ROW EXECUTE FUNCTION audit_block_mutation();
CREATE TRIGGER trg_admin_actions_no_truncate BEFORE TRUNCATE ON public.admin_actions FOR EACH STATEMENT EXECUTE FUNCTION audit_block_mutation();
CREATE TRIGGER event_notify_trigger AFTER INSERT ON public.analytics_events FOR EACH ROW EXECUTE FUNCTION notify_event();
CREATE TRIGGER trg_audit_logs_append_only BEFORE DELETE OR UPDATE ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION audit_block_mutation();
CREATE TRIGGER trg_audit_logs_no_truncate BEFORE TRUNCATE ON public.audit_logs FOR EACH STATEMENT EXECUTE FUNCTION audit_block_mutation();
CREATE TRIGGER trg_behavioral_metrics_history BEFORE UPDATE ON public.behavioral_metrics FOR EACH ROW EXECUTE FUNCTION fn_behavioral_metrics_history();
CREATE TRIGGER trg_behavioral_metrics_history_immutable_row BEFORE DELETE OR UPDATE ON public.behavioral_metrics_history FOR EACH ROW EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."behavioral_metrics_history" ENABLE ALWAYS TRIGGER "trg_behavioral_metrics_history_immutable_row";
CREATE TRIGGER trg_behavioral_metrics_history_no_truncate BEFORE TRUNCATE ON public.behavioral_metrics_history FOR EACH STATEMENT EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."behavioral_metrics_history" ENABLE ALWAYS TRIGGER "trg_behavioral_metrics_history_no_truncate";
CREATE TRIGGER trg_behavioral_signals_history BEFORE UPDATE ON public.behavioral_signals FOR EACH ROW EXECUTE FUNCTION fn_behavioral_signals_history();
CREATE TRIGGER trg_behavioral_signals_history_immutable_row BEFORE DELETE OR UPDATE ON public.behavioral_signals_history FOR EACH ROW EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."behavioral_signals_history" ENABLE ALWAYS TRIGGER "trg_behavioral_signals_history_immutable_row";
CREATE TRIGGER trg_behavioral_signals_history_no_truncate BEFORE TRUNCATE ON public.behavioral_signals_history FOR EACH STATEMENT EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."behavioral_signals_history" ENABLE ALWAYS TRIGGER "trg_behavioral_signals_history_no_truncate";
CREATE TRIGGER trg_capacity_metrics_history BEFORE UPDATE ON public.capacity_metrics FOR EACH ROW EXECUTE FUNCTION fn_capacity_metrics_history();
CREATE TRIGGER trg_capacity_metrics_history_immutable_row BEFORE DELETE OR UPDATE ON public.capacity_metrics_history FOR EACH ROW EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."capacity_metrics_history" ENABLE ALWAYS TRIGGER "trg_capacity_metrics_history_immutable_row";
CREATE TRIGGER trg_capacity_metrics_history_no_truncate BEFORE TRUNCATE ON public.capacity_metrics_history FOR EACH STATEMENT EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."capacity_metrics_history" ENABLE ALWAYS TRIGGER "trg_capacity_metrics_history_no_truncate";
CREATE TRIGGER trg_decision_snapshot_candidates_immutable_row BEFORE DELETE OR UPDATE ON public.decision_snapshot_candidates FOR EACH ROW EXECUTE FUNCTION decision_snapshot_immutable();
ALTER TABLE public."decision_snapshot_candidates" ENABLE ALWAYS TRIGGER "trg_decision_snapshot_candidates_immutable_row";
CREATE TRIGGER trg_decision_snapshot_candidates_no_truncate BEFORE TRUNCATE ON public.decision_snapshot_candidates FOR EACH STATEMENT EXECUTE FUNCTION decision_snapshot_immutable();
ALTER TABLE public."decision_snapshot_candidates" ENABLE ALWAYS TRIGGER "trg_decision_snapshot_candidates_no_truncate";
CREATE TRIGGER trg_decision_snapshot_failures_immutable_row BEFORE DELETE OR UPDATE ON public.decision_snapshot_failures FOR EACH ROW EXECUTE FUNCTION decision_snapshot_immutable();
ALTER TABLE public."decision_snapshot_failures" ENABLE ALWAYS TRIGGER "trg_decision_snapshot_failures_immutable_row";
CREATE TRIGGER trg_decision_snapshot_failures_no_truncate BEFORE TRUNCATE ON public.decision_snapshot_failures FOR EACH STATEMENT EXECUTE FUNCTION decision_snapshot_immutable();
ALTER TABLE public."decision_snapshot_failures" ENABLE ALWAYS TRIGGER "trg_decision_snapshot_failures_no_truncate";
CREATE TRIGGER trg_decision_snapshot_links_immutable_row BEFORE DELETE OR UPDATE ON public.decision_snapshot_links FOR EACH ROW EXECUTE FUNCTION decision_snapshot_immutable();
ALTER TABLE public."decision_snapshot_links" ENABLE ALWAYS TRIGGER "trg_decision_snapshot_links_immutable_row";
CREATE TRIGGER trg_decision_snapshot_links_no_truncate BEFORE TRUNCATE ON public.decision_snapshot_links FOR EACH STATEMENT EXECUTE FUNCTION decision_snapshot_immutable();
ALTER TABLE public."decision_snapshot_links" ENABLE ALWAYS TRIGGER "trg_decision_snapshot_links_no_truncate";
CREATE TRIGGER trg_decision_snapshots_immutable_row BEFORE DELETE OR UPDATE ON public.decision_snapshots FOR EACH ROW EXECUTE FUNCTION decision_snapshot_immutable();
ALTER TABLE public."decision_snapshots" ENABLE ALWAYS TRIGGER "trg_decision_snapshots_immutable_row";
CREATE TRIGGER trg_decision_snapshots_no_truncate BEFORE TRUNCATE ON public.decision_snapshots FOR EACH STATEMENT EXECUTE FUNCTION decision_snapshot_immutable();
ALTER TABLE public."decision_snapshots" ENABLE ALWAYS TRIGGER "trg_decision_snapshots_no_truncate";
CREATE TRIGGER trg_erasure_operations_append_only BEFORE DELETE OR UPDATE ON public.erasure_operations FOR EACH ROW EXECUTE FUNCTION audit_block_mutation();
CREATE TRIGGER trg_events_no_truncate BEFORE TRUNCATE ON public.events FOR EACH STATEMENT EXECUTE FUNCTION audit_block_mutation();
CREATE TRIGGER trg_events_protect BEFORE DELETE OR UPDATE ON public.events FOR EACH ROW EXECUTE FUNCTION events_protect();
CREATE TRIGGER trg_ecf_immutable_row BEFORE DELETE OR UPDATE ON public.evidence_capture_failures FOR EACH ROW EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."evidence_capture_failures" ENABLE ALWAYS TRIGGER "trg_ecf_immutable_row";
CREATE TRIGGER trg_ecf_no_truncate BEFORE TRUNCATE ON public.evidence_capture_failures FOR EACH STATEMENT EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."evidence_capture_failures" ENABLE ALWAYS TRIGGER "trg_ecf_no_truncate";
CREATE TRIGGER trg_edf_immutable_row BEFORE DELETE OR UPDATE ON public.evidence_divergence_findings FOR EACH ROW EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."evidence_divergence_findings" ENABLE ALWAYS TRIGGER "trg_edf_immutable_row";
CREATE TRIGGER trg_edf_no_truncate BEFORE TRUNCATE ON public.evidence_divergence_findings FOR EACH STATEMENT EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."evidence_divergence_findings" ENABLE ALWAYS TRIGGER "trg_edf_no_truncate";
CREATE TRIGGER trg_fac_guard BEFORE INSERT ON public.failure_attribution_corrections FOR EACH ROW EXECUTE FUNCTION failure_attribution_correction_guard();
CREATE TRIGGER trg_fac_immutable_row BEFORE DELETE OR UPDATE ON public.failure_attribution_corrections FOR EACH ROW EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."failure_attribution_corrections" ENABLE ALWAYS TRIGGER "trg_fac_immutable_row";
CREATE TRIGGER trg_fac_no_truncate BEFORE TRUNCATE ON public.failure_attribution_corrections FOR EACH STATEMENT EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."failure_attribution_corrections" ENABLE ALWAYS TRIGGER "trg_fac_no_truncate";
CREATE TRIGGER trg_fa_guard BEFORE INSERT ON public.failure_attributions FOR EACH ROW EXECUTE FUNCTION failure_attribution_guard();
CREATE TRIGGER trg_fa_immutable_row BEFORE DELETE OR UPDATE ON public.failure_attributions FOR EACH ROW EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."failure_attributions" ENABLE ALWAYS TRIGGER "trg_fa_immutable_row";
CREATE TRIGGER trg_fa_no_truncate BEFORE TRUNCATE ON public.failure_attributions FOR EACH STATEMENT EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."failure_attributions" ENABLE ALWAYS TRIGGER "trg_fa_no_truncate";
CREATE TRIGGER trg_financial_identity_history_immutable_row BEFORE DELETE OR UPDATE ON public.financial_identity_history FOR EACH ROW EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."financial_identity_history" ENABLE ALWAYS TRIGGER "trg_financial_identity_history_immutable_row";
CREATE TRIGGER trg_financial_identity_history_no_truncate BEFORE TRUNCATE ON public.financial_identity_history FOR EACH STATEMENT EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."financial_identity_history" ENABLE ALWAYS TRIGGER "trg_financial_identity_history_no_truncate";
CREATE TRIGGER trg_group_behavior_metrics_history BEFORE UPDATE ON public.group_behavior_metrics FOR EACH ROW EXECUTE FUNCTION fn_group_behavior_metrics_history();
CREATE TRIGGER trg_group_behavior_metrics_history_immutable_row BEFORE DELETE OR UPDATE ON public.group_behavior_metrics_history FOR EACH ROW EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."group_behavior_metrics_history" ENABLE ALWAYS TRIGGER "trg_group_behavior_metrics_history_immutable_row";
CREATE TRIGGER trg_group_behavior_metrics_history_no_truncate BEFORE TRUNCATE ON public.group_behavior_metrics_history FOR EACH STATEMENT EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."group_behavior_metrics_history" ENABLE ALWAYS TRIGGER "trg_group_behavior_metrics_history_no_truncate";
CREATE TRIGGER trg_goe_delete AFTER DELETE ON public.group_cycle_contributions FOR EACH ROW EXECUTE FUNCTION goe_capture();
CREATE TRIGGER trg_goe_insert AFTER INSERT ON public.group_cycle_contributions FOR EACH ROW EXECUTE FUNCTION goe_capture();
CREATE TRIGGER trg_goe_update AFTER UPDATE ON public.group_cycle_contributions FOR EACH ROW WHEN (((old.status IS DISTINCT FROM new.status) OR (old.transaction_id IS DISTINCT FROM new.transaction_id) OR (old.paid_at IS DISTINCT FROM new.paid_at) OR (old.ef_coverage_claimed_at IS DISTINCT FROM new.ef_coverage_claimed_at) OR (old.group_id IS DISTINCT FROM new.group_id) OR (old.cycle_number IS DISTINCT FROM new.cycle_number) OR (old.member_id IS DISTINCT FROM new.member_id) OR (old.user_id IS DISTINCT FROM new.user_id))) EXECUTE FUNCTION goe_capture();
CREATE TRIGGER trg_gse_cycle_delete AFTER DELETE ON public.group_cycles FOR EACH ROW EXECUTE FUNCTION gse_capture_cycle();
CREATE TRIGGER trg_gse_cycle_insert AFTER INSERT ON public.group_cycles FOR EACH ROW EXECUTE FUNCTION gse_capture_cycle();
CREATE TRIGGER trg_gse_cycle_update AFTER UPDATE ON public.group_cycles FOR EACH ROW WHEN (((old.payout_recipient_user_id IS DISTINCT FROM new.payout_recipient_user_id) OR (old.payout_position IS DISTINCT FROM new.payout_position) OR (old.status IS DISTINCT FROM new.status) OR (old.due_date IS DISTINCT FROM new.due_date) OR (old.grace_ends_at IS DISTINCT FROM new.grace_ends_at))) EXECUTE FUNCTION gse_capture_cycle();
CREATE TRIGGER trg_goe_ef_repayment_insert AFTER INSERT ON public.group_emergency_fund_debt_repayments FOR EACH ROW EXECUTE FUNCTION goe_ef_capture_repayment();
CREATE TRIGGER trg_ef_debt_integrity BEFORE INSERT OR DELETE OR UPDATE ON public.group_emergency_fund_debts FOR EACH ROW EXECUTE FUNCTION enforce_ef_debt_integrity();
CREATE TRIGGER trg_ef_debt_no_truncate BEFORE TRUNCATE ON public.group_emergency_fund_debts FOR EACH STATEMENT EXECUTE FUNCTION enforce_ef_debt_integrity();
CREATE TRIGGER trg_goe_ef_debt_insert AFTER INSERT ON public.group_emergency_fund_debts FOR EACH ROW EXECUTE FUNCTION goe_ef_capture_debt();
CREATE TRIGGER trg_goe_ef_debt_update AFTER UPDATE ON public.group_emergency_fund_debts FOR EACH ROW WHEN (((old.status IS DISTINCT FROM new.status) OR (old.disbursement_transaction_id IS DISTINCT FROM new.disbursement_transaction_id) OR (old.original_amount IS DISTINCT FROM new.original_amount) OR (old.reconciliation_note IS DISTINCT FROM new.reconciliation_note) OR (old.group_cycle_contribution_id IS DISTINCT FROM new.group_cycle_contribution_id))) EXECUTE FUNCTION goe_ef_capture_debt();
CREATE TRIGGER trg_group_member_history_immutable BEFORE DELETE OR UPDATE ON public.group_member_status_history FOR EACH ROW EXECUTE FUNCTION block_group_member_history_change();
CREATE TRIGGER trg_enforce_group_limit_membership BEFORE INSERT OR UPDATE OF status ON public.group_members FOR EACH ROW WHEN (((new.status)::text = 'active'::text)) EXECUTE FUNCTION enforce_membership_limit('2');
CREATE TRIGGER trg_enforce_leadership_cap BEFORE INSERT OR UPDATE OF role, status ON public.group_members FOR EACH ROW WHEN ((((new.role)::text = 'leader'::text) AND ((new.status)::text = 'active'::text))) EXECUTE FUNCTION enforce_leadership_cap('2');
CREATE TRIGGER trg_gse_member_payout AFTER UPDATE OF payout_position, payout_collected, payout_collected_at, payout_amount ON public.group_members FOR EACH ROW WHEN (((old.payout_position IS DISTINCT FROM new.payout_position) OR (old.payout_collected IS DISTINCT FROM new.payout_collected) OR (old.payout_collected_at IS DISTINCT FROM new.payout_collected_at) OR (old.payout_amount IS DISTINCT FROM new.payout_amount))) EXECUTE FUNCTION gse_capture_member();
CREATE TRIGGER trg_record_group_member_status AFTER INSERT OR UPDATE OF status ON public.group_members FOR EACH ROW EXECUTE FUNCTION record_group_member_status();
CREATE TRIGGER trg_goe_immutable_row BEFORE DELETE OR UPDATE ON public.group_obligation_events FOR EACH ROW EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."group_obligation_events" ENABLE ALWAYS TRIGGER "trg_goe_immutable_row";
CREATE TRIGGER trg_goe_no_truncate BEFORE TRUNCATE ON public.group_obligation_events FOR EACH STATEMENT EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."group_obligation_events" ENABLE ALWAYS TRIGGER "trg_goe_no_truncate";
CREATE TRIGGER trg_goex_immutable_row BEFORE DELETE OR UPDATE ON public.group_obligation_exemptions FOR EACH ROW EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."group_obligation_exemptions" ENABLE ALWAYS TRIGGER "trg_goex_immutable_row";
CREATE TRIGGER trg_goex_no_truncate BEFORE TRUNCATE ON public.group_obligation_exemptions FOR EACH STATEMENT EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."group_obligation_exemptions" ENABLE ALWAYS TRIGGER "trg_goex_no_truncate";
CREATE TRIGGER trg_gse_immutable_row BEFORE DELETE OR UPDATE ON public.group_schedule_events FOR EACH ROW EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."group_schedule_events" ENABLE ALWAYS TRIGGER "trg_gse_immutable_row";
CREATE TRIGGER trg_gse_no_truncate BEFORE TRUNCATE ON public.group_schedule_events FOR EACH STATEMENT EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."group_schedule_events" ENABLE ALWAYS TRIGGER "trg_gse_no_truncate";
CREATE TRIGGER trg_enforce_group_limit_membership_on_revival BEFORE UPDATE OF status ON public.groups FOR EACH ROW WHEN ((((old.status)::text = ANY (ARRAY['dissolved'::text, 'completed'::text])) AND ((new.status)::text <> ALL (ARRAY['dissolved'::text, 'completed'::text])))) EXECUTE FUNCTION enforce_membership_limit_on_group_revival('2');
CREATE TRIGGER trg_enforce_leadership_cap_on_group_revival BEFORE UPDATE OF status ON public.groups FOR EACH ROW WHEN ((((old.status)::text = 'dissolved'::text) AND ((new.status)::text <> 'dissolved'::text))) EXECUTE FUNCTION enforce_leadership_cap_on_group_revival('2');
CREATE TRIGGER trg_iae_immutable_row BEFORE DELETE OR UPDATE ON public.intelligence_activation_evaluations FOR EACH ROW EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."intelligence_activation_evaluations" ENABLE ALWAYS TRIGGER "trg_iae_immutable_row";
CREATE TRIGGER trg_iae_no_truncate BEFORE TRUNCATE ON public.intelligence_activation_evaluations FOR EACH STATEMENT EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."intelligence_activation_evaluations" ENABLE ALWAYS TRIGGER "trg_iae_no_truncate";
CREATE TRIGGER trg_ial_guard BEFORE INSERT ON public.intelligence_activation_log FOR EACH ROW EXECUTE FUNCTION intelligence_activation_guard();
CREATE TRIGGER trg_ial_immutable_row BEFORE DELETE OR UPDATE ON public.intelligence_activation_log FOR EACH ROW EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."intelligence_activation_log" ENABLE ALWAYS TRIGGER "trg_ial_immutable_row";
CREATE TRIGGER trg_ial_no_truncate BEFORE TRUNCATE ON public.intelligence_activation_log FOR EACH STATEMENT EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."intelligence_activation_log" ENABLE ALWAYS TRIGGER "trg_ial_no_truncate";
CREATE TRIGGER trg_enforce_ledger_entry_integrity BEFORE INSERT ON public.ledger_entries FOR EACH ROW EXECUTE FUNCTION enforce_ledger_entry_integrity();
CREATE TRIGGER trg_enforce_ledger_fund_segregation BEFORE INSERT ON public.ledger_entries FOR EACH ROW EXECUTE FUNCTION enforce_ledger_fund_segregation();
CREATE TRIGGER trg_ledger_no_truncate BEFORE TRUNCATE ON public.ledger_entries FOR EACH STATEMENT EXECUTE FUNCTION block_financial_truncate();
CREATE TRIGGER trg_prevent_ledger_mutation BEFORE DELETE OR UPDATE ON public.ledger_entries FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();
CREATE TRIGGER trg_security_alerts_guard BEFORE INSERT OR UPDATE ON public.notification_preferences FOR EACH ROW EXECUTE FUNCTION enforce_security_alerts_not_fully_disabled();
CREATE TRIGGER trg_operational_outcomes_updated_at BEFORE UPDATE ON public.operational_outcomes FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_profile_test_origin BEFORE INSERT OR UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION guard_profile_test_origin();
CREATE TRIGGER trg_provider_interactions_append_only BEFORE DELETE OR UPDATE ON public.provider_interactions FOR EACH ROW EXECUTE FUNCTION audit_block_mutation();
CREATE TRIGGER trg_provider_interactions_no_truncate BEFORE TRUNCATE ON public.provider_interactions FOR EACH STATEMENT EXECUTE FUNCTION audit_block_mutation();
CREATE TRIGGER trg_provider_statement_batches_append_only BEFORE DELETE OR UPDATE ON public.provider_statement_batches FOR EACH ROW EXECUTE FUNCTION audit_block_mutation();
CREATE TRIGGER trg_provider_statement_batches_no_truncate BEFORE TRUNCATE ON public.provider_statement_batches FOR EACH STATEMENT EXECUTE FUNCTION audit_block_mutation();
CREATE TRIGGER trg_provider_statement_lines_append_only BEFORE DELETE OR UPDATE ON public.provider_statement_lines FOR EACH ROW EXECUTE FUNCTION audit_block_mutation();
CREATE TRIGGER trg_provider_statement_lines_no_truncate BEFORE TRUNCATE ON public.provider_statement_lines FOR EACH STATEMENT EXECUTE FUNCTION audit_block_mutation();
CREATE TRIGGER trg_webhook_outcomes_append_only BEFORE DELETE OR UPDATE ON public.provider_webhook_event_outcomes FOR EACH ROW EXECUTE FUNCTION refuse_webhook_evidence_change();
CREATE TRIGGER trg_webhook_outcomes_no_truncate BEFORE TRUNCATE ON public.provider_webhook_event_outcomes FOR EACH STATEMENT EXECUTE FUNCTION refuse_webhook_evidence_change();
CREATE TRIGGER trg_webhook_events_append_only BEFORE DELETE OR UPDATE ON public.provider_webhook_events FOR EACH ROW EXECUTE FUNCTION refuse_webhook_evidence_change();
CREATE TRIGGER trg_webhook_events_no_truncate BEFORE TRUNCATE ON public.provider_webhook_events FOR EACH STATEMENT EXECUTE FUNCTION refuse_webhook_evidence_change();
CREATE TRIGGER trg_rule_definitions_history BEFORE UPDATE ON public.rule_definitions FOR EACH ROW WHEN (((old.signal_value IS DISTINCT FROM new.signal_value) OR (old.is_active IS DISTINCT FROM new.is_active) OR (old.min_kyc_tier IS DISTINCT FROM new.min_kyc_tier) OR (old.max_transaction_limit IS DISTINCT FROM new.max_transaction_limit) OR (old.free_rider_threshold IS DISTINCT FROM new.free_rider_threshold) OR (old.contribution_lookback_days IS DISTINCT FROM new.contribution_lookback_days) OR (old.min_contribution_rate IS DISTINCT FROM new.min_contribution_rate) OR (old.risk_severity IS DISTINCT FROM new.risk_severity) OR (old.priority IS DISTINCT FROM new.priority) OR (old.scope IS DISTINCT FROM new.scope))) EXECUTE FUNCTION fn_rule_definitions_history();
CREATE TRIGGER trg_rule_definitions_history_immutable_row BEFORE DELETE OR UPDATE ON public.rule_definitions_history FOR EACH ROW EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."rule_definitions_history" ENABLE ALWAYS TRIGGER "trg_rule_definitions_history_immutable_row";
CREATE TRIGGER trg_rule_definitions_history_no_truncate BEFORE TRUNCATE ON public.rule_definitions_history FOR EACH STATEMENT EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."rule_definitions_history" ENABLE ALWAYS TRIGGER "trg_rule_definitions_history_no_truncate";
CREATE TRIGGER trg_prevent_state_history_mutation BEFORE DELETE OR UPDATE ON public.state_history FOR EACH ROW EXECUTE FUNCTION prevent_state_history_mutation();
CREATE TRIGGER trg_test_origin_policy_no_delete BEFORE DELETE ON public.test_origin_policy FOR EACH ROW EXECUTE FUNCTION guard_test_origin_policy();
CREATE TRIGGER trg_test_origin_policy_no_truncate BEFORE TRUNCATE ON public.test_origin_policy FOR EACH STATEMENT EXECUTE FUNCTION guard_test_origin_policy();
CREATE TRIGGER trg_test_origin_policy_update BEFORE UPDATE ON public.test_origin_policy FOR EACH ROW EXECUTE FUNCTION guard_test_origin_policy();
CREATE TRIGGER transactions_new_device_outflow_cap BEFORE INSERT ON public.transactions FOR EACH ROW WHEN (((new.transaction_type = ANY (ARRAY['withdrawal'::text, 'airtime'::text, 'data'::text, 'bill'::text, 'transfer'::text])) AND ((new.status)::text = ANY (ARRAY['pending'::text, 'success'::text])) AND (new.initiated_by IS NOT NULL))) EXECUTE FUNCTION enforce_new_device_outflow_cap();
CREATE TRIGGER trg_guard_success_requires_ledger BEFORE UPDATE OF status ON public.transactions FOR EACH ROW EXECUTE FUNCTION guard_success_requires_ledger();
CREATE TRIGGER trg_transaction_test_origin BEFORE INSERT OR UPDATE ON public.transactions FOR EACH ROW EXECUTE FUNCTION guard_transaction_test_origin();
CREATE TRIGGER trg_transactions_status_transition BEFORE UPDATE OF status ON public.transactions FOR EACH ROW WHEN ((old.status IS DISTINCT FROM new.status)) EXECUTE FUNCTION guard_transaction_status_transition();
CREATE TRIGGER trg_trust_engine_decision_snapshot AFTER INSERT OR UPDATE ON public.trust_engine FOR EACH ROW EXECUTE FUNCTION capture_trust_change_snapshot();
CREATE TRIGGER trg_trust_engine_history BEFORE UPDATE ON public.trust_engine FOR EACH ROW EXECUTE FUNCTION fn_trust_engine_history();
CREATE TRIGGER trg_trust_engine_history_immutable_row BEFORE DELETE OR UPDATE ON public.trust_engine_history FOR EACH ROW EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."trust_engine_history" ENABLE ALWAYS TRIGGER "trg_trust_engine_history_immutable_row";
CREATE TRIGGER trg_trust_engine_history_no_truncate BEFORE TRUNCATE ON public.trust_engine_history FOR EACH STATEMENT EXECUTE FUNCTION evidence_block_mutation();
ALTER TABLE public."trust_engine_history" ENABLE ALWAYS TRIGGER "trg_trust_engine_history_no_truncate";

-- ====================================================================================================
-- Row level security
-- ====================================================================================================
ALTER TABLE public."account_pins" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."account_recovery_cases" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."account_transaction_pins" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."admin_actions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."admin_roles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."admin_users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ai_consumer_checkpoints" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ai_findings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ai_investigation_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."aml_cases" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."analytics_entity_map" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."analytics_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."audit_discrepancies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."auth_session_proofs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."authentication" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."behavioral_metrics" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."behavioral_metrics_history" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."behavioral_signals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."behavioral_signals_history" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."bvn_checks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."capacity_metrics" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."capacity_metrics_history" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."capital_deployments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."capital_intelligence_cursor" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."capital_lots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."capital_retention_metrics" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."chargeback_cases" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."community_intelligence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."community_metrics" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."company_financials" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."compliance_tracking" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."consent_records" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."context_bands" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."cross_account_signals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."data_retention_policies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."decision_snapshot_candidates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."decision_snapshot_failures" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."decision_snapshot_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."decision_snapshots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."declared_intents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."device_request_nonces" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."device_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."devices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."dispute_actions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."disputes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."erasure_operations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."event_metric_lineage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."evidence_capture_failures" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."evidence_divergence_findings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."experiment_assignments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."experiment_results" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."experiments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."external_statements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."failure_attribution_corrections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."failure_attributions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fee_rules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."financial_identities" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."financial_identity_evidence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."financial_identity_history" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."financial_identity_snapshots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."financial_identity_traits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."financial_intelligence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."financial_metrics" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."founder_positions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fraud_flags" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."group_admin_actions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."group_admin_state" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."group_behavior_metrics" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."group_behavior_metrics_history" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."group_cycle_contributions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."group_cycles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."group_early_access_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."group_emergency_fund_debt_repayments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."group_emergency_fund_debts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."group_health_snapshots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."group_invitation_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."group_member_status_history" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."group_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."group_migration_checkpoints" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."group_migration_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."group_milestones" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."group_obligation_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."group_obligation_exemptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."group_rotation_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."group_rotations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."group_schedule_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."groups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."identity_audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."identity_claims" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."identity_conflict_cases" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."identity_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."identity_verification" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."inferred_obligation_fulfillments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."inferred_recurring_obligations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."intelligence_activation_evaluations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."intelligence_activation_log" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."intent_classifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."kyc_actions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."kyc_profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ledger_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ledger_invariants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."legal_holds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."liquidity_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."liquidity_health_snapshots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."liquidity_intelligence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."liquidity_metrics" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."marketing_spend" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."nin_checks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."notification_dead_letter" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."notification_deliveries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."notification_preferences" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."notification_push_receipts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."notification_suppressions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."notifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."operational_outcomes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ops_function_acl_snapshot" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."payment_references" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."phone_canonicalization_log" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."phone_change_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."predictions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."product_funnel_metrics" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."product_funnels" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."product_metrics" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."provider_cost_rates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."provider_interactions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."provider_statement_batches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."provider_statement_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."provider_webhook_event_outcomes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."provider_webhook_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."rate_limit_counters" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."reconciliation_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."reconciliation_mismatches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."reconciliation_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."recovery_notifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."referral_reward_policies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."referrals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."risk_flags" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."risk_policies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."risk_profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."risk_signals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."roles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."rule_appeals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."rule_definitions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."rule_definitions_history" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."rule_execution_log" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."sanctions_checks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."scheduled_payments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."scheduler_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."settlement_batches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."settlement_forecasts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."settlement_reserves" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."settlement_states" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."staff_invitations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."state_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."state_history" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."statement_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."str_reports" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."support_tickets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."system_events_aggregated" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."system_risk_clusters" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."system_state" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."system_state_metrics" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."test_origin_policy" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ticket_attachments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ticket_escalations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ticket_messages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."transaction_admin_audit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."transaction_attempts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."transaction_authorisations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."transaction_biometric_keys" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."transaction_reversals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."transactions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."treasury_accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."treasury_snapshots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."trust_engine" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."trust_engine_history" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."trust_intelligence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."trust_metrics" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."user_admin_state" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."user_intelligence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."user_metrics" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."user_roles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."verification_attempts" ENABLE ROW LEVEL SECURITY;

-- ====================================================================================================
-- Policies
-- ====================================================================================================
CREATE POLICY "Block deletes" ON public."accounts" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "Block inserts" ON public."accounts" AS PERMISSIVE FOR INSERT TO public WITH CHECK (false);
CREATE POLICY "Block updates" ON public."accounts" AS PERMISSIVE FOR UPDATE TO public USING (false);
CREATE POLICY "Users view own accounts" ON public."accounts" AS PERMISSIVE FOR SELECT TO public USING (((owner_type = 'user'::account_owner_type) AND (owner_id = auth.uid())));
CREATE POLICY "backend_service_role" ON public."accounts" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "admin_actions_org_access" ON public."admin_actions" AS PERMISSIVE FOR ALL TO public USING ((org_id = (((current_setting('request.jwt.claims'::text, true))::json ->> 'org_id'::text))::uuid));
CREATE POLICY "backend_service_role" ON public."admin_actions" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."admin_roles" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."admin_users" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."aml_cases" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."analytics_entity_map" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."analytics_events" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "org access only" ON public."analytics_events" AS PERMISSIVE FOR SELECT TO public USING ((org_id = (((current_setting('request.jwt.claims'::text, true))::json ->> 'org_id'::text))::uuid));
CREATE POLICY "backend_service_role" ON public."audit_logs" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "service_role_manage_audit_logs" ON public."audit_logs" AS PERMISSIVE FOR ALL TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "auth_self_read" ON public."authentication" AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = user_id));
CREATE POLICY "auth_self_update" ON public."authentication" AS PERMISSIVE FOR UPDATE TO public USING ((auth.uid() = user_id));
CREATE POLICY "backend_service_role" ON public."authentication" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."behavioral_metrics" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "metrics_insert_service_only" ON public."behavioral_metrics" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "metrics_no_delete" ON public."behavioral_metrics" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "metrics_select_service_only" ON public."behavioral_metrics" AS PERMISSIVE FOR SELECT TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "metrics_update_service_only" ON public."behavioral_metrics" AS PERMISSIVE FOR UPDATE TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."behavioral_metrics_history" AS PERMISSIVE FOR ALL TO service_role USING (true);
CREATE POLICY "history_insert_service_only" ON public."behavioral_metrics_history" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "history_no_delete" ON public."behavioral_metrics_history" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "history_no_update" ON public."behavioral_metrics_history" AS PERMISSIVE FOR UPDATE TO public USING (false);
CREATE POLICY "history_user_read_own" ON public."behavioral_metrics_history" AS PERMISSIVE FOR SELECT TO public USING ((user_id = auth.uid()));
CREATE POLICY "backend_service_role" ON public."behavioral_signals" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "signals_insert_service_only" ON public."behavioral_signals" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "signals_no_delete" ON public."behavioral_signals" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "signals_no_update" ON public."behavioral_signals" AS PERMISSIVE FOR UPDATE TO public USING (false);
CREATE POLICY "signals_select_service_only" ON public."behavioral_signals" AS PERMISSIVE FOR SELECT TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."behavioral_signals_history" AS PERMISSIVE FOR ALL TO service_role USING (true);
CREATE POLICY "history_insert_service_only" ON public."behavioral_signals_history" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "history_no_delete" ON public."behavioral_signals_history" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "history_no_update" ON public."behavioral_signals_history" AS PERMISSIVE FOR UPDATE TO public USING (false);
CREATE POLICY "history_user_read_own" ON public."behavioral_signals_history" AS PERMISSIVE FOR SELECT TO public USING ((user_id = auth.uid()));
CREATE POLICY "backend_service_role" ON public."bvn_checks" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "bvn_checks_self_read" ON public."bvn_checks" AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = user_id));
CREATE POLICY "backend_service_role" ON public."capacity_metrics" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "capacity_insert_service_only" ON public."capacity_metrics" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "capacity_no_delete" ON public."capacity_metrics" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "capacity_select_service_only" ON public."capacity_metrics" AS PERMISSIVE FOR SELECT TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "capacity_update_service_only" ON public."capacity_metrics" AS PERMISSIVE FOR UPDATE TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."capacity_metrics_history" AS PERMISSIVE FOR ALL TO service_role USING (true);
CREATE POLICY "history_insert_service_only" ON public."capacity_metrics_history" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "history_no_delete" ON public."capacity_metrics_history" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "history_no_update" ON public."capacity_metrics_history" AS PERMISSIVE FOR UPDATE TO public USING (false);
CREATE POLICY "history_user_read_own" ON public."capacity_metrics_history" AS PERMISSIVE FOR SELECT TO public USING ((user_id = auth.uid()));
CREATE POLICY "backend_service_role" ON public."capital_deployments" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "capital_deployments_insert_service_only" ON public."capital_deployments" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "capital_deployments_no_delete" ON public."capital_deployments" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "capital_deployments_select_service_only" ON public."capital_deployments" AS PERMISSIVE FOR SELECT TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "capital_deployments_update_service_only" ON public."capital_deployments" AS PERMISSIVE FOR UPDATE TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."capital_intelligence_cursor" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "capital_cursor_insert_service_only" ON public."capital_intelligence_cursor" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "capital_cursor_no_delete" ON public."capital_intelligence_cursor" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "capital_cursor_select_service_only" ON public."capital_intelligence_cursor" AS PERMISSIVE FOR SELECT TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "capital_cursor_update_service_only" ON public."capital_intelligence_cursor" AS PERMISSIVE FOR UPDATE TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."capital_lots" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "capital_lots_insert_service_only" ON public."capital_lots" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "capital_lots_no_delete" ON public."capital_lots" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "capital_lots_select_service_only" ON public."capital_lots" AS PERMISSIVE FOR SELECT TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "capital_lots_update_service_only" ON public."capital_lots" AS PERMISSIVE FOR UPDATE TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."capital_retention_metrics" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "capital_retention_insert_service_only" ON public."capital_retention_metrics" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "capital_retention_no_delete" ON public."capital_retention_metrics" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "capital_retention_select_service_only" ON public."capital_retention_metrics" AS PERMISSIVE FOR SELECT TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "capital_retention_update_service_only" ON public."capital_retention_metrics" AS PERMISSIVE FOR UPDATE TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."chargeback_cases" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "chargeback_user_read_own" ON public."chargeback_cases" AS PERMISSIVE FOR SELECT TO public USING ((EXISTS ( SELECT 1
   FROM support_tickets st
  WHERE ((st.id = chargeback_cases.ticket_id) AND (st.user_id = auth.uid())))));
CREATE POLICY "backend_service_role" ON public."community_intelligence" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "org access only" ON public."community_intelligence" AS PERMISSIVE FOR SELECT TO public USING ((org_id = (((current_setting('request.jwt.claims'::text, true))::json ->> 'org_id'::text))::uuid));
CREATE POLICY "backend_service_role" ON public."community_metrics" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "org access only" ON public."community_metrics" AS PERMISSIVE FOR SELECT TO public USING ((org_id = (((current_setting('request.jwt.claims'::text, true))::json ->> 'org_id'::text))::uuid));
CREATE POLICY "backend_service_role" ON public."company_financials" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."compliance_tracking" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "service_role_manage_compliance_tracking" ON public."compliance_tracking" AS PERMISSIVE FOR ALL TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."consent_records" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "service_role_manage_consent_records" ON public."consent_records" AS PERMISSIVE FOR ALL TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."context_bands" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "bands_insert_service_only" ON public."context_bands" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "bands_no_delete" ON public."context_bands" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "bands_select_service_only" ON public."context_bands" AS PERMISSIVE FOR SELECT TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "bands_update_service_only" ON public."context_bands" AS PERMISSIVE FOR UPDATE TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."cross_account_signals" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "cross_account_signals_insert_service_only" ON public."cross_account_signals" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "cross_account_signals_no_delete" ON public."cross_account_signals" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "cross_account_signals_select_service_only" ON public."cross_account_signals" AS PERMISSIVE FOR SELECT TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "cross_account_signals_update_service_only" ON public."cross_account_signals" AS PERMISSIVE FOR UPDATE TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."data_retention_policies" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "service_role_manage_data_retention_policies" ON public."data_retention_policies" AS PERMISSIVE FOR ALL TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."declared_intents" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "declared_intents_insert_service_only" ON public."declared_intents" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "declared_intents_no_delete" ON public."declared_intents" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "declared_intents_select_service_only" ON public."declared_intents" AS PERMISSIVE FOR SELECT TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "declared_intents_update_service_only" ON public."declared_intents" AS PERMISSIVE FOR UPDATE TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."device_request_nonces" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "device_tokens_insert_service_only" ON public."device_tokens" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "device_tokens_no_delete" ON public."device_tokens" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "device_tokens_update_service_only" ON public."device_tokens" AS PERMISSIVE FOR UPDATE TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "device_tokens_user_read_own" ON public."device_tokens" AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = user_id));
CREATE POLICY "backend_service_role" ON public."devices" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "devices_self_insert" ON public."devices" AS PERMISSIVE FOR INSERT TO public WITH CHECK (((auth.uid() = user_id) AND (NOT is_bound) AND (public_key IS NULL) AND (activated_at IS NULL) AND (activation_kind IS NULL) AND (unbound_at IS NULL)));
CREATE POLICY "devices_self_read" ON public."devices" AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = user_id));
CREATE POLICY "backend_service_role" ON public."dispute_actions" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."disputes" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "dispute_org_access" ON public."disputes" AS PERMISSIVE FOR ALL TO public USING ((org_id = (((current_setting('request.jwt.claims'::text, true))::json ->> 'org_id'::text))::uuid));
CREATE POLICY "backend_service_role" ON public."event_metric_lineage" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."events" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "events_insert_only" ON public."events" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "events_no_delete" ON public."events" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "events_no_update" ON public."events" AS PERMISSIVE FOR UPDATE TO public USING (false);
CREATE POLICY "events_select_service_only" ON public."events" AS PERMISSIVE FOR SELECT TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."experiment_assignments" AS PERMISSIVE FOR ALL TO service_role USING (true);
CREATE POLICY "backend_service_role" ON public."experiment_results" AS PERMISSIVE FOR ALL TO service_role USING (true);
CREATE POLICY "org access only" ON public."experiment_results" AS PERMISSIVE FOR SELECT TO public USING ((org_id = (((current_setting('request.jwt.claims'::text, true))::json ->> 'org_id'::text))::uuid));
CREATE POLICY "backend_service_role" ON public."experiments" AS PERMISSIVE FOR ALL TO service_role USING (true);
CREATE POLICY "backend_service_role" ON public."external_statements" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."fee_rules" AS PERMISSIVE FOR ALL TO public USING ((auth.role() = 'service_role'::text)) WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."financial_identities" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "identity_insert_service_only" ON public."financial_identities" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "identity_no_delete" ON public."financial_identities" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "identity_update_service_only" ON public."financial_identities" AS PERMISSIVE FOR UPDATE TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "identity_user_read_own" ON public."financial_identities" AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = user_id));
CREATE POLICY "backend_service_role" ON public."financial_identity_evidence" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "evidence_insert_service_only" ON public."financial_identity_evidence" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "evidence_no_delete" ON public."financial_identity_evidence" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "evidence_no_update" ON public."financial_identity_evidence" AS PERMISSIVE FOR UPDATE TO public USING (false);
CREATE POLICY "evidence_user_read_own" ON public."financial_identity_evidence" AS PERMISSIVE FOR SELECT TO public USING ((user_id = auth.uid()));
CREATE POLICY "backend_service_role" ON public."financial_identity_history" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "history_insert_service_only" ON public."financial_identity_history" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "history_no_delete" ON public."financial_identity_history" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "history_no_update" ON public."financial_identity_history" AS PERMISSIVE FOR UPDATE TO public USING (false);
CREATE POLICY "history_user_read_own" ON public."financial_identity_history" AS PERMISSIVE FOR SELECT TO public USING ((user_id = auth.uid()));
CREATE POLICY "backend_service_role" ON public."financial_identity_snapshots" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "snapshots_insert_service_only" ON public."financial_identity_snapshots" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "snapshots_no_delete" ON public."financial_identity_snapshots" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "snapshots_no_update" ON public."financial_identity_snapshots" AS PERMISSIVE FOR UPDATE TO public USING (false);
CREATE POLICY "snapshots_user_read_own" ON public."financial_identity_snapshots" AS PERMISSIVE FOR SELECT TO public USING ((user_id = auth.uid()));
CREATE POLICY "backend_service_role" ON public."financial_identity_traits" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "traits_insert_service_only" ON public."financial_identity_traits" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "traits_no_delete" ON public."financial_identity_traits" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "traits_update_service_only" ON public."financial_identity_traits" AS PERMISSIVE FOR UPDATE TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "traits_user_read_own" ON public."financial_identity_traits" AS PERMISSIVE FOR SELECT TO public USING ((user_id = auth.uid()));
CREATE POLICY "backend_service_role" ON public."financial_intelligence" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "org access only" ON public."financial_intelligence" AS PERMISSIVE FOR SELECT TO public USING ((org_id = (((current_setting('request.jwt.claims'::text, true))::json ->> 'org_id'::text))::uuid));
CREATE POLICY "backend_service_role" ON public."financial_metrics" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "org access only" ON public."financial_metrics" AS PERMISSIVE FOR SELECT TO public USING ((org_id = (((current_setting('request.jwt.claims'::text, true))::json ->> 'org_id'::text))::uuid));
CREATE POLICY "backend_service_role" ON public."fraud_flags" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."group_admin_actions" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."group_admin_state" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "group_admin_org_access" ON public."group_admin_state" AS PERMISSIVE FOR ALL TO public USING ((org_id = (((current_setting('request.jwt.claims'::text, true))::json ->> 'org_id'::text))::uuid));
CREATE POLICY "gbm_insert_service_only" ON public."group_behavior_metrics" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "gbm_no_delete" ON public."group_behavior_metrics" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "gbm_update_service_only" ON public."group_behavior_metrics" AS PERMISSIVE FOR UPDATE TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "gbm_user_read_own" ON public."group_behavior_metrics" AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = user_id));
CREATE POLICY "backend_service_role" ON public."group_behavior_metrics_history" AS PERMISSIVE FOR ALL TO service_role USING (true);
CREATE POLICY "history_insert_service_only" ON public."group_behavior_metrics_history" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "history_no_delete" ON public."group_behavior_metrics_history" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "history_no_update" ON public."group_behavior_metrics_history" AS PERMISSIVE FOR UPDATE TO public USING (false);
CREATE POLICY "history_user_read_own" ON public."group_behavior_metrics_history" AS PERMISSIVE FOR SELECT TO public USING ((user_id = auth.uid()));
CREATE POLICY "backend_service_role" ON public."group_emergency_fund_debt_repayments" AS PERMISSIVE FOR ALL TO service_role USING (true);
CREATE POLICY "ef_debt_repayments_self_read" ON public."group_emergency_fund_debt_repayments" AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = ( SELECT group_emergency_fund_debts.user_id
   FROM group_emergency_fund_debts
  WHERE (group_emergency_fund_debts.id = group_emergency_fund_debt_repayments.debt_id))));
CREATE POLICY "backend_service_role" ON public."group_emergency_fund_debts" AS PERMISSIVE FOR ALL TO service_role USING (true);
CREATE POLICY "ef_debts_self_read" ON public."group_emergency_fund_debts" AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = user_id));
CREATE POLICY "backend_service_role" ON public."group_members" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "members_insert_service_only" ON public."group_members" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "members_no_delete" ON public."group_members" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "members_select_same_group" ON public."group_members" AS PERMISSIVE FOR SELECT TO public USING (((auth.role() = 'service_role'::text) OR (group_id IN ( SELECT group_members_1.group_id
   FROM group_members group_members_1
  WHERE (group_members_1.user_id = auth.uid())))));
CREATE POLICY "members_update_service_only" ON public."group_members" AS PERMISSIVE FOR UPDATE TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."group_migration_checkpoints" AS PERMISSIVE FOR ALL TO service_role USING (true);
CREATE POLICY "backend_service_role" ON public."group_migration_members" AS PERMISSIVE FOR ALL TO service_role USING (true);
CREATE POLICY "group_migration_members_self_read" ON public."group_migration_members" AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = user_id));
CREATE POLICY "backend_service_role" ON public."groups" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "groups_insert_service_only" ON public."groups" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "groups_no_delete" ON public."groups" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "groups_select_member_or_service" ON public."groups" AS PERMISSIVE FOR SELECT TO public USING (((auth.role() = 'service_role'::text) OR (id IN ( SELECT group_members.group_id
   FROM group_members
  WHERE (group_members.user_id = auth.uid()))) OR (visibility = 'public'::group_visibility)));
CREATE POLICY "groups_update_service_only" ON public."groups" AS PERMISSIVE FOR UPDATE TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "audit_self_read" ON public."identity_audit_logs" AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = user_id));
CREATE POLICY "backend_service_role" ON public."identity_audit_logs" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."identity_documents" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "identity_documents_self_insert" ON public."identity_documents" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.uid() = user_id));
CREATE POLICY "identity_documents_self_read" ON public."identity_documents" AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = user_id));
CREATE POLICY "backend_service_role" ON public."identity_verification" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "kyc_self_read" ON public."identity_verification" AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = user_id));
CREATE POLICY "backend_service_role" ON public."inferred_obligation_fulfillments" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "inferred_fulfillments_insert_service_only" ON public."inferred_obligation_fulfillments" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "inferred_fulfillments_no_delete" ON public."inferred_obligation_fulfillments" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "inferred_fulfillments_select_service_only" ON public."inferred_obligation_fulfillments" AS PERMISSIVE FOR SELECT TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "inferred_fulfillments_update_service_only" ON public."inferred_obligation_fulfillments" AS PERMISSIVE FOR UPDATE TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."inferred_recurring_obligations" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "inferred_obligations_insert_service_only" ON public."inferred_recurring_obligations" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "inferred_obligations_no_delete" ON public."inferred_recurring_obligations" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "inferred_obligations_select_service_only" ON public."inferred_recurring_obligations" AS PERMISSIVE FOR SELECT TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "inferred_obligations_update_service_only" ON public."inferred_recurring_obligations" AS PERMISSIVE FOR UPDATE TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."intent_classifications" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "intent_insert_service_only" ON public."intent_classifications" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "intent_no_delete" ON public."intent_classifications" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "intent_no_update" ON public."intent_classifications" AS PERMISSIVE FOR UPDATE TO public USING (false);
CREATE POLICY "intent_select_service_only" ON public."intent_classifications" AS PERMISSIVE FOR SELECT TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."kyc_actions" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."kyc_profiles" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "kyc_profiles_self_read" ON public."kyc_profiles" AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = user_id));
CREATE POLICY "backend_service_role" ON public."ledger_entries" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "ledger_insert_service_only" ON public."ledger_entries" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "ledger_no_delete" ON public."ledger_entries" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "ledger_no_update" ON public."ledger_entries" AS PERMISSIVE FOR UPDATE TO public USING (false);
CREATE POLICY "ledger_select_service_only" ON public."ledger_entries" AS PERMISSIVE FOR SELECT TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."ledger_invariants" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."liquidity_events" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "liquidity_events_service_only" ON public."liquidity_events" AS PERMISSIVE FOR ALL TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."liquidity_health_snapshots" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "liquidity_health_snapshots_service_only" ON public."liquidity_health_snapshots" AS PERMISSIVE FOR ALL TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."liquidity_intelligence" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "org access only" ON public."liquidity_intelligence" AS PERMISSIVE FOR SELECT TO public USING ((org_id = (((current_setting('request.jwt.claims'::text, true))::json ->> 'org_id'::text))::uuid));
CREATE POLICY "backend_service_role" ON public."liquidity_metrics" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "org access only" ON public."liquidity_metrics" AS PERMISSIVE FOR SELECT TO public USING ((org_id = (((current_setting('request.jwt.claims'::text, true))::json ->> 'org_id'::text))::uuid));
CREATE POLICY "backend_service_role" ON public."marketing_spend" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."nin_checks" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "nin_checks_self_read" ON public."nin_checks" AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = user_id));
CREATE POLICY "dead_letter_insert_service_only" ON public."notification_dead_letter" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "dead_letter_no_delete" ON public."notification_dead_letter" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "dead_letter_service_only_select" ON public."notification_dead_letter" AS PERMISSIVE FOR SELECT TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "dead_letter_update_service_only" ON public."notification_dead_letter" AS PERMISSIVE FOR UPDATE TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "deliveries_insert_service_only" ON public."notification_deliveries" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "deliveries_no_delete" ON public."notification_deliveries" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "deliveries_update_service_only" ON public."notification_deliveries" AS PERMISSIVE FOR UPDATE TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "deliveries_user_read_own" ON public."notification_deliveries" AS PERMISSIVE FOR SELECT TO public USING ((EXISTS ( SELECT 1
   FROM notifications n
  WHERE ((n.id = notification_deliveries.notification_id) AND (n.user_id = auth.uid())))));
CREATE POLICY "preferences_no_delete" ON public."notification_preferences" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "preferences_user_read_own" ON public."notification_preferences" AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = user_id));
CREATE POLICY "preferences_user_update_own" ON public."notification_preferences" AS PERMISSIVE FOR UPDATE TO public USING ((auth.uid() = user_id));
CREATE POLICY "preferences_user_write_own" ON public."notification_preferences" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.uid() = user_id));
CREATE POLICY "suppressions_insert_service_only" ON public."notification_suppressions" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "suppressions_no_delete" ON public."notification_suppressions" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "suppressions_no_update" ON public."notification_suppressions" AS PERMISSIVE FOR UPDATE TO public USING (false);
CREATE POLICY "suppressions_user_read_own" ON public."notification_suppressions" AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = user_id));
CREATE POLICY "notifications_insert_service_only" ON public."notifications" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "notifications_no_delete" ON public."notifications" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "notifications_update_service_only" ON public."notifications" AS PERMISSIVE FOR UPDATE TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "notifications_user_read_own" ON public."notifications" AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = user_id));
CREATE POLICY "backend_service_role" ON public."operational_outcomes" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "outcomes_insert_service_only" ON public."operational_outcomes" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text));
CREATE POLICY "outcomes_no_delete" ON public."operational_outcomes" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "outcomes_select_service_only" ON public."operational_outcomes" AS PERMISSIVE FOR SELECT TO public USING ((current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text));
CREATE POLICY "outcomes_update_service_only" ON public."operational_outcomes" AS PERMISSIVE FOR UPDATE TO public USING ((current_setting('request.jwt.claim.role'::text, true) = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."payment_references" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "payment_refs_service_only" ON public."payment_references" AS PERMISSIVE FOR ALL TO public USING ((auth.role() = 'service_role'::text)) WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."predictions" AS PERMISSIVE FOR ALL TO service_role USING (true);
CREATE POLICY "org access only" ON public."predictions" AS PERMISSIVE FOR SELECT TO public USING ((org_id = (((current_setting('request.jwt.claims'::text, true))::json ->> 'org_id'::text))::uuid));
CREATE POLICY "backend_service_role" ON public."product_funnel_metrics" AS PERMISSIVE FOR ALL TO service_role USING (true);
CREATE POLICY "org access only" ON public."product_funnel_metrics" AS PERMISSIVE FOR SELECT TO public USING ((org_id = (((current_setting('request.jwt.claims'::text, true))::json ->> 'org_id'::text))::uuid));
CREATE POLICY "backend_service_role" ON public."product_funnels" AS PERMISSIVE FOR ALL TO service_role USING (true);
CREATE POLICY "backend_service_role" ON public."product_metrics" AS PERMISSIVE FOR ALL TO service_role USING (true);
CREATE POLICY "org access only" ON public."product_metrics" AS PERMISSIVE FOR SELECT TO public USING ((org_id = (((current_setting('request.jwt.claims'::text, true))::json ->> 'org_id'::text))::uuid));
CREATE POLICY "backend_service_role" ON public."profiles" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "profiles_self_access" ON public."profiles" AS PERMISSIVE FOR ALL TO public USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));
CREATE POLICY "profiles_service_role_access" ON public."profiles" AS PERMISSIVE FOR ALL TO public USING ((auth.role() = 'service_role'::text)) WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."provider_cost_rates" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."reconciliation_items" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."reconciliation_mismatches" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."reconciliation_runs" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."referral_reward_policies" AS PERMISSIVE FOR ALL TO public USING ((auth.role() = 'service_role'::text)) WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."referrals" AS PERMISSIVE FOR ALL TO service_role USING (true);
CREATE POLICY "referrals_self_read" ON public."referrals" AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = referrer_user_id));
CREATE POLICY "backend_service_role" ON public."risk_flags" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "risk_org_access" ON public."risk_flags" AS PERMISSIVE FOR ALL TO public USING ((org_id = (((current_setting('request.jwt.claims'::text, true))::json ->> 'org_id'::text))::uuid));
CREATE POLICY "backend_service_role" ON public."risk_policies" AS PERMISSIVE FOR ALL TO public USING ((auth.role() = 'service_role'::text)) WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."risk_profiles" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."risk_signals" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."roles" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "appeals_insert_service_only" ON public."rule_appeals" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "appeals_no_delete" ON public."rule_appeals" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "appeals_select_service_only" ON public."rule_appeals" AS PERMISSIVE FOR SELECT TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "appeals_update_service_only" ON public."rule_appeals" AS PERMISSIVE FOR UPDATE TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."rule_appeals" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."rule_definitions" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "rules_insert_service_only" ON public."rule_definitions" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "rules_no_delete" ON public."rule_definitions" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "rules_select_service_only" ON public."rule_definitions" AS PERMISSIVE FOR SELECT TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "rules_update_service_only" ON public."rule_definitions" AS PERMISSIVE FOR UPDATE TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."rule_definitions_history" AS PERMISSIVE FOR ALL TO service_role USING (true);
CREATE POLICY "history_insert_service_only" ON public."rule_definitions_history" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "history_no_delete" ON public."rule_definitions_history" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "history_no_update" ON public."rule_definitions_history" AS PERMISSIVE FOR UPDATE TO public USING (false);
CREATE POLICY "backend_service_role" ON public."rule_execution_log" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "execution_insert_service_only" ON public."rule_execution_log" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "execution_no_delete" ON public."rule_execution_log" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "execution_select_service_only" ON public."rule_execution_log" AS PERMISSIVE FOR SELECT TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "execution_update_service_only" ON public."rule_execution_log" AS PERMISSIVE FOR UPDATE TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."sanctions_checks" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "sanctions_checks_self_read" ON public."sanctions_checks" AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = user_id));
CREATE POLICY "backend_service_role" ON public."scheduled_payments" AS PERMISSIVE FOR ALL TO service_role USING (true);
CREATE POLICY "scheduled_payments_self_read" ON public."scheduled_payments" AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = user_id));
CREATE POLICY "backend_service_role" ON public."sessions" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "sessions_self_read" ON public."sessions" AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = user_id));
CREATE POLICY "backend_service_role" ON public."settlement_batches" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "batches_service_only" ON public."settlement_batches" AS PERMISSIVE FOR ALL TO public USING ((auth.role() = 'service_role'::text)) WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."settlement_forecasts" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "settlement_forecasts_service_only" ON public."settlement_forecasts" AS PERMISSIVE FOR ALL TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."settlement_reserves" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "settlement_reserves_service_only" ON public."settlement_reserves" AS PERMISSIVE FOR ALL TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."settlement_states" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."state_events" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "state_events_service_only" ON public."state_events" AS PERMISSIVE FOR ALL TO public USING ((auth.role() = 'service_role'::text)) WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."state_history" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "state_history_no_delete" ON public."state_history" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "state_history_no_update" ON public."state_history" AS PERMISSIVE FOR UPDATE TO public USING (false);
CREATE POLICY "state_history_service_only" ON public."state_history" AS PERMISSIVE FOR ALL TO public USING ((auth.role() = 'service_role'::text)) WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."str_reports" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "service_role_manage_str_reports" ON public."str_reports" AS PERMISSIVE FOR ALL TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."support_tickets" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "tickets_user_read_own" ON public."support_tickets" AS PERMISSIVE FOR SELECT TO public USING ((user_id = auth.uid()));
CREATE POLICY "backend_service_role" ON public."system_events_aggregated" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "system_events_aggregated_service_only" ON public."system_events_aggregated" AS PERMISSIVE FOR ALL TO public USING ((auth.role() = 'service_role'::text)) WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."system_risk_clusters" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "system_risk_clusters_service_only" ON public."system_risk_clusters" AS PERMISSIVE FOR ALL TO public USING ((auth.role() = 'service_role'::text)) WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."system_state" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "system_state_service_only" ON public."system_state" AS PERMISSIVE FOR ALL TO public USING ((auth.role() = 'service_role'::text)) WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."system_state_metrics" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "system_state_metrics_service_only" ON public."system_state_metrics" AS PERMISSIVE FOR ALL TO public USING ((auth.role() = 'service_role'::text)) WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."ticket_attachments" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "ticket_attachments_user_read_own" ON public."ticket_attachments" AS PERMISSIVE FOR SELECT TO public USING ((EXISTS ( SELECT 1
   FROM support_tickets st
  WHERE ((st.id = ticket_attachments.ticket_id) AND (st.user_id = auth.uid())))));
CREATE POLICY "backend_service_role" ON public."ticket_escalations" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."ticket_messages" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "ticket_messages_user_read_own" ON public."ticket_messages" AS PERMISSIVE FOR SELECT TO public USING ((EXISTS ( SELECT 1
   FROM support_tickets st
  WHERE ((st.id = ticket_messages.ticket_id) AND (st.user_id = auth.uid())))));
CREATE POLICY "backend_service_role" ON public."transaction_admin_audit" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "attempts_service_only" ON public."transaction_attempts" AS PERMISSIVE FOR ALL TO public USING ((auth.role() = 'service_role'::text)) WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."transaction_attempts" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."transaction_reversals" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."transactions" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "transactions_service_only" ON public."transactions" AS PERMISSIVE FOR ALL TO public USING ((auth.role() = 'service_role'::text)) WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."treasury_accounts" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "treasury_accounts_service_only" ON public."treasury_accounts" AS PERMISSIVE FOR ALL TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "backend_service_role" ON public."treasury_snapshots" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "treasury_org_access" ON public."treasury_snapshots" AS PERMISSIVE FOR ALL TO public USING ((org_id = (((current_setting('request.jwt.claims'::text, true))::json ->> 'org_id'::text))::uuid));
CREATE POLICY "backend_service_role" ON public."trust_engine" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "trust_insert_service_only" ON public."trust_engine" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "trust_no_delete" ON public."trust_engine" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "trust_update_service_only" ON public."trust_engine" AS PERMISSIVE FOR UPDATE TO public USING ((auth.role() = 'service_role'::text));
CREATE POLICY "trust_user_read_own" ON public."trust_engine" AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = user_id));
CREATE POLICY "backend_service_role" ON public."trust_engine_history" AS PERMISSIVE FOR ALL TO service_role USING (true);
CREATE POLICY "history_insert_service_only" ON public."trust_engine_history" AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.role() = 'service_role'::text));
CREATE POLICY "history_no_delete" ON public."trust_engine_history" AS PERMISSIVE FOR DELETE TO public USING (false);
CREATE POLICY "history_no_update" ON public."trust_engine_history" AS PERMISSIVE FOR UPDATE TO public USING (false);
CREATE POLICY "history_user_read_own" ON public."trust_engine_history" AS PERMISSIVE FOR SELECT TO public USING ((user_id = auth.uid()));
CREATE POLICY "backend_service_role" ON public."trust_intelligence" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "org access only" ON public."trust_intelligence" AS PERMISSIVE FOR SELECT TO public USING ((org_id = (((current_setting('request.jwt.claims'::text, true))::json ->> 'org_id'::text))::uuid));
CREATE POLICY "backend_service_role" ON public."trust_metrics" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "org access only" ON public."trust_metrics" AS PERMISSIVE FOR SELECT TO public USING ((org_id = (((current_setting('request.jwt.claims'::text, true))::json ->> 'org_id'::text))::uuid));
CREATE POLICY "backend_service_role" ON public."user_admin_state" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "user_admin_org_access" ON public."user_admin_state" AS PERMISSIVE FOR ALL TO public USING ((org_id = (((current_setting('request.jwt.claims'::text, true))::json ->> 'org_id'::text))::uuid));
CREATE POLICY "backend_service_role" ON public."user_intelligence" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "org access only" ON public."user_intelligence" AS PERMISSIVE FOR SELECT TO public USING ((org_id = (((current_setting('request.jwt.claims'::text, true))::json ->> 'org_id'::text))::uuid));
CREATE POLICY "backend_service_role" ON public."user_metrics" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "org access only" ON public."user_metrics" AS PERMISSIVE FOR SELECT TO public USING ((org_id = (((current_setting('request.jwt.claims'::text, true))::json ->> 'org_id'::text))::uuid));
CREATE POLICY "backend_service_role" ON public."user_roles" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "backend_service_role" ON public."users" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "users_self_read" ON public."users" AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = id));
CREATE POLICY "users_self_update" ON public."users" AS PERMISSIVE FOR UPDATE TO public USING ((auth.uid() = id));
CREATE POLICY "backend_service_role" ON public."verification_attempts" AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "verification_attempts_self_read" ON public."verification_attempts" AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = user_id));

-- ====================================================================================================
-- Grants (exact)
-- ====================================================================================================
REVOKE ALL ON TABLE public."account_pins" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."account_recovery_cases" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."account_transaction_pins" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."accounts" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."admin_actions" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."admin_roles" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."admin_users" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."ai_consumer_checkpoints" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."ai_findings" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."ai_investigation_runs" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."aml_cases" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."analytics_entity_map" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."analytics_events" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."audit_discrepancies" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."audit_logs" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."auth_session_proofs" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."authentication" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."behavioral_metrics" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."behavioral_metrics_history" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."behavioral_signals" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."behavioral_signals_history" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."bvn_checks" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."capacity_metrics" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."capacity_metrics_history" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."capital_deployments" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."capital_intelligence_cursor" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."capital_lots" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."capital_retention_metrics" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."chargeback_cases" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."community_intelligence" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."community_metrics" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."company_financials" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."compliance_tracking" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."consent_records" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."context_bands" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."cross_account_signals" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."data_retention_policies" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."decision_snapshot_candidates" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."decision_snapshot_failures" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."decision_snapshot_links" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."decision_snapshots" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."declared_intents" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."device_request_nonces" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."device_tokens" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."devices" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."dispute_actions" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."disputes" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."erasure_operations" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."event_metric_lineage" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."events" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."evidence_capture_failures" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."evidence_divergence_findings" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."experiment_assignments" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."experiment_results" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."experiments" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."external_statements" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."failure_attribution_corrections" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."failure_attributions" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."fee_rules" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."financial_identities" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."financial_identity_evidence" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."financial_identity_history" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."financial_identity_snapshots" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."financial_identity_traits" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."financial_intelligence" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."financial_metrics" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."founder_positions" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."fraud_flags" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."group_admin_actions" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."group_admin_state" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."group_behavior_metrics" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."group_behavior_metrics_history" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."group_cycle_contributions" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."group_cycles" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."group_early_access_requests" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."group_emergency_fund_debt_repayments" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."group_emergency_fund_debts" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."group_health_snapshots" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."group_invitation_links" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."group_member_status_history" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."group_members" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."group_migration_checkpoints" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."group_migration_members" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."group_milestones" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."group_obligation_events" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."group_obligation_exemptions" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."group_rotation_members" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."group_rotations" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."group_schedule_events" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."groups" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."identity_audit_logs" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."identity_claims" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."identity_conflict_cases" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."identity_documents" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."identity_verification" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."inferred_obligation_fulfillments" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."inferred_recurring_obligations" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."intelligence_activation_evaluations" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."intelligence_activation_log" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."intent_classifications" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."kyc_actions" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."kyc_profiles" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."ledger_entries" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."ledger_invariants" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."legal_holds" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."liquidity_events" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."liquidity_health_snapshots" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."liquidity_intelligence" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."liquidity_metrics" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."marketing_spend" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."nin_checks" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."notification_dead_letter" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."notification_deliveries" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."notification_preferences" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."notification_push_receipts" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."notification_suppressions" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."notifications" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."operational_outcomes" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."ops_function_acl_snapshot" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."payment_references" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."phone_canonicalization_log" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."phone_change_requests" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."predictions" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."product_funnel_metrics" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."product_funnels" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."product_metrics" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."profiles" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."provider_cost_rates" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."provider_interactions" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."provider_statement_batches" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."provider_statement_lines" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."provider_webhook_event_outcomes" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."provider_webhook_events" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."rate_limit_counters" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."reconciliation_items" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."reconciliation_mismatches" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."reconciliation_runs" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."recovery_notifications" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."referral_reward_policies" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."referrals" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."risk_flags" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."risk_policies" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."risk_profiles" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."risk_signals" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."roles" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."rule_appeals" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."rule_definitions" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."rule_definitions_history" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."rule_execution_log" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."sanctions_checks" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."scheduled_payments" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."scheduler_runs" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."sessions" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."settlement_batches" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."settlement_forecasts" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."settlement_reserves" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."settlement_states" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."staff_invitations" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."state_events" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."state_history" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."statement_requests" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."str_reports" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."support_tickets" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."system_events_aggregated" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."system_risk_clusters" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."system_state" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."system_state_metrics" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."test_origin_policy" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."ticket_attachments" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."ticket_escalations" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."ticket_messages" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."transaction_admin_audit" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."transaction_attempts" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."transaction_authorisations" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."transaction_biometric_keys" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."transaction_reversals" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."transactions" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."treasury_accounts" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."treasury_snapshots" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."trust_engine" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."trust_engine_history" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."trust_intelligence" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."trust_metrics" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."user_admin_state" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."user_intelligence" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."user_metrics" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."user_roles" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."users" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public."verification_attempts" FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated, service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."account_pins" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."account_recovery_cases" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."account_transaction_pins" TO service_role;
GRANT SELECT ON TABLE public."accounts" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."admin_actions" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."admin_roles" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."admin_users" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."ai_consumer_checkpoints" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."ai_findings" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."ai_investigation_runs" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."aml_cases" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."analytics_entity_map" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."analytics_events" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."audit_discrepancies" TO service_role;
GRANT INSERT, SELECT ON TABLE public."audit_logs" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."auth_session_proofs" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."authentication" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."behavioral_metrics" TO service_role;
GRANT INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER ON TABLE public."behavioral_metrics_history" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."behavioral_signals" TO service_role;
GRANT INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER ON TABLE public."behavioral_signals_history" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."bvn_checks" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."capacity_metrics" TO service_role;
GRANT INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER ON TABLE public."capacity_metrics_history" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."capital_deployments" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."capital_intelligence_cursor" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."capital_lots" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."capital_retention_metrics" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."chargeback_cases" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."community_intelligence" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."community_metrics" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."company_financials" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."compliance_tracking" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."consent_records" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."context_bands" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."cross_account_signals" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."data_retention_policies" TO service_role;
GRANT SELECT ON TABLE public."decision_snapshot_candidates" TO service_role;
GRANT SELECT ON TABLE public."decision_snapshot_failures" TO service_role;
GRANT SELECT ON TABLE public."decision_snapshot_links" TO service_role;
GRANT SELECT ON TABLE public."decision_snapshots" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."declared_intents" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."device_request_nonces" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."device_tokens" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."devices" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."dispute_actions" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."disputes" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."erasure_operations" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."event_metric_lineage" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."events" TO service_role;
GRANT SELECT ON TABLE public."evidence_capture_failures" TO service_role;
GRANT SELECT ON TABLE public."evidence_divergence_findings" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."experiment_assignments" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."experiment_results" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."experiments" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."external_statements" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."failure_attribution_corrections" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."failure_attributions" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."fee_rules" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."financial_identities" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."financial_identity_evidence" TO service_role;
GRANT INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER ON TABLE public."financial_identity_history" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."financial_identity_snapshots" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."financial_identity_traits" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."financial_intelligence" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."financial_metrics" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."founder_positions" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."fraud_flags" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."group_admin_actions" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."group_admin_state" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."group_behavior_metrics" TO service_role;
GRANT INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER ON TABLE public."group_behavior_metrics_history" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."group_cycle_contributions" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."group_cycles" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."group_early_access_requests" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."group_emergency_fund_debt_repayments" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."group_emergency_fund_debts" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."group_health_snapshots" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."group_invitation_links" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."group_member_status_history" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."group_members" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."group_migration_checkpoints" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."group_migration_members" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."group_milestones" TO service_role;
GRANT SELECT ON TABLE public."group_obligation_events" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."group_obligation_exemptions" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."group_rotation_members" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."group_rotations" TO service_role;
GRANT SELECT ON TABLE public."group_schedule_events" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."groups" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."identity_audit_logs" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."identity_claims" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."identity_conflict_cases" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."identity_documents" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."identity_verification" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."inferred_obligation_fulfillments" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."inferred_recurring_obligations" TO service_role;
GRANT INSERT, SELECT ON TABLE public."intelligence_activation_evaluations" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."intelligence_activation_log" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."intent_classifications" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."kyc_actions" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."kyc_profiles" TO service_role;
GRANT SELECT ON TABLE public."ledger_entries" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."ledger_invariants" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."legal_holds" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."liquidity_events" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."liquidity_health_snapshots" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."liquidity_intelligence" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."liquidity_metrics" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."marketing_spend" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."nin_checks" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."notification_dead_letter" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."notification_deliveries" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."notification_preferences" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."notification_push_receipts" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."notification_suppressions" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."notifications" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."operational_outcomes" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."ops_function_acl_snapshot" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."payment_references" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."phone_canonicalization_log" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."phone_change_requests" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."predictions" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."product_funnel_metrics" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."product_funnels" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."product_metrics" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."profiles" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."provider_cost_rates" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."provider_interactions" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."provider_statement_batches" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."provider_statement_lines" TO service_role;
GRANT INSERT, MAINTAIN, SELECT ON TABLE public."provider_webhook_event_outcomes" TO service_role;
GRANT INSERT, MAINTAIN, SELECT ON TABLE public."provider_webhook_events" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."rate_limit_counters" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."reconciliation_items" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."reconciliation_mismatches" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."reconciliation_runs" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."recovery_notifications" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."referral_reward_policies" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."referrals" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."risk_flags" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."risk_policies" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."risk_profiles" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."risk_signals" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."roles" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."rule_appeals" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."rule_definitions" TO service_role;
GRANT INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER ON TABLE public."rule_definitions_history" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."rule_execution_log" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."sanctions_checks" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."scheduled_payments" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."scheduler_runs" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."sessions" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."settlement_batches" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."settlement_forecasts" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."settlement_reserves" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."settlement_states" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."staff_invitations" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."state_events" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."state_history" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."statement_requests" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."str_reports" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."support_tickets" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."system_events_aggregated" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."system_risk_clusters" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."system_state" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."system_state_metrics" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."ticket_attachments" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."ticket_escalations" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."ticket_messages" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."transaction_admin_audit" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."transaction_attempts" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."transaction_authorisations" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."transaction_biometric_keys" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."transaction_reversals" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."transactions" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."treasury_accounts" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."treasury_snapshots" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."trust_engine" TO service_role;
GRANT INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER ON TABLE public."trust_engine_history" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."trust_intelligence" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."trust_metrics" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."user_admin_state" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."user_intelligence" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."user_metrics" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."user_roles" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."users" TO service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."verification_attempts" TO service_role;
REVOKE ALL ON FUNCTION public."abort_lost_number_completion"(p_case_id uuid, p_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."accept_staff_invitation"(p_token_hash text, p_user_id uuid, p_email text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."activate_user_device"(p_user_id uuid, p_fingerprint text, p_public_key text, p_device_type text, p_os_version text, p_session_id uuid, p_session_expires timestamp with time zone, p_ip text, p_location text, p_allow_replacement boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."active_owner_count"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."admit_member_atomic"(p_member_id uuid, p_user_id uuid, p_max_active_groups integer, p_increment_count boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."anonymise_personal_data"(p_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."assert_balance_matches_ledger"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."assert_new_account_is_empty"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."assert_whole_naira"(p_value numeric, p_label text, p_allow_zero boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."attempt_guard_reserve"(p_bucket1 text, p_window1_ms integer, p_max1 integer, p_bucket2 text, p_window2_ms integer, p_max2 integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."audit_attempt_has_outcome"(p_attempt_action text, p_request_id text, p_attempt_ref text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."audit_block_mutation"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."audit_health_report"(p_hours integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."begin_lost_number_completion"(p_case_id uuid, p_user_id uuid, p_replacement text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."begin_transaction_authorisation"(p_user_id uuid, p_session_id uuid, p_device_id uuid, p_purpose text, p_payload_hash text, p_idempotency_key text, p_challenge text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."block_financial_truncate"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."block_group_member_history_change"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."canonical_transaction_outcome"(p_transaction_id uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."capture_trust_change_snapshot"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."change_staff_role"(p_admin_user_id uuid, p_role_id uuid, p_actor uuid, p_reason text, p_actor_is_owner boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."claim_identity"(p_user_id uuid, p_type text, p_hash text, p_source text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."claim_recovery_notification"(p_dedupe_key text, p_case_id uuid, p_event text, p_audience text, p_destination_masked text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."complete_account_recovery_case"(p_case_id uuid, p_user_id uuid, p_device_id uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."complete_phone_change"(p_request_id uuid, p_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."consume_transaction_authorisation"(p_auth_id uuid, p_user_id uuid, p_session_id uuid, p_device_id uuid, p_payload_hash text, p_idempotency_key text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."create_group_with_pool"(p_group_id uuid, p_name text, p_created_by uuid, p_contribution_amount numeric, p_frequency text, p_max_members integer, p_start_date text, p_pool_account_number text, p_invite_code text, p_visibility text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."create_group_with_pool"(p_group_id uuid, p_name text, p_created_by uuid, p_contribution_amount numeric, p_frequency text, p_max_members integer, p_start_date text, p_pool_account_number text, p_invite_code text, p_visibility text, p_location text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."create_migrated_group_with_pool"(p_group_id uuid, p_checkpoint_id uuid, p_created_by uuid, p_name text, p_contribution_amount numeric, p_frequency text, p_max_members integer, p_start_date text, p_pool_account_number text, p_visibility text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."create_user_onboarding"(p_user_id uuid, p_phone text, p_email text, p_full_name text, p_account_number text, p_referral_code text, p_provider text, p_provider_reference text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."decide_account_recovery_case"(p_case_id uuid, p_reviewer uuid, p_decision text, p_reason text, p_checks jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."decision_payout_ranking_inputs"(p_group_id uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."decision_snapshot_immutable"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."delete_user_account"(p_user_id uuid, p_tombstone_phone text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."detect_audit_discrepancies"(p_grace interval, p_unknown_grace interval) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."detect_fan_concentration"(p_window_days integer, p_min_counterparties integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."detect_reciprocal_transfer_pairs"(p_window_days integer, p_min_each_direction integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."ef_disbursement_is_backed"(p_transaction_id uuid, p_group_id uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."enforce_ef_debt_integrity"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."enforce_leadership_cap"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."enforce_leadership_cap_on_group_revival"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."enforce_ledger_entry_integrity"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."enforce_ledger_fund_segregation"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."enforce_membership_limit"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."enforce_membership_limit_on_group_revival"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."enforce_new_device_outflow_cap"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."enforce_security_alerts_not_fully_disabled"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."erasure_blockers"(p_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."events_protect"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."evidence_block_mutation"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."evidence_check_cycles"(p_run uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."evidence_check_debts"(p_run uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."evidence_check_members"(p_run uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."evidence_check_obligations"(p_run uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."evidence_is_abort_condition"(p_sqlstate text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."evidence_note_obligation_divergence"(p_obligation uuid, p_note text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."evidence_record_failure"(p_table text, p_pk text, p_op text, p_sqlstate text, p_message text, p_attempted jsonb, p_fail_closed boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."evidence_ts"(p timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."execute_erasure"(p_user_id uuid, p_requested_by uuid, p_approved_by uuid, p_reason text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."failure_attribution_correction_guard"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."failure_attribution_guard"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."financial_integrity_findings"(p_accepted_accounts text[], p_accepted_keys text[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."financial_integrity_report"(p_accepted_accounts text[], p_limit_per_check integer, p_accepted_keys text[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."financial_trace"(p_transaction_id uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."find_auth_user_by_phone"(p_phone text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."finish_lost_number_completion"(p_case_id uuid, p_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."fn_behavioral_metrics_history"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."fn_behavioral_signals_history"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."fn_capacity_metrics_history"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."fn_group_behavior_metrics_history"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."fn_rule_definitions_history"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."fn_trust_engine_history"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."goe_capture"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."goe_classify"(o group_cycle_contributions, n group_cycle_contributions) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."goe_ef_capture_debt"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."goe_ef_capture_repayment"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."goe_ef_tracked"(d group_emergency_fund_debts) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."goe_tracked"(r group_cycle_contributions) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."gse_capture_cycle"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."gse_capture_member"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."gse_cycle_tracked"(c group_cycles) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."gse_member_tracked"(m group_members) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."guard_profile_test_origin"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."guard_success_requires_ledger"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."guard_test_origin_policy"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."guard_transaction_for_movement"(p_transaction_id uuid, p_expected_type text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."guard_transaction_status_transition"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."guard_transaction_test_origin"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."guarded_process_emergency_fund_debt_voluntary_repayment"(p_member_account_id uuid, p_ef_account_id uuid, p_transaction_id uuid, p_debt_id uuid, p_amount numeric, p_description text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."guarded_process_group_contribution_split"(p_sender_account_id uuid, p_pool_account_id uuid, p_ef_account_id uuid, p_transaction_id uuid, p_total_amount numeric, p_pool_amount numeric, p_ef_amount numeric, p_description text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."guarded_process_group_payout_with_debt_repayment"(p_pool_account_id uuid, p_recipient_account_id uuid, p_ef_account_id uuid, p_transaction_id uuid, p_payout_amount numeric, p_debt_ids uuid[], p_description text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."guarded_process_ledger_debit_first"(p_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text, p_reference_id uuid, p_reference_type text, p_metadata jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."guarded_process_wallet_transfer"(p_sender_account_id uuid, p_recipient_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."intelligence_activation_guard"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."invalidate_transaction_authorisations"(p_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."is_wildcard_permissions"(p jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."join_group_atomic"(p_group_id uuid, p_user_id uuid, p_member_id uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."leave_group_with_succession_atomic"(p_group_id uuid, p_leaving_member_id uuid, p_successor_member_id uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."link_decision_snapshots"(p_from uuid, p_to uuid, p_type text, p_note text, p_actor uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."list_stale_capital_intelligence_accounts"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."mark_account_test_origin"(p_user_id uuid, p_reason text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."mark_transaction_authorised"(p_auth_id uuid, p_user_id uuid, p_session_id uuid, p_device_id uuid, p_method text, p_tx_pin_version integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."money_integrity_report"(p_overdue_minutes integer, p_sample integer, p_exclude_test_fixtures boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."notify_event"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."open_account_recovery_case"(p_user_id uuid, p_kind text, p_session_id uuid, p_device_id uuid, p_established boolean, p_admin uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."open_lost_number_request"(p_user_id uuid, p_replacement text, p_identity_match boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."ops_balances"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."ops_cohort_matrix"(p_months integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."ops_daily_series"(p_from_date date, p_to_date date) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."ops_group_summary"(p_from timestamp with time zone, p_to timestamp with time zone, p_prev_from timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."ops_growth"(p_from timestamp with time zone, p_to timestamp with time zone, p_prev_from timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."ops_money_summary"(p_from timestamp with time zone, p_to timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."ops_repeat_activity"(p_from timestamp with time zone, p_to timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."ops_retention"(p_days integer, p_now timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."ops_revenue"(p_from timestamp with time zone, p_to timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."ops_tpv_types"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."ops_trust_summary"(p_from timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."ops_user_activity"(p_now timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."plan_erasure"(p_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."prevent_ledger_mutation"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."prevent_state_history_mutation"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."process_capital_intelligence_ingestion"(p_account_id uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."process_chargeback_refund"(p_case_id uuid, p_admin_id uuid, p_notes text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."process_emergency_fund_debt_voluntary_repayment"(p_member_account_id uuid, p_ef_account_id uuid, p_transaction_id uuid, p_debt_id uuid, p_amount numeric, p_description text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."process_group_contribution_split"(p_sender_account_id uuid, p_pool_account_id uuid, p_ef_account_id uuid, p_transaction_id uuid, p_total_amount numeric, p_pool_amount numeric, p_ef_amount numeric, p_description text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."process_group_payout_with_debt_repayment"(p_pool_account_id uuid, p_recipient_account_id uuid, p_ef_account_id uuid, p_transaction_id uuid, p_payout_amount numeric, p_debt_ids uuid[], p_description text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."process_ledger_credit"(p_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text, p_reference_id uuid, p_reference_type text, p_metadata jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."process_ledger_debit"(p_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text, p_reference_id uuid, p_reference_type text, p_metadata jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."process_platform_expense"(p_operating_account_id uuid, p_recipient_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."process_platform_fee_charge"(p_payer_account_id uuid, p_operating_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."process_platform_fee_reversal"(p_payer_account_id uuid, p_operating_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."process_wallet_transfer"(p_sender_account_id uuid, p_recipient_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."rate_limit_hit"(p_bucket text, p_window_ms integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."rate_limit_peek"(p_bucket text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."rate_limit_release"(p_bucket text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."rate_limit_reset"(p_bucket text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."reapply_erasures"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."reconcile_fail_transaction_if_no_ledger"(p_transaction_id uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."reconcile_provider_statement"(p_batch_id uuid, p_grace interval) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."reconcile_trust_snapshot_gap"(p_user uuid, p_window text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."record_decision_snapshot"(p_header jsonb, p_candidates jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."record_group_member_status"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."record_recovery_notification_result"(p_id uuid, p_status text, p_provider_reference text, p_mock boolean, p_error text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."refuse_webhook_evidence_change"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."register_transaction_biometric_key"(p_user_id uuid, p_device_id uuid, p_public_key text, p_platform text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."remove_leader_with_succession_atomic"(p_group_id uuid, p_removed_member_id uuid, p_successor_member_id uuid, p_removal_reason text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."report_decision_snapshot_gaps"(p_since timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."report_repeated_ledger_movements"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."resolve_identity_conflict"(p_case_id uuid, p_reviewer uuid, p_outcome text, p_reason text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."revoke_staff_access"(p_admin_user_id uuid, p_actor uuid, p_reason text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."revoke_transaction_biometric_keys"(p_user_id uuid, p_device_id uuid, p_except_device_id uuid, p_reason text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."revoke_user_sessions"(p_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."rls_auto_enable"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."run_evidence_divergence_check"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."set_updated_at"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."test_origin_allowed"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."test_origin_summary"() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."transfer_group_leadership_atomic"(p_group_id uuid, p_from_member_id uuid, p_to_member_id uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."update_role_permissions"(p_role_id uuid, p_permissions jsonb, p_actor uuid, p_reason text, p_actor_is_owner boolean, p_actor_permissions jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public."verify_ledger_chain_integrity"(p_account_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."abort_lost_number_completion"(p_case_id uuid, p_user_id uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public."accept_staff_invitation"(p_token_hash text, p_user_id uuid, p_email text) TO service_role;
GRANT EXECUTE ON FUNCTION public."activate_user_device"(p_user_id uuid, p_fingerprint text, p_public_key text, p_device_type text, p_os_version text, p_session_id uuid, p_session_expires timestamp with time zone, p_ip text, p_location text, p_allow_replacement boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public."active_owner_count"() TO service_role;
GRANT EXECUTE ON FUNCTION public."admit_member_atomic"(p_member_id uuid, p_user_id uuid, p_max_active_groups integer, p_increment_count boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public."anonymise_personal_data"(p_user_id uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public."assert_whole_naira"(p_value numeric, p_label text, p_allow_zero boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public."attempt_guard_reserve"(p_bucket1 text, p_window1_ms integer, p_max1 integer, p_bucket2 text, p_window2_ms integer, p_max2 integer) TO service_role;
GRANT EXECUTE ON FUNCTION public."audit_attempt_has_outcome"(p_attempt_action text, p_request_id text, p_attempt_ref text) TO service_role;
GRANT EXECUTE ON FUNCTION public."audit_block_mutation"() TO service_role;
GRANT EXECUTE ON FUNCTION public."audit_health_report"(p_hours integer) TO service_role;
GRANT EXECUTE ON FUNCTION public."begin_lost_number_completion"(p_case_id uuid, p_user_id uuid, p_replacement text) TO service_role;
GRANT EXECUTE ON FUNCTION public."begin_transaction_authorisation"(p_user_id uuid, p_session_id uuid, p_device_id uuid, p_purpose text, p_payload_hash text, p_idempotency_key text, p_challenge text) TO service_role;
GRANT EXECUTE ON FUNCTION public."block_group_member_history_change"() TO service_role;
GRANT EXECUTE ON FUNCTION public."canonical_transaction_outcome"(p_transaction_id uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public."capture_trust_change_snapshot"() TO service_role;
GRANT EXECUTE ON FUNCTION public."change_staff_role"(p_admin_user_id uuid, p_role_id uuid, p_actor uuid, p_reason text, p_actor_is_owner boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public."claim_identity"(p_user_id uuid, p_type text, p_hash text, p_source text) TO service_role;
GRANT EXECUTE ON FUNCTION public."claim_recovery_notification"(p_dedupe_key text, p_case_id uuid, p_event text, p_audience text, p_destination_masked text) TO service_role;
GRANT EXECUTE ON FUNCTION public."complete_account_recovery_case"(p_case_id uuid, p_user_id uuid, p_device_id uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public."complete_phone_change"(p_request_id uuid, p_user_id uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public."consume_transaction_authorisation"(p_auth_id uuid, p_user_id uuid, p_session_id uuid, p_device_id uuid, p_payload_hash text, p_idempotency_key text) TO service_role;
GRANT EXECUTE ON FUNCTION public."create_group_with_pool"(p_group_id uuid, p_name text, p_created_by uuid, p_contribution_amount numeric, p_frequency text, p_max_members integer, p_start_date text, p_pool_account_number text, p_invite_code text, p_visibility text) TO service_role;
GRANT EXECUTE ON FUNCTION public."create_group_with_pool"(p_group_id uuid, p_name text, p_created_by uuid, p_contribution_amount numeric, p_frequency text, p_max_members integer, p_start_date text, p_pool_account_number text, p_invite_code text, p_visibility text, p_location text) TO service_role;
GRANT EXECUTE ON FUNCTION public."create_migrated_group_with_pool"(p_group_id uuid, p_checkpoint_id uuid, p_created_by uuid, p_name text, p_contribution_amount numeric, p_frequency text, p_max_members integer, p_start_date text, p_pool_account_number text, p_visibility text) TO service_role;
GRANT EXECUTE ON FUNCTION public."create_user_onboarding"(p_user_id uuid, p_phone text, p_email text, p_full_name text, p_account_number text, p_referral_code text, p_provider text, p_provider_reference text) TO service_role;
GRANT EXECUTE ON FUNCTION public."decide_account_recovery_case"(p_case_id uuid, p_reviewer uuid, p_decision text, p_reason text, p_checks jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public."decision_payout_ranking_inputs"(p_group_id uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public."decision_snapshot_immutable"() TO service_role;
GRANT EXECUTE ON FUNCTION public."delete_user_account"(p_user_id uuid, p_tombstone_phone text) TO service_role;
GRANT EXECUTE ON FUNCTION public."detect_audit_discrepancies"(p_grace interval, p_unknown_grace interval) TO service_role;
GRANT EXECUTE ON FUNCTION public."detect_fan_concentration"(p_window_days integer, p_min_counterparties integer) TO service_role;
GRANT EXECUTE ON FUNCTION public."detect_reciprocal_transfer_pairs"(p_window_days integer, p_min_each_direction integer) TO service_role;
GRANT EXECUTE ON FUNCTION public."ef_disbursement_is_backed"(p_transaction_id uuid, p_group_id uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public."enforce_ef_debt_integrity"() TO service_role;
GRANT EXECUTE ON FUNCTION public."enforce_leadership_cap"() TO service_role;
GRANT EXECUTE ON FUNCTION public."enforce_leadership_cap_on_group_revival"() TO service_role;
GRANT EXECUTE ON FUNCTION public."enforce_ledger_entry_integrity"() TO service_role;
GRANT EXECUTE ON FUNCTION public."enforce_ledger_fund_segregation"() TO service_role;
GRANT EXECUTE ON FUNCTION public."enforce_membership_limit"() TO service_role;
GRANT EXECUTE ON FUNCTION public."enforce_membership_limit_on_group_revival"() TO service_role;
GRANT EXECUTE ON FUNCTION public."enforce_new_device_outflow_cap"() TO service_role;
GRANT EXECUTE ON FUNCTION public."enforce_security_alerts_not_fully_disabled"() TO service_role;
GRANT EXECUTE ON FUNCTION public."erasure_blockers"(p_user_id uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public."events_protect"() TO service_role;
GRANT EXECUTE ON FUNCTION public."evidence_check_cycles"(p_run uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public."evidence_check_debts"(p_run uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public."evidence_check_members"(p_run uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public."evidence_check_obligations"(p_run uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public."evidence_note_obligation_divergence"(p_obligation uuid, p_note text) TO service_role;
GRANT EXECUTE ON FUNCTION public."execute_erasure"(p_user_id uuid, p_requested_by uuid, p_approved_by uuid, p_reason text) TO service_role;
GRANT EXECUTE ON FUNCTION public."failure_attribution_correction_guard"() TO service_role;
GRANT EXECUTE ON FUNCTION public."failure_attribution_guard"() TO service_role;
GRANT EXECUTE ON FUNCTION public."financial_integrity_findings"(p_accepted_accounts text[], p_accepted_keys text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public."financial_integrity_report"(p_accepted_accounts text[], p_limit_per_check integer, p_accepted_keys text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public."financial_trace"(p_transaction_id uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public."find_auth_user_by_phone"(p_phone text) TO service_role;
GRANT EXECUTE ON FUNCTION public."finish_lost_number_completion"(p_case_id uuid, p_user_id uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public."fn_behavioral_metrics_history"() TO service_role;
GRANT EXECUTE ON FUNCTION public."fn_behavioral_signals_history"() TO service_role;
GRANT EXECUTE ON FUNCTION public."fn_capacity_metrics_history"() TO service_role;
GRANT EXECUTE ON FUNCTION public."fn_group_behavior_metrics_history"() TO service_role;
GRANT EXECUTE ON FUNCTION public."fn_rule_definitions_history"() TO service_role;
GRANT EXECUTE ON FUNCTION public."fn_trust_engine_history"() TO service_role;
GRANT EXECUTE ON FUNCTION public."guard_profile_test_origin"() TO service_role;
GRANT EXECUTE ON FUNCTION public."guard_success_requires_ledger"() TO service_role;
GRANT EXECUTE ON FUNCTION public."guard_test_origin_policy"() TO service_role;
GRANT EXECUTE ON FUNCTION public."guard_transaction_for_movement"(p_transaction_id uuid, p_expected_type text) TO service_role;
GRANT EXECUTE ON FUNCTION public."guard_transaction_test_origin"() TO service_role;
GRANT EXECUTE ON FUNCTION public."guarded_process_emergency_fund_debt_voluntary_repayment"(p_member_account_id uuid, p_ef_account_id uuid, p_transaction_id uuid, p_debt_id uuid, p_amount numeric, p_description text) TO service_role;
GRANT EXECUTE ON FUNCTION public."guarded_process_group_contribution_split"(p_sender_account_id uuid, p_pool_account_id uuid, p_ef_account_id uuid, p_transaction_id uuid, p_total_amount numeric, p_pool_amount numeric, p_ef_amount numeric, p_description text) TO service_role;
GRANT EXECUTE ON FUNCTION public."guarded_process_group_payout_with_debt_repayment"(p_pool_account_id uuid, p_recipient_account_id uuid, p_ef_account_id uuid, p_transaction_id uuid, p_payout_amount numeric, p_debt_ids uuid[], p_description text) TO service_role;
GRANT EXECUTE ON FUNCTION public."guarded_process_ledger_debit_first"(p_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text, p_reference_id uuid, p_reference_type text, p_metadata jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public."guarded_process_wallet_transfer"(p_sender_account_id uuid, p_recipient_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text) TO service_role;
GRANT EXECUTE ON FUNCTION public."intelligence_activation_guard"() TO service_role;
GRANT EXECUTE ON FUNCTION public."invalidate_transaction_authorisations"(p_user_id uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public."is_wildcard_permissions"(p jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public."join_group_atomic"(p_group_id uuid, p_user_id uuid, p_member_id uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public."leave_group_with_succession_atomic"(p_group_id uuid, p_leaving_member_id uuid, p_successor_member_id uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public."link_decision_snapshots"(p_from uuid, p_to uuid, p_type text, p_note text, p_actor uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public."list_stale_capital_intelligence_accounts"() TO service_role;
GRANT EXECUTE ON FUNCTION public."mark_account_test_origin"(p_user_id uuid, p_reason text) TO service_role;
GRANT EXECUTE ON FUNCTION public."mark_transaction_authorised"(p_auth_id uuid, p_user_id uuid, p_session_id uuid, p_device_id uuid, p_method text, p_tx_pin_version integer) TO service_role;
GRANT EXECUTE ON FUNCTION public."money_integrity_report"(p_overdue_minutes integer, p_sample integer, p_exclude_test_fixtures boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public."notify_event"() TO service_role;
GRANT EXECUTE ON FUNCTION public."open_account_recovery_case"(p_user_id uuid, p_kind text, p_session_id uuid, p_device_id uuid, p_established boolean, p_admin uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public."open_lost_number_request"(p_user_id uuid, p_replacement text, p_identity_match boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public."ops_balances"() TO service_role;
GRANT EXECUTE ON FUNCTION public."ops_cohort_matrix"(p_months integer) TO service_role;
GRANT EXECUTE ON FUNCTION public."ops_daily_series"(p_from_date date, p_to_date date) TO service_role;
GRANT EXECUTE ON FUNCTION public."ops_group_summary"(p_from timestamp with time zone, p_to timestamp with time zone, p_prev_from timestamp with time zone) TO service_role;
GRANT EXECUTE ON FUNCTION public."ops_growth"(p_from timestamp with time zone, p_to timestamp with time zone, p_prev_from timestamp with time zone) TO service_role;
GRANT EXECUTE ON FUNCTION public."ops_money_summary"(p_from timestamp with time zone, p_to timestamp with time zone) TO service_role;
GRANT EXECUTE ON FUNCTION public."ops_repeat_activity"(p_from timestamp with time zone, p_to timestamp with time zone) TO service_role;
GRANT EXECUTE ON FUNCTION public."ops_retention"(p_days integer, p_now timestamp with time zone) TO service_role;
GRANT EXECUTE ON FUNCTION public."ops_revenue"(p_from timestamp with time zone, p_to timestamp with time zone) TO service_role;
GRANT EXECUTE ON FUNCTION public."ops_tpv_types"() TO service_role;
GRANT EXECUTE ON FUNCTION public."ops_trust_summary"(p_from timestamp with time zone) TO service_role;
GRANT EXECUTE ON FUNCTION public."ops_user_activity"(p_now timestamp with time zone) TO service_role;
GRANT EXECUTE ON FUNCTION public."plan_erasure"(p_user_id uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public."prevent_ledger_mutation"() TO service_role;
GRANT EXECUTE ON FUNCTION public."prevent_state_history_mutation"() TO service_role;
GRANT EXECUTE ON FUNCTION public."process_capital_intelligence_ingestion"(p_account_id uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public."process_chargeback_refund"(p_case_id uuid, p_admin_id uuid, p_notes text) TO service_role;
GRANT EXECUTE ON FUNCTION public."process_emergency_fund_debt_voluntary_repayment"(p_member_account_id uuid, p_ef_account_id uuid, p_transaction_id uuid, p_debt_id uuid, p_amount numeric, p_description text) TO service_role;
GRANT EXECUTE ON FUNCTION public."process_group_contribution_split"(p_sender_account_id uuid, p_pool_account_id uuid, p_ef_account_id uuid, p_transaction_id uuid, p_total_amount numeric, p_pool_amount numeric, p_ef_amount numeric, p_description text) TO service_role;
GRANT EXECUTE ON FUNCTION public."process_group_payout_with_debt_repayment"(p_pool_account_id uuid, p_recipient_account_id uuid, p_ef_account_id uuid, p_transaction_id uuid, p_payout_amount numeric, p_debt_ids uuid[], p_description text) TO service_role;
GRANT EXECUTE ON FUNCTION public."process_ledger_credit"(p_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text, p_reference_id uuid, p_reference_type text, p_metadata jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public."process_ledger_debit"(p_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text, p_reference_id uuid, p_reference_type text, p_metadata jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public."process_platform_expense"(p_operating_account_id uuid, p_recipient_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text) TO service_role;
GRANT EXECUTE ON FUNCTION public."process_platform_fee_charge"(p_payer_account_id uuid, p_operating_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text) TO service_role;
GRANT EXECUTE ON FUNCTION public."process_platform_fee_reversal"(p_payer_account_id uuid, p_operating_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text) TO service_role;
GRANT EXECUTE ON FUNCTION public."process_wallet_transfer"(p_sender_account_id uuid, p_recipient_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text) TO service_role;
GRANT EXECUTE ON FUNCTION public."rate_limit_hit"(p_bucket text, p_window_ms integer) TO service_role;
GRANT EXECUTE ON FUNCTION public."rate_limit_peek"(p_bucket text) TO service_role;
GRANT EXECUTE ON FUNCTION public."rate_limit_release"(p_bucket text) TO service_role;
GRANT EXECUTE ON FUNCTION public."rate_limit_reset"(p_bucket text) TO service_role;
GRANT EXECUTE ON FUNCTION public."reapply_erasures"() TO service_role;
GRANT EXECUTE ON FUNCTION public."reconcile_fail_transaction_if_no_ledger"(p_transaction_id uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public."reconcile_provider_statement"(p_batch_id uuid, p_grace interval) TO service_role;
GRANT EXECUTE ON FUNCTION public."reconcile_trust_snapshot_gap"(p_user uuid, p_window text) TO service_role;
GRANT EXECUTE ON FUNCTION public."record_decision_snapshot"(p_header jsonb, p_candidates jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public."record_group_member_status"() TO service_role;
GRANT EXECUTE ON FUNCTION public."record_recovery_notification_result"(p_id uuid, p_status text, p_provider_reference text, p_mock boolean, p_error text) TO service_role;
GRANT EXECUTE ON FUNCTION public."refuse_webhook_evidence_change"() TO service_role;
GRANT EXECUTE ON FUNCTION public."register_transaction_biometric_key"(p_user_id uuid, p_device_id uuid, p_public_key text, p_platform text) TO service_role;
GRANT EXECUTE ON FUNCTION public."remove_leader_with_succession_atomic"(p_group_id uuid, p_removed_member_id uuid, p_successor_member_id uuid, p_removal_reason text) TO service_role;
GRANT EXECUTE ON FUNCTION public."report_decision_snapshot_gaps"(p_since timestamp with time zone) TO service_role;
GRANT EXECUTE ON FUNCTION public."report_repeated_ledger_movements"() TO service_role;
GRANT EXECUTE ON FUNCTION public."resolve_identity_conflict"(p_case_id uuid, p_reviewer uuid, p_outcome text, p_reason text) TO service_role;
GRANT EXECUTE ON FUNCTION public."revoke_staff_access"(p_admin_user_id uuid, p_actor uuid, p_reason text) TO service_role;
GRANT EXECUTE ON FUNCTION public."revoke_transaction_biometric_keys"(p_user_id uuid, p_device_id uuid, p_except_device_id uuid, p_reason text) TO service_role;
GRANT EXECUTE ON FUNCTION public."revoke_user_sessions"(p_user_id uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public."rls_auto_enable"() TO anon;
GRANT EXECUTE ON FUNCTION public."rls_auto_enable"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."rls_auto_enable"() TO service_role;
GRANT EXECUTE ON FUNCTION public."run_evidence_divergence_check"() TO service_role;
GRANT EXECUTE ON FUNCTION public."set_updated_at"() TO service_role;
GRANT EXECUTE ON FUNCTION public."test_origin_allowed"() TO service_role;
GRANT EXECUTE ON FUNCTION public."test_origin_summary"() TO service_role;
GRANT EXECUTE ON FUNCTION public."transfer_group_leadership_atomic"(p_group_id uuid, p_from_member_id uuid, p_to_member_id uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public."update_role_permissions"(p_role_id uuid, p_permissions jsonb, p_actor uuid, p_reason text, p_actor_is_owner boolean, p_actor_permissions jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public."verify_ledger_chain_integrity"(p_account_id uuid) TO service_role;
GRANT SELECT, UPDATE, USAGE ON SEQUENCE public."failure_attribution_corrections_id_seq" TO service_role;
GRANT SELECT, UPDATE, USAGE ON SEQUENCE public."failure_attributions_id_seq" TO service_role;
GRANT SELECT, UPDATE, USAGE ON SEQUENCE public."group_member_status_history_id_seq" TO service_role;
GRANT SELECT, UPDATE, USAGE ON SEQUENCE public."group_obligation_exemptions_id_seq" TO service_role;
GRANT USAGE ON SEQUENCE public."intelligence_activation_evaluations_id_seq" TO service_role;
GRANT SELECT, UPDATE, USAGE ON SEQUENCE public."intelligence_activation_log_id_seq" TO service_role;
GRANT SELECT, UPDATE, USAGE ON SEQUENCE public."ops_function_acl_snapshot_id_seq" TO service_role;
GRANT SELECT, UPDATE, USAGE ON SEQUENCE public."phone_canonicalization_log_id_seq" TO service_role;

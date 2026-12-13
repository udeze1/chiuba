export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.4"
  }
  public: {
    Tables: {
      account_pins: {
        Row: {
          created_at: string
          pepper_version: number
          pin_length: number
          pin_version: number
          updated_at: string
          user_id: string
          verifier: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          pepper_version: number
          pin_length?: number
          pin_version?: number
          updated_at?: string
          user_id: string
          verifier: string
        }
        Update: {
          created_at?: string
          pepper_version?: number
          pin_length?: number
          pin_version?: number
          updated_at?: string
          user_id?: string
          verifier?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_pins_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      account_recovery_cases: {
        Row: {
          applied_at: string | null
          approval_valid_until: string | null
          approvals: NonNullable<Json>
          checks: NonNullable<Json>
          completed_at: string | null
          completing_started_at: string | null
          completion_state: string | null
          decided_at: string | null
          decided_by: string | null
          decision_reason: string | null
          device_established_in_session: boolean
          device_id: string | null
          expires_at: string
          id: string
          kind: string
          opened_at: string
          opened_by_admin: string | null
          phone_after: string | null
          phone_at_open: string | null
          replacement_phone: string | null
          replacement_verified_at: string | null
          required_approvals: number
          session_id: string | null
          status: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          applied_at?: string | null
          approval_valid_until?: string | null
          approvals?: NonNullable<Json>
          checks?: NonNullable<Json>
          completed_at?: string | null
          completing_started_at?: string | null
          completion_state?: string | null
          decided_at?: string | null
          decided_by?: string | null
          decision_reason?: string | null
          device_established_in_session?: boolean
          device_id?: string | null
          expires_at: string
          id?: string
          kind: string
          opened_at?: string
          opened_by_admin?: string | null
          phone_after?: string | null
          phone_at_open?: string | null
          replacement_phone?: string | null
          replacement_verified_at?: string | null
          required_approvals?: number
          session_id?: string | null
          status?: string
          user_id: string
        }
        Update: {
          applied_at?: string | null
          approval_valid_until?: string | null
          approvals?: NonNullable<Json>
          checks?: NonNullable<Json>
          completed_at?: string | null
          completing_started_at?: string | null
          completion_state?: string | null
          decided_at?: string | null
          decided_by?: string | null
          decision_reason?: string | null
          device_established_in_session?: boolean
          device_id?: string | null
          expires_at?: string
          id?: string
          kind?: string
          opened_at?: string
          opened_by_admin?: string | null
          phone_after?: string | null
          phone_at_open?: string | null
          replacement_phone?: string | null
          replacement_verified_at?: string | null
          required_approvals?: number
          session_id?: string | null
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_recovery_cases_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      account_restriction_overrides: {
        Row: {
          account_id: string
          approver_id: string
          consumed_at: string | null
          consumed_entry_id: string | null
          created_at: string
          evidence_reference: string
          expires_at: string
          id: string
          max_amount: number
          reason: string
          requester_id: string
          transaction_id: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          approver_id: string
          consumed_at?: string | null
          consumed_entry_id?: string | null
          created_at?: string
          evidence_reference: string
          expires_at: string
          id?: string
          max_amount: number
          reason: string
          requester_id: string
          transaction_id: string
        }
        Update: {
          account_id?: string
          approver_id?: string
          consumed_at?: string | null
          consumed_entry_id?: string | null
          created_at?: string
          evidence_reference?: string
          expires_at?: string
          id?: string
          max_amount?: number
          reason?: string
          requester_id?: string
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_restriction_overrides_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_restriction_overrides_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      account_transaction_pins: {
        Row: {
          created_at: string
          pepper_version: number
          pin_version: number
          updated_at: string
          user_id: string
          verifier: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          pepper_version: number
          pin_version?: number
          updated_at?: string
          user_id: string
          verifier: string
        }
        Update: {
          created_at?: string
          pepper_version?: number
          pin_version?: number
          updated_at?: string
          user_id?: string
          verifier?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_transaction_pins_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      accounts: {
        Row: {
          account_number: string
          account_status: Database["public"]["Enums"]["account_status"]
          account_type: Database["public"]["Enums"]["account_type"]
          balance: number
          created_at: string | null
          currency: string
          id: string
          label: string | null
          owner_id: string | null
          owner_type: Database["public"]["Enums"]["account_owner_type"]
          provider: string | null
          provider_reference: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          account_number: string
          account_status?: Database["public"]["Enums"]["account_status"]
          account_type: Database["public"]["Enums"]["account_type"]
          balance?: number
          created_at?: string | null
          currency?: string
          id?: string
          label?: string | null
          owner_id?: string | null
          owner_type: Database["public"]["Enums"]["account_owner_type"]
          provider?: string | null
          provider_reference?: string | null
          updated_at?: string | null
        }
        Update: {
          account_number?: string
          account_status?: Database["public"]["Enums"]["account_status"]
          account_type?: Database["public"]["Enums"]["account_type"]
          balance?: number
          created_at?: string | null
          currency?: string
          id?: string
          label?: string | null
          owner_id?: string | null
          owner_type?: Database["public"]["Enums"]["account_owner_type"]
          provider?: string | null
          provider_reference?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      admin_actions: {
        Row: {
          action_type: string
          actor_id: string
          after_state: Json | null
          before_state: Json | null
          created_at: string | null
          id: string
          idempotency_key: string | null
          metadata: Json | null
          org_id: string
          reason: string | null
          target_entity_id: string | null
          target_entity_type: string
        }
        ComputedFields: never
        Insert: {
          action_type: string
          actor_id: string
          after_state?: Json | null
          before_state?: Json | null
          created_at?: string | null
          id?: string
          idempotency_key?: string | null
          metadata?: Json | null
          org_id: string
          reason?: string | null
          target_entity_id?: string | null
          target_entity_type: string
        }
        Update: {
          action_type?: string
          actor_id?: string
          after_state?: Json | null
          before_state?: Json | null
          created_at?: string | null
          id?: string
          idempotency_key?: string | null
          metadata?: Json | null
          org_id?: string
          reason?: string | null
          target_entity_id?: string | null
          target_entity_type?: string
        }
        Relationships: []
      }
      admin_audit_fallback: {
        Row: {
          action_type: string
          actor_id: string | null
          created_at: string
          failure: string | null
          id: string
          idempotency_key: string | null
          payload: NonNullable<Json>
          replay_attempts: number
          replayed_at: string | null
          tier: string
        }
        ComputedFields: never
        Insert: {
          action_type: string
          actor_id?: string | null
          created_at?: string
          failure?: string | null
          id?: string
          idempotency_key?: string | null
          payload: NonNullable<Json>
          replay_attempts?: number
          replayed_at?: string | null
          tier: string
        }
        Update: {
          action_type?: string
          actor_id?: string | null
          created_at?: string
          failure?: string | null
          id?: string
          idempotency_key?: string | null
          payload?: NonNullable<Json>
          replay_attempts?: number
          replayed_at?: string | null
          tier?: string
        }
        Relationships: []
      }
      admin_roles: {
        Row: {
          created_at: string | null
          id: string
          name: string
          org_id: string
          permissions: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          id?: string
          name: string
          org_id: string
          permissions?: NonNullable<Json>
        }
        Update: {
          created_at?: string | null
          id?: string
          name?: string
          org_id?: string
          permissions?: NonNullable<Json>
        }
        Relationships: []
      }
      admin_users: {
        Row: {
          created_at: string | null
          id: string
          is_active: boolean | null
          org_id: string
          role_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          id?: string
          is_active?: boolean | null
          org_id: string
          role_id?: string | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          is_active?: boolean | null
          org_id?: string
          role_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "admin_users_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "admin_roles"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_consumer_checkpoints: {
        Row: {
          consumer_name: string
          last_event_created_at: string | null
          last_event_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          consumer_name: string
          last_event_created_at?: string | null
          last_event_id?: string | null
          updated_at?: string
        }
        Update: {
          consumer_name?: string
          last_event_created_at?: string | null
          last_event_id?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      ai_findings: {
        Row: {
          acknowledged_at: string | null
          acknowledged_by: string | null
          created_at: string
          domain: string
          entity_id: string | null
          entity_type: string | null
          evidence: NonNullable<Json>
          finding_type: string
          id: string
          model_version: string | null
          narrative: string
          org_id: string
          prompt_version: string | null
          recommended_action: string | null
          related_event_id: string | null
          resolution_notes: string | null
          resolved_at: string | null
          resolved_by: string | null
          severity: string
          status: string
        }
        ComputedFields: never
        Insert: {
          acknowledged_at?: string | null
          acknowledged_by?: string | null
          created_at?: string
          domain: string
          entity_id?: string | null
          entity_type?: string | null
          evidence?: NonNullable<Json>
          finding_type: string
          id?: string
          model_version?: string | null
          narrative: string
          org_id?: string
          prompt_version?: string | null
          recommended_action?: string | null
          related_event_id?: string | null
          resolution_notes?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          severity: string
          status?: string
        }
        Update: {
          acknowledged_at?: string | null
          acknowledged_by?: string | null
          created_at?: string
          domain?: string
          entity_id?: string | null
          entity_type?: string | null
          evidence?: NonNullable<Json>
          finding_type?: string
          id?: string
          model_version?: string | null
          narrative?: string
          org_id?: string
          prompt_version?: string | null
          recommended_action?: string | null
          related_event_id?: string | null
          resolution_notes?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          severity?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_findings_related_event_id_fkey"
            columns: ["related_event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_investigation_runs: {
        Row: {
          completed_at: string | null
          domain: string
          error_message: string | null
          finding_id: string | null
          id: string
          input_tokens: number | null
          latency_ms: number | null
          model_provider: string | null
          model_version: string | null
          org_id: string
          output_tokens: number | null
          started_at: string
          status: string
          trigger_event_id: string | null
          trigger_type: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          domain: string
          error_message?: string | null
          finding_id?: string | null
          id?: string
          input_tokens?: number | null
          latency_ms?: number | null
          model_provider?: string | null
          model_version?: string | null
          org_id?: string
          output_tokens?: number | null
          started_at?: string
          status: string
          trigger_event_id?: string | null
          trigger_type: string
        }
        Update: {
          completed_at?: string | null
          domain?: string
          error_message?: string | null
          finding_id?: string | null
          id?: string
          input_tokens?: number | null
          latency_ms?: number | null
          model_provider?: string | null
          model_version?: string | null
          org_id?: string
          output_tokens?: number | null
          started_at?: string
          status?: string
          trigger_event_id?: string | null
          trigger_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_investigation_runs_finding_id_fkey"
            columns: ["finding_id"]
            isOneToOne: false
            referencedRelation: "ai_findings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_investigation_runs_trigger_event_id_fkey"
            columns: ["trigger_event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
        ]
      }
      aml_case_events: {
        Row: {
          actor_id: string | null
          case_id: string
          created_at: string
          event_type: string
          from_status: string | null
          id: string
          payload: NonNullable<Json>
          reason: string
          to_status: string | null
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          case_id: string
          created_at?: string
          event_type: string
          from_status?: string | null
          id?: string
          payload?: NonNullable<Json>
          reason: string
          to_status?: string | null
        }
        Update: {
          actor_id?: string | null
          case_id?: string
          created_at?: string
          event_type?: string
          from_status?: string | null
          id?: string
          payload?: NonNullable<Json>
          reason?: string
          to_status?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "aml_case_events_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "aml_cases"
            referencedColumns: ["id"]
          },
        ]
      }
      aml_cases: {
        Row: {
          assigned_to: string | null
          case_status: string | null
          created_at: string | null
          id: string
          linked_risk_score: number | null
          metadata: Json | null
          priority: number | null
          reason: string | null
          updated_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string | null
          case_status?: string | null
          created_at?: string | null
          id?: string
          linked_risk_score?: number | null
          metadata?: Json | null
          priority?: number | null
          reason?: string | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          assigned_to?: string | null
          case_status?: string | null
          created_at?: string | null
          id?: string
          linked_risk_score?: number | null
          metadata?: Json | null
          priority?: number | null
          reason?: string | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      analytics_entity_map: {
        Row: {
          created_at: string | null
          domain_type: string | null
          entity_id: string | null
          entity_type: string | null
          event_id: string | null
          id: string
          metric_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          domain_type?: string | null
          entity_id?: string | null
          entity_type?: string | null
          event_id?: string | null
          id?: string
          metric_id?: string | null
        }
        Update: {
          created_at?: string | null
          domain_type?: string | null
          entity_id?: string | null
          entity_type?: string | null
          event_id?: string | null
          id?: string
          metric_id?: string | null
        }
        Relationships: []
      }
      analytics_events: {
        Row: {
          created_at: string | null
          entity_id: string | null
          entity_type: string | null
          event_hash: string
          event_type: string
          id: string
          metadata: Json | null
          org_id: string
          source_layer: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          entity_id?: string | null
          entity_type?: string | null
          event_hash: string
          event_type: string
          id?: string
          metadata?: Json | null
          org_id: string
          source_layer: string
          user_id?: string | null
        }
        Update: {
          created_at?: string | null
          entity_id?: string | null
          entity_type?: string | null
          event_hash?: string
          event_type?: string
          id?: string
          metadata?: Json | null
          org_id?: string
          source_layer?: string
          user_id?: string | null
        }
        Relationships: []
      }
      audit_discrepancies: {
        Row: {
          attempt_action: string | null
          attempted_at: string
          correlation_id: string | null
          detection_count: number
          first_detected_at: string
          id: string
          investigator_id: string | null
          kind: string
          last_seen_at: string
          request_id: string | null
          resolution: string | null
          resolution_note: string | null
          resolved_at: string | null
          resolved_by: string | null
          source_audit_id: string
          status: string
          subject_user_id: string | null
          transaction_id: string | null
          transaction_status: string | null
        }
        ComputedFields: never
        Insert: {
          attempt_action?: string | null
          attempted_at: string
          correlation_id?: string | null
          detection_count?: number
          first_detected_at?: string
          id?: string
          investigator_id?: string | null
          kind: string
          last_seen_at?: string
          request_id?: string | null
          resolution?: string | null
          resolution_note?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          source_audit_id: string
          status?: string
          subject_user_id?: string | null
          transaction_id?: string | null
          transaction_status?: string | null
        }
        Update: {
          attempt_action?: string | null
          attempted_at?: string
          correlation_id?: string | null
          detection_count?: number
          first_detected_at?: string
          id?: string
          investigator_id?: string | null
          kind?: string
          last_seen_at?: string
          request_id?: string | null
          resolution?: string | null
          resolution_note?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          source_audit_id?: string
          status?: string
          subject_user_id?: string | null
          transaction_id?: string | null
          transaction_status?: string | null
        }
        Relationships: []
      }
      audit_logs: {
        Row: {
          action: string
          actor_id: string | null
          actor_type: string | null
          after_state: Json | null
          before_state: Json | null
          correlation_id: string | null
          created_at: string
          entity_id: string | null
          entity_type: string | null
          id: string
          metadata: Json | null
          outcome: string | null
          reason: string | null
          request_id: string | null
          source: string | null
          transaction_id: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          actor_type?: string | null
          after_state?: Json | null
          before_state?: Json | null
          correlation_id?: string | null
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          metadata?: Json | null
          outcome?: string | null
          reason?: string | null
          request_id?: string | null
          source?: string | null
          transaction_id?: string | null
          user_id?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          actor_type?: string | null
          after_state?: Json | null
          before_state?: Json | null
          correlation_id?: string | null
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          metadata?: Json | null
          outcome?: string | null
          reason?: string | null
          request_id?: string | null
          source?: string | null
          transaction_id?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      auth_session_proofs: {
        Row: {
          created_at: string
          device_id: string | null
          login_pin_guard: Json | null
          otp_verified_at: string | null
          pin_verified_at: string | null
          pin_version: number | null
          session_id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          device_id?: string | null
          login_pin_guard?: Json | null
          otp_verified_at?: string | null
          pin_verified_at?: string | null
          pin_version?: number | null
          session_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          device_id?: string | null
          login_pin_guard?: Json | null
          otp_verified_at?: string | null
          pin_verified_at?: string | null
          pin_version?: number | null
          session_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "auth_session_proofs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      authentication: {
        Row: {
          biometric_enabled: boolean | null
          last_password_change: string | null
          otp_enabled: boolean | null
          password_hash: string | null
          recovery_email: string | null
          recovery_phone: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          biometric_enabled?: boolean | null
          last_password_change?: string | null
          otp_enabled?: boolean | null
          password_hash?: string | null
          recovery_email?: string | null
          recovery_phone?: string | null
          user_id: string
        }
        Update: {
          biometric_enabled?: boolean | null
          last_password_change?: string | null
          otp_enabled?: boolean | null
          password_hash?: string | null
          recovery_email?: string | null
          recovery_phone?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "authentication_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      behavioral_metrics: {
        Row: {
          activity_frequency_score: number | null
          behavioral_class:
            | Database["public"]["Enums"]["behavioral_class_type"]
            | null
          behavioral_variance: number | null
          classification_confidence: number | null
          classified_at: string | null
          cold_start_cleared_at: string | null
          consistency_score: number | null
          created_at: string | null
          current_streak: number | null
          decay_factor_applied: number | null
          decayed_behavior_score: number | null
          equilibrium_index: number | null
          failure_ratio: number | null
          group_id: string | null
          id: string
          idempotency_key: string | null
          inflow_stability: number | null
          inputs_snapshot: Json | null
          is_cold_start: boolean | null
          last_decay_applied_at: string | null
          last_recovery_at: string | null
          last_signal_at: string | null
          longest_streak: number | null
          minimum_signals_reached: boolean | null
          outflow_consistency: number | null
          participation_frequency: number | null
          post_failure_stability: number | null
          predictability_score: number | null
          product_context: Database["public"]["Enums"]["product_context_type"]
          ratio_trend: Database["public"]["Enums"]["ratio_trend_type"] | null
          recency_weighted_score: number | null
          recovery_ratio: number | null
          recovery_score: number | null
          recovery_velocity: number | null
          schedule_stability: number | null
          signals_processed: number | null
          stability_score: number | null
          streak_broken_at: string | null
          streak_strength: number | null
          success_ratio: number | null
          timing_variance: number | null
          transaction_frequency_band:
            | Database["public"]["Enums"]["frequency_band_type"]
            | null
          updated_at: string | null
          user_id: string
          volatility_index: number | null
          volatility_score: number | null
          window_end: string
          window_start: string
          window_type: Database["public"]["Enums"]["window_type"]
        }
        ComputedFields: never
        Insert: {
          activity_frequency_score?: number | null
          behavioral_class?:
            | Database["public"]["Enums"]["behavioral_class_type"]
            | null
          behavioral_variance?: number | null
          classification_confidence?: number | null
          classified_at?: string | null
          cold_start_cleared_at?: string | null
          consistency_score?: number | null
          created_at?: string | null
          current_streak?: number | null
          decay_factor_applied?: number | null
          decayed_behavior_score?: number | null
          equilibrium_index?: number | null
          failure_ratio?: number | null
          group_id?: string | null
          id?: string
          idempotency_key?: string | null
          inflow_stability?: number | null
          inputs_snapshot?: Json | null
          is_cold_start?: boolean | null
          last_decay_applied_at?: string | null
          last_recovery_at?: string | null
          last_signal_at?: string | null
          longest_streak?: number | null
          minimum_signals_reached?: boolean | null
          outflow_consistency?: number | null
          participation_frequency?: number | null
          post_failure_stability?: number | null
          predictability_score?: number | null
          product_context: Database["public"]["Enums"]["product_context_type"]
          ratio_trend?: Database["public"]["Enums"]["ratio_trend_type"] | null
          recency_weighted_score?: number | null
          recovery_ratio?: number | null
          recovery_score?: number | null
          recovery_velocity?: number | null
          schedule_stability?: number | null
          signals_processed?: number | null
          stability_score?: number | null
          streak_broken_at?: string | null
          streak_strength?: number | null
          success_ratio?: number | null
          timing_variance?: number | null
          transaction_frequency_band?:
            | Database["public"]["Enums"]["frequency_band_type"]
            | null
          updated_at?: string | null
          user_id: string
          volatility_index?: number | null
          volatility_score?: number | null
          window_end: string
          window_start: string
          window_type: Database["public"]["Enums"]["window_type"]
        }
        Update: {
          activity_frequency_score?: number | null
          behavioral_class?:
            | Database["public"]["Enums"]["behavioral_class_type"]
            | null
          behavioral_variance?: number | null
          classification_confidence?: number | null
          classified_at?: string | null
          cold_start_cleared_at?: string | null
          consistency_score?: number | null
          created_at?: string | null
          current_streak?: number | null
          decay_factor_applied?: number | null
          decayed_behavior_score?: number | null
          equilibrium_index?: number | null
          failure_ratio?: number | null
          group_id?: string | null
          id?: string
          idempotency_key?: string | null
          inflow_stability?: number | null
          inputs_snapshot?: Json | null
          is_cold_start?: boolean | null
          last_decay_applied_at?: string | null
          last_recovery_at?: string | null
          last_signal_at?: string | null
          longest_streak?: number | null
          minimum_signals_reached?: boolean | null
          outflow_consistency?: number | null
          participation_frequency?: number | null
          post_failure_stability?: number | null
          predictability_score?: number | null
          product_context?: Database["public"]["Enums"]["product_context_type"]
          ratio_trend?: Database["public"]["Enums"]["ratio_trend_type"] | null
          recency_weighted_score?: number | null
          recovery_ratio?: number | null
          recovery_score?: number | null
          recovery_velocity?: number | null
          schedule_stability?: number | null
          signals_processed?: number | null
          stability_score?: number | null
          streak_broken_at?: string | null
          streak_strength?: number | null
          success_ratio?: number | null
          timing_variance?: number | null
          transaction_frequency_band?:
            | Database["public"]["Enums"]["frequency_band_type"]
            | null
          updated_at?: string | null
          user_id?: string
          volatility_index?: number | null
          volatility_score?: number | null
          window_end?: string
          window_start?: string
          window_type?: Database["public"]["Enums"]["window_type"]
        }
        Relationships: []
      }
      behavioral_metrics_history: {
        Row: {
          activity_frequency_score: number | null
          behavioral_class:
            | Database["public"]["Enums"]["behavioral_class_type"]
            | null
          behavioral_variance: number | null
          change_reason: string | null
          changed_by_job: string | null
          classification_confidence: number | null
          classified_at: string | null
          cold_start_cleared_at: string | null
          consistency_score: number | null
          created_at: string | null
          current_streak: number | null
          decay_factor_applied: number | null
          decayed_behavior_score: number | null
          equilibrium_index: number | null
          failure_ratio: number | null
          group_id: string | null
          history_id: string
          history_recorded_at: string
          id: string
          idempotency_key: string | null
          inflow_stability: number | null
          inputs_snapshot: Json | null
          is_cold_start: boolean | null
          last_decay_applied_at: string | null
          last_recovery_at: string | null
          last_signal_at: string | null
          longest_streak: number | null
          minimum_signals_reached: boolean | null
          outflow_consistency: number | null
          participation_frequency: number | null
          post_failure_stability: number | null
          predictability_score: number | null
          product_context: Database["public"]["Enums"]["product_context_type"]
          ratio_trend: Database["public"]["Enums"]["ratio_trend_type"] | null
          recency_weighted_score: number | null
          recovery_ratio: number | null
          recovery_score: number | null
          recovery_velocity: number | null
          schedule_stability: number | null
          signals_processed: number | null
          stability_score: number | null
          streak_broken_at: string | null
          streak_strength: number | null
          success_ratio: number | null
          timing_variance: number | null
          transaction_frequency_band:
            | Database["public"]["Enums"]["frequency_band_type"]
            | null
          updated_at: string | null
          user_id: string
          valid_from: string
          valid_to: string
          volatility_index: number | null
          volatility_score: number | null
          window_end: string
          window_start: string
          window_type: Database["public"]["Enums"]["window_type"]
        }
        ComputedFields: never
        Insert: {
          activity_frequency_score?: number | null
          behavioral_class?:
            | Database["public"]["Enums"]["behavioral_class_type"]
            | null
          behavioral_variance?: number | null
          change_reason?: string | null
          changed_by_job?: string | null
          classification_confidence?: number | null
          classified_at?: string | null
          cold_start_cleared_at?: string | null
          consistency_score?: number | null
          created_at?: string | null
          current_streak?: number | null
          decay_factor_applied?: number | null
          decayed_behavior_score?: number | null
          equilibrium_index?: number | null
          failure_ratio?: number | null
          group_id?: string | null
          history_id?: string
          history_recorded_at?: string
          id: string
          idempotency_key?: string | null
          inflow_stability?: number | null
          inputs_snapshot?: Json | null
          is_cold_start?: boolean | null
          last_decay_applied_at?: string | null
          last_recovery_at?: string | null
          last_signal_at?: string | null
          longest_streak?: number | null
          minimum_signals_reached?: boolean | null
          outflow_consistency?: number | null
          participation_frequency?: number | null
          post_failure_stability?: number | null
          predictability_score?: number | null
          product_context: Database["public"]["Enums"]["product_context_type"]
          ratio_trend?: Database["public"]["Enums"]["ratio_trend_type"] | null
          recency_weighted_score?: number | null
          recovery_ratio?: number | null
          recovery_score?: number | null
          recovery_velocity?: number | null
          schedule_stability?: number | null
          signals_processed?: number | null
          stability_score?: number | null
          streak_broken_at?: string | null
          streak_strength?: number | null
          success_ratio?: number | null
          timing_variance?: number | null
          transaction_frequency_band?:
            | Database["public"]["Enums"]["frequency_band_type"]
            | null
          updated_at?: string | null
          user_id: string
          valid_from: string
          valid_to: string
          volatility_index?: number | null
          volatility_score?: number | null
          window_end: string
          window_start: string
          window_type: Database["public"]["Enums"]["window_type"]
        }
        Update: {
          activity_frequency_score?: number | null
          behavioral_class?:
            | Database["public"]["Enums"]["behavioral_class_type"]
            | null
          behavioral_variance?: number | null
          change_reason?: string | null
          changed_by_job?: string | null
          classification_confidence?: number | null
          classified_at?: string | null
          cold_start_cleared_at?: string | null
          consistency_score?: number | null
          created_at?: string | null
          current_streak?: number | null
          decay_factor_applied?: number | null
          decayed_behavior_score?: number | null
          equilibrium_index?: number | null
          failure_ratio?: number | null
          group_id?: string | null
          history_id?: string
          history_recorded_at?: string
          id?: string
          idempotency_key?: string | null
          inflow_stability?: number | null
          inputs_snapshot?: Json | null
          is_cold_start?: boolean | null
          last_decay_applied_at?: string | null
          last_recovery_at?: string | null
          last_signal_at?: string | null
          longest_streak?: number | null
          minimum_signals_reached?: boolean | null
          outflow_consistency?: number | null
          participation_frequency?: number | null
          post_failure_stability?: number | null
          predictability_score?: number | null
          product_context?: Database["public"]["Enums"]["product_context_type"]
          ratio_trend?: Database["public"]["Enums"]["ratio_trend_type"] | null
          recency_weighted_score?: number | null
          recovery_ratio?: number | null
          recovery_score?: number | null
          recovery_velocity?: number | null
          schedule_stability?: number | null
          signals_processed?: number | null
          stability_score?: number | null
          streak_broken_at?: string | null
          streak_strength?: number | null
          success_ratio?: number | null
          timing_variance?: number | null
          transaction_frequency_band?:
            | Database["public"]["Enums"]["frequency_band_type"]
            | null
          updated_at?: string | null
          user_id?: string
          valid_from?: string
          valid_to?: string
          volatility_index?: number | null
          volatility_score?: number | null
          window_end?: string
          window_start?: string
          window_type?: Database["public"]["Enums"]["window_type"]
        }
        Relationships: []
      }
      behavioral_signals: {
        Row: {
          active_without_contribution: boolean | null
          adjusted_signal: number
          amount_adherence_rate: number | null
          app_time_during_contribution_mins: number | null
          auto_debit_success_rate: number | null
          churn_risk_score: number | null
          context_multiplier: number
          contribution_consistency_rate: number | null
          contribution_rate_at_emergency: number | null
          contribution_timeliness_days: number | null
          created_at: string | null
          cycle_completion_streak: number | null
          dashboard_view_frequency: number | null
          debt_interference_detected: boolean | null
          deviation_from_personal_avg: number | null
          dispute_involvement_rate: number | null
          early_withdrawal_attempts: number | null
          emergency_buffer_usage_rate: number | null
          emergency_fund_default_rate: number | null
          emergency_request_frequency: number | null
          event_id: string
          event_type: Database["public"]["Enums"]["event_type"]
          extra_income_contribution_rate: number | null
          free_rider_concentration: number | null
          free_rider_score: number | null
          group_avg_timeliness_score: number | null
          group_chat_post_count: number | null
          group_churn_rate: number | null
          group_contribution_rate: number | null
          group_cycle_completion_rate: number | null
          group_default_rate: number | null
          group_emergency_fund_usage_rate: number | null
          group_id: string | null
          group_leader_effectiveness: number | null
          group_payout_dispute_rate: number | null
          group_recovery_rate: number | null
          group_velocity_trend: number | null
          helping_behavior_count: number | null
          id: string
          idempotency_key: string | null
          income_contribution_correlation: number | null
          intent_class: Database["public"]["Enums"]["signal_intent_class"]
          last_decayed_at: string | null
          leadership_score: number | null
          meeting_attendance_rate: number | null
          new_member_success_rate: number | null
          notification_response_time_mins: number | null
          payout_acceptance_speed_hours: number | null
          payout_goal_adherence: boolean | null
          peer_influence_score: number | null
          post_payout_large_outflow: boolean | null
          pre_contribution_balance_check: boolean | null
          product_type: Database["public"]["Enums"]["signal_product_type"]
          raw_signal: number
          recovery_speed_after_emergency: number | null
          referral_count: number | null
          reinvestment_rate: number | null
          rule_id: string
          saturation_applied: boolean | null
          saturation_cap: number | null
          seasonal_dip_detected: boolean | null
          signal_core: Database["public"]["Enums"]["signal_core_type"]
          signal_direction: Database["public"]["Enums"]["signal_direction"]
          signal_source: Database["public"]["Enums"]["signal_source"]
          signal_weight: number | null
          slot_payment_consistency_rate: number | null
          slot_payment_default_rate: number | null
          slot_upgrade_behavior: boolean | null
          top_up_frequency: number | null
          user_default_count: number | null
          user_default_rate: number | null
          user_default_recovery_rate: number | null
          user_id: string
          utility_attempt_count: number | null
          utility_failure_count: number | null
          utility_failure_rate: number | null
          utility_insufficient_funds_streak: number | null
          utility_recovery_rate: number | null
          voting_participation_rate: number | null
        }
        ComputedFields: never
        Insert: {
          active_without_contribution?: boolean | null
          adjusted_signal: number
          amount_adherence_rate?: number | null
          app_time_during_contribution_mins?: number | null
          auto_debit_success_rate?: number | null
          churn_risk_score?: number | null
          context_multiplier?: number
          contribution_consistency_rate?: number | null
          contribution_rate_at_emergency?: number | null
          contribution_timeliness_days?: number | null
          created_at?: string | null
          cycle_completion_streak?: number | null
          dashboard_view_frequency?: number | null
          debt_interference_detected?: boolean | null
          deviation_from_personal_avg?: number | null
          dispute_involvement_rate?: number | null
          early_withdrawal_attempts?: number | null
          emergency_buffer_usage_rate?: number | null
          emergency_fund_default_rate?: number | null
          emergency_request_frequency?: number | null
          event_id: string
          event_type: Database["public"]["Enums"]["event_type"]
          extra_income_contribution_rate?: number | null
          free_rider_concentration?: number | null
          free_rider_score?: number | null
          group_avg_timeliness_score?: number | null
          group_chat_post_count?: number | null
          group_churn_rate?: number | null
          group_contribution_rate?: number | null
          group_cycle_completion_rate?: number | null
          group_default_rate?: number | null
          group_emergency_fund_usage_rate?: number | null
          group_id?: string | null
          group_leader_effectiveness?: number | null
          group_payout_dispute_rate?: number | null
          group_recovery_rate?: number | null
          group_velocity_trend?: number | null
          helping_behavior_count?: number | null
          id?: string
          idempotency_key?: string | null
          income_contribution_correlation?: number | null
          intent_class: Database["public"]["Enums"]["signal_intent_class"]
          last_decayed_at?: string | null
          leadership_score?: number | null
          meeting_attendance_rate?: number | null
          new_member_success_rate?: number | null
          notification_response_time_mins?: number | null
          payout_acceptance_speed_hours?: number | null
          payout_goal_adherence?: boolean | null
          peer_influence_score?: number | null
          post_payout_large_outflow?: boolean | null
          pre_contribution_balance_check?: boolean | null
          product_type: Database["public"]["Enums"]["signal_product_type"]
          raw_signal: number
          recovery_speed_after_emergency?: number | null
          referral_count?: number | null
          reinvestment_rate?: number | null
          rule_id: string
          saturation_applied?: boolean | null
          saturation_cap?: number | null
          seasonal_dip_detected?: boolean | null
          signal_core: Database["public"]["Enums"]["signal_core_type"]
          signal_direction: Database["public"]["Enums"]["signal_direction"]
          signal_source?: Database["public"]["Enums"]["signal_source"]
          signal_weight?: number | null
          slot_payment_consistency_rate?: number | null
          slot_payment_default_rate?: number | null
          slot_upgrade_behavior?: boolean | null
          top_up_frequency?: number | null
          user_default_count?: number | null
          user_default_rate?: number | null
          user_default_recovery_rate?: number | null
          user_id: string
          utility_attempt_count?: number | null
          utility_failure_count?: number | null
          utility_failure_rate?: number | null
          utility_insufficient_funds_streak?: number | null
          utility_recovery_rate?: number | null
          voting_participation_rate?: number | null
        }
        Update: {
          active_without_contribution?: boolean | null
          adjusted_signal?: number
          amount_adherence_rate?: number | null
          app_time_during_contribution_mins?: number | null
          auto_debit_success_rate?: number | null
          churn_risk_score?: number | null
          context_multiplier?: number
          contribution_consistency_rate?: number | null
          contribution_rate_at_emergency?: number | null
          contribution_timeliness_days?: number | null
          created_at?: string | null
          cycle_completion_streak?: number | null
          dashboard_view_frequency?: number | null
          debt_interference_detected?: boolean | null
          deviation_from_personal_avg?: number | null
          dispute_involvement_rate?: number | null
          early_withdrawal_attempts?: number | null
          emergency_buffer_usage_rate?: number | null
          emergency_fund_default_rate?: number | null
          emergency_request_frequency?: number | null
          event_id?: string
          event_type?: Database["public"]["Enums"]["event_type"]
          extra_income_contribution_rate?: number | null
          free_rider_concentration?: number | null
          free_rider_score?: number | null
          group_avg_timeliness_score?: number | null
          group_chat_post_count?: number | null
          group_churn_rate?: number | null
          group_contribution_rate?: number | null
          group_cycle_completion_rate?: number | null
          group_default_rate?: number | null
          group_emergency_fund_usage_rate?: number | null
          group_id?: string | null
          group_leader_effectiveness?: number | null
          group_payout_dispute_rate?: number | null
          group_recovery_rate?: number | null
          group_velocity_trend?: number | null
          helping_behavior_count?: number | null
          id?: string
          idempotency_key?: string | null
          income_contribution_correlation?: number | null
          intent_class?: Database["public"]["Enums"]["signal_intent_class"]
          last_decayed_at?: string | null
          leadership_score?: number | null
          meeting_attendance_rate?: number | null
          new_member_success_rate?: number | null
          notification_response_time_mins?: number | null
          payout_acceptance_speed_hours?: number | null
          payout_goal_adherence?: boolean | null
          peer_influence_score?: number | null
          post_payout_large_outflow?: boolean | null
          pre_contribution_balance_check?: boolean | null
          product_type?: Database["public"]["Enums"]["signal_product_type"]
          raw_signal?: number
          recovery_speed_after_emergency?: number | null
          referral_count?: number | null
          reinvestment_rate?: number | null
          rule_id?: string
          saturation_applied?: boolean | null
          saturation_cap?: number | null
          seasonal_dip_detected?: boolean | null
          signal_core?: Database["public"]["Enums"]["signal_core_type"]
          signal_direction?: Database["public"]["Enums"]["signal_direction"]
          signal_source?: Database["public"]["Enums"]["signal_source"]
          signal_weight?: number | null
          slot_payment_consistency_rate?: number | null
          slot_payment_default_rate?: number | null
          slot_upgrade_behavior?: boolean | null
          top_up_frequency?: number | null
          user_default_count?: number | null
          user_default_rate?: number | null
          user_default_recovery_rate?: number | null
          user_id?: string
          utility_attempt_count?: number | null
          utility_failure_count?: number | null
          utility_failure_rate?: number | null
          utility_insufficient_funds_streak?: number | null
          utility_recovery_rate?: number | null
          voting_participation_rate?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "behavioral_signals_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "behavioral_signals_rule_id_fkey"
            columns: ["rule_id"]
            isOneToOne: false
            referencedRelation: "rule_definitions"
            referencedColumns: ["id"]
          },
        ]
      }
      behavioral_signals_history: {
        Row: {
          active_without_contribution: boolean | null
          adjusted_signal: number
          amount_adherence_rate: number | null
          app_time_during_contribution_mins: number | null
          auto_debit_success_rate: number | null
          change_reason: string | null
          changed_by_job: string | null
          churn_risk_score: number | null
          context_multiplier: number
          contribution_consistency_rate: number | null
          contribution_rate_at_emergency: number | null
          contribution_timeliness_days: number | null
          created_at: string | null
          cycle_completion_streak: number | null
          dashboard_view_frequency: number | null
          debt_interference_detected: boolean | null
          deviation_from_personal_avg: number | null
          dispute_involvement_rate: number | null
          early_withdrawal_attempts: number | null
          emergency_buffer_usage_rate: number | null
          emergency_fund_default_rate: number | null
          emergency_request_frequency: number | null
          event_id: string
          event_type: Database["public"]["Enums"]["event_type"]
          extra_income_contribution_rate: number | null
          free_rider_concentration: number | null
          free_rider_score: number | null
          group_avg_timeliness_score: number | null
          group_chat_post_count: number | null
          group_churn_rate: number | null
          group_contribution_rate: number | null
          group_cycle_completion_rate: number | null
          group_default_rate: number | null
          group_emergency_fund_usage_rate: number | null
          group_id: string | null
          group_leader_effectiveness: number | null
          group_payout_dispute_rate: number | null
          group_recovery_rate: number | null
          group_velocity_trend: number | null
          helping_behavior_count: number | null
          history_id: string
          history_recorded_at: string
          id: string
          idempotency_key: string | null
          income_contribution_correlation: number | null
          intent_class: Database["public"]["Enums"]["signal_intent_class"]
          last_decayed_at: string | null
          leadership_score: number | null
          meeting_attendance_rate: number | null
          new_member_success_rate: number | null
          notification_response_time_mins: number | null
          payout_acceptance_speed_hours: number | null
          payout_goal_adherence: boolean | null
          peer_influence_score: number | null
          post_payout_large_outflow: boolean | null
          pre_contribution_balance_check: boolean | null
          product_type: Database["public"]["Enums"]["signal_product_type"]
          raw_signal: number
          recovery_speed_after_emergency: number | null
          referral_count: number | null
          reinvestment_rate: number | null
          rule_id: string
          saturation_applied: boolean | null
          saturation_cap: number | null
          seasonal_dip_detected: boolean | null
          signal_core: Database["public"]["Enums"]["signal_core_type"]
          signal_direction: Database["public"]["Enums"]["signal_direction"]
          signal_source: Database["public"]["Enums"]["signal_source"]
          signal_weight: number | null
          slot_payment_consistency_rate: number | null
          slot_payment_default_rate: number | null
          slot_upgrade_behavior: boolean | null
          top_up_frequency: number | null
          user_default_count: number | null
          user_default_rate: number | null
          user_default_recovery_rate: number | null
          user_id: string
          utility_attempt_count: number | null
          utility_failure_count: number | null
          utility_failure_rate: number | null
          utility_insufficient_funds_streak: number | null
          utility_recovery_rate: number | null
          valid_from: string
          valid_to: string
          voting_participation_rate: number | null
        }
        ComputedFields: never
        Insert: {
          active_without_contribution?: boolean | null
          adjusted_signal: number
          amount_adherence_rate?: number | null
          app_time_during_contribution_mins?: number | null
          auto_debit_success_rate?: number | null
          change_reason?: string | null
          changed_by_job?: string | null
          churn_risk_score?: number | null
          context_multiplier: number
          contribution_consistency_rate?: number | null
          contribution_rate_at_emergency?: number | null
          contribution_timeliness_days?: number | null
          created_at?: string | null
          cycle_completion_streak?: number | null
          dashboard_view_frequency?: number | null
          debt_interference_detected?: boolean | null
          deviation_from_personal_avg?: number | null
          dispute_involvement_rate?: number | null
          early_withdrawal_attempts?: number | null
          emergency_buffer_usage_rate?: number | null
          emergency_fund_default_rate?: number | null
          emergency_request_frequency?: number | null
          event_id: string
          event_type: Database["public"]["Enums"]["event_type"]
          extra_income_contribution_rate?: number | null
          free_rider_concentration?: number | null
          free_rider_score?: number | null
          group_avg_timeliness_score?: number | null
          group_chat_post_count?: number | null
          group_churn_rate?: number | null
          group_contribution_rate?: number | null
          group_cycle_completion_rate?: number | null
          group_default_rate?: number | null
          group_emergency_fund_usage_rate?: number | null
          group_id?: string | null
          group_leader_effectiveness?: number | null
          group_payout_dispute_rate?: number | null
          group_recovery_rate?: number | null
          group_velocity_trend?: number | null
          helping_behavior_count?: number | null
          history_id?: string
          history_recorded_at?: string
          id: string
          idempotency_key?: string | null
          income_contribution_correlation?: number | null
          intent_class: Database["public"]["Enums"]["signal_intent_class"]
          last_decayed_at?: string | null
          leadership_score?: number | null
          meeting_attendance_rate?: number | null
          new_member_success_rate?: number | null
          notification_response_time_mins?: number | null
          payout_acceptance_speed_hours?: number | null
          payout_goal_adherence?: boolean | null
          peer_influence_score?: number | null
          post_payout_large_outflow?: boolean | null
          pre_contribution_balance_check?: boolean | null
          product_type: Database["public"]["Enums"]["signal_product_type"]
          raw_signal: number
          recovery_speed_after_emergency?: number | null
          referral_count?: number | null
          reinvestment_rate?: number | null
          rule_id: string
          saturation_applied?: boolean | null
          saturation_cap?: number | null
          seasonal_dip_detected?: boolean | null
          signal_core: Database["public"]["Enums"]["signal_core_type"]
          signal_direction: Database["public"]["Enums"]["signal_direction"]
          signal_source: Database["public"]["Enums"]["signal_source"]
          signal_weight?: number | null
          slot_payment_consistency_rate?: number | null
          slot_payment_default_rate?: number | null
          slot_upgrade_behavior?: boolean | null
          top_up_frequency?: number | null
          user_default_count?: number | null
          user_default_rate?: number | null
          user_default_recovery_rate?: number | null
          user_id: string
          utility_attempt_count?: number | null
          utility_failure_count?: number | null
          utility_failure_rate?: number | null
          utility_insufficient_funds_streak?: number | null
          utility_recovery_rate?: number | null
          valid_from: string
          valid_to: string
          voting_participation_rate?: number | null
        }
        Update: {
          active_without_contribution?: boolean | null
          adjusted_signal?: number
          amount_adherence_rate?: number | null
          app_time_during_contribution_mins?: number | null
          auto_debit_success_rate?: number | null
          change_reason?: string | null
          changed_by_job?: string | null
          churn_risk_score?: number | null
          context_multiplier?: number
          contribution_consistency_rate?: number | null
          contribution_rate_at_emergency?: number | null
          contribution_timeliness_days?: number | null
          created_at?: string | null
          cycle_completion_streak?: number | null
          dashboard_view_frequency?: number | null
          debt_interference_detected?: boolean | null
          deviation_from_personal_avg?: number | null
          dispute_involvement_rate?: number | null
          early_withdrawal_attempts?: number | null
          emergency_buffer_usage_rate?: number | null
          emergency_fund_default_rate?: number | null
          emergency_request_frequency?: number | null
          event_id?: string
          event_type?: Database["public"]["Enums"]["event_type"]
          extra_income_contribution_rate?: number | null
          free_rider_concentration?: number | null
          free_rider_score?: number | null
          group_avg_timeliness_score?: number | null
          group_chat_post_count?: number | null
          group_churn_rate?: number | null
          group_contribution_rate?: number | null
          group_cycle_completion_rate?: number | null
          group_default_rate?: number | null
          group_emergency_fund_usage_rate?: number | null
          group_id?: string | null
          group_leader_effectiveness?: number | null
          group_payout_dispute_rate?: number | null
          group_recovery_rate?: number | null
          group_velocity_trend?: number | null
          helping_behavior_count?: number | null
          history_id?: string
          history_recorded_at?: string
          id?: string
          idempotency_key?: string | null
          income_contribution_correlation?: number | null
          intent_class?: Database["public"]["Enums"]["signal_intent_class"]
          last_decayed_at?: string | null
          leadership_score?: number | null
          meeting_attendance_rate?: number | null
          new_member_success_rate?: number | null
          notification_response_time_mins?: number | null
          payout_acceptance_speed_hours?: number | null
          payout_goal_adherence?: boolean | null
          peer_influence_score?: number | null
          post_payout_large_outflow?: boolean | null
          pre_contribution_balance_check?: boolean | null
          product_type?: Database["public"]["Enums"]["signal_product_type"]
          raw_signal?: number
          recovery_speed_after_emergency?: number | null
          referral_count?: number | null
          reinvestment_rate?: number | null
          rule_id?: string
          saturation_applied?: boolean | null
          saturation_cap?: number | null
          seasonal_dip_detected?: boolean | null
          signal_core?: Database["public"]["Enums"]["signal_core_type"]
          signal_direction?: Database["public"]["Enums"]["signal_direction"]
          signal_source?: Database["public"]["Enums"]["signal_source"]
          signal_weight?: number | null
          slot_payment_consistency_rate?: number | null
          slot_payment_default_rate?: number | null
          slot_upgrade_behavior?: boolean | null
          top_up_frequency?: number | null
          user_default_count?: number | null
          user_default_rate?: number | null
          user_default_recovery_rate?: number | null
          user_id?: string
          utility_attempt_count?: number | null
          utility_failure_count?: number | null
          utility_failure_rate?: number | null
          utility_insufficient_funds_streak?: number | null
          utility_recovery_rate?: number | null
          valid_from?: string
          valid_to?: string
          voting_participation_rate?: number | null
        }
        Relationships: []
      }
      bvn_checks: {
        Row: {
          bvn_hash: string | null
          checked_at: string | null
          id: string
          match_score: number | null
          provider: string | null
          status: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          bvn_hash?: string | null
          checked_at?: string | null
          id?: string
          match_score?: number | null
          provider?: string | null
          status?: string | null
          user_id?: string | null
        }
        Update: {
          bvn_hash?: string | null
          checked_at?: string | null
          id?: string
          match_score?: number | null
          provider?: string | null
          status?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "bvn_checks_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      capacity_metrics: {
        Row: {
          average_inflow_size: number | null
          average_outflow_size: number | null
          avg_pre_credit_balance: number | null
          capacity_band:
            | Database["public"]["Enums"]["capacity_band_type"]
            | null
          capacity_confidence: number | null
          capacity_percentile: number | null
          capacity_score: number | null
          capacity_trend:
            | Database["public"]["Enums"]["capacity_trend_type"]
            | null
          cashflow_ratio: number | null
          cashflow_stability_score: number | null
          cold_start_cleared_at: string | null
          created_at: string | null
          financial_load_capacity: number | null
          id: string
          idempotency_key: string | null
          income_rhythm_score: number | null
          inflow_concentration_ratio: number | null
          inflow_frequency: number | null
          inflow_frequency_band:
            | Database["public"]["Enums"]["frequency_band_type"]
            | null
          inflow_growth_trend:
            | Database["public"]["Enums"]["capacity_trend_type"]
            | null
          inflow_variance: number | null
          inputs_snapshot: Json | null
          irregular_inflow_count: number | null
          irregular_outflow_count: number | null
          is_cold_start: boolean | null
          last_transaction_at: string | null
          max_lump_sum_capacity: number | null
          min_balance_maintained: number | null
          minimum_transactions_reached: boolean | null
          net_cashflow: number | null
          outflow_consistency_score: number | null
          outflow_frequency: number | null
          peak_balance_held: number | null
          peak_inflow_amount: number | null
          peak_outflow_amount: number | null
          repayment_pressure_ratio: number | null
          sacrifice_ratio: number | null
          safe_contribution_estimate: number | null
          sensitivity_level: string | null
          sustainable_repayment_size: number | null
          total_inflow: number | null
          total_outflow: number | null
          transactions_processed: number | null
          updated_at: string | null
          user_id: string
          volatility_band:
            | Database["public"]["Enums"]["volatility_band_type"]
            | null
          volatility_index: number | null
          volatility_trend:
            | Database["public"]["Enums"]["volatility_trend_type"]
            | null
          window_end: string
          window_start: string
          window_type: Database["public"]["Enums"]["window_type"]
        }
        ComputedFields: never
        Insert: {
          average_inflow_size?: number | null
          average_outflow_size?: number | null
          avg_pre_credit_balance?: number | null
          capacity_band?:
            | Database["public"]["Enums"]["capacity_band_type"]
            | null
          capacity_confidence?: number | null
          capacity_percentile?: number | null
          capacity_score?: number | null
          capacity_trend?:
            | Database["public"]["Enums"]["capacity_trend_type"]
            | null
          cashflow_ratio?: number | null
          cashflow_stability_score?: number | null
          cold_start_cleared_at?: string | null
          created_at?: string | null
          financial_load_capacity?: number | null
          id?: string
          idempotency_key?: string | null
          income_rhythm_score?: number | null
          inflow_concentration_ratio?: number | null
          inflow_frequency?: number | null
          inflow_frequency_band?:
            | Database["public"]["Enums"]["frequency_band_type"]
            | null
          inflow_growth_trend?:
            | Database["public"]["Enums"]["capacity_trend_type"]
            | null
          inflow_variance?: number | null
          inputs_snapshot?: Json | null
          irregular_inflow_count?: number | null
          irregular_outflow_count?: number | null
          is_cold_start?: boolean | null
          last_transaction_at?: string | null
          max_lump_sum_capacity?: number | null
          min_balance_maintained?: number | null
          minimum_transactions_reached?: boolean | null
          net_cashflow?: number | null
          outflow_consistency_score?: number | null
          outflow_frequency?: number | null
          peak_balance_held?: number | null
          peak_inflow_amount?: number | null
          peak_outflow_amount?: number | null
          repayment_pressure_ratio?: number | null
          sacrifice_ratio?: number | null
          safe_contribution_estimate?: number | null
          sensitivity_level?: string | null
          sustainable_repayment_size?: number | null
          total_inflow?: number | null
          total_outflow?: number | null
          transactions_processed?: number | null
          updated_at?: string | null
          user_id: string
          volatility_band?:
            | Database["public"]["Enums"]["volatility_band_type"]
            | null
          volatility_index?: number | null
          volatility_trend?:
            | Database["public"]["Enums"]["volatility_trend_type"]
            | null
          window_end: string
          window_start: string
          window_type: Database["public"]["Enums"]["window_type"]
        }
        Update: {
          average_inflow_size?: number | null
          average_outflow_size?: number | null
          avg_pre_credit_balance?: number | null
          capacity_band?:
            | Database["public"]["Enums"]["capacity_band_type"]
            | null
          capacity_confidence?: number | null
          capacity_percentile?: number | null
          capacity_score?: number | null
          capacity_trend?:
            | Database["public"]["Enums"]["capacity_trend_type"]
            | null
          cashflow_ratio?: number | null
          cashflow_stability_score?: number | null
          cold_start_cleared_at?: string | null
          created_at?: string | null
          financial_load_capacity?: number | null
          id?: string
          idempotency_key?: string | null
          income_rhythm_score?: number | null
          inflow_concentration_ratio?: number | null
          inflow_frequency?: number | null
          inflow_frequency_band?:
            | Database["public"]["Enums"]["frequency_band_type"]
            | null
          inflow_growth_trend?:
            | Database["public"]["Enums"]["capacity_trend_type"]
            | null
          inflow_variance?: number | null
          inputs_snapshot?: Json | null
          irregular_inflow_count?: number | null
          irregular_outflow_count?: number | null
          is_cold_start?: boolean | null
          last_transaction_at?: string | null
          max_lump_sum_capacity?: number | null
          min_balance_maintained?: number | null
          minimum_transactions_reached?: boolean | null
          net_cashflow?: number | null
          outflow_consistency_score?: number | null
          outflow_frequency?: number | null
          peak_balance_held?: number | null
          peak_inflow_amount?: number | null
          peak_outflow_amount?: number | null
          repayment_pressure_ratio?: number | null
          sacrifice_ratio?: number | null
          safe_contribution_estimate?: number | null
          sensitivity_level?: string | null
          sustainable_repayment_size?: number | null
          total_inflow?: number | null
          total_outflow?: number | null
          transactions_processed?: number | null
          updated_at?: string | null
          user_id?: string
          volatility_band?:
            | Database["public"]["Enums"]["volatility_band_type"]
            | null
          volatility_index?: number | null
          volatility_trend?:
            | Database["public"]["Enums"]["volatility_trend_type"]
            | null
          window_end?: string
          window_start?: string
          window_type?: Database["public"]["Enums"]["window_type"]
        }
        Relationships: []
      }
      capacity_metrics_history: {
        Row: {
          average_inflow_size: number | null
          average_outflow_size: number | null
          avg_pre_credit_balance: number | null
          capacity_band:
            | Database["public"]["Enums"]["capacity_band_type"]
            | null
          capacity_confidence: number | null
          capacity_percentile: number | null
          capacity_score: number | null
          capacity_trend:
            | Database["public"]["Enums"]["capacity_trend_type"]
            | null
          cashflow_ratio: number | null
          cashflow_stability_score: number | null
          change_reason: string | null
          changed_by_job: string | null
          cold_start_cleared_at: string | null
          created_at: string | null
          financial_load_capacity: number | null
          history_id: string
          history_recorded_at: string
          id: string
          idempotency_key: string | null
          income_rhythm_score: number | null
          inflow_concentration_ratio: number | null
          inflow_frequency: number | null
          inflow_frequency_band:
            | Database["public"]["Enums"]["frequency_band_type"]
            | null
          inflow_growth_trend:
            | Database["public"]["Enums"]["capacity_trend_type"]
            | null
          inflow_variance: number | null
          inputs_snapshot: Json | null
          irregular_inflow_count: number | null
          irregular_outflow_count: number | null
          is_cold_start: boolean | null
          last_transaction_at: string | null
          max_lump_sum_capacity: number | null
          min_balance_maintained: number | null
          minimum_transactions_reached: boolean | null
          net_cashflow: number | null
          outflow_consistency_score: number | null
          outflow_frequency: number | null
          peak_balance_held: number | null
          peak_inflow_amount: number | null
          peak_outflow_amount: number | null
          repayment_pressure_ratio: number | null
          sacrifice_ratio: number | null
          safe_contribution_estimate: number | null
          sensitivity_level: string | null
          sustainable_repayment_size: number | null
          total_inflow: number | null
          total_outflow: number | null
          transactions_processed: number | null
          updated_at: string | null
          user_id: string
          valid_from: string
          valid_to: string
          volatility_band:
            | Database["public"]["Enums"]["volatility_band_type"]
            | null
          volatility_index: number | null
          volatility_trend:
            | Database["public"]["Enums"]["volatility_trend_type"]
            | null
          window_end: string
          window_start: string
          window_type: Database["public"]["Enums"]["window_type"]
        }
        ComputedFields: never
        Insert: {
          average_inflow_size?: number | null
          average_outflow_size?: number | null
          avg_pre_credit_balance?: number | null
          capacity_band?:
            | Database["public"]["Enums"]["capacity_band_type"]
            | null
          capacity_confidence?: number | null
          capacity_percentile?: number | null
          capacity_score?: number | null
          capacity_trend?:
            | Database["public"]["Enums"]["capacity_trend_type"]
            | null
          cashflow_ratio?: number | null
          cashflow_stability_score?: number | null
          change_reason?: string | null
          changed_by_job?: string | null
          cold_start_cleared_at?: string | null
          created_at?: string | null
          financial_load_capacity?: number | null
          history_id?: string
          history_recorded_at?: string
          id: string
          idempotency_key?: string | null
          income_rhythm_score?: number | null
          inflow_concentration_ratio?: number | null
          inflow_frequency?: number | null
          inflow_frequency_band?:
            | Database["public"]["Enums"]["frequency_band_type"]
            | null
          inflow_growth_trend?:
            | Database["public"]["Enums"]["capacity_trend_type"]
            | null
          inflow_variance?: number | null
          inputs_snapshot?: Json | null
          irregular_inflow_count?: number | null
          irregular_outflow_count?: number | null
          is_cold_start?: boolean | null
          last_transaction_at?: string | null
          max_lump_sum_capacity?: number | null
          min_balance_maintained?: number | null
          minimum_transactions_reached?: boolean | null
          net_cashflow?: number | null
          outflow_consistency_score?: number | null
          outflow_frequency?: number | null
          peak_balance_held?: number | null
          peak_inflow_amount?: number | null
          peak_outflow_amount?: number | null
          repayment_pressure_ratio?: number | null
          sacrifice_ratio?: number | null
          safe_contribution_estimate?: number | null
          sensitivity_level?: string | null
          sustainable_repayment_size?: number | null
          total_inflow?: number | null
          total_outflow?: number | null
          transactions_processed?: number | null
          updated_at?: string | null
          user_id: string
          valid_from: string
          valid_to: string
          volatility_band?:
            | Database["public"]["Enums"]["volatility_band_type"]
            | null
          volatility_index?: number | null
          volatility_trend?:
            | Database["public"]["Enums"]["volatility_trend_type"]
            | null
          window_end: string
          window_start: string
          window_type: Database["public"]["Enums"]["window_type"]
        }
        Update: {
          average_inflow_size?: number | null
          average_outflow_size?: number | null
          avg_pre_credit_balance?: number | null
          capacity_band?:
            | Database["public"]["Enums"]["capacity_band_type"]
            | null
          capacity_confidence?: number | null
          capacity_percentile?: number | null
          capacity_score?: number | null
          capacity_trend?:
            | Database["public"]["Enums"]["capacity_trend_type"]
            | null
          cashflow_ratio?: number | null
          cashflow_stability_score?: number | null
          change_reason?: string | null
          changed_by_job?: string | null
          cold_start_cleared_at?: string | null
          created_at?: string | null
          financial_load_capacity?: number | null
          history_id?: string
          history_recorded_at?: string
          id?: string
          idempotency_key?: string | null
          income_rhythm_score?: number | null
          inflow_concentration_ratio?: number | null
          inflow_frequency?: number | null
          inflow_frequency_band?:
            | Database["public"]["Enums"]["frequency_band_type"]
            | null
          inflow_growth_trend?:
            | Database["public"]["Enums"]["capacity_trend_type"]
            | null
          inflow_variance?: number | null
          inputs_snapshot?: Json | null
          irregular_inflow_count?: number | null
          irregular_outflow_count?: number | null
          is_cold_start?: boolean | null
          last_transaction_at?: string | null
          max_lump_sum_capacity?: number | null
          min_balance_maintained?: number | null
          minimum_transactions_reached?: boolean | null
          net_cashflow?: number | null
          outflow_consistency_score?: number | null
          outflow_frequency?: number | null
          peak_balance_held?: number | null
          peak_inflow_amount?: number | null
          peak_outflow_amount?: number | null
          repayment_pressure_ratio?: number | null
          sacrifice_ratio?: number | null
          safe_contribution_estimate?: number | null
          sensitivity_level?: string | null
          sustainable_repayment_size?: number | null
          total_inflow?: number | null
          total_outflow?: number | null
          transactions_processed?: number | null
          updated_at?: string | null
          user_id?: string
          valid_from?: string
          valid_to?: string
          volatility_band?:
            | Database["public"]["Enums"]["volatility_band_type"]
            | null
          volatility_index?: number | null
          volatility_trend?:
            | Database["public"]["Enums"]["volatility_trend_type"]
            | null
          window_end?: string
          window_start?: string
          window_type?: Database["public"]["Enums"]["window_type"]
        }
        Relationships: []
      }
      capital_deployments: {
        Row: {
          account_id: string
          amount_allocated: number
          capital_lot_id: string
          created_at: string
          debit_ledger_entry_id: string
          deployed_at: string
          destination_classification: string
          destination_subclass: string | null
          dwell_time_seconds: number
          id: string
          transaction_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          amount_allocated: number
          capital_lot_id: string
          created_at?: string
          debit_ledger_entry_id: string
          deployed_at: string
          destination_classification: string
          destination_subclass?: string | null
          dwell_time_seconds: number
          id?: string
          transaction_id: string
          user_id: string
        }
        Update: {
          account_id?: string
          amount_allocated?: number
          capital_lot_id?: string
          created_at?: string
          debit_ledger_entry_id?: string
          deployed_at?: string
          destination_classification?: string
          destination_subclass?: string | null
          dwell_time_seconds?: number
          id?: string
          transaction_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "capital_deployments_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "capital_deployments_capital_lot_id_fkey"
            columns: ["capital_lot_id"]
            isOneToOne: false
            referencedRelation: "capital_lots"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "capital_deployments_debit_ledger_entry_id_fkey"
            columns: ["debit_ledger_entry_id"]
            isOneToOne: false
            referencedRelation: "ledger_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "capital_deployments_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      capital_intelligence_cursor: {
        Row: {
          account_id: string
          last_processed_entry_created_at: string | null
          last_processed_entry_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          last_processed_entry_created_at?: string | null
          last_processed_entry_id?: string | null
          updated_at?: string
        }
        Update: {
          account_id?: string
          last_processed_entry_created_at?: string | null
          last_processed_entry_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "capital_intelligence_cursor_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "capital_intelligence_cursor_last_processed_entry_id_fkey"
            columns: ["last_processed_entry_id"]
            isOneToOne: false
            referencedRelation: "ledger_entries"
            referencedColumns: ["id"]
          },
        ]
      }
      capital_lots: {
        Row: {
          account_id: string
          created_at: string
          credited_at: string
          currency: string
          id: string
          is_fully_consumed: boolean
          ledger_entry_id: string
          original_amount: number
          remaining_amount: number
          source_classification: string
          transaction_id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          created_at?: string
          credited_at: string
          currency?: string
          id?: string
          is_fully_consumed?: boolean
          ledger_entry_id: string
          original_amount: number
          remaining_amount: number
          source_classification: string
          transaction_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          account_id?: string
          created_at?: string
          credited_at?: string
          currency?: string
          id?: string
          is_fully_consumed?: boolean
          ledger_entry_id?: string
          original_amount?: number
          remaining_amount?: number
          source_classification?: string
          transaction_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "capital_lots_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "capital_lots_ledger_entry_id_fkey"
            columns: ["ledger_entry_id"]
            isOneToOne: true
            referencedRelation: "ledger_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "capital_lots_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      capital_retention_metrics: {
        Row: {
          avg_dwell_time_seconds: number | null
          computed_at: string
          created_at: string
          deployment_fragmentation_index: number | null
          deployment_velocity: number | null
          id: string
          idempotency_key: string | null
          median_dwell_time_seconds: number | null
          p90_dwell_time_seconds: number | null
          pct_retained_30d: number | null
          pct_retained_7d: number | null
          reversed_deployment_amount: number
          reversed_deployment_count: number
          total_capital_deployed: number
          total_capital_in: number
          total_capital_retained: number
          updated_at: string
          user_id: string
          window_type: Database["public"]["Enums"]["window_type"]
        }
        ComputedFields: never
        Insert: {
          avg_dwell_time_seconds?: number | null
          computed_at?: string
          created_at?: string
          deployment_fragmentation_index?: number | null
          deployment_velocity?: number | null
          id?: string
          idempotency_key?: string | null
          median_dwell_time_seconds?: number | null
          p90_dwell_time_seconds?: number | null
          pct_retained_30d?: number | null
          pct_retained_7d?: number | null
          reversed_deployment_amount?: number
          reversed_deployment_count?: number
          total_capital_deployed?: number
          total_capital_in?: number
          total_capital_retained?: number
          updated_at?: string
          user_id: string
          window_type: Database["public"]["Enums"]["window_type"]
        }
        Update: {
          avg_dwell_time_seconds?: number | null
          computed_at?: string
          created_at?: string
          deployment_fragmentation_index?: number | null
          deployment_velocity?: number | null
          id?: string
          idempotency_key?: string | null
          median_dwell_time_seconds?: number | null
          p90_dwell_time_seconds?: number | null
          pct_retained_30d?: number | null
          pct_retained_7d?: number | null
          reversed_deployment_amount?: number
          reversed_deployment_count?: number
          total_capital_deployed?: number
          total_capital_in?: number
          total_capital_retained?: number
          updated_at?: string
          user_id?: string
          window_type?: Database["public"]["Enums"]["window_type"]
        }
        Relationships: []
      }
      chargeback_cases: {
        Row: {
          amount: number | null
          created_at: string | null
          id: string
          org_id: string
          resolution_notes: string | null
          resolved_at: string | null
          resolved_by: string | null
          status: string | null
          ticket_id: string | null
          transaction_id: string
        }
        ComputedFields: never
        Insert: {
          amount?: number | null
          created_at?: string | null
          id?: string
          org_id: string
          resolution_notes?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string | null
          ticket_id?: string | null
          transaction_id: string
        }
        Update: {
          amount?: number | null
          created_at?: string | null
          id?: string
          org_id?: string
          resolution_notes?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string | null
          ticket_id?: string | null
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "chargeback_cases_ticket_id_fkey"
            columns: ["ticket_id"]
            isOneToOne: false
            referencedRelation: "support_tickets"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chargeback_cases_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      community_intelligence: {
        Row: {
          confidence_score: number | null
          created_at: string | null
          id: string
          insight: string | null
          insight_type: string | null
          org_id: string
        }
        ComputedFields: never
        Insert: {
          confidence_score?: number | null
          created_at?: string | null
          id?: string
          insight?: string | null
          insight_type?: string | null
          org_id: string
        }
        Update: {
          confidence_score?: number | null
          created_at?: string | null
          id?: string
          insight?: string | null
          insight_type?: string | null
          org_id?: string
        }
        Relationships: []
      }
      community_metrics: {
        Row: {
          active_groups: number | null
          completed_groups: number | null
          contribution_consistency: number | null
          created_at: string | null
          cycle_completion_rate: number | null
          date_bucket: string
          default_rate: number | null
          failed_groups: number | null
          group_id: string
          id: string
          org_id: string
          region: string | null
        }
        ComputedFields: never
        Insert: {
          active_groups?: number | null
          completed_groups?: number | null
          contribution_consistency?: number | null
          created_at?: string | null
          cycle_completion_rate?: number | null
          date_bucket: string
          default_rate?: number | null
          failed_groups?: number | null
          group_id: string
          id?: string
          org_id: string
          region?: string | null
        }
        Update: {
          active_groups?: number | null
          completed_groups?: number | null
          contribution_consistency?: number | null
          created_at?: string | null
          cycle_completion_rate?: number | null
          date_bucket?: string
          default_rate?: number | null
          failed_groups?: number | null
          group_id?: string
          id?: string
          org_id?: string
          region?: string | null
        }
        Relationships: []
      }
      company_financials: {
        Row: {
          cash_balance: number | null
          created_at: string
          entered_by: string | null
          forecast_expenses: number | null
          forecast_revenue: number | null
          id: string
          month: string
          notes: string | null
          operating_expenses: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          cash_balance?: number | null
          created_at?: string
          entered_by?: string | null
          forecast_expenses?: number | null
          forecast_revenue?: number | null
          id?: string
          month: string
          notes?: string | null
          operating_expenses?: number | null
          updated_at?: string
        }
        Update: {
          cash_balance?: number | null
          created_at?: string
          entered_by?: string | null
          forecast_expenses?: number | null
          forecast_revenue?: number | null
          id?: string
          month?: string
          notes?: string | null
          operating_expenses?: number | null
          updated_at?: string
        }
        Relationships: []
      }
      compliance_tracking: {
        Row: {
          id: string
          notes: string | null
          regulation_type: string | null
          status: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          notes?: string | null
          regulation_type?: string | null
          status?: string | null
          updated_at?: string
        }
        Update: {
          id?: string
          notes?: string | null
          regulation_type?: string | null
          status?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      consent_records: {
        Row: {
          accepted: boolean
          accepted_at: string | null
          consent_type: string
          created_at: string
          device_id: string | null
          id: string
          ip_address: string | null
          policy_version: string | null
          source: string | null
          updated_at: string | null
          user_id: string
          withdrawn_at: string | null
        }
        ComputedFields: never
        Insert: {
          accepted?: boolean
          accepted_at?: string | null
          consent_type: string
          created_at?: string
          device_id?: string | null
          id?: string
          ip_address?: string | null
          policy_version?: string | null
          source?: string | null
          updated_at?: string | null
          user_id: string
          withdrawn_at?: string | null
        }
        Update: {
          accepted?: boolean
          accepted_at?: string | null
          consent_type?: string
          created_at?: string
          device_id?: string | null
          id?: string
          ip_address?: string | null
          policy_version?: string | null
          source?: string | null
          updated_at?: string | null
          user_id?: string
          withdrawn_at?: string | null
        }
        Relationships: []
      }
      context_bands: {
        Row: {
          avg_contribution: number | null
          band: Database["public"]["Enums"]["context_band_type"]
          calculated_at: string | null
          created_at: string | null
          expires_at: string | null
          id: string
          is_current: boolean | null
          negative_multiplier: number | null
          percentile: number | null
          positive_multiplier: number | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          avg_contribution?: number | null
          band: Database["public"]["Enums"]["context_band_type"]
          calculated_at?: string | null
          created_at?: string | null
          expires_at?: string | null
          id?: string
          is_current?: boolean | null
          negative_multiplier?: number | null
          percentile?: number | null
          positive_multiplier?: number | null
          user_id: string
        }
        Update: {
          avg_contribution?: number | null
          band?: Database["public"]["Enums"]["context_band_type"]
          calculated_at?: string | null
          created_at?: string | null
          expires_at?: string | null
          id?: string
          is_current?: boolean | null
          negative_multiplier?: number | null
          percentile?: number | null
          positive_multiplier?: number | null
          user_id?: string
        }
        Relationships: []
      }
      cross_account_signals: {
        Row: {
          confidence: number
          created_at: string
          detected_at: string
          evidence: NonNullable<Json>
          id: string
          idempotency_key: string | null
          primary_user_id: string
          related_user_ids: string[]
          signal_type: string
          window_end: string | null
          window_start: string | null
        }
        ComputedFields: never
        Insert: {
          confidence: number
          created_at?: string
          detected_at?: string
          evidence?: NonNullable<Json>
          id?: string
          idempotency_key?: string | null
          primary_user_id: string
          related_user_ids?: string[]
          signal_type: string
          window_end?: string | null
          window_start?: string | null
        }
        Update: {
          confidence?: number
          created_at?: string
          detected_at?: string
          evidence?: NonNullable<Json>
          id?: string
          idempotency_key?: string | null
          primary_user_id?: string
          related_user_ids?: string[]
          signal_type?: string
          window_end?: string | null
          window_start?: string | null
        }
        Relationships: []
      }
      data_retention_policies: {
        Row: {
          action_on_expiry: string | null
          created_at: string
          data_class: string | null
          data_type: string | null
          id: string
          legal_review_status: string
          minimum_retention_days: number | null
          notes: string | null
          personal_data: boolean
          provisional: boolean
          retention_period_days: number | null
          updated_at: string | null
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          action_on_expiry?: string | null
          created_at?: string
          data_class?: string | null
          data_type?: string | null
          id?: string
          legal_review_status?: string
          minimum_retention_days?: number | null
          notes?: string | null
          personal_data?: boolean
          provisional?: boolean
          retention_period_days?: number | null
          updated_at?: string | null
          updated_by?: string | null
        }
        Update: {
          action_on_expiry?: string | null
          created_at?: string
          data_class?: string | null
          data_type?: string | null
          id?: string
          legal_review_status?: string
          minimum_retention_days?: number | null
          notes?: string | null
          personal_data?: boolean
          provisional?: boolean
          retention_period_days?: number | null
          updated_at?: string | null
          updated_by?: string | null
        }
        Relationships: []
      }
      decision_snapshot_candidates: {
        Row: {
          criteria: NonNullable<Json>
          draw_key: Json | null
          eligible: boolean
          exclusion_reasons: NonNullable<Json>
          id: number
          inputs: NonNullable<Json>
          member_id: string | null
          rank: number | null
          snapshot_id: string
          subject_user_id: string
        }
        ComputedFields: never
        Insert: {
          criteria?: NonNullable<Json>
          draw_key?: Json | null
          eligible: boolean
          exclusion_reasons?: NonNullable<Json>
          id?: never
          inputs: NonNullable<Json>
          member_id?: string | null
          rank?: number | null
          snapshot_id: string
          subject_user_id: string
        }
        Update: {
          criteria?: NonNullable<Json>
          draw_key?: Json | null
          eligible?: boolean
          exclusion_reasons?: NonNullable<Json>
          id?: never
          inputs?: NonNullable<Json>
          member_id?: string | null
          rank?: number | null
          snapshot_id?: string
          subject_user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "decision_snapshot_candidates_snapshot_id_fkey"
            columns: ["snapshot_id"]
            isOneToOne: false
            referencedRelation: "decision_snapshots"
            referencedColumns: ["id"]
          },
        ]
      }
      decision_snapshot_failures: {
        Row: {
          created_at: string
          decision_key: string | null
          decision_type: string | null
          error_message: string | null
          id: number
          source_table: string | null
          sqlstate: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          decision_key?: string | null
          decision_type?: string | null
          error_message?: string | null
          id?: never
          source_table?: string | null
          sqlstate?: string | null
        }
        Update: {
          created_at?: string
          decision_key?: string | null
          decision_type?: string | null
          error_message?: string | null
          id?: never
          source_table?: string | null
          sqlstate?: string | null
        }
        Relationships: []
      }
      decision_snapshot_links: {
        Row: {
          actor_id: string | null
          created_at: string
          from_snapshot_id: string
          id: number
          link_type: string
          note: string | null
          to_snapshot_id: string | null
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          created_at?: string
          from_snapshot_id: string
          id?: never
          link_type: string
          note?: string | null
          to_snapshot_id?: string | null
        }
        Update: {
          actor_id?: string | null
          created_at?: string
          from_snapshot_id?: string
          id?: never
          link_type?: string
          note?: string | null
          to_snapshot_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "decision_snapshot_links_from_snapshot_id_fkey"
            columns: ["from_snapshot_id"]
            isOneToOne: false
            referencedRelation: "decision_snapshots"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "decision_snapshot_links_to_snapshot_id_fkey"
            columns: ["to_snapshot_id"]
            isOneToOne: false
            referencedRelation: "decision_snapshots"
            referencedColumns: ["id"]
          },
        ]
      }
      decision_snapshots: {
        Row: {
          category: string
          cycle_number: number | null
          db_txid: number
          decided_at: string
          decision_key: string
          decision_type: string
          engine_version: string
          evidence_refs: NonNullable<Json>
          explanation: string
          group_id: string | null
          id: string
          inputs: NonNullable<Json>
          inputs_hash: string
          missing_evidence: NonNullable<Json>
          outcome: string
          outcome_detail: NonNullable<Json>
          policy_versions: NonNullable<Json>
          reason_codes: string[]
          recorded_at: string
          responsible_process: string
          rotation_number: number | null
          source_timestamps: NonNullable<Json>
          subject_user_id: string | null
          thresholds: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          category: string
          cycle_number?: number | null
          db_txid?: number
          decided_at: string
          decision_key: string
          decision_type: string
          engine_version: string
          evidence_refs?: NonNullable<Json>
          explanation: string
          group_id?: string | null
          id?: string
          inputs: NonNullable<Json>
          inputs_hash: string
          missing_evidence?: NonNullable<Json>
          outcome: string
          outcome_detail: NonNullable<Json>
          policy_versions?: NonNullable<Json>
          reason_codes: string[]
          recorded_at?: string
          responsible_process: string
          rotation_number?: number | null
          source_timestamps?: NonNullable<Json>
          subject_user_id?: string | null
          thresholds?: NonNullable<Json>
        }
        Update: {
          category?: string
          cycle_number?: number | null
          db_txid?: number
          decided_at?: string
          decision_key?: string
          decision_type?: string
          engine_version?: string
          evidence_refs?: NonNullable<Json>
          explanation?: string
          group_id?: string | null
          id?: string
          inputs?: NonNullable<Json>
          inputs_hash?: string
          missing_evidence?: NonNullable<Json>
          outcome?: string
          outcome_detail?: NonNullable<Json>
          policy_versions?: NonNullable<Json>
          reason_codes?: string[]
          recorded_at?: string
          responsible_process?: string
          rotation_number?: number | null
          source_timestamps?: NonNullable<Json>
          subject_user_id?: string | null
          thresholds?: NonNullable<Json>
        }
        Relationships: []
      }
      declared_intents: {
        Row: {
          created_at: string
          declared_amount: number | null
          declared_purpose: string
          id: string
          source: string
          status: string
          target_date: string | null
          transaction_id: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          declared_amount?: number | null
          declared_purpose: string
          id?: string
          source?: string
          status?: string
          target_date?: string | null
          transaction_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          declared_amount?: number | null
          declared_purpose?: string
          id?: string
          source?: string
          status?: string
          target_date?: string | null
          transaction_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "declared_intents_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      device_request_nonces: {
        Row: {
          created_at: string
          expires_at: string
          nonce: string
          purpose: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expires_at: string
          nonce: string
          purpose: string
          user_id?: string | null
        }
        Update: {
          created_at?: string
          expires_at?: string
          nonce?: string
          purpose?: string
          user_id?: string | null
        }
        Relationships: []
      }
      device_tokens: {
        Row: {
          active: boolean
          created_at: string
          id: string
          last_seen_at: string
          platform: string
          release_secret_hash: string | null
          token: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          id?: string
          last_seen_at?: string
          platform: string
          release_secret_hash?: string | null
          token: string
          user_id: string
        }
        Update: {
          active?: boolean
          created_at?: string
          id?: string
          last_seen_at?: string
          platform?: string
          release_secret_hash?: string | null
          token?: string
          user_id?: string
        }
        Relationships: []
      }
      devices: {
        Row: {
          activated_at: string | null
          activation_kind: string | null
          created_at: string | null
          device_fingerprint: string
          device_id: string
          device_type: string | null
          is_bound: boolean
          last_seen: string | null
          os_version: string | null
          public_key: string | null
          trusted: boolean | null
          unbound_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          activated_at?: string | null
          activation_kind?: string | null
          created_at?: string | null
          device_fingerprint: string
          device_id?: string
          device_type?: string | null
          is_bound?: boolean
          last_seen?: string | null
          os_version?: string | null
          public_key?: string | null
          trusted?: boolean | null
          unbound_at?: string | null
          user_id: string
        }
        Update: {
          activated_at?: string | null
          activation_kind?: string | null
          created_at?: string | null
          device_fingerprint?: string
          device_id?: string
          device_type?: string | null
          is_bound?: boolean
          last_seen?: string | null
          os_version?: string | null
          public_key?: string | null
          trusted?: boolean | null
          unbound_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "devices_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      dispute_actions: {
        Row: {
          action_type: string
          actor_id: string | null
          created_at: string | null
          dispute_id: string
          id: string
          notes: string | null
          org_id: string
        }
        ComputedFields: never
        Insert: {
          action_type: string
          actor_id?: string | null
          created_at?: string | null
          dispute_id: string
          id?: string
          notes?: string | null
          org_id: string
        }
        Update: {
          action_type?: string
          actor_id?: string | null
          created_at?: string | null
          dispute_id?: string
          id?: string
          notes?: string | null
          org_id?: string
        }
        Relationships: []
      }
      disputes: {
        Row: {
          assigned_to: string | null
          created_at: string | null
          description: string | null
          group_id: string | null
          id: string
          org_id: string
          priority: string | null
          resolution: string | null
          status: string
          transaction_id: string | null
          updated_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string | null
          created_at?: string | null
          description?: string | null
          group_id?: string | null
          id?: string
          org_id: string
          priority?: string | null
          resolution?: string | null
          status?: string
          transaction_id?: string | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          assigned_to?: string | null
          created_at?: string | null
          description?: string | null
          group_id?: string | null
          id?: string
          org_id?: string
          priority?: string | null
          resolution?: string | null
          status?: string
          transaction_id?: string | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      erasure_operations: {
        Row: {
          approved_by: string | null
          blocked_reasons: string[] | null
          completed_at: string | null
          created_at: string
          id: string
          plan: Json | null
          reason: string
          requested_by: string
          result: Json | null
          status: string
          subject_user_id: string
        }
        ComputedFields: never
        Insert: {
          approved_by?: string | null
          blocked_reasons?: string[] | null
          completed_at?: string | null
          created_at?: string
          id?: string
          plan?: Json | null
          reason: string
          requested_by: string
          result?: Json | null
          status: string
          subject_user_id: string
        }
        Update: {
          approved_by?: string | null
          blocked_reasons?: string[] | null
          completed_at?: string | null
          created_at?: string
          id?: string
          plan?: Json | null
          reason?: string
          requested_by?: string
          result?: Json | null
          status?: string
          subject_user_id?: string
        }
        Relationships: []
      }
      event_metric_lineage: {
        Row: {
          created_at: string | null
          event_id: string
          id: string
          metric_id: string | null
          metric_table: string
          transformation_type: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          event_id: string
          id?: string
          metric_id?: string | null
          metric_table: string
          transformation_type?: string | null
        }
        Update: {
          created_at?: string | null
          event_id?: string
          id?: string
          metric_id?: string | null
          metric_table?: string
          transformation_type?: string | null
        }
        Relationships: []
      }
      events: {
        Row: {
          aggregate_id: string
          aggregate_type: Database["public"]["Enums"]["aggregate_type"]
          amount: number | null
          correlation_id: string | null
          created_at: string | null
          currency: string | null
          destination_id: string | null
          event_type: Database["public"]["Enums"]["event_type"]
          event_version: number | null
          hash: string
          id: string
          initiated_by: string | null
          payload: NonNullable<Json>
          previous_hash: string
          processed_at: string | null
          source: string | null
          status: string | null
          transaction_id: string | null
        }
        ComputedFields: never
        Insert: {
          aggregate_id: string
          aggregate_type: Database["public"]["Enums"]["aggregate_type"]
          amount?: number | null
          correlation_id?: string | null
          created_at?: string | null
          currency?: string | null
          destination_id?: string | null
          event_type: Database["public"]["Enums"]["event_type"]
          event_version?: number | null
          hash: string
          id?: string
          initiated_by?: string | null
          payload: NonNullable<Json>
          previous_hash: string
          processed_at?: string | null
          source?: string | null
          status?: string | null
          transaction_id?: string | null
        }
        Update: {
          aggregate_id?: string
          aggregate_type?: Database["public"]["Enums"]["aggregate_type"]
          amount?: number | null
          correlation_id?: string | null
          created_at?: string | null
          currency?: string | null
          destination_id?: string | null
          event_type?: Database["public"]["Enums"]["event_type"]
          event_version?: number | null
          hash?: string
          id?: string
          initiated_by?: string | null
          payload?: NonNullable<Json>
          previous_hash?: string
          processed_at?: string | null
          source?: string | null
          status?: string | null
          transaction_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "events_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      evidence_capture_failures: {
        Row: {
          attempted_event: Json | null
          db_txid: number | null
          error_message: string | null
          failed_at: string
          id: number
          operation: string
          source_pk: string
          source_table: string
          sqlstate: string | null
          statement_at: string | null
        }
        ComputedFields: never
        Insert: {
          attempted_event?: Json | null
          db_txid?: number | null
          error_message?: string | null
          failed_at?: string
          id?: never
          operation: string
          source_pk: string
          source_table: string
          sqlstate?: string | null
          statement_at?: string | null
        }
        Update: {
          attempted_event?: Json | null
          db_txid?: number | null
          error_message?: string | null
          failed_at?: string
          id?: never
          operation?: string
          source_pk?: string
          source_table?: string
          sqlstate?: string | null
          statement_at?: string | null
        }
        Relationships: []
      }
      evidence_divergence_findings: {
        Row: {
          expected: Json | null
          failure_id: number | null
          found_at: string
          id: number
          kind: string
          last_event_seq: number | null
          observed: Json | null
          run_id: string
          source_pk: string
          source_table: string
        }
        ComputedFields: never
        Insert: {
          expected?: Json | null
          failure_id?: number | null
          found_at?: string
          id?: never
          kind: string
          last_event_seq?: number | null
          observed?: Json | null
          run_id: string
          source_pk: string
          source_table: string
        }
        Update: {
          expected?: Json | null
          failure_id?: number | null
          found_at?: string
          id?: never
          kind?: string
          last_event_seq?: number | null
          observed?: Json | null
          run_id?: string
          source_pk?: string
          source_table?: string
        }
        Relationships: []
      }
      experiment_assignments: {
        Row: {
          assigned_at: string | null
          experiment_id: string
          id: string
          user_id: string
          variant_key: string
        }
        ComputedFields: never
        Insert: {
          assigned_at?: string | null
          experiment_id: string
          id?: string
          user_id: string
          variant_key: string
        }
        Update: {
          assigned_at?: string | null
          experiment_id?: string
          id?: string
          user_id?: string
          variant_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "experiment_assignments_experiment_id_fkey"
            columns: ["experiment_id"]
            isOneToOne: false
            referencedRelation: "experiments"
            referencedColumns: ["id"]
          },
        ]
      }
      experiment_results: {
        Row: {
          conversion_rate: number | null
          conversions: number | null
          created_at: string | null
          date_bucket: string
          experiment_id: string
          id: string
          org_id: string
          participants: number | null
          variant_key: string
        }
        ComputedFields: never
        Insert: {
          conversion_rate?: number | null
          conversions?: number | null
          created_at?: string | null
          date_bucket: string
          experiment_id: string
          id?: string
          org_id: string
          participants?: number | null
          variant_key: string
        }
        Update: {
          conversion_rate?: number | null
          conversions?: number | null
          created_at?: string | null
          date_bucket?: string
          experiment_id?: string
          id?: string
          org_id?: string
          participants?: number | null
          variant_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "experiment_results_experiment_id_fkey"
            columns: ["experiment_id"]
            isOneToOne: false
            referencedRelation: "experiments"
            referencedColumns: ["id"]
          },
        ]
      }
      experiments: {
        Row: {
          conversion_event_type: string | null
          created_at: string | null
          description: string | null
          ended_at: string | null
          id: string
          name: string
          started_at: string | null
          status: string
          variants: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          conversion_event_type?: string | null
          created_at?: string | null
          description?: string | null
          ended_at?: string | null
          id?: string
          name: string
          started_at?: string | null
          status?: string
          variants: NonNullable<Json>
        }
        Update: {
          conversion_event_type?: string | null
          created_at?: string | null
          description?: string | null
          ended_at?: string | null
          id?: string
          name?: string
          started_at?: string | null
          status?: string
          variants?: NonNullable<Json>
        }
        Relationships: []
      }
      external_statements: {
        Row: {
          amount: number
          created_at: string | null
          currency: string | null
          external_reference: string
          id: string
          raw_payload: Json | null
          source: string
          status: string | null
          transaction_date: string | null
          transaction_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string | null
          currency?: string | null
          external_reference: string
          id?: string
          raw_payload?: Json | null
          source: string
          status?: string | null
          transaction_date?: string | null
          transaction_id?: string | null
        }
        Update: {
          amount?: number
          created_at?: string | null
          currency?: string | null
          external_reference?: string
          id?: string
          raw_payload?: Json | null
          source?: string
          status?: string | null
          transaction_date?: string | null
          transaction_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "external_statements_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      failure_attribution_corrections: {
        Row: {
          attribution_id: number
          evidence: NonNullable<Json>
          id: number
          idempotency_key: string
          kind: string
          new_cause: string | null
          reason: string
          recorded_at: string
          recorded_by: string
          signal_ref: string | null
          supersedes_id: number | null
        }
        ComputedFields: never
        Insert: {
          attribution_id: number
          evidence?: NonNullable<Json>
          id?: never
          idempotency_key: string
          kind: string
          new_cause?: string | null
          reason: string
          recorded_at?: string
          recorded_by: string
          signal_ref?: string | null
          supersedes_id?: number | null
        }
        Update: {
          attribution_id?: number
          evidence?: NonNullable<Json>
          id?: never
          idempotency_key?: string
          kind?: string
          new_cause?: string | null
          reason?: string
          recorded_at?: string
          recorded_by?: string
          signal_ref?: string | null
          supersedes_id?: number | null
        }
        Relationships: []
      }
      failure_attributions: {
        Row: {
          action: string
          basis: string
          cause: string
          confirms_id: number | null
          conflict_basis_id: number | null
          evidence: NonNullable<Json>
          id: number
          idempotency_key: string
          reason: string | null
          recorded_at: string
          recorded_by: string | null
          subject_type: string
          supersedes_id: number | null
          transaction_id: string
        }
        ComputedFields: never
        Insert: {
          action?: string
          basis: string
          cause: string
          confirms_id?: number | null
          conflict_basis_id?: number | null
          evidence?: NonNullable<Json>
          id?: never
          idempotency_key: string
          reason?: string | null
          recorded_at?: string
          recorded_by?: string | null
          subject_type?: string
          supersedes_id?: number | null
          transaction_id: string
        }
        Update: {
          action?: string
          basis?: string
          cause?: string
          confirms_id?: number | null
          conflict_basis_id?: number | null
          evidence?: NonNullable<Json>
          id?: never
          idempotency_key?: string
          reason?: string | null
          recorded_at?: string
          recorded_by?: string | null
          subject_type?: string
          supersedes_id?: number | null
          transaction_id?: string
        }
        Relationships: []
      }
      fee_rules: {
        Row: {
          applies_to: string
          config: NonNullable<Json>
          created_at: string
          created_by: string | null
          fee_type: string
          id: string
          is_active: boolean
          name: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          applies_to: string
          config?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          fee_type: string
          id?: string
          is_active?: boolean
          name: string
          updated_at?: string
        }
        Update: {
          applies_to?: string
          config?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          fee_type?: string
          id?: string
          is_active?: boolean
          name?: string
          updated_at?: string
        }
        Relationships: []
      }
      financial_identities: {
        Row: {
          active_group_count: number | null
          anomaly_flag: boolean | null
          confidence_level: Database["public"]["Enums"]["confidence_level_type"]
          created_at: string | null
          first_established_at: string | null
          fraud_risk_score: number | null
          gaming_detected: boolean | null
          id: string
          identity_age_days: number | null
          identity_class: Database["public"]["Enums"]["identity_class_type"]
          identity_version: number | null
          last_recomputed_at: string | null
          prediction_accuracy_score: number | null
          recomputation_trigger: string | null
          reputation_strength: number | null
          total_circles_completed: number | null
          total_groups_joined: number | null
          trajectory: Database["public"]["Enums"]["trajectory_type"]
          trust_band_at_computation: string | null
          trust_score_at_computation: number | null
          updated_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          active_group_count?: number | null
          anomaly_flag?: boolean | null
          confidence_level: Database["public"]["Enums"]["confidence_level_type"]
          created_at?: string | null
          first_established_at?: string | null
          fraud_risk_score?: number | null
          gaming_detected?: boolean | null
          id?: string
          identity_age_days?: number | null
          identity_class: Database["public"]["Enums"]["identity_class_type"]
          identity_version?: number | null
          last_recomputed_at?: string | null
          prediction_accuracy_score?: number | null
          recomputation_trigger?: string | null
          reputation_strength?: number | null
          total_circles_completed?: number | null
          total_groups_joined?: number | null
          trajectory: Database["public"]["Enums"]["trajectory_type"]
          trust_band_at_computation?: string | null
          trust_score_at_computation?: number | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          active_group_count?: number | null
          anomaly_flag?: boolean | null
          confidence_level?: Database["public"]["Enums"]["confidence_level_type"]
          created_at?: string | null
          first_established_at?: string | null
          fraud_risk_score?: number | null
          gaming_detected?: boolean | null
          id?: string
          identity_age_days?: number | null
          identity_class?: Database["public"]["Enums"]["identity_class_type"]
          identity_version?: number | null
          last_recomputed_at?: string | null
          prediction_accuracy_score?: number | null
          recomputation_trigger?: string | null
          reputation_strength?: number | null
          total_circles_completed?: number | null
          total_groups_joined?: number | null
          trajectory?: Database["public"]["Enums"]["trajectory_type"]
          trust_band_at_computation?: string | null
          trust_score_at_computation?: number | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      financial_identity_evidence: {
        Row: {
          evidence_reference: string | null
          evidence_score: number | null
          evidence_type: Database["public"]["Enums"]["evidence_type"]
          financial_identity_id: string
          id: string
          recorded_at: string | null
          source_layer: Database["public"]["Enums"]["source_layer_type"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          evidence_reference?: string | null
          evidence_score?: number | null
          evidence_type: Database["public"]["Enums"]["evidence_type"]
          financial_identity_id: string
          id?: string
          recorded_at?: string | null
          source_layer: Database["public"]["Enums"]["source_layer_type"]
          user_id: string
        }
        Update: {
          evidence_reference?: string | null
          evidence_score?: number | null
          evidence_type?: Database["public"]["Enums"]["evidence_type"]
          financial_identity_id?: string
          id?: string
          recorded_at?: string | null
          source_layer?: Database["public"]["Enums"]["source_layer_type"]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "financial_identity_evidence_financial_identity_id_fkey"
            columns: ["financial_identity_id"]
            isOneToOne: false
            referencedRelation: "financial_identities"
            referencedColumns: ["id"]
          },
        ]
      }
      financial_identity_history: {
        Row: {
          change_reason: string | null
          effective_at: string | null
          id: string
          new_identity_class: Database["public"]["Enums"]["identity_class_type"]
          new_trajectory: Database["public"]["Enums"]["trajectory_type"] | null
          new_trust_score: number | null
          previous_identity_class:
            | Database["public"]["Enums"]["identity_class_type"]
            | null
          previous_trajectory:
            | Database["public"]["Enums"]["trajectory_type"]
            | null
          previous_trust_score: number | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          change_reason?: string | null
          effective_at?: string | null
          id?: string
          new_identity_class: Database["public"]["Enums"]["identity_class_type"]
          new_trajectory?: Database["public"]["Enums"]["trajectory_type"] | null
          new_trust_score?: number | null
          previous_identity_class?:
            | Database["public"]["Enums"]["identity_class_type"]
            | null
          previous_trajectory?:
            | Database["public"]["Enums"]["trajectory_type"]
            | null
          previous_trust_score?: number | null
          user_id: string
        }
        Update: {
          change_reason?: string | null
          effective_at?: string | null
          id?: string
          new_identity_class?: Database["public"]["Enums"]["identity_class_type"]
          new_trajectory?: Database["public"]["Enums"]["trajectory_type"] | null
          new_trust_score?: number | null
          previous_identity_class?:
            | Database["public"]["Enums"]["identity_class_type"]
            | null
          previous_trajectory?:
            | Database["public"]["Enums"]["trajectory_type"]
            | null
          previous_trust_score?: number | null
          user_id?: string
        }
        Relationships: []
      }
      financial_identity_snapshots: {
        Row: {
          circles_completed: number | null
          confidence_level:
            | Database["public"]["Enums"]["confidence_level_type"]
            | null
          created_at: string | null
          id: string
          idempotency_key: string | null
          identity_class:
            | Database["public"]["Enums"]["identity_class_type"]
            | null
          reputation_strength: number | null
          snapshot_date: string
          trajectory: Database["public"]["Enums"]["trajectory_type"] | null
          trust_score: number | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          circles_completed?: number | null
          confidence_level?:
            | Database["public"]["Enums"]["confidence_level_type"]
            | null
          created_at?: string | null
          id?: string
          idempotency_key?: string | null
          identity_class?:
            | Database["public"]["Enums"]["identity_class_type"]
            | null
          reputation_strength?: number | null
          snapshot_date: string
          trajectory?: Database["public"]["Enums"]["trajectory_type"] | null
          trust_score?: number | null
          user_id: string
        }
        Update: {
          circles_completed?: number | null
          confidence_level?:
            | Database["public"]["Enums"]["confidence_level_type"]
            | null
          created_at?: string | null
          id?: string
          idempotency_key?: string | null
          identity_class?:
            | Database["public"]["Enums"]["identity_class_type"]
            | null
          reputation_strength?: number | null
          snapshot_date?: string
          trajectory?: Database["public"]["Enums"]["trajectory_type"] | null
          trust_score?: number | null
          user_id?: string
        }
        Relationships: []
      }
      financial_identity_traits: {
        Row: {
          calculated_at: string | null
          confidence: number | null
          financial_identity_id: string
          id: string
          trait_name: string
          trait_value: number | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          calculated_at?: string | null
          confidence?: number | null
          financial_identity_id: string
          id?: string
          trait_name: string
          trait_value?: number | null
          user_id: string
        }
        Update: {
          calculated_at?: string | null
          confidence?: number | null
          financial_identity_id?: string
          id?: string
          trait_name?: string
          trait_value?: number | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "financial_identity_traits_financial_identity_id_fkey"
            columns: ["financial_identity_id"]
            isOneToOne: false
            referencedRelation: "financial_identities"
            referencedColumns: ["id"]
          },
        ]
      }
      financial_intelligence: {
        Row: {
          confidence_score: number | null
          created_at: string | null
          driver_type: string | null
          id: string
          insight: string | null
          org_id: string
        }
        ComputedFields: never
        Insert: {
          confidence_score?: number | null
          created_at?: string | null
          driver_type?: string | null
          id?: string
          insight?: string | null
          org_id: string
        }
        Update: {
          confidence_score?: number | null
          created_at?: string | null
          driver_type?: string | null
          id?: string
          insight?: string | null
          org_id?: string
        }
        Relationships: []
      }
      financial_metrics: {
        Row: {
          created_at: string | null
          date_bucket: string
          deposits: number | null
          failed_count: number | null
          id: string
          org_id: string
          product_type: string | null
          revenue: number | null
          reversed_count: number | null
          rosca_contributions: number | null
          savings_contributions: number | null
          success_rate: number | null
          transaction_count: number | null
          transaction_volume: number | null
          transfer_volume: number | null
          utility_volume: number | null
          withdrawals: number | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          date_bucket: string
          deposits?: number | null
          failed_count?: number | null
          id?: string
          org_id: string
          product_type?: string | null
          revenue?: number | null
          reversed_count?: number | null
          rosca_contributions?: number | null
          savings_contributions?: number | null
          success_rate?: number | null
          transaction_count?: number | null
          transaction_volume?: number | null
          transfer_volume?: number | null
          utility_volume?: number | null
          withdrawals?: number | null
        }
        Update: {
          created_at?: string | null
          date_bucket?: string
          deposits?: number | null
          failed_count?: number | null
          id?: string
          org_id?: string
          product_type?: string | null
          revenue?: number | null
          reversed_count?: number | null
          rosca_contributions?: number | null
          savings_contributions?: number | null
          success_rate?: number | null
          transaction_count?: number | null
          transaction_volume?: number | null
          transfer_volume?: number | null
          utility_volume?: number | null
          withdrawals?: number | null
        }
        Relationships: []
      }
      founder_positions: {
        Row: {
          admin_user_id: string | null
          assigned_at: string | null
          assigned_by: string | null
          note: string | null
          position: string
          status: string
        }
        ComputedFields: never
        Insert: {
          admin_user_id?: string | null
          assigned_at?: string | null
          assigned_by?: string | null
          note?: string | null
          position: string
          status?: string
        }
        Update: {
          admin_user_id?: string | null
          assigned_at?: string | null
          assigned_by?: string | null
          note?: string | null
          position?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "founder_positions_admin_user_fk"
            columns: ["admin_user_id"]
            isOneToOne: false
            referencedRelation: "admin_users"
            referencedColumns: ["id"]
          },
        ]
      }
      fraud_flags: {
        Row: {
          created_at: string | null
          flag_type: string
          id: string
          linked_risk_score: number | null
          metadata: Json | null
          severity: number | null
          status: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          flag_type: string
          id?: string
          linked_risk_score?: number | null
          metadata?: Json | null
          severity?: number | null
          status?: string | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          flag_type?: string
          id?: string
          linked_risk_score?: number | null
          metadata?: Json | null
          severity?: number | null
          status?: string | null
          user_id?: string
        }
        Relationships: []
      }
      frozen_debit_permitted_uses: {
        Row: {
          allowed_destination_account_types: string[]
          approval_reference: string
          description: string
          enabled_at: string
          purpose: string
          requires_original_transaction: boolean
          requires_transaction_owner_match: boolean
          revoked_at: string | null
        }
        ComputedFields: never
        Insert: {
          allowed_destination_account_types: string[]
          approval_reference: string
          description: string
          enabled_at?: string
          purpose: string
          requires_original_transaction: boolean
          requires_transaction_owner_match: boolean
          revoked_at?: string | null
        }
        Update: {
          allowed_destination_account_types?: string[]
          approval_reference?: string
          description?: string
          enabled_at?: string
          purpose?: string
          requires_original_transaction?: boolean
          requires_transaction_owner_match?: boolean
          revoked_at?: string | null
        }
        Relationships: []
      }
      frozen_debit_requests: {
        Row: {
          account_id: string
          account_owner_id: string
          approver_id: string | null
          consumed_at: string | null
          consumed_entry_id: string | null
          created_at: string
          decided_at: string | null
          decision_note: string | null
          destination_account_id: string
          evidence_reference: string
          id: string
          max_amount: number
          org_id: string
          original_transaction_id: string | null
          override_id: string | null
          purpose: string
          reason: string
          request_expires_at: string
          requester_id: string
          status: string
          transaction_id: string
          valid_minutes: number
        }
        ComputedFields: never
        Insert: {
          account_id: string
          account_owner_id: string
          approver_id?: string | null
          consumed_at?: string | null
          consumed_entry_id?: string | null
          created_at?: string
          decided_at?: string | null
          decision_note?: string | null
          destination_account_id: string
          evidence_reference: string
          id?: string
          max_amount: number
          org_id: string
          original_transaction_id?: string | null
          override_id?: string | null
          purpose: string
          reason: string
          request_expires_at: string
          requester_id: string
          status?: string
          transaction_id: string
          valid_minutes: number
        }
        Update: {
          account_id?: string
          account_owner_id?: string
          approver_id?: string | null
          consumed_at?: string | null
          consumed_entry_id?: string | null
          created_at?: string
          decided_at?: string | null
          decision_note?: string | null
          destination_account_id?: string
          evidence_reference?: string
          id?: string
          max_amount?: number
          org_id?: string
          original_transaction_id?: string | null
          override_id?: string | null
          purpose?: string
          reason?: string
          request_expires_at?: string
          requester_id?: string
          status?: string
          transaction_id?: string
          valid_minutes?: number
        }
        Relationships: [
          {
            foreignKeyName: "frozen_debit_requests_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "frozen_debit_requests_destination_account_id_fkey"
            columns: ["destination_account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "frozen_debit_requests_original_transaction_id_fkey"
            columns: ["original_transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "frozen_debit_requests_override_id_fkey"
            columns: ["override_id"]
            isOneToOne: false
            referencedRelation: "account_restriction_overrides"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "frozen_debit_requests_purpose_fkey"
            columns: ["purpose"]
            isOneToOne: false
            referencedRelation: "frozen_debit_permitted_uses"
            referencedColumns: ["purpose"]
          },
          {
            foreignKeyName: "frozen_debit_requests_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      group_admin_actions: {
        Row: {
          action_type: string
          actor_id: string | null
          after_state: Json | null
          before_state: Json | null
          created_at: string | null
          group_id: string
          id: string
          org_id: string
          reason: string | null
        }
        ComputedFields: never
        Insert: {
          action_type: string
          actor_id?: string | null
          after_state?: Json | null
          before_state?: Json | null
          created_at?: string | null
          group_id: string
          id?: string
          org_id: string
          reason?: string | null
        }
        Update: {
          action_type?: string
          actor_id?: string | null
          after_state?: Json | null
          before_state?: Json | null
          created_at?: string | null
          group_id?: string
          id?: string
          org_id?: string
          reason?: string | null
        }
        Relationships: []
      }
      group_admin_state: {
        Row: {
          completion_rate: number | null
          group_id: string
          id: string
          leader_id: string | null
          missed_contributions_count: number | null
          org_id: string
          status: string
          updated_at: string | null
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          completion_rate?: number | null
          group_id: string
          id?: string
          leader_id?: string | null
          missed_contributions_count?: number | null
          org_id: string
          status?: string
          updated_at?: string | null
          updated_by?: string | null
        }
        Update: {
          completion_rate?: number | null
          group_id?: string
          id?: string
          leader_id?: string | null
          missed_contributions_count?: number | null
          org_id?: string
          status?: string
          updated_at?: string | null
          updated_by?: string | null
        }
        Relationships: []
      }
      group_behavior_metrics: {
        Row: {
          avg_peer_trust_score: number
          avg_recovery_speed_days: number
          best_group_timing_score: number
          circle_completion_rate: number
          circle_multiplier: number
          circles_abandoned: number
          circles_active: number
          circles_completed: number
          commitment_score: number
          computed_at: string
          consistency_across_groups: number
          consistency_flag: boolean
          contribution_timing_score: number
          contributions_made: number
          contributions_missed: number
          contributions_total: number
          created_at: string
          diminishing_returns_active: boolean
          early_position_rate: number | null
          early_positions_taken: number
          emergency_fund_debt_events: number
          emergency_fund_debt_outstanding_amount: number
          emergency_fund_debt_penalty: number
          group_behavior_score: number
          group_trust_band: Database["public"]["Enums"]["group_trust_band_type"]
          groups_abandoned_count: number
          groups_completed: number
          groups_joined: number
          groups_organized: number
          groups_with_data: number
          groups_with_position_data: number
          high_trust_peer_count: number
          id: string
          idempotency_key: string | null
          inputs_snapshot: Json | null
          is_cold_start: boolean
          late_positions_taken: number
          leadership_roles_held: number
          max_consecutive_on_time: number
          minimum_circles_reached: boolean
          minimum_group_data_reached: boolean
          neutral_positions_taken: number
          payout_seeking_flag: boolean
          post_payout_continuation: boolean
          recovery_after_escalation: number
          recovery_events: number
          recovery_proactivity_score: number
          recovery_without_escalation: number
          renewal_rate: number
          social_capital_score: number
          updated_at: string
          user_id: string
          vouching_events: number
          window_end: string
          window_start: string
          window_type: Database["public"]["Enums"]["window_type"]
          worst_group_timing_score: number
        }
        ComputedFields: never
        Insert: {
          avg_peer_trust_score?: number
          avg_recovery_speed_days?: number
          best_group_timing_score?: number
          circle_completion_rate?: number
          circle_multiplier?: number
          circles_abandoned?: number
          circles_active?: number
          circles_completed?: number
          commitment_score?: number
          computed_at?: string
          consistency_across_groups?: number
          consistency_flag?: boolean
          contribution_timing_score?: number
          contributions_made?: number
          contributions_missed?: number
          contributions_total?: number
          created_at?: string
          diminishing_returns_active?: boolean
          early_position_rate?: number | null
          early_positions_taken?: number
          emergency_fund_debt_events?: number
          emergency_fund_debt_outstanding_amount?: number
          emergency_fund_debt_penalty?: number
          group_behavior_score?: number
          group_trust_band?: Database["public"]["Enums"]["group_trust_band_type"]
          groups_abandoned_count?: number
          groups_completed?: number
          groups_joined?: number
          groups_organized?: number
          groups_with_data?: number
          groups_with_position_data?: number
          high_trust_peer_count?: number
          id?: string
          idempotency_key?: string | null
          inputs_snapshot?: Json | null
          is_cold_start?: boolean
          late_positions_taken?: number
          leadership_roles_held?: number
          max_consecutive_on_time?: number
          minimum_circles_reached?: boolean
          minimum_group_data_reached?: boolean
          neutral_positions_taken?: number
          payout_seeking_flag?: boolean
          post_payout_continuation?: boolean
          recovery_after_escalation?: number
          recovery_events?: number
          recovery_proactivity_score?: number
          recovery_without_escalation?: number
          renewal_rate?: number
          social_capital_score?: number
          updated_at?: string
          user_id: string
          vouching_events?: number
          window_end: string
          window_start: string
          window_type: Database["public"]["Enums"]["window_type"]
          worst_group_timing_score?: number
        }
        Update: {
          avg_peer_trust_score?: number
          avg_recovery_speed_days?: number
          best_group_timing_score?: number
          circle_completion_rate?: number
          circle_multiplier?: number
          circles_abandoned?: number
          circles_active?: number
          circles_completed?: number
          commitment_score?: number
          computed_at?: string
          consistency_across_groups?: number
          consistency_flag?: boolean
          contribution_timing_score?: number
          contributions_made?: number
          contributions_missed?: number
          contributions_total?: number
          created_at?: string
          diminishing_returns_active?: boolean
          early_position_rate?: number | null
          early_positions_taken?: number
          emergency_fund_debt_events?: number
          emergency_fund_debt_outstanding_amount?: number
          emergency_fund_debt_penalty?: number
          group_behavior_score?: number
          group_trust_band?: Database["public"]["Enums"]["group_trust_band_type"]
          groups_abandoned_count?: number
          groups_completed?: number
          groups_joined?: number
          groups_organized?: number
          groups_with_data?: number
          groups_with_position_data?: number
          high_trust_peer_count?: number
          id?: string
          idempotency_key?: string | null
          inputs_snapshot?: Json | null
          is_cold_start?: boolean
          late_positions_taken?: number
          leadership_roles_held?: number
          max_consecutive_on_time?: number
          minimum_circles_reached?: boolean
          minimum_group_data_reached?: boolean
          neutral_positions_taken?: number
          payout_seeking_flag?: boolean
          post_payout_continuation?: boolean
          recovery_after_escalation?: number
          recovery_events?: number
          recovery_proactivity_score?: number
          recovery_without_escalation?: number
          renewal_rate?: number
          social_capital_score?: number
          updated_at?: string
          user_id?: string
          vouching_events?: number
          window_end?: string
          window_start?: string
          window_type?: Database["public"]["Enums"]["window_type"]
          worst_group_timing_score?: number
        }
        Relationships: []
      }
      group_behavior_metrics_history: {
        Row: {
          avg_peer_trust_score: number
          avg_recovery_speed_days: number
          best_group_timing_score: number
          change_reason: string | null
          changed_by_job: string | null
          circle_completion_rate: number
          circle_multiplier: number
          circles_abandoned: number
          circles_active: number
          circles_completed: number
          commitment_score: number
          computed_at: string
          consistency_across_groups: number
          consistency_flag: boolean
          contribution_timing_score: number
          contributions_made: number
          contributions_missed: number
          contributions_total: number
          created_at: string
          diminishing_returns_active: boolean
          early_position_rate: number | null
          early_positions_taken: number
          emergency_fund_debt_events: number
          emergency_fund_debt_outstanding_amount: number
          emergency_fund_debt_penalty: number
          group_behavior_score: number
          group_trust_band: Database["public"]["Enums"]["group_trust_band_type"]
          groups_abandoned_count: number
          groups_completed: number
          groups_joined: number
          groups_organized: number
          groups_with_data: number
          groups_with_position_data: number
          high_trust_peer_count: number
          history_id: string
          history_recorded_at: string
          id: string
          idempotency_key: string | null
          inputs_snapshot: Json | null
          is_cold_start: boolean
          late_positions_taken: number
          leadership_roles_held: number
          max_consecutive_on_time: number
          minimum_circles_reached: boolean
          minimum_group_data_reached: boolean
          neutral_positions_taken: number
          payout_seeking_flag: boolean
          post_payout_continuation: boolean
          recovery_after_escalation: number
          recovery_events: number
          recovery_proactivity_score: number
          recovery_without_escalation: number
          renewal_rate: number
          social_capital_score: number
          updated_at: string
          user_id: string
          valid_from: string
          valid_to: string
          vouching_events: number
          window_end: string
          window_start: string
          window_type: Database["public"]["Enums"]["window_type"]
          worst_group_timing_score: number
        }
        ComputedFields: never
        Insert: {
          avg_peer_trust_score: number
          avg_recovery_speed_days: number
          best_group_timing_score: number
          change_reason?: string | null
          changed_by_job?: string | null
          circle_completion_rate: number
          circle_multiplier: number
          circles_abandoned: number
          circles_active: number
          circles_completed: number
          commitment_score: number
          computed_at: string
          consistency_across_groups: number
          consistency_flag: boolean
          contribution_timing_score: number
          contributions_made: number
          contributions_missed: number
          contributions_total: number
          created_at: string
          diminishing_returns_active: boolean
          early_position_rate?: number | null
          early_positions_taken: number
          emergency_fund_debt_events?: number
          emergency_fund_debt_outstanding_amount?: number
          emergency_fund_debt_penalty?: number
          group_behavior_score: number
          group_trust_band: Database["public"]["Enums"]["group_trust_band_type"]
          groups_abandoned_count: number
          groups_completed: number
          groups_joined: number
          groups_organized: number
          groups_with_data: number
          groups_with_position_data: number
          high_trust_peer_count: number
          history_id?: string
          history_recorded_at?: string
          id: string
          idempotency_key?: string | null
          inputs_snapshot?: Json | null
          is_cold_start: boolean
          late_positions_taken: number
          leadership_roles_held: number
          max_consecutive_on_time: number
          minimum_circles_reached: boolean
          minimum_group_data_reached: boolean
          neutral_positions_taken: number
          payout_seeking_flag: boolean
          post_payout_continuation: boolean
          recovery_after_escalation: number
          recovery_events: number
          recovery_proactivity_score: number
          recovery_without_escalation: number
          renewal_rate: number
          social_capital_score: number
          updated_at: string
          user_id: string
          valid_from: string
          valid_to: string
          vouching_events: number
          window_end: string
          window_start: string
          window_type: Database["public"]["Enums"]["window_type"]
          worst_group_timing_score: number
        }
        Update: {
          avg_peer_trust_score?: number
          avg_recovery_speed_days?: number
          best_group_timing_score?: number
          change_reason?: string | null
          changed_by_job?: string | null
          circle_completion_rate?: number
          circle_multiplier?: number
          circles_abandoned?: number
          circles_active?: number
          circles_completed?: number
          commitment_score?: number
          computed_at?: string
          consistency_across_groups?: number
          consistency_flag?: boolean
          contribution_timing_score?: number
          contributions_made?: number
          contributions_missed?: number
          contributions_total?: number
          created_at?: string
          diminishing_returns_active?: boolean
          early_position_rate?: number | null
          early_positions_taken?: number
          emergency_fund_debt_events?: number
          emergency_fund_debt_outstanding_amount?: number
          emergency_fund_debt_penalty?: number
          group_behavior_score?: number
          group_trust_band?: Database["public"]["Enums"]["group_trust_band_type"]
          groups_abandoned_count?: number
          groups_completed?: number
          groups_joined?: number
          groups_organized?: number
          groups_with_data?: number
          groups_with_position_data?: number
          high_trust_peer_count?: number
          history_id?: string
          history_recorded_at?: string
          id?: string
          idempotency_key?: string | null
          inputs_snapshot?: Json | null
          is_cold_start?: boolean
          late_positions_taken?: number
          leadership_roles_held?: number
          max_consecutive_on_time?: number
          minimum_circles_reached?: boolean
          minimum_group_data_reached?: boolean
          neutral_positions_taken?: number
          payout_seeking_flag?: boolean
          post_payout_continuation?: boolean
          recovery_after_escalation?: number
          recovery_events?: number
          recovery_proactivity_score?: number
          recovery_without_escalation?: number
          renewal_rate?: number
          social_capital_score?: number
          updated_at?: string
          user_id?: string
          valid_from?: string
          valid_to?: string
          vouching_events?: number
          window_end?: string
          window_start?: string
          window_type?: Database["public"]["Enums"]["window_type"]
          worst_group_timing_score?: number
        }
        Relationships: []
      }
      group_cycle_contributions: {
        Row: {
          created_at: string | null
          cycle_number: number
          ef_coverage_claimed_at: string | null
          group_id: string
          id: string
          member_id: string
          paid_at: string | null
          status: string
          transaction_id: string | null
          updated_at: string | null
          user_id: string
          goe_tracked: Json | null
        }
        ComputedFields: "goe_tracked"
        Insert: {
          created_at?: string | null
          cycle_number: number
          ef_coverage_claimed_at?: string | null
          group_id: string
          id?: string
          member_id: string
          paid_at?: string | null
          status?: string
          transaction_id?: string | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          cycle_number?: number
          ef_coverage_claimed_at?: string | null
          group_id?: string
          id?: string
          member_id?: string
          paid_at?: string | null
          status?: string
          transaction_id?: string | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_cycle_contributions_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_cycle_contributions_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "group_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_cycle_contributions_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      group_cycles: {
        Row: {
          created_at: string | null
          cycle_number: number
          due_date: string
          grace_ends_at: string
          group_id: string
          id: string
          migration_checkpoint_id: string | null
          payout_position: number | null
          payout_recipient_user_id: string | null
          status: string
          updated_at: string | null
          gse_cycle_tracked: Json | null
        }
        ComputedFields: "gse_cycle_tracked"
        Insert: {
          created_at?: string | null
          cycle_number: number
          due_date: string
          grace_ends_at: string
          group_id: string
          id?: string
          migration_checkpoint_id?: string | null
          payout_position?: number | null
          payout_recipient_user_id?: string | null
          status?: string
          updated_at?: string | null
        }
        Update: {
          created_at?: string | null
          cycle_number?: number
          due_date?: string
          grace_ends_at?: string
          group_id?: string
          id?: string
          migration_checkpoint_id?: string | null
          payout_position?: number | null
          payout_recipient_user_id?: string | null
          status?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "group_cycles_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_cycles_migration_checkpoint_id_fkey"
            columns: ["migration_checkpoint_id"]
            isOneToOne: false
            referencedRelation: "group_migration_checkpoints"
            referencedColumns: ["id"]
          },
        ]
      }
      group_early_access_requests: {
        Row: {
          created_at: string
          cycle_number: number
          group_id: string
          id: string
          idempotency_key: string | null
          member_id: string
          paid_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          cycle_number: number
          group_id: string
          id?: string
          idempotency_key?: string | null
          member_id: string
          paid_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          cycle_number?: number
          group_id?: string
          id?: string
          idempotency_key?: string | null
          member_id?: string
          paid_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_early_access_requests_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_early_access_requests_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "group_members"
            referencedColumns: ["id"]
          },
        ]
      }
      group_emergency_fund_debt_repayments: {
        Row: {
          amount: number
          created_at: string
          debt_id: string
          id: string
          repayment_type: string
          transaction_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          debt_id: string
          id?: string
          repayment_type: string
          transaction_id: string
        }
        Update: {
          amount?: number
          created_at?: string
          debt_id?: string
          id?: string
          repayment_type?: string
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_emergency_fund_debt_repayments_debt_id_fkey"
            columns: ["debt_id"]
            isOneToOne: false
            referencedRelation: "group_emergency_fund_debts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_emergency_fund_debt_repayments_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      group_emergency_fund_debts: {
        Row: {
          created_at: string
          cycle_number: number
          disbursement_transaction_id: string
          group_cycle_contribution_id: string
          group_id: string
          id: string
          last_reminder_sent_at: string | null
          member_id: string
          original_amount: number
          reconciliation_note: NonNullable<Json>
          remaining_amount: number | null
          repaid_amount: number
          repaid_at: string | null
          status: string
          updated_at: string
          user_id: string
          goe_ef_tracked: Json | null
        }
        ComputedFields: "goe_ef_tracked"
        Insert: {
          created_at?: string
          cycle_number: number
          disbursement_transaction_id: string
          group_cycle_contribution_id: string
          group_id: string
          id?: string
          last_reminder_sent_at?: string | null
          member_id: string
          original_amount: number
          reconciliation_note?: NonNullable<Json>
          remaining_amount?: never
          repaid_amount?: number
          repaid_at?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          cycle_number?: number
          disbursement_transaction_id?: string
          group_cycle_contribution_id?: string
          group_id?: string
          id?: string
          last_reminder_sent_at?: string | null
          member_id?: string
          original_amount?: number
          reconciliation_note?: NonNullable<Json>
          remaining_amount?: never
          repaid_amount?: number
          repaid_at?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_emergency_fund_debts_disbursement_transaction_id_fkey"
            columns: ["disbursement_transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_emergency_fund_debts_group_cycle_contribution_id_fkey"
            columns: ["group_cycle_contribution_id"]
            isOneToOne: true
            referencedRelation: "group_cycle_contributions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_emergency_fund_debts_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_emergency_fund_debts_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "group_members"
            referencedColumns: ["id"]
          },
        ]
      }
      group_health_snapshots: {
        Row: {
          band: string
          composition_score: number | null
          created_at: string
          ef_usage_penalty: number
          group_id: string
          high_risk_members: number
          id: string
          low_risk_members: number
          medium_risk_members: number
          performance_score: number | null
          score: number
        }
        ComputedFields: never
        Insert: {
          band: string
          composition_score?: number | null
          created_at?: string
          ef_usage_penalty?: number
          group_id: string
          high_risk_members: number
          id?: string
          low_risk_members: number
          medium_risk_members: number
          performance_score?: number | null
          score: number
        }
        Update: {
          band?: string
          composition_score?: number | null
          created_at?: string
          ef_usage_penalty?: number
          group_id?: string
          high_risk_members?: number
          id?: string
          low_risk_members?: number
          medium_risk_members?: number
          performance_score?: number | null
          score?: number
        }
        Relationships: [
          {
            foreignKeyName: "group_health_snapshots_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      group_invitation_links: {
        Row: {
          created_at: string
          expires_at: string
          group_id: string
          id: string
          issued_by: string
          max_uses: number
          revoked_at: string | null
          token_hash: string
          use_count: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expires_at: string
          group_id: string
          id?: string
          issued_by: string
          max_uses?: number
          revoked_at?: string | null
          token_hash: string
          use_count?: number
        }
        Update: {
          created_at?: string
          expires_at?: string
          group_id?: string
          id?: string
          issued_by?: string
          max_uses?: number
          revoked_at?: string | null
          token_hash?: string
          use_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "group_invitation_links_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      group_member_status_history: {
        Row: {
          from_status: string | null
          group_id: string
          id: number
          joined_at: string | null
          left_at: string | null
          member_id: string
          recorded_at: string
          removal_reason: string | null
          removed_at: string | null
          role: string | null
          to_status: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          from_status?: string | null
          group_id: string
          id?: never
          joined_at?: string | null
          left_at?: string | null
          member_id: string
          recorded_at?: string
          removal_reason?: string | null
          removed_at?: string | null
          role?: string | null
          to_status: string
          user_id: string
        }
        Update: {
          from_status?: string | null
          group_id?: string
          id?: never
          joined_at?: string | null
          left_at?: string | null
          member_id?: string
          recorded_at?: string
          removal_reason?: string | null
          removed_at?: string | null
          role?: string | null
          to_status?: string
          user_id?: string
        }
        Relationships: []
      }
      group_members: {
        Row: {
          consecutive_missed_cycles: number | null
          consecutive_on_time: number | null
          created_at: string | null
          emergency_fund_contributed: number | null
          group_id: string
          id: string
          joined_at: string | null
          last_contribution_at: string | null
          left_at: string | null
          migration_checkpoint_id: string | null
          payout_amount: number | null
          payout_collected: boolean | null
          payout_collected_at: string | null
          payout_position: number | null
          position_assigned_at: string | null
          position_assigned_by: string | null
          removal_reason: string | null
          removed_at: string | null
          removed_by: string | null
          role: Database["public"]["Enums"]["member_role"]
          status: Database["public"]["Enums"]["member_status"]
          total_amount_contributed: number | null
          total_contributions_made: number | null
          total_contributions_missed: number | null
          trust_band_at_join: string | null
          trust_score_at_join: number | null
          updated_at: string | null
          user_id: string
          gse_member_tracked: Json | null
        }
        ComputedFields: "gse_member_tracked"
        Insert: {
          consecutive_missed_cycles?: number | null
          consecutive_on_time?: number | null
          created_at?: string | null
          emergency_fund_contributed?: number | null
          group_id: string
          id?: string
          joined_at?: string | null
          last_contribution_at?: string | null
          left_at?: string | null
          migration_checkpoint_id?: string | null
          payout_amount?: number | null
          payout_collected?: boolean | null
          payout_collected_at?: string | null
          payout_position?: number | null
          position_assigned_at?: string | null
          position_assigned_by?: string | null
          removal_reason?: string | null
          removed_at?: string | null
          removed_by?: string | null
          role?: Database["public"]["Enums"]["member_role"]
          status?: Database["public"]["Enums"]["member_status"]
          total_amount_contributed?: number | null
          total_contributions_made?: number | null
          total_contributions_missed?: number | null
          trust_band_at_join?: string | null
          trust_score_at_join?: number | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          consecutive_missed_cycles?: number | null
          consecutive_on_time?: number | null
          created_at?: string | null
          emergency_fund_contributed?: number | null
          group_id?: string
          id?: string
          joined_at?: string | null
          last_contribution_at?: string | null
          left_at?: string | null
          migration_checkpoint_id?: string | null
          payout_amount?: number | null
          payout_collected?: boolean | null
          payout_collected_at?: string | null
          payout_position?: number | null
          position_assigned_at?: string | null
          position_assigned_by?: string | null
          removal_reason?: string | null
          removed_at?: string | null
          removed_by?: string | null
          role?: Database["public"]["Enums"]["member_role"]
          status?: Database["public"]["Enums"]["member_status"]
          total_amount_contributed?: number | null
          total_contributions_made?: number | null
          total_contributions_missed?: number | null
          trust_band_at_join?: string | null
          trust_score_at_join?: number | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_members_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_members_migration_checkpoint_id_fkey"
            columns: ["migration_checkpoint_id"]
            isOneToOne: false
            referencedRelation: "group_migration_checkpoints"
            referencedColumns: ["id"]
          },
        ]
      }
      group_migration_checkpoints: {
        Row: {
          activated_at: string | null
          confirmed_at: string | null
          contribution_amount: number
          contribution_frequency: string
          created_at: string
          designated_leader_user_id: string | null
          evidence_source: string
          expires_at: string
          external_cycle_count_completed: number
          external_start_date: string | null
          group_id: string | null
          id: string
          idempotency_key: string
          initiated_by_admin_id: string
          name: string
          rejected_at: string | null
          rejection_reason: string | null
          status: string
          total_members: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          activated_at?: string | null
          confirmed_at?: string | null
          contribution_amount: number
          contribution_frequency: string
          created_at?: string
          designated_leader_user_id?: string | null
          evidence_source?: string
          expires_at?: string
          external_cycle_count_completed?: number
          external_start_date?: string | null
          group_id?: string | null
          id?: string
          idempotency_key: string
          initiated_by_admin_id: string
          name: string
          rejected_at?: string | null
          rejection_reason?: string | null
          status?: string
          total_members: number
          updated_at?: string
        }
        Update: {
          activated_at?: string | null
          confirmed_at?: string | null
          contribution_amount?: number
          contribution_frequency?: string
          created_at?: string
          designated_leader_user_id?: string | null
          evidence_source?: string
          expires_at?: string
          external_cycle_count_completed?: number
          external_start_date?: string | null
          group_id?: string | null
          id?: string
          idempotency_key?: string
          initiated_by_admin_id?: string
          name?: string
          rejected_at?: string | null
          rejection_reason?: string | null
          status?: string
          total_members?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_migration_checkpoints_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: true
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      group_migration_members: {
        Row: {
          assigned_payout_position: number
          checkpoint_id: string
          claimed_contributions_made: number
          claimed_contributions_missed: number
          claimed_payout_amount: number | null
          claimed_payout_cycle: number | null
          claimed_payout_received: boolean
          created_at: string
          display_name: string | null
          dispute_flag: boolean
          dispute_note: string | null
          excluded: boolean
          excluded_at: string | null
          excluded_reason: string | null
          id: string
          member_confirmed: boolean
          member_confirmed_at: string | null
          phone: string
          updated_at: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          assigned_payout_position: number
          checkpoint_id: string
          claimed_contributions_made?: number
          claimed_contributions_missed?: number
          claimed_payout_amount?: number | null
          claimed_payout_cycle?: number | null
          claimed_payout_received?: boolean
          created_at?: string
          display_name?: string | null
          dispute_flag?: boolean
          dispute_note?: string | null
          excluded?: boolean
          excluded_at?: string | null
          excluded_reason?: string | null
          id?: string
          member_confirmed?: boolean
          member_confirmed_at?: string | null
          phone: string
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          assigned_payout_position?: number
          checkpoint_id?: string
          claimed_contributions_made?: number
          claimed_contributions_missed?: number
          claimed_payout_amount?: number | null
          claimed_payout_cycle?: number | null
          claimed_payout_received?: boolean
          created_at?: string
          display_name?: string | null
          dispute_flag?: boolean
          dispute_note?: string | null
          excluded?: boolean
          excluded_at?: string | null
          excluded_reason?: string | null
          id?: string
          member_confirmed?: boolean
          member_confirmed_at?: string | null
          phone?: string
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "group_migration_members_checkpoint_id_fkey"
            columns: ["checkpoint_id"]
            isOneToOne: false
            referencedRelation: "group_migration_checkpoints"
            referencedColumns: ["id"]
          },
        ]
      }
      group_milestones: {
        Row: {
          earned_at: string | null
          group_id: string | null
          id: string
          metadata: Json | null
          milestone_type: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          earned_at?: string | null
          group_id?: string | null
          id?: string
          metadata?: Json | null
          milestone_type: string
          user_id: string
        }
        Update: {
          earned_at?: string | null
          group_id?: string | null
          id?: string
          metadata?: Json | null
          milestone_type?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_milestones_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      group_obligation_events: {
        Row: {
          after: NonNullable<Json>
          changes: NonNullable<Json>
          cycle_number: number
          db_txid: number
          detail: NonNullable<Json>
          due_at: string | null
          ef_debt_id: string | null
          ef_disbursement_transaction_id: string | null
          ef_original_amount: number | null
          ef_repayment_transaction_id: string | null
          event_type: string
          from_status: string | null
          grace_ends_at: string | null
          group_id: string
          member_id: string
          obligation_id: string
          occurred_at: string
          payment_at_ledger: string | null
          provenance: string
          recorded_at: string | null
          recovers_seq: number | null
          row_paid_at: string | null
          seq: number
          statement_at: string
          to_status: string | null
          transaction_id: string | null
          tx_created_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          after: NonNullable<Json>
          changes: NonNullable<Json>
          cycle_number: number
          db_txid?: number
          detail?: NonNullable<Json>
          due_at?: string | null
          ef_debt_id?: string | null
          ef_disbursement_transaction_id?: string | null
          ef_original_amount?: number | null
          ef_repayment_transaction_id?: string | null
          event_type: string
          from_status?: string | null
          grace_ends_at?: string | null
          group_id: string
          member_id: string
          obligation_id: string
          occurred_at?: string
          payment_at_ledger?: string | null
          provenance?: string
          recorded_at?: string | null
          recovers_seq?: number | null
          row_paid_at?: string | null
          seq?: never
          statement_at?: string
          to_status?: string | null
          transaction_id?: string | null
          tx_created_at?: string | null
          user_id: string
        }
        Update: {
          after?: NonNullable<Json>
          changes?: NonNullable<Json>
          cycle_number?: number
          db_txid?: number
          detail?: NonNullable<Json>
          due_at?: string | null
          ef_debt_id?: string | null
          ef_disbursement_transaction_id?: string | null
          ef_original_amount?: number | null
          ef_repayment_transaction_id?: string | null
          event_type?: string
          from_status?: string | null
          grace_ends_at?: string | null
          group_id?: string
          member_id?: string
          obligation_id?: string
          occurred_at?: string
          payment_at_ledger?: string | null
          provenance?: string
          recorded_at?: string | null
          recovers_seq?: number | null
          row_paid_at?: string | null
          seq?: never
          statement_at?: string
          to_status?: string | null
          transaction_id?: string | null
          tx_created_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_obligation_events_recovers_seq_obligation_id_fkey"
            columns: ["recovers_seq", "obligation_id"]
            isOneToOne: false
            referencedRelation: "group_obligation_events"
            referencedColumns: ["seq", "obligation_id"]
          },
        ]
      }
      group_obligation_exemptions: {
        Row: {
          cause: string
          evidence: NonNullable<Json>
          id: number
          note: string
          obligation_id: string
          recorded_at: string
          recorded_by: string
        }
        ComputedFields: never
        Insert: {
          cause: string
          evidence?: NonNullable<Json>
          id?: never
          note: string
          obligation_id: string
          recorded_at?: string
          recorded_by: string
        }
        Update: {
          cause?: string
          evidence?: NonNullable<Json>
          id?: never
          note?: string
          obligation_id?: string
          recorded_at?: string
          recorded_by?: string
        }
        Relationships: []
      }
      group_payout_holds: {
        Row: {
          account_id: string
          account_status: string
          created_at: string
          cycle_number: number
          group_id: string
          id: string
          notified_at: string | null
          reason: string
          recipient_user_id: string
          release_note: string | null
          released_at: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          account_status: string
          created_at?: string
          cycle_number: number
          group_id: string
          id?: string
          notified_at?: string | null
          reason: string
          recipient_user_id: string
          release_note?: string | null
          released_at?: string | null
          status?: string
        }
        Update: {
          account_id?: string
          account_status?: string
          created_at?: string
          cycle_number?: number
          group_id?: string
          id?: string
          notified_at?: string | null
          reason?: string
          recipient_user_id?: string
          release_note?: string | null
          released_at?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_payout_holds_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_payout_holds_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      group_rotation_members: {
        Row: {
          created_at: string
          credit_eligible: boolean
          group_id: string
          id: string
          outcome: string
          rotation_id: string
          turn_cycle: number | null
          turn_verified: boolean
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          credit_eligible?: boolean
          group_id: string
          id?: string
          outcome: string
          rotation_id: string
          turn_cycle?: number | null
          turn_verified?: boolean
          user_id: string
        }
        Update: {
          created_at?: string
          credit_eligible?: boolean
          group_id?: string
          id?: string
          outcome?: string
          rotation_id?: string
          turn_cycle?: number | null
          turn_verified?: boolean
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_rotation_members_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_rotation_members_rotation_id_fkey"
            columns: ["rotation_id"]
            isOneToOne: false
            referencedRelation: "group_rotations"
            referencedColumns: ["id"]
          },
        ]
      }
      group_rotations: {
        Row: {
          completed_at: string | null
          created_at: string
          created_by: string | null
          evidence: Json | null
          group_id: string
          id: string
          kind: string
          planned_cycles: number | null
          rotation_number: number
          start_cycle: number
          started_at: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          evidence?: Json | null
          group_id: string
          id?: string
          kind: string
          planned_cycles?: number | null
          rotation_number: number
          start_cycle: number
          started_at?: string | null
          status: string
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          evidence?: Json | null
          group_id?: string
          id?: string
          kind?: string
          planned_cycles?: number | null
          rotation_number?: number
          start_cycle?: number
          started_at?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_rotations_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      group_schedule_events: {
        Row: {
          after: NonNullable<Json>
          changes: NonNullable<Json>
          cycle_number: number | null
          db_txid: number
          detail: NonNullable<Json>
          entity: string
          entity_id: string
          event_type: string
          group_id: string
          new_due_date: string | null
          new_grace_ends_at: string | null
          new_payout_amount: number | null
          new_payout_collected: boolean | null
          new_payout_collected_at: string | null
          new_payout_position: number | null
          new_recipient_user_id: string | null
          new_status: string | null
          occurred_at: string
          old_due_date: string | null
          old_grace_ends_at: string | null
          old_payout_amount: number | null
          old_payout_collected: boolean | null
          old_payout_collected_at: string | null
          old_payout_position: number | null
          old_recipient_user_id: string | null
          old_status: string | null
          payout_transaction_id: string | null
          provenance: string
          recorded_at: string | null
          rotation_number: number | null
          seq: number
          statement_at: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          after: NonNullable<Json>
          changes: NonNullable<Json>
          cycle_number?: number | null
          db_txid?: number
          detail?: NonNullable<Json>
          entity: string
          entity_id: string
          event_type: string
          group_id: string
          new_due_date?: string | null
          new_grace_ends_at?: string | null
          new_payout_amount?: number | null
          new_payout_collected?: boolean | null
          new_payout_collected_at?: string | null
          new_payout_position?: number | null
          new_recipient_user_id?: string | null
          new_status?: string | null
          occurred_at?: string
          old_due_date?: string | null
          old_grace_ends_at?: string | null
          old_payout_amount?: number | null
          old_payout_collected?: boolean | null
          old_payout_collected_at?: string | null
          old_payout_position?: number | null
          old_recipient_user_id?: string | null
          old_status?: string | null
          payout_transaction_id?: string | null
          provenance?: string
          recorded_at?: string | null
          rotation_number?: number | null
          seq?: never
          statement_at?: string
          user_id?: string | null
        }
        Update: {
          after?: NonNullable<Json>
          changes?: NonNullable<Json>
          cycle_number?: number | null
          db_txid?: number
          detail?: NonNullable<Json>
          entity?: string
          entity_id?: string
          event_type?: string
          group_id?: string
          new_due_date?: string | null
          new_grace_ends_at?: string | null
          new_payout_amount?: number | null
          new_payout_collected?: boolean | null
          new_payout_collected_at?: string | null
          new_payout_position?: number | null
          new_recipient_user_id?: string | null
          new_status?: string | null
          occurred_at?: string
          old_due_date?: string | null
          old_grace_ends_at?: string | null
          old_payout_amount?: number | null
          old_payout_collected?: boolean | null
          old_payout_collected_at?: string | null
          old_payout_position?: number | null
          old_recipient_user_id?: string | null
          old_status?: string | null
          payout_transaction_id?: string | null
          provenance?: string
          recorded_at?: string | null
          rotation_number?: number | null
          seq?: never
          statement_at?: string
          user_id?: string | null
        }
        Relationships: []
      }
      groups: {
        Row: {
          contribution_amount: number
          contribution_frequency: Database["public"]["Enums"]["contribution_frequency"]
          created_at: string | null
          created_by: string
          current_cycle: number | null
          current_member_count: number | null
          cycle_ends_at: string | null
          cycle_started_at: string | null
          ef_risk_band: string
          emergency_fund_balance: number | null
          group_health_score: number | null
          id: string
          invite_code: string | null
          location: string | null
          max_members: number
          migration_checkpoint_id: string | null
          name: string
          payout_order_type: Database["public"]["Enums"]["payout_order_type"]
          start_date: string
          status: Database["public"]["Enums"]["group_status"]
          total_contributions_made: number | null
          total_contributions_missed: number | null
          total_cycles_planned: number | null
          total_defaults: number | null
          total_payouts_completed: number | null
          updated_at: string | null
          visibility: Database["public"]["Enums"]["group_visibility"]
        }
        ComputedFields: never
        Insert: {
          contribution_amount: number
          contribution_frequency: Database["public"]["Enums"]["contribution_frequency"]
          created_at?: string | null
          created_by: string
          current_cycle?: number | null
          current_member_count?: number | null
          cycle_ends_at?: string | null
          cycle_started_at?: string | null
          ef_risk_band?: string
          emergency_fund_balance?: number | null
          group_health_score?: number | null
          id?: string
          invite_code?: string | null
          location?: string | null
          max_members?: number
          migration_checkpoint_id?: string | null
          name: string
          payout_order_type?: Database["public"]["Enums"]["payout_order_type"]
          start_date: string
          status?: Database["public"]["Enums"]["group_status"]
          total_contributions_made?: number | null
          total_contributions_missed?: number | null
          total_cycles_planned?: number | null
          total_defaults?: number | null
          total_payouts_completed?: number | null
          updated_at?: string | null
          visibility?: Database["public"]["Enums"]["group_visibility"]
        }
        Update: {
          contribution_amount?: number
          contribution_frequency?: Database["public"]["Enums"]["contribution_frequency"]
          created_at?: string | null
          created_by?: string
          current_cycle?: number | null
          current_member_count?: number | null
          cycle_ends_at?: string | null
          cycle_started_at?: string | null
          ef_risk_band?: string
          emergency_fund_balance?: number | null
          group_health_score?: number | null
          id?: string
          invite_code?: string | null
          location?: string | null
          max_members?: number
          migration_checkpoint_id?: string | null
          name?: string
          payout_order_type?: Database["public"]["Enums"]["payout_order_type"]
          start_date?: string
          status?: Database["public"]["Enums"]["group_status"]
          total_contributions_made?: number | null
          total_contributions_missed?: number | null
          total_cycles_planned?: number | null
          total_defaults?: number | null
          total_payouts_completed?: number | null
          updated_at?: string | null
          visibility?: Database["public"]["Enums"]["group_visibility"]
        }
        Relationships: [
          {
            foreignKeyName: "groups_migration_checkpoint_id_fkey"
            columns: ["migration_checkpoint_id"]
            isOneToOne: false
            referencedRelation: "group_migration_checkpoints"
            referencedColumns: ["id"]
          },
        ]
      }
      identity_audit_logs: {
        Row: {
          action: string | null
          created_at: string | null
          id: string
          new_value: Json | null
          old_value: Json | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          action?: string | null
          created_at?: string | null
          id?: string
          new_value?: Json | null
          old_value?: Json | null
          user_id?: string | null
        }
        Update: {
          action?: string | null
          created_at?: string | null
          id?: string
          new_value?: Json | null
          old_value?: Json | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "identity_audit_logs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      identity_claims: {
        Row: {
          claimed_at: string
          hash_version: number
          id: string
          identifier_hash: string
          identifier_type: string
          source: string
          status: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          claimed_at?: string
          hash_version?: number
          id?: string
          identifier_hash: string
          identifier_type: string
          source: string
          status?: string
          user_id?: string | null
        }
        Update: {
          claimed_at?: string
          hash_version?: number
          id?: string
          identifier_hash?: string
          identifier_type?: string
          source?: string
          status?: string
          user_id?: string | null
        }
        Relationships: []
      }
      identity_conflict_cases: {
        Row: {
          claimant_user_id: string
          hash_version: number
          id: string
          identifier_hash: string
          identifier_type: string
          kind: string
          opened_at: string
          outcome: string | null
          resolution_reason: string | null
          resolved_at: string | null
          resolved_by: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          claimant_user_id: string
          hash_version?: number
          id?: string
          identifier_hash: string
          identifier_type: string
          kind: string
          opened_at?: string
          outcome?: string | null
          resolution_reason?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
        }
        Update: {
          claimant_user_id?: string
          hash_version?: number
          id?: string
          identifier_hash?: string
          identifier_type?: string
          kind?: string
          opened_at?: string
          outcome?: string | null
          resolution_reason?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
        }
        Relationships: []
      }
      identity_documents: {
        Row: {
          document_number: string | null
          document_type: string
          document_url: string
          id: string
          reviewed_at: string | null
          status: string | null
          uploaded_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          document_number?: string | null
          document_type: string
          document_url: string
          id?: string
          reviewed_at?: string | null
          status?: string | null
          uploaded_at?: string | null
          user_id: string
        }
        Update: {
          document_number?: string | null
          document_type?: string
          document_url?: string
          id?: string
          reviewed_at?: string | null
          status?: string | null
          uploaded_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "identity_documents_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      identity_liveness_evidence: {
        Row: {
          created_at: string
          id: string
          liveness_score: number | null
          match_score: number | null
          min_liveness: number | null
          min_match: number | null
          passed: boolean
          provider: string
          provider_mode: string
          provider_reference: string | null
          reason: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          liveness_score?: number | null
          match_score?: number | null
          min_liveness?: number | null
          min_match?: number | null
          passed: boolean
          provider?: string
          provider_mode: string
          provider_reference?: string | null
          reason?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          liveness_score?: number | null
          match_score?: number | null
          min_liveness?: number | null
          min_match?: number | null
          passed?: boolean
          provider?: string
          provider_mode?: string
          provider_reference?: string | null
          reason?: string | null
          user_id?: string
        }
        Relationships: []
      }
      identity_verification: {
        Row: {
          address_verified: boolean | null
          bvn_verified: boolean | null
          liveness_provider_mode: string | null
          liveness_score: number | null
          match_score: number | null
          nin_verified: boolean | null
          phone_verified: boolean | null
          provider: string | null
          provider_reference: string | null
          selfie_verified: boolean | null
          updated_at: string | null
          user_id: string
          verification_level: number | null
          verification_status: string | null
        }
        ComputedFields: never
        Insert: {
          address_verified?: boolean | null
          bvn_verified?: boolean | null
          liveness_provider_mode?: string | null
          liveness_score?: number | null
          match_score?: number | null
          nin_verified?: boolean | null
          phone_verified?: boolean | null
          provider?: string | null
          provider_reference?: string | null
          selfie_verified?: boolean | null
          updated_at?: string | null
          user_id: string
          verification_level?: number | null
          verification_status?: string | null
        }
        Update: {
          address_verified?: boolean | null
          bvn_verified?: boolean | null
          liveness_provider_mode?: string | null
          liveness_score?: number | null
          match_score?: number | null
          nin_verified?: boolean | null
          phone_verified?: boolean | null
          provider?: string | null
          provider_reference?: string | null
          selfie_verified?: boolean | null
          updated_at?: string | null
          user_id?: string
          verification_level?: number | null
          verification_status?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "identity_verification_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      inferred_obligation_fulfillments: {
        Row: {
          actual_date: string
          amount_variance_pct: number | null
          created_at: string
          expected_date: string | null
          id: string
          obligation_id: string
          timing_classification: string | null
          transaction_id: string
        }
        ComputedFields: never
        Insert: {
          actual_date: string
          amount_variance_pct?: number | null
          created_at?: string
          expected_date?: string | null
          id?: string
          obligation_id: string
          timing_classification?: string | null
          transaction_id: string
        }
        Update: {
          actual_date?: string
          amount_variance_pct?: number | null
          created_at?: string
          expected_date?: string | null
          id?: string
          obligation_id?: string
          timing_classification?: string | null
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "inferred_obligation_fulfillments_obligation_id_fkey"
            columns: ["obligation_id"]
            isOneToOne: false
            referencedRelation: "inferred_recurring_obligations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inferred_obligation_fulfillments_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: true
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      inferred_recurring_obligations: {
        Row: {
          avg_interval_days: number | null
          confidence: string
          created_at: string
          expected_amount_avg: number | null
          first_observed_at: string
          id: string
          interval_variance_days: number | null
          last_observed_at: string
          next_expected_date: string | null
          occurrence_count: number
          pattern_key: string
          status: string
          transaction_type: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          avg_interval_days?: number | null
          confidence?: string
          created_at?: string
          expected_amount_avg?: number | null
          first_observed_at: string
          id?: string
          interval_variance_days?: number | null
          last_observed_at: string
          next_expected_date?: string | null
          occurrence_count?: number
          pattern_key: string
          status?: string
          transaction_type: string
          updated_at?: string
          user_id: string
        }
        Update: {
          avg_interval_days?: number | null
          confidence?: string
          created_at?: string
          expected_amount_avg?: number | null
          first_observed_at?: string
          id?: string
          interval_variance_days?: number | null
          last_observed_at?: string
          next_expected_date?: string | null
          occurrence_count?: number
          pattern_key?: string
          status?: string
          transaction_type?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      intelligence_activation_evaluations: {
        Row: {
          activation_log_id: number | null
          conditions: NonNullable<Json>
          consumer: string
          evaluated_at: string
          evaluation_key: string
          evidence_period_end: string | null
          evidence_period_start: string | null
          id: number
          implementation_version: string
          mechanism_enabled: boolean
          outcome: string
          qualifying_counts: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          activation_log_id?: number | null
          conditions: NonNullable<Json>
          consumer: string
          evaluated_at?: string
          evaluation_key: string
          evidence_period_end?: string | null
          evidence_period_start?: string | null
          id?: never
          implementation_version: string
          mechanism_enabled: boolean
          outcome: string
          qualifying_counts: NonNullable<Json>
        }
        Update: {
          activation_log_id?: number | null
          conditions?: NonNullable<Json>
          consumer?: string
          evaluated_at?: string
          evaluation_key?: string
          evidence_period_end?: string | null
          evidence_period_start?: string | null
          id?: never
          implementation_version?: string
          mechanism_enabled?: boolean
          outcome?: string
          qualifying_counts?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "intelligence_activation_evaluations_activation_log_id_fkey"
            columns: ["activation_log_id"]
            isOneToOne: false
            referencedRelation: "intelligence_activation_log"
            referencedColumns: ["id"]
          },
        ]
      }
      intelligence_activation_log: {
        Row: {
          conditions: NonNullable<Json>
          consumer: string
          decided_at: string
          decision: string
          evaluation_key: string
          evidence_period_end: string | null
          evidence_period_start: string | null
          id: number
          implementation_version: string
          previous_id: number | null
          qualifying_evidence: NonNullable<Json>
          reason: string
        }
        ComputedFields: never
        Insert: {
          conditions: NonNullable<Json>
          consumer: string
          decided_at?: string
          decision: string
          evaluation_key: string
          evidence_period_end?: string | null
          evidence_period_start?: string | null
          id?: never
          implementation_version: string
          previous_id?: number | null
          qualifying_evidence: NonNullable<Json>
          reason: string
        }
        Update: {
          conditions?: NonNullable<Json>
          consumer?: string
          decided_at?: string
          decision?: string
          evaluation_key?: string
          evidence_period_end?: string | null
          evidence_period_start?: string | null
          id?: never
          implementation_version?: string
          previous_id?: number | null
          qualifying_evidence?: NonNullable<Json>
          reason?: string
        }
        Relationships: []
      }
      intent_classifications: {
        Row: {
          attempt_detected: boolean | null
          balance_at_attempt: number | null
          classification_note: string | null
          classified_at: string | null
          clean_cycles_prior: number | null
          collected_payout_while_behind: boolean | null
          contribution_rate: number | null
          contributions_expected: number | null
          contributions_made: number | null
          event_id: string
          external_failure: boolean | null
          history_modifier: number | null
          id: string
          intent_class: Database["public"]["Enums"]["intent_class"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          attempt_detected?: boolean | null
          balance_at_attempt?: number | null
          classification_note?: string | null
          classified_at?: string | null
          clean_cycles_prior?: number | null
          collected_payout_while_behind?: boolean | null
          contribution_rate?: number | null
          contributions_expected?: number | null
          contributions_made?: number | null
          event_id: string
          external_failure?: boolean | null
          history_modifier?: number | null
          id?: string
          intent_class: Database["public"]["Enums"]["intent_class"]
          user_id: string
        }
        Update: {
          attempt_detected?: boolean | null
          balance_at_attempt?: number | null
          classification_note?: string | null
          classified_at?: string | null
          clean_cycles_prior?: number | null
          collected_payout_while_behind?: boolean | null
          contribution_rate?: number | null
          contributions_expected?: number | null
          contributions_made?: number | null
          event_id?: string
          external_failure?: boolean | null
          history_modifier?: number | null
          id?: string
          intent_class?: Database["public"]["Enums"]["intent_class"]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "intent_classifications_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
        ]
      }
      kyc_actions: {
        Row: {
          action_type: string
          actor_id: string | null
          created_at: string | null
          id: string
          idempotency_key: string | null
          kyc_id: string
          notes: string | null
          org_id: string
          status_after: string | null
          status_before: string | null
          tier_after: number | null
          tier_before: number | null
        }
        ComputedFields: never
        Insert: {
          action_type: string
          actor_id?: string | null
          created_at?: string | null
          id?: string
          idempotency_key?: string | null
          kyc_id: string
          notes?: string | null
          org_id: string
          status_after?: string | null
          status_before?: string | null
          tier_after?: number | null
          tier_before?: number | null
        }
        Update: {
          action_type?: string
          actor_id?: string | null
          created_at?: string | null
          id?: string
          idempotency_key?: string | null
          kyc_id?: string
          notes?: string | null
          org_id?: string
          status_after?: string | null
          status_before?: string | null
          tier_after?: number | null
          tier_before?: number | null
        }
        Relationships: []
      }
      kyc_profiles: {
        Row: {
          approved_at: string | null
          created_at: string | null
          kyc_status: string | null
          kyc_tier: number | null
          rejected_at: string | null
          rejection_reason: string | null
          submitted_at: string | null
          updated_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          created_at?: string | null
          kyc_status?: string | null
          kyc_tier?: number | null
          rejected_at?: string | null
          rejection_reason?: string | null
          submitted_at?: string | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          approved_at?: string | null
          created_at?: string | null
          kyc_status?: string | null
          kyc_tier?: number | null
          rejected_at?: string | null
          rejection_reason?: string | null
          submitted_at?: string | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "kyc_profiles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      kyc_provider_interactions: {
        Row: {
          attempt_number: number
          contract_version: string
          correlation_id: string
          created_at: string
          decision: string
          error_code: string | null
          failure_class: string | null
          id: string
          id_type: string | null
          idempotency_key: string
          kyc_outcome: string
          latency_ms: number | null
          lists_screened_version: string | null
          match_strength: string | null
          mode: string
          operation: string
          phase: string
          provider: string
          provider_reference: string | null
          provider_status_code: string | null
          requested_at: string
          responded_at: string | null
          score: number | null
          score_direction: string | null
          score_scale_max: number | null
          score_scale_min: number | null
          subject_user_id: string
          timed_out: boolean
        }
        ComputedFields: never
        Insert: {
          attempt_number: number
          contract_version: string
          correlation_id: string
          created_at?: string
          decision: string
          error_code?: string | null
          failure_class?: string | null
          id?: string
          id_type?: string | null
          idempotency_key: string
          kyc_outcome: string
          latency_ms?: number | null
          lists_screened_version?: string | null
          match_strength?: string | null
          mode: string
          operation: string
          phase: string
          provider: string
          provider_reference?: string | null
          provider_status_code?: string | null
          requested_at: string
          responded_at?: string | null
          score?: number | null
          score_direction?: string | null
          score_scale_max?: number | null
          score_scale_min?: number | null
          subject_user_id: string
          timed_out?: boolean
        }
        Update: {
          attempt_number?: number
          contract_version?: string
          correlation_id?: string
          created_at?: string
          decision?: string
          error_code?: string | null
          failure_class?: string | null
          id?: string
          id_type?: string | null
          idempotency_key?: string
          kyc_outcome?: string
          latency_ms?: number | null
          lists_screened_version?: string | null
          match_strength?: string | null
          mode?: string
          operation?: string
          phase?: string
          provider?: string
          provider_reference?: string | null
          provider_status_code?: string | null
          requested_at?: string
          responded_at?: string | null
          score?: number | null
          score_direction?: string | null
          score_scale_max?: number | null
          score_scale_min?: number | null
          subject_user_id?: string
          timed_out?: boolean
        }
        Relationships: []
      }
      ledger_entries: {
        Row: {
          account_id: string
          amount: number
          balance_after: number
          balance_before: number
          created_at: string | null
          currency: string
          description: string | null
          entry_hash: string
          entry_type: Database["public"]["Enums"]["ledger_entry_type"]
          fee_amount: number | null
          id: string
          metadata: Json | null
          previous_hash: string
          reference_id: string | null
          reference_type: string | null
          transaction_id: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          amount: number
          balance_after: number
          balance_before: number
          created_at?: string | null
          currency?: string
          description?: string | null
          entry_hash: string
          entry_type: Database["public"]["Enums"]["ledger_entry_type"]
          fee_amount?: number | null
          id?: string
          metadata?: Json | null
          previous_hash: string
          reference_id?: string | null
          reference_type?: string | null
          transaction_id: string
        }
        Update: {
          account_id?: string
          amount?: number
          balance_after?: number
          balance_before?: number
          created_at?: string | null
          currency?: string
          description?: string | null
          entry_hash?: string
          entry_type?: Database["public"]["Enums"]["ledger_entry_type"]
          fee_amount?: number | null
          id?: string
          metadata?: Json | null
          previous_hash?: string
          reference_id?: string | null
          reference_type?: string | null
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ledger_entries_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ledger_entries_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      ledger_invariants: {
        Row: {
          actual_value: number | null
          created_at: string | null
          deviation: number | null
          expected_value: number | null
          id: string
          invariant_type: string | null
          org_id: string
          status: string | null
        }
        ComputedFields: never
        Insert: {
          actual_value?: number | null
          created_at?: string | null
          deviation?: number | null
          expected_value?: number | null
          id?: string
          invariant_type?: string | null
          org_id: string
          status?: string | null
        }
        Update: {
          actual_value?: number | null
          created_at?: string | null
          deviation?: number | null
          expected_value?: number | null
          id?: string
          invariant_type?: string | null
          org_id?: string
          status?: string | null
        }
        Relationships: []
      }
      legal_holds: {
        Row: {
          id: string
          placed_at: string
          placed_by: string
          reason: string
          reference: string | null
          release_reason: string | null
          released_at: string | null
          released_by: string | null
          scope_id: string | null
          scope_type: string
          status: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          placed_at?: string
          placed_by: string
          reason: string
          reference?: string | null
          release_reason?: string | null
          released_at?: string | null
          released_by?: string | null
          scope_id?: string | null
          scope_type: string
          status?: string
        }
        Update: {
          id?: string
          placed_at?: string
          placed_by?: string
          reason?: string
          reference?: string | null
          release_reason?: string | null
          released_at?: string | null
          released_by?: string | null
          scope_id?: string | null
          scope_type?: string
          status?: string
        }
        Relationships: []
      }
      liquidity_events: {
        Row: {
          amount: number
          authorised_by: string | null
          created_at: string | null
          currency: string
          effective_at: string | null
          event_type: string
          evidence_reference: string | null
          id: string
          idempotency_key: string | null
          provider: string | null
          provider_reference: string | null
          reference_id: string | null
          reference_type: string | null
          reverses_event_id: string | null
          status: string | null
          treasury_account_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          authorised_by?: string | null
          created_at?: string | null
          currency?: string
          effective_at?: string | null
          event_type: string
          evidence_reference?: string | null
          id?: string
          idempotency_key?: string | null
          provider?: string | null
          provider_reference?: string | null
          reference_id?: string | null
          reference_type?: string | null
          reverses_event_id?: string | null
          status?: string | null
          treasury_account_id?: string | null
        }
        Update: {
          amount?: number
          authorised_by?: string | null
          created_at?: string | null
          currency?: string
          effective_at?: string | null
          event_type?: string
          evidence_reference?: string | null
          id?: string
          idempotency_key?: string | null
          provider?: string | null
          provider_reference?: string | null
          reference_id?: string | null
          reference_type?: string | null
          reverses_event_id?: string | null
          status?: string | null
          treasury_account_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "liquidity_events_reverses_event_id_fkey"
            columns: ["reverses_event_id"]
            isOneToOne: false
            referencedRelation: "liquidity_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "liquidity_events_treasury_account_id_fkey"
            columns: ["treasury_account_id"]
            isOneToOne: false
            referencedRelation: "treasury_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      liquidity_health_snapshots: {
        Row: {
          available_liquidity: number | null
          created_at: string | null
          id: string
          liquidity_ratio: number | null
          pending_inflows: number | null
          pending_outflows: number | null
          status: string | null
          total_float: number | null
          total_reserves: number | null
        }
        ComputedFields: never
        Insert: {
          available_liquidity?: number | null
          created_at?: string | null
          id?: string
          liquidity_ratio?: number | null
          pending_inflows?: number | null
          pending_outflows?: number | null
          status?: string | null
          total_float?: number | null
          total_reserves?: number | null
        }
        Update: {
          available_liquidity?: number | null
          created_at?: string | null
          id?: string
          liquidity_ratio?: number | null
          pending_inflows?: number | null
          pending_outflows?: number | null
          status?: string | null
          total_float?: number | null
          total_reserves?: number | null
        }
        Relationships: []
      }
      liquidity_intelligence: {
        Row: {
          confidence_score: number | null
          created_at: string | null
          driver_type: string | null
          id: string
          insight: string | null
          org_id: string
        }
        ComputedFields: never
        Insert: {
          confidence_score?: number | null
          created_at?: string | null
          driver_type?: string | null
          id?: string
          insight?: string | null
          org_id: string
        }
        Update: {
          confidence_score?: number | null
          created_at?: string | null
          driver_type?: string | null
          id?: string
          insight?: string | null
          org_id?: string
        }
        Relationships: []
      }
      liquidity_metrics: {
        Row: {
          available_float: number | null
          available_liquidity: number | null
          created_at: string | null
          date_bucket: string
          id: string
          liquidity_ratio: number | null
          org_id: string
          pending_withdrawals: number | null
          reserved_float: number | null
          stress_level: string | null
        }
        ComputedFields: never
        Insert: {
          available_float?: number | null
          available_liquidity?: number | null
          created_at?: string | null
          date_bucket: string
          id?: string
          liquidity_ratio?: number | null
          org_id: string
          pending_withdrawals?: number | null
          reserved_float?: number | null
          stress_level?: string | null
        }
        Update: {
          available_float?: number | null
          available_liquidity?: number | null
          created_at?: string | null
          date_bucket?: string
          id?: string
          liquidity_ratio?: number | null
          org_id?: string
          pending_withdrawals?: number | null
          reserved_float?: number | null
          stress_level?: string | null
        }
        Relationships: []
      }
      marketing_spend: {
        Row: {
          amount: number
          channel: string
          created_at: string
          entered_by: string | null
          id: string
          notes: string | null
          period_end: string
          period_start: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          channel?: string
          created_at?: string
          entered_by?: string | null
          id?: string
          notes?: string | null
          period_end: string
          period_start: string
        }
        Update: {
          amount?: number
          channel?: string
          created_at?: string
          entered_by?: string | null
          id?: string
          notes?: string | null
          period_end?: string
          period_start?: string
        }
        Relationships: []
      }
      nin_checks: {
        Row: {
          checked_at: string | null
          id: string
          match_score: number | null
          nin_hash: string | null
          provider: string | null
          status: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          checked_at?: string | null
          id?: string
          match_score?: number | null
          nin_hash?: string | null
          provider?: string | null
          status?: string | null
          user_id?: string | null
        }
        Update: {
          checked_at?: string | null
          id?: string
          match_score?: number | null
          nin_hash?: string | null
          provider?: string | null
          status?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "nin_checks_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_dead_letter: {
        Row: {
          created_at: string
          final_failure_reason: string
          id: string
          notification_id: string
          ops_alerted_at: string | null
          resolved_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          final_failure_reason: string
          id?: string
          notification_id: string
          ops_alerted_at?: string | null
          resolved_at?: string | null
        }
        Update: {
          created_at?: string
          final_failure_reason?: string
          id?: string
          notification_id?: string
          ops_alerted_at?: string | null
          resolved_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "notification_dead_letter_notification_id_fkey"
            columns: ["notification_id"]
            isOneToOne: false
            referencedRelation: "notifications"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_deliveries: {
        Row: {
          attempt_number: number
          channel: Database["public"]["Enums"]["notification_channel_type"]
          channel_role: Database["public"]["Enums"]["notification_channel_role_type"]
          created_at: string
          delivered_at: string | null
          failed_reason: string | null
          id: string
          next_retry_at: string | null
          notification_id: string
          opened_at: string | null
          sent_at: string | null
          status: Database["public"]["Enums"]["notification_delivery_status_type"]
        }
        ComputedFields: never
        Insert: {
          attempt_number?: number
          channel: Database["public"]["Enums"]["notification_channel_type"]
          channel_role: Database["public"]["Enums"]["notification_channel_role_type"]
          created_at?: string
          delivered_at?: string | null
          failed_reason?: string | null
          id?: string
          next_retry_at?: string | null
          notification_id: string
          opened_at?: string | null
          sent_at?: string | null
          status?: Database["public"]["Enums"]["notification_delivery_status_type"]
        }
        Update: {
          attempt_number?: number
          channel?: Database["public"]["Enums"]["notification_channel_type"]
          channel_role?: Database["public"]["Enums"]["notification_channel_role_type"]
          created_at?: string
          delivered_at?: string | null
          failed_reason?: string | null
          id?: string
          next_retry_at?: string | null
          notification_id?: string
          opened_at?: string | null
          sent_at?: string | null
          status?: Database["public"]["Enums"]["notification_delivery_status_type"]
        }
        Relationships: [
          {
            foreignKeyName: "notification_deliveries_notification_id_fkey"
            columns: ["notification_id"]
            isOneToOne: false
            referencedRelation: "notifications"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_preferences: {
        Row: {
          category: Database["public"]["Enums"]["notification_category_type"]
          channel: Database["public"]["Enums"]["notification_channel_type"]
          enabled: boolean
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          category: Database["public"]["Enums"]["notification_category_type"]
          channel: Database["public"]["Enums"]["notification_channel_type"]
          enabled?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          category?: Database["public"]["Enums"]["notification_category_type"]
          channel?: Database["public"]["Enums"]["notification_channel_type"]
          enabled?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      notification_push_receipts: {
        Row: {
          checked_at: string | null
          created_at: string
          delivery_id: string
          device_token: string
          error_code: string | null
          error_message: string | null
          expo_ticket_id: string
          id: string
          status: string
        }
        ComputedFields: never
        Insert: {
          checked_at?: string | null
          created_at?: string
          delivery_id: string
          device_token: string
          error_code?: string | null
          error_message?: string | null
          expo_ticket_id: string
          id?: string
          status?: string
        }
        Update: {
          checked_at?: string | null
          created_at?: string
          delivery_id?: string
          device_token?: string
          error_code?: string | null
          error_message?: string | null
          expo_ticket_id?: string
          id?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_push_receipts_delivery_id_fkey"
            columns: ["delivery_id"]
            isOneToOne: false
            referencedRelation: "notification_deliveries"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_suppressions: {
        Row: {
          checked_at: string
          event_id: string | null
          event_type: string
          id: string
          reason: Database["public"]["Enums"]["suppression_reason_type"]
          user_id: string
          would_be_category:
            | Database["public"]["Enums"]["notification_category_type"]
            | null
          would_be_priority:
            | Database["public"]["Enums"]["notification_priority_type"]
            | null
        }
        ComputedFields: never
        Insert: {
          checked_at?: string
          event_id?: string | null
          event_type: string
          id?: string
          reason: Database["public"]["Enums"]["suppression_reason_type"]
          user_id: string
          would_be_category?:
            | Database["public"]["Enums"]["notification_category_type"]
            | null
          would_be_priority?:
            | Database["public"]["Enums"]["notification_priority_type"]
            | null
        }
        Update: {
          checked_at?: string
          event_id?: string | null
          event_type?: string
          id?: string
          reason?: Database["public"]["Enums"]["suppression_reason_type"]
          user_id?: string
          would_be_category?:
            | Database["public"]["Enums"]["notification_category_type"]
            | null
          would_be_priority?:
            | Database["public"]["Enums"]["notification_priority_type"]
            | null
        }
        Relationships: [
          {
            foreignKeyName: "notification_suppressions_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          category: Database["public"]["Enums"]["notification_category_type"]
          created_at: string
          dedup_key: string
          event_id: string | null
          event_type: string
          id: string
          priority: Database["public"]["Enums"]["notification_priority_type"]
          quiet_hours_deferred: boolean
          read_at: string | null
          rendered_copy: string
          status: Database["public"]["Enums"]["notification_decision_status_type"]
          template_id: string
          template_variables: NonNullable<Json>
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          category: Database["public"]["Enums"]["notification_category_type"]
          created_at?: string
          dedup_key: string
          event_id?: string | null
          event_type: string
          id?: string
          priority: Database["public"]["Enums"]["notification_priority_type"]
          quiet_hours_deferred?: boolean
          read_at?: string | null
          rendered_copy: string
          status?: Database["public"]["Enums"]["notification_decision_status_type"]
          template_id: string
          template_variables?: NonNullable<Json>
          updated_at?: string
          user_id: string
        }
        Update: {
          category?: Database["public"]["Enums"]["notification_category_type"]
          created_at?: string
          dedup_key?: string
          event_id?: string | null
          event_type?: string
          id?: string
          priority?: Database["public"]["Enums"]["notification_priority_type"]
          quiet_hours_deferred?: boolean
          read_at?: string | null
          rendered_copy?: string
          status?: Database["public"]["Enums"]["notification_decision_status_type"]
          template_id?: string
          template_variables?: NonNullable<Json>
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
        ]
      }
      operational_outcomes: {
        Row: {
          attempt_number: number
          correlation_id: string
          created_at: string | null
          emergency_fund_amount: number | null
          event_id: string | null
          failure_reason: Database["public"]["Enums"]["failure_reason"] | null
          fee_amount: number | null
          friction_type:
            | Database["public"]["Enums"]["friction_type_enum"]
            | null
          happy_path: boolean
          id: string
          is_final: boolean | null
          last_attempt_at: string | null
          manual_review_reason: string | null
          max_attempts: number
          metadata: Json | null
          mfb_reference: string | null
          mfb_status: string | null
          net_amount: number
          next_retry_at: string | null
          operation_type:
            | Database["public"]["Enums"]["operation_type_enum"]
            | null
          processed_at: string | null
          product: string | null
          recovery_type:
            | Database["public"]["Enums"]["recovery_type_enum"]
            | null
          resolution_hours: number | null
          resolved_at: string | null
          resolved_by: string | null
          retry_strategy: string | null
          reversed_by_outcome_id: string | null
          social_resolution_type:
            | Database["public"]["Enums"]["social_resolution_enum"]
            | null
          socially_resolved: boolean | null
          status: Database["public"]["Enums"]["outcome_status"]
          suspense_flagged: boolean | null
          total_amount: number
          transaction_id: string | null
          updated_at: string | null
          version: number
        }
        ComputedFields: never
        Insert: {
          attempt_number?: number
          correlation_id: string
          created_at?: string | null
          emergency_fund_amount?: number | null
          event_id?: string | null
          failure_reason?: Database["public"]["Enums"]["failure_reason"] | null
          fee_amount?: number | null
          friction_type?:
            | Database["public"]["Enums"]["friction_type_enum"]
            | null
          happy_path?: boolean
          id?: string
          is_final?: boolean | null
          last_attempt_at?: string | null
          manual_review_reason?: string | null
          max_attempts?: number
          metadata?: Json | null
          mfb_reference?: string | null
          mfb_status?: string | null
          net_amount: number
          next_retry_at?: string | null
          operation_type?:
            | Database["public"]["Enums"]["operation_type_enum"]
            | null
          processed_at?: string | null
          product?: string | null
          recovery_type?:
            | Database["public"]["Enums"]["recovery_type_enum"]
            | null
          resolution_hours?: number | null
          resolved_at?: string | null
          resolved_by?: string | null
          retry_strategy?: string | null
          reversed_by_outcome_id?: string | null
          social_resolution_type?:
            | Database["public"]["Enums"]["social_resolution_enum"]
            | null
          socially_resolved?: boolean | null
          status: Database["public"]["Enums"]["outcome_status"]
          suspense_flagged?: boolean | null
          total_amount: number
          transaction_id?: string | null
          updated_at?: string | null
          version?: number
        }
        Update: {
          attempt_number?: number
          correlation_id?: string
          created_at?: string | null
          emergency_fund_amount?: number | null
          event_id?: string | null
          failure_reason?: Database["public"]["Enums"]["failure_reason"] | null
          fee_amount?: number | null
          friction_type?:
            | Database["public"]["Enums"]["friction_type_enum"]
            | null
          happy_path?: boolean
          id?: string
          is_final?: boolean | null
          last_attempt_at?: string | null
          manual_review_reason?: string | null
          max_attempts?: number
          metadata?: Json | null
          mfb_reference?: string | null
          mfb_status?: string | null
          net_amount?: number
          next_retry_at?: string | null
          operation_type?:
            | Database["public"]["Enums"]["operation_type_enum"]
            | null
          processed_at?: string | null
          product?: string | null
          recovery_type?:
            | Database["public"]["Enums"]["recovery_type_enum"]
            | null
          resolution_hours?: number | null
          resolved_at?: string | null
          resolved_by?: string | null
          retry_strategy?: string | null
          reversed_by_outcome_id?: string | null
          social_resolution_type?:
            | Database["public"]["Enums"]["social_resolution_enum"]
            | null
          socially_resolved?: boolean | null
          status?: Database["public"]["Enums"]["outcome_status"]
          suspense_flagged?: boolean | null
          total_amount?: number
          transaction_id?: string | null
          updated_at?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "operational_outcomes_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "operational_outcomes_reversed_by_outcome_id_fkey"
            columns: ["reversed_by_outcome_id"]
            isOneToOne: false
            referencedRelation: "operational_outcomes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "operational_outcomes_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      ops_function_acl_snapshot: {
        Row: {
          function_sig: string
          id: number
          migration: string
          old_acl: string | null
          old_config: string[] | null
          secdef: boolean
          svc_before: boolean
          taken_at: string
        }
        ComputedFields: never
        Insert: {
          function_sig: string
          id?: never
          migration: string
          old_acl?: string | null
          old_config?: string[] | null
          secdef: boolean
          svc_before: boolean
          taken_at?: string
        }
        Update: {
          function_sig?: string
          id?: never
          migration?: string
          old_acl?: string | null
          old_config?: string[] | null
          secdef?: boolean
          svc_before?: boolean
          taken_at?: string
        }
        Relationships: []
      }
      payment_references: {
        Row: {
          created_at: string | null
          id: string
          provider: string | null
          provider_reference: string | null
          response_payload: Json | null
          status: string | null
          transaction_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          id?: string
          provider?: string | null
          provider_reference?: string | null
          response_payload?: Json | null
          status?: string | null
          transaction_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          provider?: string | null
          provider_reference?: string | null
          response_payload?: Json | null
          status?: string | null
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_references_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      phone_canonicalization_log: {
        Row: {
          changed_at: string
          id: number
          new_value: string
          old_value: string
          row_id: string
          table_name: string
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          id?: never
          new_value: string
          old_value: string
          row_id: string
          table_name: string
        }
        Update: {
          changed_at?: string
          id?: never
          new_value?: string
          old_value?: string
          row_id?: string
          table_name?: string
        }
        Relationships: []
      }
      phone_change_requests: {
        Row: {
          attempts: number
          completed_at: string | null
          confirmed_at: string | null
          expires_at: string
          id: string
          new_phone: string
          old_phone: string
          requested_at: string
          session_id: string | null
          status: string
          user_id: string
          via: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          completed_at?: string | null
          confirmed_at?: string | null
          expires_at: string
          id?: string
          new_phone: string
          old_phone: string
          requested_at?: string
          session_id?: string | null
          status?: string
          user_id: string
          via: string
        }
        Update: {
          attempts?: number
          completed_at?: string | null
          confirmed_at?: string | null
          expires_at?: string
          id?: string
          new_phone?: string
          old_phone?: string
          requested_at?: string
          session_id?: string | null
          status?: string
          user_id?: string
          via?: string
        }
        Relationships: [
          {
            foreignKeyName: "phone_change_requests_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      predictions: {
        Row: {
          actual_outcome: string | null
          confidence_score: number | null
          created_at: string | null
          entity_id: string
          entity_type: string
          id: string
          org_id: string
          predicted_at: string | null
          predicted_value: string
          prediction_type: string
          resolved_at: string | null
          resolves_at: string | null
          was_accurate: boolean | null
        }
        ComputedFields: never
        Insert: {
          actual_outcome?: string | null
          confidence_score?: number | null
          created_at?: string | null
          entity_id: string
          entity_type: string
          id?: string
          org_id: string
          predicted_at?: string | null
          predicted_value: string
          prediction_type: string
          resolved_at?: string | null
          resolves_at?: string | null
          was_accurate?: boolean | null
        }
        Update: {
          actual_outcome?: string | null
          confidence_score?: number | null
          created_at?: string | null
          entity_id?: string
          entity_type?: string
          id?: string
          org_id?: string
          predicted_at?: string | null
          predicted_value?: string
          prediction_type?: string
          resolved_at?: string | null
          resolves_at?: string | null
          was_accurate?: boolean | null
        }
        Relationships: []
      }
      product_funnel_metrics: {
        Row: {
          completed_count: number | null
          created_at: string | null
          date_bucket: string
          drop_off_count: number | null
          entered_count: number | null
          funnel_id: string
          id: string
          org_id: string
          step_label: string | null
          step_order: number
        }
        ComputedFields: never
        Insert: {
          completed_count?: number | null
          created_at?: string | null
          date_bucket: string
          drop_off_count?: number | null
          entered_count?: number | null
          funnel_id: string
          id?: string
          org_id: string
          step_label?: string | null
          step_order: number
        }
        Update: {
          completed_count?: number | null
          created_at?: string | null
          date_bucket?: string
          drop_off_count?: number | null
          entered_count?: number | null
          funnel_id?: string
          id?: string
          org_id?: string
          step_label?: string | null
          step_order?: number
        }
        Relationships: [
          {
            foreignKeyName: "product_funnel_metrics_funnel_id_fkey"
            columns: ["funnel_id"]
            isOneToOne: false
            referencedRelation: "product_funnels"
            referencedColumns: ["id"]
          },
        ]
      }
      product_funnels: {
        Row: {
          created_at: string | null
          description: string | null
          id: string
          is_active: boolean | null
          name: string
          steps: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          description?: string | null
          id?: string
          is_active?: boolean | null
          name: string
          steps: NonNullable<Json>
        }
        Update: {
          created_at?: string | null
          description?: string | null
          id?: string
          is_active?: boolean | null
          name?: string
          steps?: NonNullable<Json>
        }
        Relationships: []
      }
      product_metrics: {
        Row: {
          created_at: string | null
          date_bucket: string
          dimension_key: string
          event_count: number | null
          id: string
          metric_type: string
          org_id: string
          unique_users: number | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          date_bucket: string
          dimension_key: string
          event_count?: number | null
          id?: string
          metric_type: string
          org_id: string
          unique_users?: number | null
        }
        Update: {
          created_at?: string | null
          date_bucket?: string
          dimension_key?: string
          event_count?: number | null
          id?: string
          metric_type?: string
          org_id?: string
          unique_users?: number | null
        }
        Relationships: []
      }
      profile_corrections: {
        Row: {
          actor_id: string
          created_at: string
          evidence_ref: string
          field_name: string
          id: string
          idempotency_key: string
          new_value: string
          old_value: string | null
          reason: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          created_at?: string
          evidence_ref: string
          field_name: string
          id?: string
          idempotency_key: string
          new_value: string
          old_value?: string | null
          reason: string
          user_id: string
        }
        Update: {
          actor_id?: string
          created_at?: string
          evidence_ref?: string
          field_name?: string
          id?: string
          idempotency_key?: string
          new_value?: string
          old_value?: string | null
          reason?: string
          user_id?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          account_status: Database["public"]["Enums"]["account_status"]
          address: string | null
          bvn_hash: string | null
          bvn_hash_version: number
          created_at: string | null
          date_of_birth: string | null
          full_name: string | null
          gender: string | null
          is_test_origin: boolean
          kyc_status: string | null
          kyc_tier: number | null
          language: string | null
          nin_hash: string | null
          nin_hash_version: number
          occupation: string | null
          onboarding_completed: boolean | null
          phone_number: string | null
          pin_set: boolean | null
          profile_image_url: string | null
          referral_code: string | null
          referred_by: string | null
          updated_at: string | null
          user_id: string
          wallet_id: string | null
        }
        ComputedFields: never
        Insert: {
          account_status?: Database["public"]["Enums"]["account_status"]
          address?: string | null
          bvn_hash?: string | null
          bvn_hash_version?: number
          created_at?: string | null
          date_of_birth?: string | null
          full_name?: string | null
          gender?: string | null
          is_test_origin?: boolean
          kyc_status?: string | null
          kyc_tier?: number | null
          language?: string | null
          nin_hash?: string | null
          nin_hash_version?: number
          occupation?: string | null
          onboarding_completed?: boolean | null
          phone_number?: string | null
          pin_set?: boolean | null
          profile_image_url?: string | null
          referral_code?: string | null
          referred_by?: string | null
          updated_at?: string | null
          user_id: string
          wallet_id?: string | null
        }
        Update: {
          account_status?: Database["public"]["Enums"]["account_status"]
          address?: string | null
          bvn_hash?: string | null
          bvn_hash_version?: number
          created_at?: string | null
          date_of_birth?: string | null
          full_name?: string | null
          gender?: string | null
          is_test_origin?: boolean
          kyc_status?: string | null
          kyc_tier?: number | null
          language?: string | null
          nin_hash?: string | null
          nin_hash_version?: number
          occupation?: string | null
          onboarding_completed?: boolean | null
          phone_number?: string | null
          pin_set?: boolean | null
          profile_image_url?: string | null
          referral_code?: string | null
          referred_by?: string | null
          updated_at?: string | null
          user_id?: string
          wallet_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "profiles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      provider_cost_rates: {
        Row: {
          created_at: string
          effective_from: string
          entered_by: string | null
          fixed_fee: number
          id: string
          notes: string | null
          percent_fee: number
          provider: string
          transaction_type: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          effective_from?: string
          entered_by?: string | null
          fixed_fee?: number
          id?: string
          notes?: string | null
          percent_fee?: number
          provider?: string
          transaction_type: string
        }
        Update: {
          created_at?: string
          effective_from?: string
          entered_by?: string | null
          fixed_fee?: number
          id?: string
          notes?: string | null
          percent_fee?: number
          provider?: string
          transaction_type?: string
        }
        Relationships: []
      }
      provider_interactions: {
        Row: {
          attempt_number: number
          correlation_id: string | null
          created_at: string
          error_message: string | null
          id: string
          latency_ms: number | null
          mode: string
          operation: string
          outcome: string
          provider: string
          provider_status: string | null
          request_evidence: Json | null
          request_id: string | null
          request_reference: string | null
          requested_at: string
          responded_at: string | null
          response_evidence: Json | null
          response_reference: string | null
          timed_out: boolean
          transaction_id: string | null
        }
        ComputedFields: never
        Insert: {
          attempt_number?: number
          correlation_id?: string | null
          created_at?: string
          error_message?: string | null
          id?: string
          latency_ms?: number | null
          mode: string
          operation: string
          outcome: string
          provider: string
          provider_status?: string | null
          request_evidence?: Json | null
          request_id?: string | null
          request_reference?: string | null
          requested_at: string
          responded_at?: string | null
          response_evidence?: Json | null
          response_reference?: string | null
          timed_out?: boolean
          transaction_id?: string | null
        }
        Update: {
          attempt_number?: number
          correlation_id?: string | null
          created_at?: string
          error_message?: string | null
          id?: string
          latency_ms?: number | null
          mode?: string
          operation?: string
          outcome?: string
          provider?: string
          provider_status?: string | null
          request_evidence?: Json | null
          request_id?: string | null
          request_reference?: string | null
          requested_at?: string
          responded_at?: string | null
          response_evidence?: Json | null
          response_reference?: string | null
          timed_out?: boolean
          transaction_id?: string | null
        }
        Relationships: []
      }
      provider_statement_batches: {
        Row: {
          account_ref: string | null
          content_hash: string
          created_at: string
          created_by: string | null
          id: string
          line_count: number
          mode: string
          period_from: string
          period_to: string
          provider: string
          source: string
          total_inflow: number
          total_outflow: number
        }
        ComputedFields: never
        Insert: {
          account_ref?: string | null
          content_hash: string
          created_at?: string
          created_by?: string | null
          id?: string
          line_count?: number
          mode: string
          period_from: string
          period_to: string
          provider: string
          source: string
          total_inflow?: number
          total_outflow?: number
        }
        Update: {
          account_ref?: string | null
          content_hash?: string
          created_at?: string
          created_by?: string | null
          id?: string
          line_count?: number
          mode?: string
          period_from?: string
          period_to?: string
          provider?: string
          source?: string
          total_inflow?: number
          total_outflow?: number
        }
        Relationships: []
      }
      provider_statement_lines: {
        Row: {
          amount: number
          batch_id: string
          counterparty: Json | null
          created_at: string
          currency: string
          direction: string
          id: string
          line_key: string
          occurred_at: string
          provider: string
          provider_ref: string
          raw: NonNullable<Json>
          session_id: string | null
          status_class: string
          status_code: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          batch_id: string
          counterparty?: Json | null
          created_at?: string
          currency?: string
          direction: string
          id?: string
          line_key: string
          occurred_at: string
          provider: string
          provider_ref: string
          raw: NonNullable<Json>
          session_id?: string | null
          status_class: string
          status_code?: string | null
        }
        Update: {
          amount?: number
          batch_id?: string
          counterparty?: Json | null
          created_at?: string
          currency?: string
          direction?: string
          id?: string
          line_key?: string
          occurred_at?: string
          provider?: string
          provider_ref?: string
          raw?: NonNullable<Json>
          session_id?: string | null
          status_class?: string
          status_code?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "provider_statement_lines_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "provider_statement_batches"
            referencedColumns: ["id"]
          },
        ]
      }
      provider_webhook_event_outcomes: {
        Row: {
          detail: string | null
          event_id: string
          http_status: number | null
          id: string
          recorded_at: string
          status: string
        }
        ComputedFields: never
        Insert: {
          detail?: string | null
          event_id: string
          http_status?: number | null
          id?: string
          recorded_at?: string
          status: string
        }
        Update: {
          detail?: string | null
          event_id?: string
          http_status?: number | null
          id?: string
          recorded_at?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "provider_webhook_event_outcomes_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "provider_webhook_events"
            referencedColumns: ["id"]
          },
        ]
      }
      provider_webhook_events: {
        Row: {
          body_bytes: number
          body_sha256: string
          duplicate_of: string | null
          headers_redacted: NonNullable<Json>
          id: string
          provider: string
          provider_event_time: string | null
          provider_event_type: string | null
          provider_reference: string | null
          raw_payload: Json | null
          raw_text: string | null
          received_at: string
          request_id: string | null
          retain_until: string | null
          signature_present: boolean
          signature_verified: boolean
          verification_note: string | null
        }
        ComputedFields: never
        Insert: {
          body_bytes: number
          body_sha256: string
          duplicate_of?: string | null
          headers_redacted?: NonNullable<Json>
          id?: string
          provider: string
          provider_event_time?: string | null
          provider_event_type?: string | null
          provider_reference?: string | null
          raw_payload?: Json | null
          raw_text?: string | null
          received_at?: string
          request_id?: string | null
          retain_until?: string | null
          signature_present?: boolean
          signature_verified: boolean
          verification_note?: string | null
        }
        Update: {
          body_bytes?: number
          body_sha256?: string
          duplicate_of?: string | null
          headers_redacted?: NonNullable<Json>
          id?: string
          provider?: string
          provider_event_time?: string | null
          provider_event_type?: string | null
          provider_reference?: string | null
          raw_payload?: Json | null
          raw_text?: string | null
          received_at?: string
          request_id?: string | null
          retain_until?: string | null
          signature_present?: boolean
          signature_verified?: boolean
          verification_note?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "provider_webhook_events_duplicate_of_fkey"
            columns: ["duplicate_of"]
            isOneToOne: false
            referencedRelation: "provider_webhook_events"
            referencedColumns: ["id"]
          },
        ]
      }
      rate_limit_counters: {
        Row: {
          bucket: string
          hits: number
          window_ends_at: string
        }
        ComputedFields: never
        Insert: {
          bucket: string
          hits: number
          window_ends_at: string
        }
        Update: {
          bucket?: string
          hits?: number
          window_ends_at?: string
        }
        Relationships: []
      }
      reconciliation_items: {
        Row: {
          created_at: string | null
          external_statement_id: string | null
          id: string
          ledger_entry_id: string | null
          match_status: string
          notes: string | null
          run_id: string
          transaction_id: string | null
          variance_amount: number | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          external_statement_id?: string | null
          id?: string
          ledger_entry_id?: string | null
          match_status: string
          notes?: string | null
          run_id: string
          transaction_id?: string | null
          variance_amount?: number | null
        }
        Update: {
          created_at?: string | null
          external_statement_id?: string | null
          id?: string
          ledger_entry_id?: string | null
          match_status?: string
          notes?: string | null
          run_id?: string
          transaction_id?: string | null
          variance_amount?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "reconciliation_items_external_statement_id_fkey"
            columns: ["external_statement_id"]
            isOneToOne: false
            referencedRelation: "external_statements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reconciliation_items_ledger_entry_id_fkey"
            columns: ["ledger_entry_id"]
            isOneToOne: false
            referencedRelation: "ledger_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reconciliation_items_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "reconciliation_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reconciliation_items_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      reconciliation_mismatches: {
        Row: {
          created_at: string | null
          description: string | null
          id: string
          issue_type: string
          resolved: boolean | null
          run_id: string
          severity: string | null
          transaction_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          description?: string | null
          id?: string
          issue_type: string
          resolved?: boolean | null
          run_id: string
          severity?: string | null
          transaction_id?: string | null
        }
        Update: {
          created_at?: string | null
          description?: string | null
          id?: string
          issue_type?: string
          resolved?: boolean | null
          run_id?: string
          severity?: string | null
          transaction_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "reconciliation_mismatches_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "reconciliation_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reconciliation_mismatches_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      reconciliation_runs: {
        Row: {
          completed_at: string | null
          id: string
          metadata: Json | null
          run_type: string
          started_at: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          id?: string
          metadata?: Json | null
          run_type: string
          started_at?: string | null
          status?: string
        }
        Update: {
          completed_at?: string | null
          id?: string
          metadata?: Json | null
          run_type?: string
          started_at?: string | null
          status?: string
        }
        Relationships: []
      }
      recovery_notifications: {
        Row: {
          attempts: number
          audience: string
          case_id: string | null
          created_at: string
          dedupe_key: string
          destination_masked: string | null
          event: string
          id: string
          last_error: string | null
          provider_mock: boolean
          provider_reference: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          audience: string
          case_id?: string | null
          created_at?: string
          dedupe_key: string
          destination_masked?: string | null
          event: string
          id?: string
          last_error?: string | null
          provider_mock?: boolean
          provider_reference?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          audience?: string
          case_id?: string | null
          created_at?: string
          dedupe_key?: string
          destination_masked?: string | null
          event?: string
          id?: string
          last_error?: string | null
          provider_mock?: boolean
          provider_reference?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      referral_reward_policies: {
        Row: {
          config: NonNullable<Json>
          created_at: string
          created_by: string | null
          id: string
          is_active: boolean
          name: string
          policy_type: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          config?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          name: string
          policy_type?: string
          updated_at?: string
        }
        Update: {
          config?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          name?: string
          policy_type?: string
          updated_at?: string
        }
        Relationships: []
      }
      referrals: {
        Row: {
          id: string
          invited_at: string
          joined_at: string | null
          referred_phone: string | null
          referred_user_id: string | null
          referrer_user_id: string
          reward_amount: number | null
          rewarded_at: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          invited_at?: string
          joined_at?: string | null
          referred_phone?: string | null
          referred_user_id?: string | null
          referrer_user_id: string
          reward_amount?: number | null
          rewarded_at?: string | null
          status?: string
        }
        Update: {
          id?: string
          invited_at?: string
          joined_at?: string | null
          referred_phone?: string | null
          referred_user_id?: string | null
          referrer_user_id?: string
          reward_amount?: number | null
          rewarded_at?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "referrals_referred_user_id_fkey"
            columns: ["referred_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "referrals_referrer_user_id_fkey"
            columns: ["referrer_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      responsibility_assignments: {
        Row: {
          action: string
          created_at: string
          effective_at: string
          id: string
          person_id: string
          reason: string
          recorded_by: string
          responsibility: string
        }
        ComputedFields: never
        Insert: {
          action: string
          created_at?: string
          effective_at?: string
          id?: string
          person_id: string
          reason: string
          recorded_by: string
          responsibility: string
        }
        Update: {
          action?: string
          created_at?: string
          effective_at?: string
          id?: string
          person_id?: string
          reason?: string
          recorded_by?: string
          responsibility?: string
        }
        Relationships: []
      }
      risk_flags: {
        Row: {
          created_at: string | null
          entity_id: string
          entity_type: string
          id: string
          metadata: Json | null
          org_id: string
          risk_score: number | null
          risk_type: string | null
          status: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          entity_id: string
          entity_type: string
          id?: string
          metadata?: Json | null
          org_id: string
          risk_score?: number | null
          risk_type?: string | null
          status?: string | null
        }
        Update: {
          created_at?: string | null
          entity_id?: string
          entity_type?: string
          id?: string
          metadata?: Json | null
          org_id?: string
          risk_score?: number | null
          risk_type?: string | null
          status?: string | null
        }
        Relationships: []
      }
      risk_policies: {
        Row: {
          config: NonNullable<Json>
          created_at: string
          created_by: string | null
          id: string
          is_active: boolean
          name: string
          policy_type: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          config?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          name: string
          policy_type: string
          updated_at?: string
        }
        Update: {
          config?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          name?: string
          policy_type?: string
          updated_at?: string
        }
        Relationships: []
      }
      risk_profiles: {
        Row: {
          behavior_risk: number | null
          capacity_risk: number | null
          id: string
          identity_risk: number | null
          last_calculated_at: string | null
          overall_risk: number | null
          risk_state: string | null
          trust_risk: number | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          behavior_risk?: number | null
          capacity_risk?: number | null
          id?: string
          identity_risk?: number | null
          last_calculated_at?: string | null
          overall_risk?: number | null
          risk_state?: string | null
          trust_risk?: number | null
          user_id: string
        }
        Update: {
          behavior_risk?: number | null
          capacity_risk?: number | null
          id?: string
          identity_risk?: number | null
          last_calculated_at?: string | null
          overall_risk?: number | null
          risk_state?: string | null
          trust_risk?: number | null
          user_id?: string
        }
        Relationships: []
      }
      risk_signals: {
        Row: {
          confidence: number
          created_at: string | null
          id: string
          metadata: Json | null
          severity: number
          signal_type: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          confidence?: number
          created_at?: string | null
          id?: string
          metadata?: Json | null
          severity?: number
          signal_type: string
          user_id: string
        }
        Update: {
          confidence?: number
          created_at?: string | null
          id?: string
          metadata?: Json | null
          severity?: number
          signal_type?: string
          user_id?: string
        }
        Relationships: []
      }
      roles: {
        Row: {
          created_at: string | null
          permissions: Json | null
          role_id: string
          role_name: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          permissions?: Json | null
          role_id?: string
          role_name?: string | null
        }
        Update: {
          created_at?: string | null
          permissions?: Json | null
          role_id?: string
          role_name?: string | null
        }
        Relationships: []
      }
      rule_appeals: {
        Row: {
          appeal_decision: string | null
          appeal_reason: string
          appeal_status: Database["public"]["Enums"]["appeal_status"]
          created_at: string | null
          decision_note: string | null
          execution_id: string
          id: string
          resolved_at: string | null
          reviewed_by: string | null
          rule_id: string
          supporting_note: string | null
          updated_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          appeal_decision?: string | null
          appeal_reason: string
          appeal_status?: Database["public"]["Enums"]["appeal_status"]
          created_at?: string | null
          decision_note?: string | null
          execution_id: string
          id?: string
          resolved_at?: string | null
          reviewed_by?: string | null
          rule_id: string
          supporting_note?: string | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          appeal_decision?: string | null
          appeal_reason?: string
          appeal_status?: Database["public"]["Enums"]["appeal_status"]
          created_at?: string | null
          decision_note?: string | null
          execution_id?: string
          id?: string
          resolved_at?: string | null
          reviewed_by?: string | null
          rule_id?: string
          supporting_note?: string | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "rule_appeals_execution_id_fkey"
            columns: ["execution_id"]
            isOneToOne: false
            referencedRelation: "rule_execution_log"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rule_appeals_rule_id_fkey"
            columns: ["rule_id"]
            isOneToOne: false
            referencedRelation: "rule_definitions"
            referencedColumns: ["id"]
          },
        ]
      }
      rule_definitions: {
        Row: {
          apply_context: boolean | null
          contribution_lookback_days: number | null
          created_at: string | null
          description: string | null
          effective_from: string
          effective_until: string | null
          event_type: Database["public"]["Enums"]["event_type"]
          free_rider_threshold: number | null
          id: string
          intent_class: Database["public"]["Enums"]["intent_class"] | null
          is_active: boolean | null
          max_transaction_limit: number | null
          min_contribution_rate: number | null
          min_kyc_tier: string | null
          outcome_status: Database["public"]["Enums"]["outcome_status"]
          priority: number
          risk_severity: Database["public"]["Enums"]["risk_severity"]
          saturation_group: string | null
          scope: Database["public"]["Enums"]["rule_scope"]
          signal_core: string
          signal_value: number
          updated_at: string | null
          version: number | null
        }
        ComputedFields: never
        Insert: {
          apply_context?: boolean | null
          contribution_lookback_days?: number | null
          created_at?: string | null
          description?: string | null
          effective_from?: string
          effective_until?: string | null
          event_type: Database["public"]["Enums"]["event_type"]
          free_rider_threshold?: number | null
          id?: string
          intent_class?: Database["public"]["Enums"]["intent_class"] | null
          is_active?: boolean | null
          max_transaction_limit?: number | null
          min_contribution_rate?: number | null
          min_kyc_tier?: string | null
          outcome_status: Database["public"]["Enums"]["outcome_status"]
          priority?: number
          risk_severity?: Database["public"]["Enums"]["risk_severity"]
          saturation_group?: string | null
          scope?: Database["public"]["Enums"]["rule_scope"]
          signal_core: string
          signal_value: number
          updated_at?: string | null
          version?: number | null
        }
        Update: {
          apply_context?: boolean | null
          contribution_lookback_days?: number | null
          created_at?: string | null
          description?: string | null
          effective_from?: string
          effective_until?: string | null
          event_type?: Database["public"]["Enums"]["event_type"]
          free_rider_threshold?: number | null
          id?: string
          intent_class?: Database["public"]["Enums"]["intent_class"] | null
          is_active?: boolean | null
          max_transaction_limit?: number | null
          min_contribution_rate?: number | null
          min_kyc_tier?: string | null
          outcome_status?: Database["public"]["Enums"]["outcome_status"]
          priority?: number
          risk_severity?: Database["public"]["Enums"]["risk_severity"]
          saturation_group?: string | null
          scope?: Database["public"]["Enums"]["rule_scope"]
          signal_core?: string
          signal_value?: number
          updated_at?: string | null
          version?: number | null
        }
        Relationships: []
      }
      rule_definitions_history: {
        Row: {
          apply_context: boolean | null
          change_reason: string | null
          changed_by_job: string | null
          contribution_lookback_days: number | null
          created_at: string | null
          description: string | null
          effective_from: string
          effective_until: string | null
          event_type: Database["public"]["Enums"]["event_type"]
          free_rider_threshold: number | null
          history_id: string
          history_recorded_at: string
          id: string
          intent_class: Database["public"]["Enums"]["intent_class"] | null
          is_active: boolean | null
          max_transaction_limit: number | null
          min_contribution_rate: number | null
          min_kyc_tier: string | null
          outcome_status: Database["public"]["Enums"]["outcome_status"]
          priority: number
          risk_severity: Database["public"]["Enums"]["risk_severity"]
          saturation_group: string | null
          scope: Database["public"]["Enums"]["rule_scope"]
          signal_core: string
          signal_value: number
          updated_at: string | null
          valid_to: string
          version: number | null
        }
        ComputedFields: never
        Insert: {
          apply_context?: boolean | null
          change_reason?: string | null
          changed_by_job?: string | null
          contribution_lookback_days?: number | null
          created_at?: string | null
          description?: string | null
          effective_from: string
          effective_until?: string | null
          event_type: Database["public"]["Enums"]["event_type"]
          free_rider_threshold?: number | null
          history_id?: string
          history_recorded_at?: string
          id: string
          intent_class?: Database["public"]["Enums"]["intent_class"] | null
          is_active?: boolean | null
          max_transaction_limit?: number | null
          min_contribution_rate?: number | null
          min_kyc_tier?: string | null
          outcome_status: Database["public"]["Enums"]["outcome_status"]
          priority: number
          risk_severity: Database["public"]["Enums"]["risk_severity"]
          saturation_group?: string | null
          scope: Database["public"]["Enums"]["rule_scope"]
          signal_core: string
          signal_value: number
          updated_at?: string | null
          valid_to: string
          version?: number | null
        }
        Update: {
          apply_context?: boolean | null
          change_reason?: string | null
          changed_by_job?: string | null
          contribution_lookback_days?: number | null
          created_at?: string | null
          description?: string | null
          effective_from?: string
          effective_until?: string | null
          event_type?: Database["public"]["Enums"]["event_type"]
          free_rider_threshold?: number | null
          history_id?: string
          history_recorded_at?: string
          id?: string
          intent_class?: Database["public"]["Enums"]["intent_class"] | null
          is_active?: boolean | null
          max_transaction_limit?: number | null
          min_contribution_rate?: number | null
          min_kyc_tier?: string | null
          outcome_status?: Database["public"]["Enums"]["outcome_status"]
          priority?: number
          risk_severity?: Database["public"]["Enums"]["risk_severity"]
          saturation_group?: string | null
          scope?: Database["public"]["Enums"]["rule_scope"]
          signal_core?: string
          signal_value?: number
          updated_at?: string | null
          valid_to?: string
          version?: number | null
        }
        Relationships: []
      }
      rule_execution_log: {
        Row: {
          context_band: Database["public"]["Enums"]["context_band_type"] | null
          contribution_rate_at_flag: number | null
          decision: Database["public"]["Enums"]["rule_decision"]
          event_id: string | null
          executed_at: string | null
          execution_note: string | null
          free_rider_flagged: boolean | null
          group_id: string | null
          group_leader_notified: boolean | null
          id: string
          idempotency_key: string | null
          intent_class: Database["public"]["Enums"]["intent_class"] | null
          kyc_blocked: boolean | null
          kyc_tier_at_execution: string | null
          outcome_id: string | null
          overridden: boolean | null
          overridden_at: string | null
          overridden_by: string | null
          override_reason: string | null
          payout_paused: boolean | null
          risk_severity: Database["public"]["Enums"]["risk_severity"]
          rule_id: string
          signal_core: string | null
          signal_value_fired: number | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          context_band?: Database["public"]["Enums"]["context_band_type"] | null
          contribution_rate_at_flag?: number | null
          decision: Database["public"]["Enums"]["rule_decision"]
          event_id?: string | null
          executed_at?: string | null
          execution_note?: string | null
          free_rider_flagged?: boolean | null
          group_id?: string | null
          group_leader_notified?: boolean | null
          id?: string
          idempotency_key?: string | null
          intent_class?: Database["public"]["Enums"]["intent_class"] | null
          kyc_blocked?: boolean | null
          kyc_tier_at_execution?: string | null
          outcome_id?: string | null
          overridden?: boolean | null
          overridden_at?: string | null
          overridden_by?: string | null
          override_reason?: string | null
          payout_paused?: boolean | null
          risk_severity?: Database["public"]["Enums"]["risk_severity"]
          rule_id: string
          signal_core?: string | null
          signal_value_fired?: number | null
          user_id: string
        }
        Update: {
          context_band?: Database["public"]["Enums"]["context_band_type"] | null
          contribution_rate_at_flag?: number | null
          decision?: Database["public"]["Enums"]["rule_decision"]
          event_id?: string | null
          executed_at?: string | null
          execution_note?: string | null
          free_rider_flagged?: boolean | null
          group_id?: string | null
          group_leader_notified?: boolean | null
          id?: string
          idempotency_key?: string | null
          intent_class?: Database["public"]["Enums"]["intent_class"] | null
          kyc_blocked?: boolean | null
          kyc_tier_at_execution?: string | null
          outcome_id?: string | null
          overridden?: boolean | null
          overridden_at?: string | null
          overridden_by?: string | null
          override_reason?: string | null
          payout_paused?: boolean | null
          risk_severity?: Database["public"]["Enums"]["risk_severity"]
          rule_id?: string
          signal_core?: string | null
          signal_value_fired?: number | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "rule_execution_log_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rule_execution_log_outcome_id_fkey"
            columns: ["outcome_id"]
            isOneToOne: false
            referencedRelation: "operational_outcomes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rule_execution_log_rule_id_fkey"
            columns: ["rule_id"]
            isOneToOne: false
            referencedRelation: "rule_definitions"
            referencedColumns: ["id"]
          },
        ]
      }
      sanctions_checks: {
        Row: {
          checked_at: string | null
          id: string
          provider: string | null
          result: string | null
          risk_level: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          checked_at?: string | null
          id?: string
          provider?: string | null
          result?: string | null
          risk_level?: string | null
          user_id?: string | null
        }
        Update: {
          checked_at?: string | null
          id?: string
          provider?: string | null
          result?: string | null
          risk_level?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sanctions_checks_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      scheduled_payments: {
        Row: {
          amount: number
          created_at: string
          description: string | null
          executed_at: string | null
          failure_reason: string | null
          id: string
          network: string
          payment_type: string
          phone: string
          scheduled_for: string
          status: string
          transaction_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          description?: string | null
          executed_at?: string | null
          failure_reason?: string | null
          id?: string
          network: string
          payment_type: string
          phone: string
          scheduled_for: string
          status?: string
          transaction_id?: string | null
          user_id: string
        }
        Update: {
          amount?: number
          created_at?: string
          description?: string | null
          executed_at?: string | null
          failure_reason?: string | null
          id?: string
          network?: string
          payment_type?: string
          phone?: string
          scheduled_for?: string
          status?: string
          transaction_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "scheduled_payments_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scheduled_payments_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      scheduler_runs: {
        Row: {
          completed_at: string | null
          duration_ms: number | null
          errors: Json | null
          id: string
          instance_id: string | null
          job_name: string
          started_at: string
          status: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          duration_ms?: number | null
          errors?: Json | null
          id?: string
          instance_id?: string | null
          job_name: string
          started_at?: string
          status?: string
        }
        Update: {
          completed_at?: string | null
          duration_ms?: number | null
          errors?: Json | null
          id?: string
          instance_id?: string | null
          job_name?: string
          started_at?: string
          status?: string
        }
        Relationships: []
      }
      sessions: {
        Row: {
          device_id: string | null
          expiry_time: string | null
          ip_address: string | null
          is_active: boolean | null
          location: string | null
          login_time: string | null
          session_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          device_id?: string | null
          expiry_time?: string | null
          ip_address?: string | null
          is_active?: boolean | null
          location?: string | null
          login_time?: string | null
          session_id?: string
          user_id: string
        }
        Update: {
          device_id?: string | null
          expiry_time?: string | null
          ip_address?: string | null
          is_active?: boolean | null
          location?: string | null
          login_time?: string | null
          session_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sessions_device_id_fkey"
            columns: ["device_id"]
            isOneToOne: false
            referencedRelation: "devices"
            referencedColumns: ["device_id"]
          },
          {
            foreignKeyName: "sessions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      settlement_batches: {
        Row: {
          batch_date: string
          created_at: string | null
          id: string
          metadata: Json | null
          status: string
          total_amount: number | null
          total_transactions: number | null
        }
        ComputedFields: never
        Insert: {
          batch_date: string
          created_at?: string | null
          id?: string
          metadata?: Json | null
          status: string
          total_amount?: number | null
          total_transactions?: number | null
        }
        Update: {
          batch_date?: string
          created_at?: string | null
          id?: string
          metadata?: Json | null
          status?: string
          total_amount?: number | null
          total_transactions?: number | null
        }
        Relationships: []
      }
      settlement_forecasts: {
        Row: {
          actual_received_time: string | null
          created_at: string | null
          currency: string | null
          expected_amount: number | null
          expected_time: string | null
          id: string
          source: string | null
          status: string | null
          transaction_id: string | null
        }
        ComputedFields: never
        Insert: {
          actual_received_time?: string | null
          created_at?: string | null
          currency?: string | null
          expected_amount?: number | null
          expected_time?: string | null
          id?: string
          source?: string | null
          status?: string | null
          transaction_id?: string | null
        }
        Update: {
          actual_received_time?: string | null
          created_at?: string | null
          currency?: string | null
          expected_amount?: number | null
          expected_time?: string | null
          id?: string
          source?: string | null
          status?: string | null
          transaction_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "settlement_forecasts_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      settlement_reserves: {
        Row: {
          amount: number
          created_at: string | null
          currency: string | null
          expires_at: string | null
          id: string
          locked: boolean | null
          purpose: string
          release_reason: string | null
          released_at: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string | null
          currency?: string | null
          expires_at?: string | null
          id?: string
          locked?: boolean | null
          purpose: string
          release_reason?: string | null
          released_at?: string | null
        }
        Update: {
          amount?: number
          created_at?: string | null
          currency?: string | null
          expires_at?: string | null
          id?: string
          locked?: boolean | null
          purpose?: string
          release_reason?: string | null
          released_at?: string | null
        }
        Relationships: []
      }
      settlement_states: {
        Row: {
          external_status: string | null
          final_state: string | null
          id: string
          internal_status: string
          last_checked_at: string | null
          metadata: Json | null
          transaction_id: string
        }
        ComputedFields: never
        Insert: {
          external_status?: string | null
          final_state?: string | null
          id?: string
          internal_status: string
          last_checked_at?: string | null
          metadata?: Json | null
          transaction_id: string
        }
        Update: {
          external_status?: string | null
          final_state?: string | null
          id?: string
          internal_status?: string
          last_checked_at?: string | null
          metadata?: Json | null
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "settlement_states_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: true
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_invitations: {
        Row: {
          accepted_at: string | null
          accepted_by: string | null
          created_at: string
          expires_at: string
          id: string
          invited_by: string
          invited_email: string
          position: string | null
          revoked_at: string | null
          revoked_by: string | null
          role_id: string
          status: string
          token_hash: string
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string | null
          accepted_by?: string | null
          created_at?: string
          expires_at: string
          id?: string
          invited_by: string
          invited_email: string
          position?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          role_id: string
          status?: string
          token_hash: string
        }
        Update: {
          accepted_at?: string | null
          accepted_by?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          invited_by?: string
          invited_email?: string
          position?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          role_id?: string
          status?: string
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_invitations_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "admin_roles"
            referencedColumns: ["id"]
          },
        ]
      }
      state_events: {
        Row: {
          created_at: string | null
          event_type: string
          from_state: string | null
          id: string
          message: string | null
          metadata: Json | null
          to_state: string | null
          triggered_by: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          event_type: string
          from_state?: string | null
          id?: string
          message?: string | null
          metadata?: Json | null
          to_state?: string | null
          triggered_by?: string | null
        }
        Update: {
          created_at?: string | null
          event_type?: string
          from_state?: string | null
          id?: string
          message?: string | null
          metadata?: Json | null
          to_state?: string | null
          triggered_by?: string | null
        }
        Relationships: []
      }
      state_history: {
        Row: {
          changed_by: string | null
          created_at: string | null
          duration_seconds: number | null
          from_state: string | null
          id: string
          metadata: Json | null
          reason: string | null
          to_state: string
        }
        ComputedFields: never
        Insert: {
          changed_by?: string | null
          created_at?: string | null
          duration_seconds?: number | null
          from_state?: string | null
          id?: string
          metadata?: Json | null
          reason?: string | null
          to_state: string
        }
        Update: {
          changed_by?: string | null
          created_at?: string | null
          duration_seconds?: number | null
          from_state?: string | null
          id?: string
          metadata?: Json | null
          reason?: string | null
          to_state?: string
        }
        Relationships: []
      }
      statement_requests: {
        Row: {
          account_id: string
          category: string
          completed_at: string | null
          end_date: string
          error_message: string | null
          expires_at: string | null
          file_iv: string | null
          file_path: string | null
          format: string
          id: string
          include_address: boolean
          include_balance: boolean
          password_protect: boolean
          requested_at: string
          start_date: string
          status: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          category?: string
          completed_at?: string | null
          end_date: string
          error_message?: string | null
          expires_at?: string | null
          file_iv?: string | null
          file_path?: string | null
          format: string
          id?: string
          include_address?: boolean
          include_balance?: boolean
          password_protect?: boolean
          requested_at?: string
          start_date: string
          status?: string
          user_id: string
        }
        Update: {
          account_id?: string
          category?: string
          completed_at?: string | null
          end_date?: string
          error_message?: string | null
          expires_at?: string | null
          file_iv?: string | null
          file_path?: string | null
          format?: string
          id?: string
          include_address?: boolean
          include_balance?: boolean
          password_protect?: boolean
          requested_at?: string
          start_date?: string
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "statement_requests_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "statement_requests_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      str_reports: {
        Row: {
          created_at: string
          details: Json | null
          id: string
          reason: string | null
          review_notes: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          risk_reference_id: string | null
          status: string | null
          submission_reference: string | null
          submitted_at: string | null
          submitted_by: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          details?: Json | null
          id?: string
          reason?: string | null
          review_notes?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          risk_reference_id?: string | null
          status?: string | null
          submission_reference?: string | null
          submitted_at?: string | null
          submitted_by?: string | null
          user_id?: string | null
        }
        Update: {
          created_at?: string
          details?: Json | null
          id?: string
          reason?: string | null
          review_notes?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          risk_reference_id?: string | null
          status?: string | null
          submission_reference?: string | null
          submitted_at?: string | null
          submitted_by?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      support_tickets: {
        Row: {
          assigned_to: string | null
          created_at: string | null
          description: string
          group_id: string | null
          id: string
          idempotency_key: string | null
          org_id: string
          priority: string | null
          status: string
          subject: string
          ticket_type: string
          transaction_id: string | null
          updated_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string | null
          created_at?: string | null
          description: string
          group_id?: string | null
          id?: string
          idempotency_key?: string | null
          org_id: string
          priority?: string | null
          status?: string
          subject: string
          ticket_type: string
          transaction_id?: string | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          assigned_to?: string | null
          created_at?: string | null
          description?: string
          group_id?: string | null
          id?: string
          idempotency_key?: string | null
          org_id?: string
          priority?: string | null
          status?: string
          subject?: string
          ticket_type?: string
          transaction_id?: string | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      system_events_aggregated: {
        Row: {
          created_at: string | null
          entity_id: string | null
          entity_type: string | null
          event_type: string
          id: string
          metadata: Json | null
          severity: string | null
          source_layer: number
          source_table: string | null
          status: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          entity_id?: string | null
          entity_type?: string | null
          event_type: string
          id?: string
          metadata?: Json | null
          severity?: string | null
          source_layer: number
          source_table?: string | null
          status?: string | null
        }
        Update: {
          created_at?: string | null
          entity_id?: string | null
          entity_type?: string | null
          event_type?: string
          id?: string
          metadata?: Json | null
          severity?: string | null
          source_layer?: number
          source_table?: string | null
          status?: string | null
        }
        Relationships: []
      }
      system_risk_clusters: {
        Row: {
          affected_entities: Json | null
          cluster_type: string
          confidence_score: number | null
          detection_reason: string | null
          first_detected_at: string | null
          id: string
          resolution_note: string | null
          resolved_at: string | null
          resolved_by: string | null
          risk_level: string | null
          status: string | null
        }
        ComputedFields: never
        Insert: {
          affected_entities?: Json | null
          cluster_type: string
          confidence_score?: number | null
          detection_reason?: string | null
          first_detected_at?: string | null
          id?: string
          resolution_note?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          risk_level?: string | null
          status?: string | null
        }
        Update: {
          affected_entities?: Json | null
          cluster_type?: string
          confidence_score?: number | null
          detection_reason?: string | null
          first_detected_at?: string | null
          id?: string
          resolution_note?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          risk_level?: string | null
          status?: string | null
        }
        Relationships: []
      }
      system_state: {
        Row: {
          changed_by: string | null
          created_at: string | null
          current_state: string
          id: string
          reason: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          changed_by?: string | null
          created_at?: string | null
          current_state: string
          id?: string
          reason?: string | null
          updated_at?: string | null
        }
        Update: {
          changed_by?: string | null
          created_at?: string | null
          current_state?: string
          id?: string
          reason?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      system_state_metrics: {
        Row: {
          active_alerts_count: number | null
          fraud_risk_score: number | null
          global_health_score: number | null
          id: string
          infrastructure_health_score: number | null
          last_updated_at: string | null
          ledger_integrity_score: number | null
          reconciliation_score: number | null
          transaction_success_rate: number | null
        }
        ComputedFields: never
        Insert: {
          active_alerts_count?: number | null
          fraud_risk_score?: number | null
          global_health_score?: number | null
          id?: string
          infrastructure_health_score?: number | null
          last_updated_at?: string | null
          ledger_integrity_score?: number | null
          reconciliation_score?: number | null
          transaction_success_rate?: number | null
        }
        Update: {
          active_alerts_count?: number | null
          fraud_risk_score?: number | null
          global_health_score?: number | null
          id?: string
          infrastructure_health_score?: number | null
          last_updated_at?: string | null
          ledger_integrity_score?: number | null
          reconciliation_score?: number | null
          transaction_success_rate?: number | null
        }
        Relationships: []
      }
      test_origin_policy: {
        Row: {
          allow_test_origin: boolean
          changed_at: string
          id: boolean
          note: string | null
        }
        ComputedFields: never
        Insert: {
          allow_test_origin?: boolean
          changed_at?: string
          id?: boolean
          note?: string | null
        }
        Update: {
          allow_test_origin?: boolean
          changed_at?: string
          id?: boolean
          note?: string | null
        }
        Relationships: []
      }
      ticket_attachments: {
        Row: {
          created_at: string | null
          file_type: string | null
          file_url: string
          id: string
          org_id: string
          ticket_id: string
          uploaded_by: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          file_type?: string | null
          file_url: string
          id?: string
          org_id: string
          ticket_id: string
          uploaded_by?: string | null
        }
        Update: {
          created_at?: string | null
          file_type?: string | null
          file_url?: string
          id?: string
          org_id?: string
          ticket_id?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ticket_attachments_ticket_id_fkey"
            columns: ["ticket_id"]
            isOneToOne: false
            referencedRelation: "support_tickets"
            referencedColumns: ["id"]
          },
        ]
      }
      ticket_escalations: {
        Row: {
          created_at: string | null
          escalated_by: string | null
          from_team: string | null
          id: string
          org_id: string
          reason: string | null
          ticket_id: string
          to_team: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          escalated_by?: string | null
          from_team?: string | null
          id?: string
          org_id: string
          reason?: string | null
          ticket_id: string
          to_team?: string | null
        }
        Update: {
          created_at?: string | null
          escalated_by?: string | null
          from_team?: string | null
          id?: string
          org_id?: string
          reason?: string | null
          ticket_id?: string
          to_team?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ticket_escalations_ticket_id_fkey"
            columns: ["ticket_id"]
            isOneToOne: false
            referencedRelation: "support_tickets"
            referencedColumns: ["id"]
          },
        ]
      }
      ticket_messages: {
        Row: {
          created_at: string | null
          id: string
          message: string
          org_id: string
          sender_id: string
          sender_type: string
          ticket_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          id?: string
          message: string
          org_id: string
          sender_id: string
          sender_type: string
          ticket_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          message?: string
          org_id?: string
          sender_id?: string
          sender_type?: string
          ticket_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ticket_messages_ticket_id_fkey"
            columns: ["ticket_id"]
            isOneToOne: false
            referencedRelation: "support_tickets"
            referencedColumns: ["id"]
          },
        ]
      }
      transaction_admin_audit: {
        Row: {
          action: string
          created_at: string | null
          flagged: boolean | null
          id: string
          metadata: Json | null
          org_id: string
          risk_score: number | null
          status: string | null
          transaction_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          created_at?: string | null
          flagged?: boolean | null
          id?: string
          metadata?: Json | null
          org_id: string
          risk_score?: number | null
          status?: string | null
          transaction_id: string
        }
        Update: {
          action?: string
          created_at?: string | null
          flagged?: boolean | null
          id?: string
          metadata?: Json | null
          org_id?: string
          risk_score?: number | null
          status?: string | null
          transaction_id?: string
        }
        Relationships: []
      }
      transaction_attempts: {
        Row: {
          attempt_number: number
          created_at: string | null
          error_code: string | null
          error_message: string | null
          id: string
          metadata: Json | null
          status: Database["public"]["Enums"]["attempt_status"]
          transaction_id: string
        }
        ComputedFields: never
        Insert: {
          attempt_number: number
          created_at?: string | null
          error_code?: string | null
          error_message?: string | null
          id?: string
          metadata?: Json | null
          status?: Database["public"]["Enums"]["attempt_status"]
          transaction_id: string
        }
        Update: {
          attempt_number?: number
          created_at?: string | null
          error_code?: string | null
          error_message?: string | null
          id?: string
          metadata?: Json | null
          status?: Database["public"]["Enums"]["attempt_status"]
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "transaction_attempts_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      transaction_authorisations: {
        Row: {
          authorised_at: string | null
          challenge: string
          consumed_at: string | null
          created_at: string
          device_id: string
          expires_at: string
          id: string
          idempotency_key: string
          method: string | null
          payload_hash: string
          purpose: string
          session_id: string
          status: string
          tx_pin_version: number | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          authorised_at?: string | null
          challenge: string
          consumed_at?: string | null
          created_at?: string
          device_id: string
          expires_at: string
          id?: string
          idempotency_key: string
          method?: string | null
          payload_hash: string
          purpose: string
          session_id: string
          status?: string
          tx_pin_version?: number | null
          user_id: string
        }
        Update: {
          authorised_at?: string | null
          challenge?: string
          consumed_at?: string | null
          created_at?: string
          device_id?: string
          expires_at?: string
          id?: string
          idempotency_key?: string
          method?: string | null
          payload_hash?: string
          purpose?: string
          session_id?: string
          status?: string
          tx_pin_version?: number | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "transaction_authorisations_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      transaction_biometric_keys: {
        Row: {
          created_at: string
          device_id: string
          id: string
          platform: string
          public_key: string
          revoked_at: string | null
          revoked_reason: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          device_id: string
          id?: string
          platform: string
          public_key: string
          revoked_at?: string | null
          revoked_reason?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          device_id?: string
          id?: string
          platform?: string
          public_key?: string
          revoked_at?: string | null
          revoked_reason?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "transaction_biometric_keys_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      transaction_reversals: {
        Row: {
          created_at: string | null
          id: string
          org_id: string
          reason: string | null
          reversal_state_after: Json | null
          reversal_state_before: Json | null
          reversed_by: string | null
          transaction_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          id?: string
          org_id: string
          reason?: string | null
          reversal_state_after?: Json | null
          reversal_state_before?: Json | null
          reversed_by?: string | null
          transaction_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          org_id?: string
          reason?: string | null
          reversal_state_after?: Json | null
          reversal_state_before?: Json | null
          reversed_by?: string | null
          transaction_id?: string
        }
        Relationships: []
      }
      transactions: {
        Row: {
          actor_id: string | null
          created_at: string | null
          currency: string
          id: string
          idempotency_key: string | null
          initiated_by: string | null
          is_test_origin: boolean
          metadata: Json | null
          origin: string | null
          reference: string | null
          settlement_batch_id: string | null
          status: Database["public"]["Enums"]["transaction_status"]
          total_amount: number
          transaction_type: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          created_at?: string | null
          currency?: string
          id?: string
          idempotency_key?: string | null
          initiated_by?: string | null
          is_test_origin?: boolean
          metadata?: Json | null
          origin?: string | null
          reference?: string | null
          settlement_batch_id?: string | null
          status?: Database["public"]["Enums"]["transaction_status"]
          total_amount: number
          transaction_type: string
          updated_at?: string | null
        }
        Update: {
          actor_id?: string | null
          created_at?: string | null
          currency?: string
          id?: string
          idempotency_key?: string | null
          initiated_by?: string | null
          is_test_origin?: boolean
          metadata?: Json | null
          origin?: string | null
          reference?: string | null
          settlement_batch_id?: string | null
          status?: Database["public"]["Enums"]["transaction_status"]
          total_amount?: number
          transaction_type?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "transactions_settlement_batch_id_fkey"
            columns: ["settlement_batch_id"]
            isOneToOne: false
            referencedRelation: "settlement_batches"
            referencedColumns: ["id"]
          },
        ]
      }
      treasury_accounts: {
        Row: {
          account_type: string
          balance: number
          created_at: string | null
          currency: string | null
          id: string
          metadata: Json | null
          provider: string | null
          provider_account_reference: string | null
          status: string | null
        }
        ComputedFields: never
        Insert: {
          account_type: string
          balance?: number
          created_at?: string | null
          currency?: string | null
          id?: string
          metadata?: Json | null
          provider?: string | null
          provider_account_reference?: string | null
          status?: string | null
        }
        Update: {
          account_type?: string
          balance?: number
          created_at?: string | null
          currency?: string | null
          id?: string
          metadata?: Json | null
          provider?: string | null
          provider_account_reference?: string | null
          status?: string | null
        }
        Relationships: []
      }
      treasury_event_outbox: {
        Row: {
          amount: number
          attempts: number
          blocked_since: string | null
          claim_token: string | null
          claimed_by: string | null
          claimed_until: string | null
          created_at: string
          event_id: string | null
          event_type: string
          failure_class: string | null
          id: string
          last_error: string | null
          last_reset_by: string | null
          last_reset_reason: string | null
          mirror_state: string
          next_attempt_at: string
          processed_at: string | null
          reference_id: string | null
          reference_type: string
          reset_count: number
          reverses_event_id: string | null
          source: string
          status: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          attempts?: number
          blocked_since?: string | null
          claim_token?: string | null
          claimed_by?: string | null
          claimed_until?: string | null
          created_at?: string
          event_id?: string | null
          event_type: string
          failure_class?: string | null
          id?: string
          last_error?: string | null
          last_reset_by?: string | null
          last_reset_reason?: string | null
          mirror_state?: string
          next_attempt_at?: string
          processed_at?: string | null
          reference_id?: string | null
          reference_type?: string
          reset_count?: number
          reverses_event_id?: string | null
          source?: string
          status?: string
        }
        Update: {
          amount?: number
          attempts?: number
          blocked_since?: string | null
          claim_token?: string | null
          claimed_by?: string | null
          claimed_until?: string | null
          created_at?: string
          event_id?: string | null
          event_type?: string
          failure_class?: string | null
          id?: string
          last_error?: string | null
          last_reset_by?: string | null
          last_reset_reason?: string | null
          mirror_state?: string
          next_attempt_at?: string
          processed_at?: string | null
          reference_id?: string | null
          reference_type?: string
          reset_count?: number
          reverses_event_id?: string | null
          source?: string
          status?: string
        }
        Relationships: []
      }
      treasury_outbox_resets: {
        Row: {
          actor: string
          id: string
          outbox_id: string
          previous_error: string | null
          previous_failure_class: string | null
          reason: string
          reset_at: string
        }
        ComputedFields: never
        Insert: {
          actor: string
          id?: string
          outbox_id: string
          previous_error?: string | null
          previous_failure_class?: string | null
          reason: string
          reset_at?: string
        }
        Update: {
          actor?: string
          id?: string
          outbox_id?: string
          previous_error?: string | null
          previous_failure_class?: string | null
          reason?: string
          reset_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "treasury_outbox_resets_outbox_id_fkey"
            columns: ["outbox_id"]
            isOneToOne: false
            referencedRelation: "treasury_event_outbox"
            referencedColumns: ["id"]
          },
        ]
      }
      treasury_snapshots: {
        Row: {
          available_funds: number
          available_liquidity: number | null
          created_at: string | null
          id: string
          liquidity_ratio: number | null
          org_id: string
          pending_withdrawals: number
          reserved_funds: number
        }
        ComputedFields: never
        Insert: {
          available_funds?: number
          available_liquidity?: number | null
          created_at?: string | null
          id?: string
          liquidity_ratio?: number | null
          org_id: string
          pending_withdrawals?: number
          reserved_funds?: number
        }
        Update: {
          available_funds?: number
          available_liquidity?: number | null
          created_at?: string | null
          id?: string
          liquidity_ratio?: number | null
          org_id?: string
          pending_withdrawals?: number
          reserved_funds?: number
        }
        Relationships: []
      }
      trust_engine: {
        Row: {
          account_age_days: number | null
          behavioral_diversity_met: boolean | null
          behavioral_score: number | null
          behavioral_weight: number | null
          capacity_score: number | null
          capacity_weight: number | null
          chiuba_trust_score: number | null
          circle_multiplier: number | null
          clean_cycles_after_failure: number | null
          cold_start_cleared_at: string | null
          computation_version: number | null
          computed_at: string | null
          confidence_band:
            | Database["public"]["Enums"]["confidence_band_type"]
            | null
          confidence_score: number | null
          created_at: string | null
          cross_context_bonus: number | null
          cross_context_score: number | null
          diminishing_returns_active: boolean | null
          display_band: Database["public"]["Enums"]["display_band_type"] | null
          display_maturity:
            | Database["public"]["Enums"]["display_maturity_type"]
            | null
          display_message: string | null
          display_score: number | null
          early_payout: boolean | null
          ef_debt_penalty_events_applied: number
          ef_debt_penalty_total: number
          emergency_access: boolean | null
          emergency_loan_limit: number | null
          fraud_review_reason: string | null
          fraud_review_triggered: boolean | null
          group_limit: number | null
          group_savings_stable: boolean | null
          id: string
          idempotency_key: string | null
          in_recovery_mode: boolean | null
          inflow_rhythm_stable: boolean | null
          input_capacity_score: number | null
          input_cashflow_stability: number | null
          input_consistency: number | null
          input_decayed_behavior: number | null
          input_financial_strength: number | null
          input_frequency: number | null
          input_inflow_rhythm: number | null
          input_predictability: number | null
          input_ratios: number | null
          input_recovery: number | null
          input_stability: number | null
          input_streaks: number | null
          input_volatility: number | null
          inputs_snapshot: Json | null
          is_cold_start: boolean | null
          maturity_stage:
            | Database["public"]["Enums"]["maturity_stage_type"]
            | null
          maturity_stage_duration: number | null
          maturity_stage_entered_at: string | null
          maturity_unlocked_score: number | null
          max_rise_180_days: number | null
          max_rise_30_days: number | null
          max_rise_365_days: number | null
          max_rise_90_days: number | null
          max_single_drop: number | null
          minimum_circles_completed: boolean | null
          minimum_inputs_reached: boolean | null
          prediction_basis:
            | Database["public"]["Enums"]["prediction_basis_type"]
            | null
          previous_trust_score: number | null
          raw_trust_score: number | null
          recovery_cap: number | null
          recovery_mode_entered_at: string | null
          reliability_prediction: number | null
          risk_review_triggered: boolean | null
          risk_state: Database["public"]["Enums"]["risk_state_type"] | null
          score_delta: number | null
          score_trend: Database["public"]["Enums"]["score_trend_type"] | null
          score_velocity: number | null
          score_velocity_cap: number | null
          severe_violation: boolean | null
          severe_violation_at: string | null
          total_circles_completed: number | null
          trust_band: Database["public"]["Enums"]["trust_band_type"] | null
          trust_model_version: number | null
          updated_at: string | null
          user_id: string
          utilities_stable: boolean | null
          velocity_cap_hit: boolean | null
          weekly_limit: number | null
          window_end: string
          window_start: string
          window_type: Database["public"]["Enums"]["window_type"]
        }
        ComputedFields: never
        Insert: {
          account_age_days?: number | null
          behavioral_diversity_met?: boolean | null
          behavioral_score?: number | null
          behavioral_weight?: number | null
          capacity_score?: number | null
          capacity_weight?: number | null
          chiuba_trust_score?: number | null
          circle_multiplier?: number | null
          clean_cycles_after_failure?: number | null
          cold_start_cleared_at?: string | null
          computation_version?: number | null
          computed_at?: string | null
          confidence_band?:
            | Database["public"]["Enums"]["confidence_band_type"]
            | null
          confidence_score?: number | null
          created_at?: string | null
          cross_context_bonus?: number | null
          cross_context_score?: number | null
          diminishing_returns_active?: boolean | null
          display_band?: Database["public"]["Enums"]["display_band_type"] | null
          display_maturity?:
            | Database["public"]["Enums"]["display_maturity_type"]
            | null
          display_message?: string | null
          display_score?: number | null
          early_payout?: boolean | null
          ef_debt_penalty_events_applied?: number
          ef_debt_penalty_total?: number
          emergency_access?: boolean | null
          emergency_loan_limit?: number | null
          fraud_review_reason?: string | null
          fraud_review_triggered?: boolean | null
          group_limit?: number | null
          group_savings_stable?: boolean | null
          id?: string
          idempotency_key?: string | null
          in_recovery_mode?: boolean | null
          inflow_rhythm_stable?: boolean | null
          input_capacity_score?: number | null
          input_cashflow_stability?: number | null
          input_consistency?: number | null
          input_decayed_behavior?: number | null
          input_financial_strength?: number | null
          input_frequency?: number | null
          input_inflow_rhythm?: number | null
          input_predictability?: number | null
          input_ratios?: number | null
          input_recovery?: number | null
          input_stability?: number | null
          input_streaks?: number | null
          input_volatility?: number | null
          inputs_snapshot?: Json | null
          is_cold_start?: boolean | null
          maturity_stage?:
            | Database["public"]["Enums"]["maturity_stage_type"]
            | null
          maturity_stage_duration?: number | null
          maturity_stage_entered_at?: string | null
          maturity_unlocked_score?: number | null
          max_rise_180_days?: number | null
          max_rise_30_days?: number | null
          max_rise_365_days?: number | null
          max_rise_90_days?: number | null
          max_single_drop?: number | null
          minimum_circles_completed?: boolean | null
          minimum_inputs_reached?: boolean | null
          prediction_basis?:
            | Database["public"]["Enums"]["prediction_basis_type"]
            | null
          previous_trust_score?: number | null
          raw_trust_score?: number | null
          recovery_cap?: number | null
          recovery_mode_entered_at?: string | null
          reliability_prediction?: number | null
          risk_review_triggered?: boolean | null
          risk_state?: Database["public"]["Enums"]["risk_state_type"] | null
          score_delta?: number | null
          score_trend?: Database["public"]["Enums"]["score_trend_type"] | null
          score_velocity?: number | null
          score_velocity_cap?: number | null
          severe_violation?: boolean | null
          severe_violation_at?: string | null
          total_circles_completed?: number | null
          trust_band?: Database["public"]["Enums"]["trust_band_type"] | null
          trust_model_version?: number | null
          updated_at?: string | null
          user_id: string
          utilities_stable?: boolean | null
          velocity_cap_hit?: boolean | null
          weekly_limit?: number | null
          window_end: string
          window_start: string
          window_type: Database["public"]["Enums"]["window_type"]
        }
        Update: {
          account_age_days?: number | null
          behavioral_diversity_met?: boolean | null
          behavioral_score?: number | null
          behavioral_weight?: number | null
          capacity_score?: number | null
          capacity_weight?: number | null
          chiuba_trust_score?: number | null
          circle_multiplier?: number | null
          clean_cycles_after_failure?: number | null
          cold_start_cleared_at?: string | null
          computation_version?: number | null
          computed_at?: string | null
          confidence_band?:
            | Database["public"]["Enums"]["confidence_band_type"]
            | null
          confidence_score?: number | null
          created_at?: string | null
          cross_context_bonus?: number | null
          cross_context_score?: number | null
          diminishing_returns_active?: boolean | null
          display_band?: Database["public"]["Enums"]["display_band_type"] | null
          display_maturity?:
            | Database["public"]["Enums"]["display_maturity_type"]
            | null
          display_message?: string | null
          display_score?: number | null
          early_payout?: boolean | null
          ef_debt_penalty_events_applied?: number
          ef_debt_penalty_total?: number
          emergency_access?: boolean | null
          emergency_loan_limit?: number | null
          fraud_review_reason?: string | null
          fraud_review_triggered?: boolean | null
          group_limit?: number | null
          group_savings_stable?: boolean | null
          id?: string
          idempotency_key?: string | null
          in_recovery_mode?: boolean | null
          inflow_rhythm_stable?: boolean | null
          input_capacity_score?: number | null
          input_cashflow_stability?: number | null
          input_consistency?: number | null
          input_decayed_behavior?: number | null
          input_financial_strength?: number | null
          input_frequency?: number | null
          input_inflow_rhythm?: number | null
          input_predictability?: number | null
          input_ratios?: number | null
          input_recovery?: number | null
          input_stability?: number | null
          input_streaks?: number | null
          input_volatility?: number | null
          inputs_snapshot?: Json | null
          is_cold_start?: boolean | null
          maturity_stage?:
            | Database["public"]["Enums"]["maturity_stage_type"]
            | null
          maturity_stage_duration?: number | null
          maturity_stage_entered_at?: string | null
          maturity_unlocked_score?: number | null
          max_rise_180_days?: number | null
          max_rise_30_days?: number | null
          max_rise_365_days?: number | null
          max_rise_90_days?: number | null
          max_single_drop?: number | null
          minimum_circles_completed?: boolean | null
          minimum_inputs_reached?: boolean | null
          prediction_basis?:
            | Database["public"]["Enums"]["prediction_basis_type"]
            | null
          previous_trust_score?: number | null
          raw_trust_score?: number | null
          recovery_cap?: number | null
          recovery_mode_entered_at?: string | null
          reliability_prediction?: number | null
          risk_review_triggered?: boolean | null
          risk_state?: Database["public"]["Enums"]["risk_state_type"] | null
          score_delta?: number | null
          score_trend?: Database["public"]["Enums"]["score_trend_type"] | null
          score_velocity?: number | null
          score_velocity_cap?: number | null
          severe_violation?: boolean | null
          severe_violation_at?: string | null
          total_circles_completed?: number | null
          trust_band?: Database["public"]["Enums"]["trust_band_type"] | null
          trust_model_version?: number | null
          updated_at?: string | null
          user_id?: string
          utilities_stable?: boolean | null
          velocity_cap_hit?: boolean | null
          weekly_limit?: number | null
          window_end?: string
          window_start?: string
          window_type?: Database["public"]["Enums"]["window_type"]
        }
        Relationships: []
      }
      trust_engine_history: {
        Row: {
          account_age_days: number | null
          behavioral_diversity_met: boolean | null
          behavioral_score: number | null
          behavioral_weight: number | null
          capacity_score: number | null
          capacity_weight: number | null
          change_reason: string | null
          changed_by_job: string | null
          chiuba_trust_score: number | null
          circle_multiplier: number | null
          clean_cycles_after_failure: number | null
          cold_start_cleared_at: string | null
          computation_version: number | null
          computed_at: string | null
          confidence_band:
            | Database["public"]["Enums"]["confidence_band_type"]
            | null
          confidence_score: number | null
          created_at: string | null
          cross_context_bonus: number | null
          cross_context_score: number | null
          diminishing_returns_active: boolean | null
          display_band: Database["public"]["Enums"]["display_band_type"] | null
          display_maturity:
            | Database["public"]["Enums"]["display_maturity_type"]
            | null
          display_message: string | null
          display_score: number | null
          early_payout: boolean | null
          ef_debt_penalty_events_applied: number
          ef_debt_penalty_total: number
          emergency_access: boolean | null
          emergency_loan_limit: number | null
          fraud_review_reason: string | null
          fraud_review_triggered: boolean | null
          group_limit: number | null
          group_savings_stable: boolean | null
          history_id: string
          history_recorded_at: string
          id: string
          idempotency_key: string | null
          in_recovery_mode: boolean | null
          inflow_rhythm_stable: boolean | null
          input_capacity_score: number | null
          input_cashflow_stability: number | null
          input_consistency: number | null
          input_decayed_behavior: number | null
          input_financial_strength: number | null
          input_frequency: number | null
          input_inflow_rhythm: number | null
          input_predictability: number | null
          input_ratios: number | null
          input_recovery: number | null
          input_stability: number | null
          input_streaks: number | null
          input_volatility: number | null
          inputs_snapshot: Json | null
          is_cold_start: boolean | null
          maturity_stage:
            | Database["public"]["Enums"]["maturity_stage_type"]
            | null
          maturity_stage_duration: number | null
          maturity_stage_entered_at: string | null
          maturity_unlocked_score: number | null
          max_rise_180_days: number | null
          max_rise_30_days: number | null
          max_rise_365_days: number | null
          max_rise_90_days: number | null
          max_single_drop: number | null
          minimum_circles_completed: boolean | null
          minimum_inputs_reached: boolean | null
          prediction_basis:
            | Database["public"]["Enums"]["prediction_basis_type"]
            | null
          previous_trust_score: number | null
          raw_trust_score: number | null
          recovery_cap: number | null
          recovery_mode_entered_at: string | null
          reliability_prediction: number | null
          risk_review_triggered: boolean | null
          risk_state: Database["public"]["Enums"]["risk_state_type"] | null
          score_delta: number | null
          score_trend: Database["public"]["Enums"]["score_trend_type"] | null
          score_velocity: number | null
          score_velocity_cap: number | null
          severe_violation: boolean | null
          severe_violation_at: string | null
          total_circles_completed: number | null
          trust_band: Database["public"]["Enums"]["trust_band_type"] | null
          trust_model_version: number | null
          updated_at: string | null
          user_id: string
          utilities_stable: boolean | null
          valid_from: string
          valid_to: string
          velocity_cap_hit: boolean | null
          weekly_limit: number | null
          window_end: string
          window_start: string
          window_type: Database["public"]["Enums"]["window_type"]
        }
        ComputedFields: never
        Insert: {
          account_age_days?: number | null
          behavioral_diversity_met?: boolean | null
          behavioral_score?: number | null
          behavioral_weight?: number | null
          capacity_score?: number | null
          capacity_weight?: number | null
          change_reason?: string | null
          changed_by_job?: string | null
          chiuba_trust_score?: number | null
          circle_multiplier?: number | null
          clean_cycles_after_failure?: number | null
          cold_start_cleared_at?: string | null
          computation_version?: number | null
          computed_at?: string | null
          confidence_band?:
            | Database["public"]["Enums"]["confidence_band_type"]
            | null
          confidence_score?: number | null
          created_at?: string | null
          cross_context_bonus?: number | null
          cross_context_score?: number | null
          diminishing_returns_active?: boolean | null
          display_band?: Database["public"]["Enums"]["display_band_type"] | null
          display_maturity?:
            | Database["public"]["Enums"]["display_maturity_type"]
            | null
          display_message?: string | null
          display_score?: number | null
          early_payout?: boolean | null
          ef_debt_penalty_events_applied?: number
          ef_debt_penalty_total?: number
          emergency_access?: boolean | null
          emergency_loan_limit?: number | null
          fraud_review_reason?: string | null
          fraud_review_triggered?: boolean | null
          group_limit?: number | null
          group_savings_stable?: boolean | null
          history_id?: string
          history_recorded_at?: string
          id: string
          idempotency_key?: string | null
          in_recovery_mode?: boolean | null
          inflow_rhythm_stable?: boolean | null
          input_capacity_score?: number | null
          input_cashflow_stability?: number | null
          input_consistency?: number | null
          input_decayed_behavior?: number | null
          input_financial_strength?: number | null
          input_frequency?: number | null
          input_inflow_rhythm?: number | null
          input_predictability?: number | null
          input_ratios?: number | null
          input_recovery?: number | null
          input_stability?: number | null
          input_streaks?: number | null
          input_volatility?: number | null
          inputs_snapshot?: Json | null
          is_cold_start?: boolean | null
          maturity_stage?:
            | Database["public"]["Enums"]["maturity_stage_type"]
            | null
          maturity_stage_duration?: number | null
          maturity_stage_entered_at?: string | null
          maturity_unlocked_score?: number | null
          max_rise_180_days?: number | null
          max_rise_30_days?: number | null
          max_rise_365_days?: number | null
          max_rise_90_days?: number | null
          max_single_drop?: number | null
          minimum_circles_completed?: boolean | null
          minimum_inputs_reached?: boolean | null
          prediction_basis?:
            | Database["public"]["Enums"]["prediction_basis_type"]
            | null
          previous_trust_score?: number | null
          raw_trust_score?: number | null
          recovery_cap?: number | null
          recovery_mode_entered_at?: string | null
          reliability_prediction?: number | null
          risk_review_triggered?: boolean | null
          risk_state?: Database["public"]["Enums"]["risk_state_type"] | null
          score_delta?: number | null
          score_trend?: Database["public"]["Enums"]["score_trend_type"] | null
          score_velocity?: number | null
          score_velocity_cap?: number | null
          severe_violation?: boolean | null
          severe_violation_at?: string | null
          total_circles_completed?: number | null
          trust_band?: Database["public"]["Enums"]["trust_band_type"] | null
          trust_model_version?: number | null
          updated_at?: string | null
          user_id: string
          utilities_stable?: boolean | null
          valid_from: string
          valid_to: string
          velocity_cap_hit?: boolean | null
          weekly_limit?: number | null
          window_end: string
          window_start: string
          window_type: Database["public"]["Enums"]["window_type"]
        }
        Update: {
          account_age_days?: number | null
          behavioral_diversity_met?: boolean | null
          behavioral_score?: number | null
          behavioral_weight?: number | null
          capacity_score?: number | null
          capacity_weight?: number | null
          change_reason?: string | null
          changed_by_job?: string | null
          chiuba_trust_score?: number | null
          circle_multiplier?: number | null
          clean_cycles_after_failure?: number | null
          cold_start_cleared_at?: string | null
          computation_version?: number | null
          computed_at?: string | null
          confidence_band?:
            | Database["public"]["Enums"]["confidence_band_type"]
            | null
          confidence_score?: number | null
          created_at?: string | null
          cross_context_bonus?: number | null
          cross_context_score?: number | null
          diminishing_returns_active?: boolean | null
          display_band?: Database["public"]["Enums"]["display_band_type"] | null
          display_maturity?:
            | Database["public"]["Enums"]["display_maturity_type"]
            | null
          display_message?: string | null
          display_score?: number | null
          early_payout?: boolean | null
          ef_debt_penalty_events_applied?: number
          ef_debt_penalty_total?: number
          emergency_access?: boolean | null
          emergency_loan_limit?: number | null
          fraud_review_reason?: string | null
          fraud_review_triggered?: boolean | null
          group_limit?: number | null
          group_savings_stable?: boolean | null
          history_id?: string
          history_recorded_at?: string
          id?: string
          idempotency_key?: string | null
          in_recovery_mode?: boolean | null
          inflow_rhythm_stable?: boolean | null
          input_capacity_score?: number | null
          input_cashflow_stability?: number | null
          input_consistency?: number | null
          input_decayed_behavior?: number | null
          input_financial_strength?: number | null
          input_frequency?: number | null
          input_inflow_rhythm?: number | null
          input_predictability?: number | null
          input_ratios?: number | null
          input_recovery?: number | null
          input_stability?: number | null
          input_streaks?: number | null
          input_volatility?: number | null
          inputs_snapshot?: Json | null
          is_cold_start?: boolean | null
          maturity_stage?:
            | Database["public"]["Enums"]["maturity_stage_type"]
            | null
          maturity_stage_duration?: number | null
          maturity_stage_entered_at?: string | null
          maturity_unlocked_score?: number | null
          max_rise_180_days?: number | null
          max_rise_30_days?: number | null
          max_rise_365_days?: number | null
          max_rise_90_days?: number | null
          max_single_drop?: number | null
          minimum_circles_completed?: boolean | null
          minimum_inputs_reached?: boolean | null
          prediction_basis?:
            | Database["public"]["Enums"]["prediction_basis_type"]
            | null
          previous_trust_score?: number | null
          raw_trust_score?: number | null
          recovery_cap?: number | null
          recovery_mode_entered_at?: string | null
          reliability_prediction?: number | null
          risk_review_triggered?: boolean | null
          risk_state?: Database["public"]["Enums"]["risk_state_type"] | null
          score_delta?: number | null
          score_trend?: Database["public"]["Enums"]["score_trend_type"] | null
          score_velocity?: number | null
          score_velocity_cap?: number | null
          severe_violation?: boolean | null
          severe_violation_at?: string | null
          total_circles_completed?: number | null
          trust_band?: Database["public"]["Enums"]["trust_band_type"] | null
          trust_model_version?: number | null
          updated_at?: string | null
          user_id?: string
          utilities_stable?: boolean | null
          valid_from?: string
          valid_to?: string
          velocity_cap_hit?: boolean | null
          weekly_limit?: number | null
          window_end?: string
          window_start?: string
          window_type?: Database["public"]["Enums"]["window_type"]
        }
        Relationships: []
      }
      trust_intelligence: {
        Row: {
          confidence_score: number | null
          created_at: string | null
          driver_type: string | null
          id: string
          insight: string | null
          org_id: string
          region: string | null
        }
        ComputedFields: never
        Insert: {
          confidence_score?: number | null
          created_at?: string | null
          driver_type?: string | null
          id?: string
          insight?: string | null
          org_id: string
          region?: string | null
        }
        Update: {
          confidence_score?: number | null
          created_at?: string | null
          driver_type?: string | null
          id?: string
          insight?: string | null
          org_id?: string
          region?: string | null
        }
        Relationships: []
      }
      trust_metrics: {
        Row: {
          created_at: string | null
          date_bucket: string
          id: string
          org_id: string
          region: string | null
          trust_change: number | null
          trust_score: number | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          date_bucket: string
          id?: string
          org_id: string
          region?: string | null
          trust_change?: number | null
          trust_score?: number | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          date_bucket?: string
          id?: string
          org_id?: string
          region?: string | null
          trust_change?: number | null
          trust_score?: number | null
          user_id?: string
        }
        Relationships: []
      }
      user_admin_state: {
        Row: {
          freeze_reason: string | null
          id: string
          org_id: string
          status: string
          updated_at: string | null
          updated_by: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          freeze_reason?: string | null
          id?: string
          org_id: string
          status?: string
          updated_at?: string | null
          updated_by?: string | null
          user_id: string
        }
        Update: {
          freeze_reason?: string | null
          id?: string
          org_id?: string
          status?: string
          updated_at?: string | null
          updated_by?: string | null
          user_id?: string
        }
        Relationships: []
      }
      user_intelligence: {
        Row: {
          confidence_score: number | null
          created_at: string | null
          id: string
          insight: string | null
          insight_type: string | null
          org_id: string
        }
        ComputedFields: never
        Insert: {
          confidence_score?: number | null
          created_at?: string | null
          id?: string
          insight?: string | null
          insight_type?: string | null
          org_id: string
        }
        Update: {
          confidence_score?: number | null
          created_at?: string | null
          id?: string
          insight?: string | null
          insight_type?: string | null
          org_id?: string
        }
        Relationships: []
      }
      user_metrics: {
        Row: {
          acquisition_channel: string | null
          active_users: number | null
          activity_definition_version: number
          churned_users: number | null
          created_at: string | null
          date_bucket: string
          group_active_users: number | null
          id: string
          new_users: number | null
          onboarding_abandoned: number | null
          onboarding_completed: number | null
          org_id: string
        }
        ComputedFields: never
        Insert: {
          acquisition_channel?: string | null
          active_users?: number | null
          activity_definition_version?: number
          churned_users?: number | null
          created_at?: string | null
          date_bucket: string
          group_active_users?: number | null
          id?: string
          new_users?: number | null
          onboarding_abandoned?: number | null
          onboarding_completed?: number | null
          org_id: string
        }
        Update: {
          acquisition_channel?: string | null
          active_users?: number | null
          activity_definition_version?: number
          churned_users?: number | null
          created_at?: string | null
          date_bucket?: string
          group_active_users?: number | null
          id?: string
          new_users?: number | null
          onboarding_abandoned?: number | null
          onboarding_completed?: number | null
          org_id?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          role_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          role_id: string
          user_id: string
        }
        Update: {
          role_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_roles_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["role_id"]
          },
          {
            foreignKeyName: "user_roles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      users: {
        Row: {
          created_at: string | null
          deleted_at: string | null
          email: string | null
          id: string
          identity_state: string | null
          last_login_at: string | null
          phone_number: string
          status: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          deleted_at?: string | null
          email?: string | null
          id?: string
          identity_state?: string | null
          last_login_at?: string | null
          phone_number: string
          status?: string | null
        }
        Update: {
          created_at?: string | null
          deleted_at?: string | null
          email?: string | null
          id?: string
          identity_state?: string | null
          last_login_at?: string | null
          phone_number?: string
          status?: string | null
        }
        Relationships: []
      }
      verification_attempts: {
        Row: {
          created_at: string | null
          id: string
          provider: string | null
          response_code: string | null
          status: string | null
          user_id: string | null
          verification_type: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          id?: string
          provider?: string | null
          response_code?: string | null
          status?: string | null
          user_id?: string | null
          verification_type?: string | null
        }
        Update: {
          created_at?: string | null
          id?: string
          provider?: string | null
          response_code?: string | null
          status?: string | null
          user_id?: string | null
          verification_type?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "verification_attempts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      _atomic_assert_single_reversal: {
        Args: { p_claim: string; p_original: string }
        Returns: undefined
      }
      _atomic_claim: {
        Args: {
          p_amount: number
          p_key: string
          p_key_regex: string
          p_metadata: Json
          p_prefix: string
          p_reference: string
          p_type: string
          p_user: string
        }
        Returns: {
          mode: string
          tx_id: string
        }[]
      }
      _atomic_lock_original: {
        Args: {
          p_amount: number
          p_original: string
          p_recipient_account: string
        }
        Returns: undefined
      }
      _atomic_require_account: {
        Args: { p_account: string; p_owner: string; p_type: string }
        Returns: undefined
      }
      _atomic_uuid_of_key: {
        Args: { p_key: string; p_regex: string }
        Returns: string
      }
      _atomic_validate_original: {
        Args: {
          p_amount: number
          p_funding: string
          p_original: string
          p_recipient_account: string
        }
        Returns: undefined
      }
      _frozen_debit_audit: {
        Args: {
          p_action: string
          p_actor: string
          p_before: string
          p_note: string
          p_req: Omit<
            Database["public"]["Tables"]["frozen_debit_requests"]["Row"],
            Database["public"]["Tables"]["frozen_debit_requests"]["ComputedFields"]
          >
        }
        Returns: undefined
      }
      _frozen_debit_permitted_use: {
        Args: { p_purpose: string }
        Returns: {
          allowed_destination_account_types: string[]
          approval_reference: string
          description: string
          enabled_at: string
          purpose: string
          requires_original_transaction: boolean
          requires_transaction_owner_match: boolean
          revoked_at: string | null
        }
        SetofOptions: {
          from: "*"
          to: "frozen_debit_permitted_uses"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      _frozen_debit_require_active_holder: {
        Args: { p_user: string; p_what: string }
        Returns: undefined
      }
      _frozen_debit_require_holder: {
        Args: { p_user: string; p_what: string }
        Returns: undefined
      }
      abort_lost_number_completion: {
        Args: { p_case_id: string; p_user_id: string }
        Returns: Json
      }
      accept_staff_invitation: {
        Args: { p_email: string; p_token_hash: string; p_user_id: string }
        Returns: Json
      }
      activate_user_device: {
        Args: {
          p_allow_replacement: boolean
          p_device_type: string
          p_fingerprint: string
          p_ip: string
          p_location: string
          p_os_version: string
          p_public_key: string
          p_session_expires: string
          p_session_id: string
          p_user_id: string
        }
        Returns: Json
      }
      active_owner_count: { Args: Record<PropertyKey, never>; Returns: number }
      admit_member_atomic: {
        Args: {
          p_increment_count?: boolean
          p_max_active_groups: number
          p_member_id: string
          p_user_id: string
        }
        Returns: string
      }
      aml_case_transition: {
        Args: {
          p_actor: string
          p_assign_to?: string
          p_case_id: string
          p_expected_status: string
          p_new_status: string
          p_reason: string
        }
        Returns: Json
      }
      anonymise_personal_data: { Args: { p_user_id: string }; Returns: Json }
      apply_kyc_decision: {
        Args: {
          p_action: string
          p_actor: string
          p_idempotency_key: string
          p_notes: string
          p_org_id: string
          p_tier: number
          p_user_id: string
        }
        Returns: Json
      }
      apply_treasury_event: {
        Args: {
          p_amount: number
          p_event_type: string
          p_reference_id: string
          p_reference_type?: string
          p_reverses_event_id?: string
        }
        Returns: {
          applied: boolean
          event_id: string
        }[]
      }
      assert_whole_naira: {
        Args: { p_allow_zero?: boolean; p_label?: string; p_value: number }
        Returns: undefined
      }
      attempt_guard_reserve: {
        Args: {
          p_bucket1: string
          p_bucket2: string
          p_max1: number
          p_max2: number
          p_window1_ms: number
          p_window2_ms: number
        }
        Returns: Json
      }
      audit_attempt_has_outcome: {
        Args: {
          p_attempt_action: string
          p_attempt_ref: string
          p_request_id: string
        }
        Returns: boolean
      }
      audit_health_report: { Args: { p_hours?: number }; Returns: Json }
      authorise_restricted_account_debit: {
        Args: {
          p_account_id: string
          p_approver_id: string
          p_evidence_reference: string
          p_max_amount: number
          p_reason: string
          p_requester_id: string
          p_transaction_id: string
          p_valid_minutes?: number
        }
        Returns: string
      }
      begin_lost_number_completion: {
        Args: { p_case_id: string; p_replacement: string; p_user_id: string }
        Returns: Json
      }
      begin_transaction_authorisation: {
        Args: {
          p_challenge: string
          p_device_id: string
          p_idempotency_key: string
          p_payload_hash: string
          p_purpose: string
          p_session_id: string
          p_user_id: string
        }
        Returns: Json
      }
      block_treasury_intent: {
        Args: {
          p_class: string
          p_error: string
          p_event_id?: string
          p_id: string
          p_retry_after_seconds?: number
          p_token: string
        }
        Returns: boolean
      }
      bootstrap_founder_invitation: {
        Args: {
          p_invited_email: string
          p_position: string
          p_reason: string
          p_token_hash: string
        }
        Returns: Json
      }
      canonical_transaction_outcome: {
        Args: { p_transaction_id: string }
        Returns: Json
      }
      change_staff_role: {
        Args: {
          p_actor: string
          p_actor_is_owner: boolean
          p_admin_user_id: string
          p_reason: string
          p_role_id: string
        }
        Returns: Json
      }
      claim_identity: {
        Args: {
          p_hash: string
          p_source?: string
          p_type: string
          p_user_id: string
        }
        Returns: Json
      }
      claim_identity_dual: {
        Args: {
          p_hash: string
          p_legacy_hash: string
          p_source?: string
          p_type: string
          p_user_id: string
          p_version: number
        }
        Returns: Json
      }
      claim_recovery_notification: {
        Args: {
          p_audience: string
          p_case_id: string
          p_dedupe_key: string
          p_destination_masked: string
          p_event: string
        }
        Returns: Json
      }
      claim_treasury_intent: {
        Args: {
          p_event_type: string
          p_lease_seconds?: number
          p_reference_id: string
          p_worker: string
        }
        Returns: {
          amount: number
          attempts: number
          claim_token: string
          event_type: string
          id: string
          mirror_state: string
          reference_id: string
          reference_type: string
          reverses_event_id: string
        }[]
      }
      claim_treasury_intents: {
        Args: {
          p_lease_seconds?: number
          p_limit?: number
          p_min_age_seconds?: number
          p_worker: string
        }
        Returns: {
          amount: number
          attempts: number
          claim_token: string
          event_type: string
          id: string
          mirror_state: string
          reference_id: string
          reference_type: string
          reverses_event_id: string
        }[]
      }
      complete_account_recovery_case: {
        Args: { p_case_id: string; p_device_id: string; p_user_id: string }
        Returns: Json
      }
      complete_phone_change: {
        Args: { p_request_id: string; p_user_id: string }
        Returns: Json
      }
      complete_treasury_intent: {
        Args: {
          p_event_id: string
          p_id: string
          p_mirror_state: string
          p_token: string
        }
        Returns: boolean
      }
      consume_transaction_authorisation: {
        Args: {
          p_auth_id: string
          p_device_id: string
          p_idempotency_key: string
          p_payload_hash: string
          p_session_id: string
          p_user_id: string
        }
        Returns: Json
      }
      correct_verified_identity: {
        Args: {
          p_actor: string
          p_evidence_ref: string
          p_field: string
          p_key: string
          p_new_value: string
          p_reason: string
          p_user_id: string
        }
        Returns: Json
      }
      create_group_with_pool:
        | {
            Args: {
              p_contribution_amount: number
              p_created_by: string
              p_frequency: string
              p_group_id: string
              p_invite_code: string
              p_max_members: number
              p_name: string
              p_pool_account_number: string
              p_start_date: string
              p_visibility?: string
            }
            Returns: undefined
          }
        | {
            Args: {
              p_contribution_amount: number
              p_created_by: string
              p_frequency: string
              p_group_id: string
              p_invite_code: string
              p_location?: string
              p_max_members: number
              p_name: string
              p_pool_account_number: string
              p_start_date: string
              p_visibility?: string
            }
            Returns: undefined
          }
      create_migrated_group_with_pool: {
        Args: {
          p_checkpoint_id: string
          p_contribution_amount: number
          p_created_by: string
          p_frequency: string
          p_group_id: string
          p_max_members: number
          p_name: string
          p_pool_account_number: string
          p_start_date: string
          p_visibility?: string
        }
        Returns: undefined
      }
      create_user_onboarding: {
        Args: {
          p_account_number: string
          p_email: string
          p_full_name: string
          p_phone: string
          p_provider?: string
          p_provider_reference?: string
          p_referral_code: string
          p_user_id: string
        }
        Returns: undefined
      }
      decide_account_recovery_case: {
        Args: {
          p_case_id: string
          p_checks?: Json
          p_decision: string
          p_reason: string
          p_reviewer: string
        }
        Returns: Json
      }
      decision_payout_ranking_inputs: {
        Args: { p_group_id: string }
        Returns: Json
      }
      delete_user_account: {
        Args: { p_tombstone_phone: string; p_user_id: string }
        Returns: undefined
      }
      detect_audit_discrepancies: {
        Args: { p_grace?: string; p_unknown_grace?: string }
        Returns: Json
      }
      detect_fan_concentration: {
        Args: { p_min_counterparties?: number; p_window_days?: number }
        Returns: {
          counterparty_count: number
          direction: string
          total_amount: number
          user_id: string
        }[]
      }
      detect_reciprocal_transfer_pairs: {
        Args: { p_min_each_direction?: number; p_window_days?: number }
        Returns: {
          a_to_b_count: number
          a_to_b_total: number
          b_to_a_count: number
          b_to_a_total: number
          user_a: string
          user_b: string
        }[]
      }
      ef_disbursement_is_backed: {
        Args: { p_group_id: string; p_transaction_id: string }
        Returns: boolean
      }
      erasure_blockers: { Args: { p_user_id: string }; Returns: string[] }
      evidence_check_cycles: { Args: { p_run: string }; Returns: number }
      evidence_check_debts: { Args: { p_run: string }; Returns: number }
      evidence_check_members: { Args: { p_run: string }; Returns: number }
      evidence_check_obligations: { Args: { p_run: string }; Returns: number }
      evidence_is_abort_condition: {
        Args: { p_sqlstate: string }
        Returns: boolean
      }
      evidence_note_obligation_divergence: {
        Args: { p_note: string; p_obligation: string }
        Returns: number
      }
      evidence_record_failure: {
        Args: {
          p_attempted: Json
          p_fail_closed: boolean
          p_message: string
          p_op: string
          p_pk: string
          p_sqlstate: string
          p_table: string
        }
        Returns: undefined
      }
      evidence_ts: { Args: { p: string }; Returns: string }
      execute_erasure: {
        Args: {
          p_approved_by: string
          p_reason: string
          p_requested_by: string
          p_user_id: string
        }
        Returns: Json
      }
      fail_treasury_intent: {
        Args: {
          p_class: string
          p_error: string
          p_id: string
          p_token: string
        }
        Returns: string
      }
      financial_integrity_findings: {
        Args: { p_accepted_accounts?: string[]; p_accepted_keys?: string[] }
        Returns: {
          amount: number
          blocks_launch: boolean
          category: string
          detected_at: string
          disposition: string
          domain: string
          evidence: string
          expected: string
          finding_key: string
          first_observed: string
          human_approval_required: boolean
          observed: string
          recommended_action: string
          severity: string
          subject: string
        }[]
      }
      financial_integrity_report: {
        Args: {
          p_accepted_accounts?: string[]
          p_accepted_keys?: string[]
          p_limit_per_check?: number
        }
        Returns: Json
      }
      financial_trace: { Args: { p_transaction_id: string }; Returns: Json }
      find_auth_user_by_phone: { Args: { p_phone: string }; Returns: string }
      finish_lost_number_completion: {
        Args: { p_case_id: string; p_user_id: string }
        Returns: Json
      }
      founder_role_ok: { Args: { p_role_id: string }; Returns: boolean }
      frozen_debit_holders: {
        Args: Record<PropertyKey, never>
        Returns: {
          user_id: string
        }[]
      }
      frozen_debit_request_cancel: {
        Args: { p_actor: string; p_request_id: string }
        Returns: string
      }
      frozen_debit_request_create: {
        Args: {
          p_account_id: string
          p_destination_account_id: string
          p_evidence: string
          p_max_amount: number
          p_original_transaction_id?: string
          p_purpose: string
          p_reason: string
          p_requester: string
          p_transaction_id: string
          p_valid_minutes?: number
        }
        Returns: string
      }
      frozen_debit_request_decide: {
        Args: {
          p_approver: string
          p_decision: string
          p_note: string
          p_request_id: string
        }
        Returns: string
      }
      frozen_debit_request_sync: {
        Args: { p_actor: string; p_request_id: string }
        Returns: string
      }
      goe_classify: {
        Args: {
          n: Omit<
            Database["public"]["Tables"]["group_cycle_contributions"]["Row"],
            Database["public"]["Tables"]["group_cycle_contributions"]["ComputedFields"]
          >
          o: Omit<
            Database["public"]["Tables"]["group_cycle_contributions"]["Row"],
            Database["public"]["Tables"]["group_cycle_contributions"]["ComputedFields"]
          >
        }
        Returns: string
      }
      goe_ef_tracked: {
        Args: {
          d: Omit<
            Database["public"]["Tables"]["group_emergency_fund_debts"]["Row"],
            Database["public"]["Tables"]["group_emergency_fund_debts"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      goe_tracked: {
        Args: {
          r: Omit<
            Database["public"]["Tables"]["group_cycle_contributions"]["Row"],
            Database["public"]["Tables"]["group_cycle_contributions"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      gse_cycle_tracked: {
        Args: {
          c: Omit<
            Database["public"]["Tables"]["group_cycles"]["Row"],
            Database["public"]["Tables"]["group_cycles"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      gse_member_tracked: {
        Args: {
          m: Omit<
            Database["public"]["Tables"]["group_members"]["Row"],
            Database["public"]["Tables"]["group_members"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      guard_transaction_for_movement: {
        Args: { p_expected_type?: string; p_transaction_id: string }
        Returns: undefined
      }
      guarded_process_emergency_fund_debt_voluntary_repayment: {
        Args: {
          p_amount: number
          p_debt_id: string
          p_description?: string
          p_ef_account_id: string
          p_member_account_id: string
          p_transaction_id: string
        }
        Returns: {
          applied_amount: number
          debt_remaining_after: number
          debt_status_after: string
          ef_balance_after: number
          ef_balance_before: number
          member_balance_after: number
          member_balance_before: number
        }[]
      }
      guarded_process_group_contribution_split: {
        Args: {
          p_description?: string
          p_ef_account_id: string
          p_ef_amount: number
          p_pool_account_id: string
          p_pool_amount: number
          p_sender_account_id: string
          p_total_amount: number
          p_transaction_id: string
        }
        Returns: {
          ef_balance_after: number
          ef_balance_before: number
          pool_balance_after: number
          pool_balance_before: number
          sender_balance_after: number
          sender_balance_before: number
        }[]
      }
      guarded_process_group_payout_with_debt_repayment: {
        Args: {
          p_debt_ids: string[]
          p_description?: string
          p_ef_account_id: string
          p_payout_amount: number
          p_pool_account_id: string
          p_recipient_account_id: string
          p_transaction_id: string
        }
        Returns: {
          ef_balance_after: number
          ef_balance_before: number
          pool_balance_after: number
          pool_balance_before: number
          recipient_balance_after: number
          recipient_balance_before: number
          recipient_net_amount: number
          total_deducted: number
        }[]
      }
      guarded_process_ledger_debit_first: {
        Args: {
          p_account_id: string
          p_amount: number
          p_description?: string
          p_metadata?: Json
          p_reference_id?: string
          p_reference_type?: string
          p_transaction_id: string
        }
        Returns: {
          balance_after: number
          balance_before: number
          entry_id: string
        }[]
      }
      guarded_process_wallet_transfer: {
        Args: {
          p_amount: number
          p_description?: string
          p_recipient_account_id: string
          p_sender_account_id: string
          p_transaction_id: string
        }
        Returns: {
          recipient_balance_after: number
          recipient_balance_before: number
          sender_balance_after: number
          sender_balance_before: number
        }[]
      }
      invalidate_transaction_authorisations: {
        Args: { p_user_id: string }
        Returns: number
      }
      is_wildcard_permissions: { Args: { p: Json }; Returns: boolean }
      join_group_atomic: {
        Args: { p_group_id: string; p_member_id: string; p_user_id: string }
        Returns: string
      }
      leave_group_with_succession_atomic: {
        Args: {
          p_group_id: string
          p_leaving_member_id: string
          p_successor_member_id: string
        }
        Returns: string
      }
      link_decision_snapshots: {
        Args: {
          p_actor?: string
          p_from: string
          p_note?: string
          p_to: string
          p_type: string
        }
        Returns: number
      }
      liquidity_event_sign: { Args: { p_type: string }; Returns: number }
      list_stale_capital_intelligence_accounts: {
        Args: Record<PropertyKey, never>
        Returns: {
          account_id: string
        }[]
      }
      mark_account_test_origin: {
        Args: { p_reason: string; p_user_id: string }
        Returns: boolean
      }
      mark_transaction_authorised: {
        Args: {
          p_auth_id: string
          p_device_id: string
          p_method: string
          p_session_id: string
          p_tx_pin_version: number
          p_user_id: string
        }
        Returns: Json
      }
      money_integrity_report: {
        Args: {
          p_exclude_test_fixtures?: boolean
          p_overdue_minutes?: number
          p_sample?: number
        }
        Returns: Json
      }
      open_account_recovery_case: {
        Args: {
          p_admin?: string
          p_device_id: string
          p_established: boolean
          p_kind: string
          p_session_id: string
          p_user_id: string
        }
        Returns: Json
      }
      open_lost_number_request: {
        Args: {
          p_identity_match: boolean
          p_replacement: string
          p_user_id: string
        }
        Returns: Json
      }
      ops_balances: { Args: Record<PropertyKey, never>; Returns: Json }
      ops_cohort_matrix: { Args: { p_months: number }; Returns: Json }
      ops_customer_activity_types: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      ops_daily_series: {
        Args: { p_from_date: string; p_to_date: string }
        Returns: Json
      }
      ops_group_activity_types: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      ops_group_participation: { Args: { p_now: string }; Returns: Json }
      ops_group_summary: {
        Args: { p_from: string; p_prev_from: string; p_to: string }
        Returns: Json
      }
      ops_growth: {
        Args: { p_from: string; p_prev_from: string; p_to: string }
        Returns: Json
      }
      ops_money_summary: {
        Args: { p_from: string; p_to: string }
        Returns: Json
      }
      ops_repeat_activity: {
        Args: { p_from: string; p_to: string }
        Returns: Json
      }
      ops_retention: { Args: { p_days: number; p_now: string }; Returns: Json }
      ops_revenue: { Args: { p_from: string; p_to: string }; Returns: Json }
      ops_system_types: { Args: Record<PropertyKey, never>; Returns: string[] }
      ops_tpv_types: { Args: Record<PropertyKey, never>; Returns: string[] }
      ops_trust_summary: { Args: { p_from: string }; Returns: Json }
      ops_user_activity: { Args: { p_now: string }; Returns: Json }
      plan_erasure: { Args: { p_user_id: string }; Returns: Json }
      post_fee_charge: {
        Args: {
          p_amount: number
          p_description: string
          p_key: string
          p_metadata?: Json
          p_operating_account: string
          p_payer_account: string
          p_reference?: string
          p_user: string
        }
        Returns: {
          balance_after: number
          outcome: string
          transaction_id: string
        }[]
      }
      post_fee_reversal: {
        Args: {
          p_amount: number
          p_description: string
          p_key: string
          p_metadata?: Json
          p_operating_account: string
          p_payer_account: string
          p_reference?: string
          p_user: string
        }
        Returns: {
          balance_after: number
          outcome: string
          transaction_id: string
        }[]
      }
      post_operating_credit: {
        Args: {
          p_amount: number
          p_description: string
          p_key: string
          p_metadata?: Json
          p_operating_account: string
          p_recipient_account: string
          p_reference?: string
          p_type: string
          p_user: string
        }
        Returns: {
          balance_after: number
          outcome: string
          transaction_id: string
        }[]
      }
      post_reversal_credit: {
        Args: {
          p_account: string
          p_amount: number
          p_description: string
          p_key: string
          p_metadata?: Json
          p_original: string
          p_reference?: string
          p_user: string
        }
        Returns: {
          balance_after: number
          outcome: string
          transaction_id: string
        }[]
      }
      post_suspense_refund_out: {
        Args: {
          p_amount: number
          p_description: string
          p_key: string
          p_metadata?: Json
          p_reference?: string
          p_suspense_account: string
          p_user: string
        }
        Returns: {
          balance_after: number
          outcome: string
          transaction_id: string
        }[]
      }
      process_capital_intelligence_ingestion: {
        Args: { p_account_id: string }
        Returns: {
          deployments_created: number
          entries_processed: number
          lots_created: number
        }[]
      }
      process_chargeback_refund: {
        Args: { p_admin_id: string; p_case_id: string; p_notes: string }
        Returns: {
          amount: number
          recipient_account_id: string
          recipient_user_id: string
          reference: string
          refund_transaction_id: string
          replayed: boolean
        }[]
      }
      process_emergency_fund_debt_voluntary_repayment: {
        Args: {
          p_amount: number
          p_debt_id: string
          p_description?: string
          p_ef_account_id: string
          p_member_account_id: string
          p_transaction_id: string
        }
        Returns: {
          applied_amount: number
          debt_remaining_after: number
          debt_status_after: string
          ef_balance_after: number
          ef_balance_before: number
          member_balance_after: number
          member_balance_before: number
        }[]
      }
      process_group_contribution_split: {
        Args: {
          p_description?: string
          p_ef_account_id: string
          p_ef_amount: number
          p_pool_account_id: string
          p_pool_amount: number
          p_sender_account_id: string
          p_total_amount: number
          p_transaction_id: string
        }
        Returns: {
          ef_balance_after: number
          ef_balance_before: number
          pool_balance_after: number
          pool_balance_before: number
          sender_balance_after: number
          sender_balance_before: number
        }[]
      }
      process_group_payout_with_debt_repayment: {
        Args: {
          p_debt_ids: string[]
          p_description?: string
          p_ef_account_id: string
          p_payout_amount: number
          p_pool_account_id: string
          p_recipient_account_id: string
          p_transaction_id: string
        }
        Returns: {
          ef_balance_after: number
          ef_balance_before: number
          pool_balance_after: number
          pool_balance_before: number
          recipient_balance_after: number
          recipient_balance_before: number
          recipient_net_amount: number
          total_deducted: number
        }[]
      }
      process_ledger_credit: {
        Args: {
          p_account_id: string
          p_amount: number
          p_description?: string
          p_metadata?: Json
          p_reference_id?: string
          p_reference_type?: string
          p_transaction_id: string
        }
        Returns: {
          balance_after: number
          balance_before: number
          entry_id: string
        }[]
      }
      process_ledger_debit: {
        Args: {
          p_account_id: string
          p_amount: number
          p_description?: string
          p_metadata?: Json
          p_reference_id?: string
          p_reference_type?: string
          p_transaction_id: string
        }
        Returns: {
          balance_after: number
          balance_before: number
          entry_id: string
        }[]
      }
      process_platform_expense: {
        Args: {
          p_amount: number
          p_description?: string
          p_operating_account_id: string
          p_recipient_account_id: string
          p_transaction_id: string
        }
        Returns: {
          operating_balance_after: number
          operating_balance_before: number
          recipient_balance_after: number
          recipient_balance_before: number
        }[]
      }
      process_platform_fee_charge: {
        Args: {
          p_amount: number
          p_description?: string
          p_operating_account_id: string
          p_payer_account_id: string
          p_transaction_id: string
        }
        Returns: {
          operating_balance_after: number
          operating_balance_before: number
          payer_balance_after: number
          payer_balance_before: number
        }[]
      }
      process_platform_fee_reversal: {
        Args: {
          p_amount: number
          p_description?: string
          p_operating_account_id: string
          p_payer_account_id: string
          p_transaction_id: string
        }
        Returns: {
          operating_balance_after: number
          operating_balance_before: number
          payer_balance_after: number
          payer_balance_before: number
        }[]
      }
      process_wallet_transfer: {
        Args: {
          p_amount: number
          p_description?: string
          p_recipient_account_id: string
          p_sender_account_id: string
          p_transaction_id: string
        }
        Returns: {
          recipient_balance_after: number
          recipient_balance_before: number
          sender_balance_after: number
          sender_balance_before: number
        }[]
      }
      rate_limit_hit: {
        Args: { p_bucket: string; p_window_ms: number }
        Returns: {
          reset_at: string
          total_hits: number
        }[]
      }
      rate_limit_peek: {
        Args: { p_bucket: string }
        Returns: {
          reset_at: string
          total_hits: number
        }[]
      }
      rate_limit_release: { Args: { p_bucket: string }; Returns: undefined }
      rate_limit_reset: { Args: { p_bucket: string }; Returns: undefined }
      reapply_erasures: { Args: Record<PropertyKey, never>; Returns: Json }
      reconcile_fail_transaction_if_no_ledger: {
        Args: { p_transaction_id: string }
        Returns: string
      }
      reconcile_provider_statement: {
        Args: { p_batch_id: string; p_grace?: string }
        Returns: Json
      }
      reconcile_trust_snapshot_gap: {
        Args: { p_user: string; p_window?: string }
        Returns: string
      }
      record_audit_write_failure: {
        Args: { p_attempted: Json; p_message: string; p_pk: string }
        Returns: undefined
      }
      record_decision_snapshot: {
        Args: { p_candidates?: Json; p_header: Json }
        Returns: {
          inputs_hash: string
          replayed: boolean
          snapshot_id: string
        }[]
      }
      record_identity_evidence: {
        Args: {
          p_hash: string
          p_match_score: number
          p_type: string
          p_user_id: string
          p_version: number
        }
        Returns: Json
      }
      record_recovery_notification_result: {
        Args: {
          p_error: string
          p_id: string
          p_mock: boolean
          p_provider_reference: string
          p_status: string
        }
        Returns: undefined
      }
      record_treasury_event: {
        Args: {
          p_account_type: string
          p_amount: number
          p_authorised_by: string
          p_effective_at: string
          p_event_type: string
          p_evidence_reference: string
          p_idempotency_key: string
          p_provider: string
          p_provider_reference: string
          p_reference_id: string
          p_reference_type: string
          p_reverses: string
        }
        Returns: string
      }
      register_transaction_biometric_key: {
        Args: {
          p_device_id: string
          p_platform: string
          p_public_key: string
          p_user_id: string
        }
        Returns: Json
      }
      remove_leader_with_succession_atomic: {
        Args: {
          p_group_id: string
          p_removal_reason: string
          p_removed_member_id: string
          p_successor_member_id: string
        }
        Returns: string
      }
      remove_member_atomic: {
        Args: {
          p_group_id: string
          p_member_id: string
          p_removal_reason: string
        }
        Returns: string
      }
      report_decision_snapshot_gaps: {
        Args: { p_since: string }
        Returns: {
          detail: Json
          gap_type: string
          subject_user_id: string
        }[]
      }
      report_repeated_ledger_movements: {
        Args: Record<PropertyKey, never>
        Returns: {
          account_id: string
          account_type: string
          amounts: string
          entries: number
          entry_type: string
          first_at: string
          has_movement_key: boolean
          known_historic_case: boolean
          last_at: string
          transaction_id: string
        }[]
      }
      reset_failed_treasury_intent: {
        Args: { p_actor: string; p_id: string; p_reason: string }
        Returns: boolean
      }
      resolve_identity_conflict: {
        Args: {
          p_case_id: string
          p_outcome: string
          p_reason: string
          p_reviewer: string
        }
        Returns: Json
      }
      revoke_staff_access: {
        Args: { p_actor: string; p_admin_user_id: string; p_reason: string }
        Returns: Json
      }
      revoke_transaction_biometric_keys: {
        Args: {
          p_device_id: string
          p_except_device_id: string
          p_reason: string
          p_user_id: string
        }
        Returns: number
      }
      revoke_user_sessions: { Args: { p_user_id: string }; Returns: number }
      run_evidence_divergence_check: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      set_account_status: {
        Args: {
          p_actor: string
          p_new_status: string
          p_org: string
          p_reason: string
          p_user_id: string
        }
        Returns: Json
      }
      staff_accept_core: {
        Args: {
          p_claimed_email: string
          p_token_hash: string
          p_user_id: string
        }
        Returns: Json
      }
      staff_accept_invitation: { Args: { p_token_hash: string }; Returns: Json }
      staff_actor: {
        Args: Record<PropertyKey, never>
        Returns: {
          actor_admin_id: string
          actor_is_wildcard: boolean
          actor_org_id: string
          actor_permissions: Json
          actor_role_id: string
          actor_role_name: string
          actor_user_id: string
        }[]
      }
      staff_actor_state: {
        Args: { p_user_id: string }
        Returns: {
          admin_id: string
          is_owner: boolean
          perms: Json
        }[]
      }
      staff_bootstrap_actor_id: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      staff_change_member_role: {
        Args: { p_admin_user_id: string; p_reason: string; p_role_id: string }
        Returns: Json
      }
      staff_create_invitation: {
        Args: {
          p_email: string
          p_role_id: string
          p_token_hash: string
          p_ttl_hours: number
        }
        Returns: Json
      }
      staff_invitee: { Args: Record<PropertyKey, never>; Returns: string }
      staff_revoke_admin: {
        Args: { p_admin_user_id: string; p_reason: string }
        Returns: Json
      }
      staff_revoke_invitation: {
        Args: { p_invitation_id: string; p_reason: string }
        Returns: Json
      }
      staff_revoke_member: {
        Args: { p_admin_user_id: string; p_reason: string }
        Returns: Json
      }
      staff_update_role_permissions: {
        Args: { p_permissions: Json; p_reason: string; p_role_id: string }
        Returns: Json
      }
      staff_whoami: { Args: Record<PropertyKey, never>; Returns: Json }
      test_origin_allowed: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      test_origin_summary: { Args: Record<PropertyKey, never>; Returns: Json }
      transfer_group_leadership_atomic: {
        Args: {
          p_from_member_id: string
          p_group_id: string
          p_to_member_id: string
        }
        Returns: string
      }
      treasury_event_gaps: {
        Args: { p_since?: string }
        Returns: {
          amount: number
          created_at: string
          expected_event_type: string
          transaction_id: string
          transaction_type: string
        }[]
      }
      treasury_event_gaps_extended: {
        Args: { p_since?: string }
        Returns: {
          amount: number
          created_at: string
          expected_event_type: string
          transaction_id: string
          transaction_type: string
        }[]
      }
      treasury_float_derived: {
        Args: { p_account_type?: string; p_asof?: string; p_basis?: string }
        Returns: number
      }
      treasury_outbox_health: {
        Args: Record<PropertyKey, never>
        Returns: {
          expired_claims: number
          failure_class: string
          mirror_state: string
          n: number
          oldest_open: string
          status: string
        }[]
      }
      treasury_outbox_stuck: {
        Args: { p_older_than?: string }
        Returns: {
          age: string
          amount: number
          attempts: number
          event_type: string
          failure_class: string
          id: string
          reason: string
          reference_id: string
          status: string
        }[]
      }
      update_role_permissions: {
        Args: {
          p_actor: string
          p_actor_is_owner: boolean
          p_actor_permissions: Json
          p_permissions: Json
          p_reason: string
          p_role_id: string
        }
        Returns: Json
      }
      verify_ledger_chain_integrity: {
        Args: { p_account_id: string }
        Returns: {
          chain_link_valid: boolean
          entry_created_at: string
          entry_id: string
          hash_valid: boolean
          issue: string
        }[]
      }
    }
    Enums: {
      account_owner_type: "user" | "group" | "system"
      account_status: "active" | "frozen" | "closed"
      account_type:
        | "user_main"
        | "group_pool"
        | "group_emergency_fund"
        | "chiuba_operating"
        | "mfb_mirror"
        | "suspense"
      aggregate_type: "user" | "group" | "system" | "emergency_fund"
      appeal_status: "pending" | "under_review" | "approved" | "rejected"
      attempt_status: "initiated" | "validated" | "failed" | "completed"
      behavioral_class_type:
        | "stable_saver"
        | "volatile_user"
        | "recovering_user"
        | "growth_stage"
        | "high_performer"
        | "cold_start"
      capacity_band_type: "micro" | "low" | "mid" | "high"
      capacity_trend_type: "growing" | "stable" | "declining"
      confidence_band_type: "low" | "moderate" | "high" | "very_high"
      confidence_level_type: "low" | "moderate" | "high" | "very_high"
      context_band_type: "low" | "mid" | "high"
      contribution_frequency: "weekly" | "biweekly" | "monthly" | "daily"
      display_band_type:
        | "Emerging"
        | "Known"
        | "Trusted"
        | "Respected"
        | "Elder"
      display_maturity_type:
        | "Seed"
        | "Observed"
        | "Verified"
        | "Trusted"
        | "Institutional"
      event_type:
        | "contribution_initiated"
        | "contribution_completed"
        | "contribution_reversed"
        | "withdrawal_initiated"
        | "withdrawal_completed"
        | "withdrawal_reversed"
        | "transfer_initiated"
        | "transfer_completed"
        | "transfer_reversed"
        | "payout_triggered"
        | "payout_completed"
        | "payout_reversed"
        | "emergency_fund_requested"
        | "emergency_fund_approved"
        | "emergency_fund_rejected"
        | "emergency_fund_credited"
        | "emergency_fund_disbursed"
        | "emergency_fund_reversed"
        | "fee_deducted"
        | "fee_reversed"
        | "airtime_purchase"
        | "bill_payment"
        | "group_created"
        | "group_joined"
        | "group_left"
        | "group_dissolved"
        | "account_created"
        | "tier_upgraded"
        | "tier_downgraded"
        | "kyc_submitted"
        | "kyc_approved"
        | "kyc_rejected"
        | "contribution_due"
        | "contribution_payment_initiated"
        | "contribution_processing_started"
        | "contribution_paid_early"
        | "contribution_paid_on_time"
        | "contribution_paid_late"
        | "contribution_missed"
        | "contribution_recovered"
        | "contribution_failed"
        | "transfer_processing_started"
        | "transfer_failed"
        | "transfer_retry_started"
        | "transfer_retry_completed"
        | "transfer_provider_timeout"
        | "transfer_provider_rejected"
        | "transfer_provider_switched"
        | "transfer_manual_review_required"
        | "utility_payment_initiated"
        | "utility_processing_started"
        | "utility_confirmed"
        | "utility_failed"
        | "utility_reversed"
        | "utility_retry_started"
        | "utility_retry_completed"
        | "utility_provider_timeout"
        | "utility_provider_rejected"
        | "utility_provider_switched"
        | "utility_manual_review_required"
        | "payout_requested"
        | "payout_processing_started"
        | "payout_failed"
        | "payout_rejected"
        | "payout_retry_started"
        | "payout_retry_completed"
        | "payout_provider_timeout"
        | "payout_provider_rejected"
        | "payout_provider_switched"
        | "payout_manual_review_required"
        | "group_activated"
        | "group_health_degraded"
        | "streak_milestone"
        | "group_frozen"
        | "group_unfrozen"
        | "account_frozen"
        | "account_unfrozen"
        | "fraud_flag_resolved"
        | "trust_band_changed"
        | "trust_score_declining"
        | "support_ticket_created"
        | "support_ticket_replied"
        | "support_ticket_status_updated"
        | "support_ticket_resolved"
        | "member_invited"
        | "member_removed"
        | "group_leadership_changed"
        | "group_cycle_completed"
        | "group_fully_funded"
        | "group_milestone_earned"
        | "payout_turn_approaching"
        | "first_transfer_completed"
        | "withdrawal_manual_review_required"
        | "large_deposit_received"
        | "first_transaction_completed"
        | "stuck_pending_transaction"
        | "aml_case_resolved"
        | "dispute_resolved"
        | "risk_flag_created"
        | "risk_flag_resolved"
        | "support_ticket_assigned"
        | "support_ticket_escalated"
        | "support_ticket_reopened"
        | "support_ticket_sla_breached"
        | "early_access_purchased"
        | "pin_changed"
        | "first_contribution_completed"
        | "first_payout_completed"
        | "first_savings_cycle_completed"
        | "identity_verification_completed"
        | "group_member_contributed"
        | "group_member_joined"
        | "chargeback_opened"
        | "payout_pool_insufficient"
        | "chargeback_resolved"
        | "biometric_setting_changed"
        | "security_setup_incomplete"
        | "support_ticket_taking_longer"
        | "phone_verified"
        | "account_reengagement_nudge"
        | "group_anniversary"
        | "membership_milestone_reached"
        | "contribution_recovery_encouragement"
        | "payout_delayed"
        | "money_summary_generated"
        | "low_balance_warning"
        | "utility_low_balance_predicted"
        | "incident_notice"
        | "feature_announced"
        | "policy_update_notice"
        | "kyc_incomplete_reminder"
        | "identity_documents_uploaded"
        | "device_registered"
        | "device_removed"
        | "new_device_login"
        | "login_new_location"
        | "reauth_required"
        | "account_restricted_pending_review"
        | "additional_verification_required"
        | "scheduled_payment_executed"
        | "scheduled_payment_failed"
        | "emergency_fund_eligible"
        | "invitation_sent"
        | "referral_reward_earned"
        | "referral_milestone_achieved"
        | "reward_earned"
        | "savings_goal_created"
        | "savings_goal_progress_milestone"
        | "savings_goal_completed"
        | "group_join_requested"
        | "group_join_request_resolved"
        | "birthday_reached"
        | "emergency_fund_debt_created"
        | "emergency_fund_covered_default"
        | "emergency_fund_debt_outstanding_reminder"
        | "emergency_fund_debt_repaid"
        | "emergency_fund_reserve_low"
        | "migration_confirmation_requested"
        | "migration_dispute_resolved"
        | "reconciliation_critical_finding"
        | "treasury_liquidity_critical"
        | "failed_login_attempt"
        | "otp_verification_failed"
        | "email_changed"
        | "phone_changed"
        | "ai_finding_created"
        | "ai_finding_critical"
        | "ai_analysis_failed"
        | "scheduled_job_failure_alert"
        | "pin_locked"
        | "transaction_pin_created"
        | "transaction_pin_changed"
        | "transaction_pin_reset"
        | "transaction_pin_locked"
        | "outward_payment_delayed"
      evidence_type:
        | "contribution_pattern"
        | "payout_behavior"
        | "utility_usage"
        | "recovery_event"
        | "streak_record"
        | "capacity_signal"
        | "trust_score_input"
        | "group_completion"
        | "default_event"
        | "kyc_upgrade"
      failure_reason:
        | "insufficient_funds"
        | "mfb_timeout"
        | "mfb_rejected"
        | "duplicate_transaction"
        | "account_frozen"
        | "daily_limit_exceeded"
        | "weekly_limit_exceeded"
        | "system_error"
        | "user_cancelled"
        | "manual_review_rejected"
      frequency_band_type: "low" | "mid" | "high"
      friction_type_enum:
        | "retry"
        | "manual_review"
        | "extended_recovery"
        | "provider_switch"
        | "reversal"
      group_status: "forming" | "active" | "paused" | "completed" | "dissolved"
      group_trust_band_type:
        | "unproven"
        | "emerging"
        | "consistent"
        | "reliable"
        | "anchor"
      group_visibility: "private" | "public"
      identity_class_type:
        | "emerging"
        | "developing"
        | "established"
        | "trusted"
        | "institutional"
      intent_class:
        | "genuine_attempt"
        | "external_failure"
        | "negligent"
        | "deliberate_default"
        | "system_error"
        | "unknown"
      ledger_entry_type: "debit" | "credit"
      maturity_stage_type:
        | "seed"
        | "observed"
        | "verified"
        | "trusted"
        | "institutional"
      member_role: "leader" | "member"
      member_status:
        | "invited"
        | "active"
        | "defaulted"
        | "removed"
        | "left"
        | "completed"
        | "requested"
      notification_category_type:
        | "group_contributions"
        | "payouts"
        | "group_activity"
        | "low_balance"
        | "transaction_alerts"
        | "security_alerts"
        | "monthly_statements"
        | "receipts"
        | "promotions"
        | "account_verification"
        | "support_updates"
        | "system_alerts"
      notification_channel_role_type: "primary" | "secondary" | "escalation"
      notification_channel_type:
        | "push"
        | "sms"
        | "whatsapp"
        | "email"
        | "in_app"
      notification_decision_status_type:
        | "generated"
        | "queued"
        | "dispatched"
        | "completed"
        | "dead_letter"
      notification_delivery_status_type:
        | "queued"
        | "sent"
        | "delivered"
        | "opened"
        | "clicked"
        | "failed"
      notification_priority_type: "critical" | "high" | "normal" | "low"
      operation_type_enum:
        | "deposit"
        | "withdrawal"
        | "transfer"
        | "contribution"
        | "payout"
        | "airtime"
        | "bill"
        | "data"
        | "emergency_fund_repayment"
      outcome_status:
        | "success"
        | "failed"
        | "pending"
        | "reversed"
        | "partially_completed"
        | "recovered"
        | "pending_review"
      payout_order_type: "automatic" | "manual"
      prediction_basis_type:
        | "streak_momentum"
        | "recovery_pattern"
        | "capacity_growth"
        | "insufficient_data"
        | "cross_context_alignment"
      product_context_type: "group_savings" | "daily_utilities" | "combined"
      ratio_trend_type: "improving" | "stable" | "declining"
      recovery_type_enum:
        | "self_recovered"
        | "admin_assisted"
        | "system_reversed"
        | "emergency_fund"
        | "peer_assisted"
        | "written_off"
      risk_severity: "low" | "medium" | "high" | "critical"
      risk_state_type: "new" | "stable" | "volatile" | "recovering" | "trusted"
      rule_decision:
        | "allow"
        | "block"
        | "flag"
        | "escalate_to_admin"
        | "notify_user"
        | "notify_group_leader"
        | "pause_payout_eligibility"
        | "flag_as_free_rider"
        | "downgrade_trust"
        | "restrict_action"
        | "no_action"
        | "flag_as_ef_reliant"
      rule_scope:
        | "group_savings"
        | "daily_utilities"
        | "kyc"
        | "free_rider_detection"
        | "all"
      score_trend_type: "improving" | "stable" | "declining"
      signal_core_type:
        | "reliability"
        | "consistency"
        | "recovery"
        | "streaks"
        | "stability"
        | "ratios"
        | "engagement"
        | "social"
      signal_direction: "positive" | "negative" | "neutral"
      signal_intent_class: "good_intent" | "bad_intent" | "neutral"
      signal_product_type: "group_savings" | "daily_utilities"
      signal_source:
        | "event"
        | "rule_engine"
        | "group_behavior"
        | "manual_review"
      social_resolution_enum:
        | "leader_waived"
        | "peer_covered"
        | "emergency_fund"
        | "group_vote"
      source_layer_type:
        | "behavioral_signals"
        | "time_based_memory"
        | "financial_capacity"
        | "trust_engine"
        | "group_behavior"
      suppression_reason_type:
        | "redundant_no_new_information"
        | "duplicate_within_dedup_window"
        | "preference_disabled"
        | "frequency_cap_reached"
        | "internal_event_no_user_consequence"
      trajectory_type:
        | "ascending"
        | "stable"
        | "declining"
        | "recovering"
        | "unknown"
      transaction_status:
        | "pending"
        | "processing"
        | "success"
        | "failed"
        | "reversed"
      trust_band_type: "emerging" | "known" | "trusted" | "respected" | "elder"
      volatility_band_type: "low" | "moderate" | "high" | "extreme"
      volatility_trend_type: "improving" | "stable" | "worsening"
      window_type: "7_day" | "30_day" | "90_day" | "lifetime"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      account_owner_type: ["user", "group", "system"],
      account_status: ["active", "frozen", "closed"],
      account_type: [
        "user_main",
        "group_pool",
        "group_emergency_fund",
        "chiuba_operating",
        "mfb_mirror",
        "suspense",
      ],
      aggregate_type: ["user", "group", "system", "emergency_fund"],
      appeal_status: ["pending", "under_review", "approved", "rejected"],
      attempt_status: ["initiated", "validated", "failed", "completed"],
      behavioral_class_type: [
        "stable_saver",
        "volatile_user",
        "recovering_user",
        "growth_stage",
        "high_performer",
        "cold_start",
      ],
      capacity_band_type: ["micro", "low", "mid", "high"],
      capacity_trend_type: ["growing", "stable", "declining"],
      confidence_band_type: ["low", "moderate", "high", "very_high"],
      confidence_level_type: ["low", "moderate", "high", "very_high"],
      context_band_type: ["low", "mid", "high"],
      contribution_frequency: ["weekly", "biweekly", "monthly", "daily"],
      display_band_type: ["Emerging", "Known", "Trusted", "Respected", "Elder"],
      display_maturity_type: [
        "Seed",
        "Observed",
        "Verified",
        "Trusted",
        "Institutional",
      ],
      event_type: [
        "contribution_initiated",
        "contribution_completed",
        "contribution_reversed",
        "withdrawal_initiated",
        "withdrawal_completed",
        "withdrawal_reversed",
        "transfer_initiated",
        "transfer_completed",
        "transfer_reversed",
        "payout_triggered",
        "payout_completed",
        "payout_reversed",
        "emergency_fund_requested",
        "emergency_fund_approved",
        "emergency_fund_rejected",
        "emergency_fund_credited",
        "emergency_fund_disbursed",
        "emergency_fund_reversed",
        "fee_deducted",
        "fee_reversed",
        "airtime_purchase",
        "bill_payment",
        "group_created",
        "group_joined",
        "group_left",
        "group_dissolved",
        "account_created",
        "tier_upgraded",
        "tier_downgraded",
        "kyc_submitted",
        "kyc_approved",
        "kyc_rejected",
        "contribution_due",
        "contribution_payment_initiated",
        "contribution_processing_started",
        "contribution_paid_early",
        "contribution_paid_on_time",
        "contribution_paid_late",
        "contribution_missed",
        "contribution_recovered",
        "contribution_failed",
        "transfer_processing_started",
        "transfer_failed",
        "transfer_retry_started",
        "transfer_retry_completed",
        "transfer_provider_timeout",
        "transfer_provider_rejected",
        "transfer_provider_switched",
        "transfer_manual_review_required",
        "utility_payment_initiated",
        "utility_processing_started",
        "utility_confirmed",
        "utility_failed",
        "utility_reversed",
        "utility_retry_started",
        "utility_retry_completed",
        "utility_provider_timeout",
        "utility_provider_rejected",
        "utility_provider_switched",
        "utility_manual_review_required",
        "payout_requested",
        "payout_processing_started",
        "payout_failed",
        "payout_rejected",
        "payout_retry_started",
        "payout_retry_completed",
        "payout_provider_timeout",
        "payout_provider_rejected",
        "payout_provider_switched",
        "payout_manual_review_required",
        "group_activated",
        "group_health_degraded",
        "streak_milestone",
        "group_frozen",
        "group_unfrozen",
        "account_frozen",
        "account_unfrozen",
        "fraud_flag_resolved",
        "trust_band_changed",
        "trust_score_declining",
        "support_ticket_created",
        "support_ticket_replied",
        "support_ticket_status_updated",
        "support_ticket_resolved",
        "member_invited",
        "member_removed",
        "group_leadership_changed",
        "group_cycle_completed",
        "group_fully_funded",
        "group_milestone_earned",
        "payout_turn_approaching",
        "first_transfer_completed",
        "withdrawal_manual_review_required",
        "large_deposit_received",
        "first_transaction_completed",
        "stuck_pending_transaction",
        "aml_case_resolved",
        "dispute_resolved",
        "risk_flag_created",
        "risk_flag_resolved",
        "support_ticket_assigned",
        "support_ticket_escalated",
        "support_ticket_reopened",
        "support_ticket_sla_breached",
        "early_access_purchased",
        "pin_changed",
        "first_contribution_completed",
        "first_payout_completed",
        "first_savings_cycle_completed",
        "identity_verification_completed",
        "group_member_contributed",
        "group_member_joined",
        "chargeback_opened",
        "payout_pool_insufficient",
        "chargeback_resolved",
        "biometric_setting_changed",
        "security_setup_incomplete",
        "support_ticket_taking_longer",
        "phone_verified",
        "account_reengagement_nudge",
        "group_anniversary",
        "membership_milestone_reached",
        "contribution_recovery_encouragement",
        "payout_delayed",
        "money_summary_generated",
        "low_balance_warning",
        "utility_low_balance_predicted",
        "incident_notice",
        "feature_announced",
        "policy_update_notice",
        "kyc_incomplete_reminder",
        "identity_documents_uploaded",
        "device_registered",
        "device_removed",
        "new_device_login",
        "login_new_location",
        "reauth_required",
        "account_restricted_pending_review",
        "additional_verification_required",
        "scheduled_payment_executed",
        "scheduled_payment_failed",
        "emergency_fund_eligible",
        "invitation_sent",
        "referral_reward_earned",
        "referral_milestone_achieved",
        "reward_earned",
        "savings_goal_created",
        "savings_goal_progress_milestone",
        "savings_goal_completed",
        "group_join_requested",
        "group_join_request_resolved",
        "birthday_reached",
        "emergency_fund_debt_created",
        "emergency_fund_covered_default",
        "emergency_fund_debt_outstanding_reminder",
        "emergency_fund_debt_repaid",
        "emergency_fund_reserve_low",
        "migration_confirmation_requested",
        "migration_dispute_resolved",
        "reconciliation_critical_finding",
        "treasury_liquidity_critical",
        "failed_login_attempt",
        "otp_verification_failed",
        "email_changed",
        "phone_changed",
        "ai_finding_created",
        "ai_finding_critical",
        "ai_analysis_failed",
        "scheduled_job_failure_alert",
        "pin_locked",
        "transaction_pin_created",
        "transaction_pin_changed",
        "transaction_pin_reset",
        "transaction_pin_locked",
        "outward_payment_delayed",
      ],
      evidence_type: [
        "contribution_pattern",
        "payout_behavior",
        "utility_usage",
        "recovery_event",
        "streak_record",
        "capacity_signal",
        "trust_score_input",
        "group_completion",
        "default_event",
        "kyc_upgrade",
      ],
      failure_reason: [
        "insufficient_funds",
        "mfb_timeout",
        "mfb_rejected",
        "duplicate_transaction",
        "account_frozen",
        "daily_limit_exceeded",
        "weekly_limit_exceeded",
        "system_error",
        "user_cancelled",
        "manual_review_rejected",
      ],
      frequency_band_type: ["low", "mid", "high"],
      friction_type_enum: [
        "retry",
        "manual_review",
        "extended_recovery",
        "provider_switch",
        "reversal",
      ],
      group_status: ["forming", "active", "paused", "completed", "dissolved"],
      group_trust_band_type: [
        "unproven",
        "emerging",
        "consistent",
        "reliable",
        "anchor",
      ],
      group_visibility: ["private", "public"],
      identity_class_type: [
        "emerging",
        "developing",
        "established",
        "trusted",
        "institutional",
      ],
      intent_class: [
        "genuine_attempt",
        "external_failure",
        "negligent",
        "deliberate_default",
        "system_error",
        "unknown",
      ],
      ledger_entry_type: ["debit", "credit"],
      maturity_stage_type: [
        "seed",
        "observed",
        "verified",
        "trusted",
        "institutional",
      ],
      member_role: ["leader", "member"],
      member_status: [
        "invited",
        "active",
        "defaulted",
        "removed",
        "left",
        "completed",
        "requested",
      ],
      notification_category_type: [
        "group_contributions",
        "payouts",
        "group_activity",
        "low_balance",
        "transaction_alerts",
        "security_alerts",
        "monthly_statements",
        "receipts",
        "promotions",
        "account_verification",
        "support_updates",
        "system_alerts",
      ],
      notification_channel_role_type: ["primary", "secondary", "escalation"],
      notification_channel_type: ["push", "sms", "whatsapp", "email", "in_app"],
      notification_decision_status_type: [
        "generated",
        "queued",
        "dispatched",
        "completed",
        "dead_letter",
      ],
      notification_delivery_status_type: [
        "queued",
        "sent",
        "delivered",
        "opened",
        "clicked",
        "failed",
      ],
      notification_priority_type: ["critical", "high", "normal", "low"],
      operation_type_enum: [
        "deposit",
        "withdrawal",
        "transfer",
        "contribution",
        "payout",
        "airtime",
        "bill",
        "data",
        "emergency_fund_repayment",
      ],
      outcome_status: [
        "success",
        "failed",
        "pending",
        "reversed",
        "partially_completed",
        "recovered",
        "pending_review",
      ],
      payout_order_type: ["automatic", "manual"],
      prediction_basis_type: [
        "streak_momentum",
        "recovery_pattern",
        "capacity_growth",
        "insufficient_data",
        "cross_context_alignment",
      ],
      product_context_type: ["group_savings", "daily_utilities", "combined"],
      ratio_trend_type: ["improving", "stable", "declining"],
      recovery_type_enum: [
        "self_recovered",
        "admin_assisted",
        "system_reversed",
        "emergency_fund",
        "peer_assisted",
        "written_off",
      ],
      risk_severity: ["low", "medium", "high", "critical"],
      risk_state_type: ["new", "stable", "volatile", "recovering", "trusted"],
      rule_decision: [
        "allow",
        "block",
        "flag",
        "escalate_to_admin",
        "notify_user",
        "notify_group_leader",
        "pause_payout_eligibility",
        "flag_as_free_rider",
        "downgrade_trust",
        "restrict_action",
        "no_action",
        "flag_as_ef_reliant",
      ],
      rule_scope: [
        "group_savings",
        "daily_utilities",
        "kyc",
        "free_rider_detection",
        "all",
      ],
      score_trend_type: ["improving", "stable", "declining"],
      signal_core_type: [
        "reliability",
        "consistency",
        "recovery",
        "streaks",
        "stability",
        "ratios",
        "engagement",
        "social",
      ],
      signal_direction: ["positive", "negative", "neutral"],
      signal_intent_class: ["good_intent", "bad_intent", "neutral"],
      signal_product_type: ["group_savings", "daily_utilities"],
      signal_source: [
        "event",
        "rule_engine",
        "group_behavior",
        "manual_review",
      ],
      social_resolution_enum: [
        "leader_waived",
        "peer_covered",
        "emergency_fund",
        "group_vote",
      ],
      source_layer_type: [
        "behavioral_signals",
        "time_based_memory",
        "financial_capacity",
        "trust_engine",
        "group_behavior",
      ],
      suppression_reason_type: [
        "redundant_no_new_information",
        "duplicate_within_dedup_window",
        "preference_disabled",
        "frequency_cap_reached",
        "internal_event_no_user_consequence",
      ],
      trajectory_type: [
        "ascending",
        "stable",
        "declining",
        "recovering",
        "unknown",
      ],
      transaction_status: [
        "pending",
        "processing",
        "success",
        "failed",
        "reversed",
      ],
      trust_band_type: ["emerging", "known", "trusted", "respected", "elder"],
      volatility_band_type: ["low", "moderate", "high", "extreme"],
      volatility_trend_type: ["improving", "stable", "worsening"],
      window_type: ["7_day", "30_day", "90_day", "lifetime"],
    },
  },
} as const

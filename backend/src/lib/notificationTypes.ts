// ── Notification & Relationship Platform — Section 3 Infrastructure ──────────
//
// Types only. Mirrors the Postgres enums and table shapes created in
// 20260706_notification_platform_schema.sql exactly — no dispatch, queue, or
// business logic here. That is Milestone 2 (queue/worker) and beyond.
//
// Values must exactly match their Postgres enum counterparts.

export type NotificationPriority = "critical" | "high" | "normal" | "low";

export type NotificationChannel = "push" | "sms" | "whatsapp" | "email" | "in_app";

export type NotificationStatus =
  | "queued" | "sent" | "delivered" | "opened" | "clicked" | "failed" | "dead_letter";

// Matches the toggles already presented in account/NotificationsScreen.tsx —
// no renaming needed when that screen is wired to real preferences.
export type NotificationCategory =
  | "group_contributions" | "payouts"            | "group_activity"
  | "low_balance"         | "transaction_alerts" | "security_alerts"
  | "monthly_statements"  | "receipts"           | "promotions";

export type NotificationRow = {
  id:                   string;
  user_id:               string;
  event_id:              string | null;
  event_type:            string;          // Canonical Registry ID, e.g. "MM-04"
  category:              NotificationCategory;
  priority:              NotificationPriority;
  channel:               NotificationChannel;
  template_id:           string;
  template_variables:    Record<string, unknown>;
  rendered_copy:         string;
  status:                NotificationStatus;
  dedup_key:             string;
  attempt_count:         number;
  quiet_hours_deferred:  boolean;
  created_at:            string;
  sent_at:               string | null;
  delivered_at:          string | null;
  opened_at:             string | null;
  failed_reason:         string | null;
};

export type DeviceTokenRow = {
  id:            string;
  user_id:       string;
  platform:      "ios" | "android";
  token:         string;
  active:        boolean;
  last_seen_at:  string;
  created_at:    string;
};

export type NotificationPreferenceRow = {
  user_id:        string;
  category:       NotificationCategory;
  push_enabled:   boolean;
  sms_enabled:    boolean;
  email_enabled:  boolean;
  updated_at:     string;
};

export type NotificationDeadLetterRow = {
  id:                    string;
  notification_id:       string;
  final_failure_reason:  string;
  ops_alerted_at:        string | null;
  resolved_at:           string | null;
  created_at:            string;
};

// Every Priority tier's bundled default policy, per Section 8 of the spec.
// Consumed by the Decision Engine in Milestone 2+ — defined here now so the
// tier bundle is a single typed source of truth from the start, not
// re-derived ad hoc by whichever module needs it first.
export const PRIORITY_TIER_DEFAULTS: Record<
  NotificationPriority,
  {
    primaryChannel:   NotificationChannel;
    fallbackChannels: NotificationChannel[];
    bypassQuietHours: boolean;
    expiryHours:      number;
    maxRetries:       number;
  }
> = {
  critical: { primaryChannel: "push", fallbackChannels: ["sms", "whatsapp"], bypassQuietHours: true,  expiryHours: 72, maxRetries: 3 },
  high:     { primaryChannel: "push", fallbackChannels: ["sms"],             bypassQuietHours: false, expiryHours: 24, maxRetries: 2 },
  normal:   { primaryChannel: "in_app", fallbackChannels: ["push"],          bypassQuietHours: false, expiryHours: 12, maxRetries: 1 },
  low:      { primaryChannel: "in_app", fallbackChannels: [],                bypassQuietHours: false, expiryHours: 168, maxRetries: 0 },
};

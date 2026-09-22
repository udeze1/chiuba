// ── Notification & Relationship Platform — Section 3 Infrastructure ──────────
//
// Types only. Mirrors the Postgres enums and table shapes created in
// 20260709_notification_architecture_freeze.sql exactly — no dispatch, queue,
// or business logic here. That is Milestone 2 (queue/worker) and beyond.
//
// Values must exactly match their Postgres enum counterparts.

export type NotificationPriority = "critical" | "high" | "normal" | "low";

export type NotificationChannel = "push" | "sms" | "whatsapp" | "email" | "in_app";

export type NotificationChannelRole = "primary" | "secondary" | "escalation";

// Decision-level lifecycle (notifications.status) — distinct from the
// per-channel delivery-attempt lifecycle below. See Section 8, "Notification
// Lifecycle": two lifecycles, not one.
export type NotificationDecisionStatus =
  | "generated" | "queued" | "dispatched" | "completed" | "dead_letter";

// Delivery-attempt lifecycle (notification_deliveries.status) — one per
// channel attempt; a single decision can have several of these.
export type NotificationDeliveryStatus =
  | "queued" | "sent" | "delivered" | "opened" | "clicked" | "failed";

// Structured suppression reasons only — never free text (Section 3). Only
// an exact duplicate, a Preference Gate veto, a LOW-tier frequency-cap drop,
// or an Internal-only event result in a true suppression; every other
// "Should We Generate?" outcome defers rather than suppresses (Section 8).
export type SuppressionReason =
  | "redundant_no_new_information"
  | "duplicate_within_dedup_window"
  | "preference_disabled"
  | "frequency_cap_reached"
  | "internal_event_no_user_consequence";

// Matches the toggles already presented in account/NotificationsScreen.tsx —
// no renaming needed when that screen is wired to real preferences.
export type NotificationCategory =
  | "group_contributions"   | "payouts"            | "group_activity"
  | "low_balance"           | "transaction_alerts" | "security_alerts"
  | "monthly_statements"    | "receipts"           | "promotions"
  | "account_verification"  | "support_updates"
  // Added for RT-03/RT-04 (pre-AI critical-gap Task 1) — genuinely distinct
  // from every category above, which are all personal-finance categories
  // about the recipient's OWN account. This one is a platform-operational
  // alert to an admin, not a consumer notification.
  | "system_alerts";

// The DECISION — content and reasoning, written once, never mutated.
// Per-channel outcomes live on NotificationDeliveryRow below, not here.
export type NotificationRow = {
  id:                   string;
  user_id:               string;
  event_id:              string | null;   // source business event; nullable for time-based events (e.g. RL-04)
  event_type:            string;          // Canonical Registry ID, e.g. "MM-04"
  category:              NotificationCategory;
  priority:              NotificationPriority;
  template_id:           string;
  template_variables:    Record<string, unknown>;
  rendered_copy:         string;
  status:                NotificationDecisionStatus;
  dedup_key:             string;          // hash(user_id, events.id, template_id) — see Section 3, Deduplication Contract
  quiet_hours_deferred:  boolean;
  created_at:            string;
  updated_at:            string;          // bumped on every decision-level status transition
};

// One row per delivery ATTEMPT against a NotificationRow. Retries and channel
// escalation (Primary → Secondary → Escalation, Section 8) each add a new row
// here — the parent notification is never duplicated or mutated because of
// what happens on the channel side.
export type NotificationDeliveryRow = {
  id:               string;
  notification_id:  string;
  channel:          NotificationChannel;
  channel_role:     NotificationChannelRole;
  attempt_number:   number;
  status:           NotificationDeliveryStatus;
  sent_at:          string | null;
  delivered_at:     string | null;
  opened_at:        string | null;
  failed_reason:    string | null;
  next_retry_at:    string | null;   // drives re-queueing; a retry is never a blocking in-process wait
  created_at:       string;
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

// Normalized — one row per (user, category, channel) override. Row absence
// means the tier default applies (push/sms on, email/whatsapp off); users
// only get a row when they change something from default. A new channel is
// an enum value, not a schema migration (Section 3).
export type NotificationPreferenceRow = {
  user_id:     string;
  category:    NotificationCategory;
  channel:     NotificationChannel;
  enabled:     boolean;
  updated_at:  string;
};

// A decision NOT to generate — kept fully separate from NotificationRow,
// since a suppressed decision has no rendered content and needs no dedup_key.
export type NotificationSuppressionRow = {
  id:                  string;
  user_id:              string;
  event_id:             string | null;
  event_type:           string;
  would_be_priority:    NotificationPriority | null;
  would_be_category:    NotificationCategory | null;
  reason:               SuppressionReason;
  checked_at:           string;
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
//
// Channel roles match notification_deliveries.channel_role exactly — a null
// role means that tier doesn't use it (e.g. Normal/Low never escalate).
export const PRIORITY_TIER_DEFAULTS: Record<
  NotificationPriority,
  {
    primaryChannel:       NotificationChannel;
    secondaryChannel:     NotificationChannel | null;
    escalationChannel:    NotificationChannel | null;
    bypassQuietHours:     boolean;
    expiryHours:          number;
    maxRetries:           number;
    // Seconds to wait before each retry attempt — array length is the
    // authoritative retry count the queue worker schedules (Section 8's
    // exact per-tier ladder: Critical 30s/2min/10min, High 5min/30min,
    // Normal/Low: no retry, "no escalation").
    retryDelaysSeconds:   number[];
  }
> = {
  critical: { primaryChannel: "push",   secondaryChannel: "sms",  escalationChannel: "whatsapp", bypassQuietHours: true,  expiryHours: 72,  maxRetries: 3, retryDelaysSeconds: [30, 120, 600] },
  high:     { primaryChannel: "push",   secondaryChannel: "sms",  escalationChannel: null,        bypassQuietHours: false, expiryHours: 24,  maxRetries: 2, retryDelaysSeconds: [300, 1800] },
  normal:   { primaryChannel: "in_app", secondaryChannel: "push", escalationChannel: null,        bypassQuietHours: false, expiryHours: 12,  maxRetries: 1, retryDelaysSeconds: [] },
  low:      { primaryChannel: "in_app", secondaryChannel: "push", escalationChannel: null,        bypassQuietHours: false, expiryHours: 168, maxRetries: 0, retryDelaysSeconds: [] },
};

import crypto from "crypto";
import { currentContext } from "./requestContext";
import { supabase } from "./supabase";
import { reportBookkeepingFailure } from "./bookkeeping";

// All values must exactly match the event_type Postgres enum.
// Historical types (bottom section) are still valid — they exist in the DB
// and may appear in older records. New code uses the specific types above them.
type EventType =
  // Contributions
  | "contribution_due"
  | "contribution_payment_initiated" | "contribution_processing_started"
  | "contribution_paid_early"        | "contribution_paid_on_time" | "contribution_paid_late"
  | "contribution_missed"            | "contribution_recovered"
  | "contribution_reversed"          | "contribution_failed"
  // Transfers (wallet-to-wallet + deposits via provider)
  | "transfer_initiated"        | "transfer_processing_started"
  | "transfer_completed"        | "transfer_failed"        | "transfer_reversed"
  | "transfer_retry_started"    | "transfer_retry_completed"
  | "transfer_provider_timeout" | "transfer_provider_rejected" | "transfer_provider_switched"
  | "transfer_manual_review_required"
  | "first_transfer_completed"  | "large_deposit_received" | "first_transaction_completed"
  | "stuck_pending_transaction" | "money_summary_generated"
  | "low_balance_warning" | "utility_low_balance_predicted"
  | "incident_notice" | "feature_announced" | "policy_update_notice"
  | "kyc_incomplete_reminder"
  // Withdrawals (wallet → external bank account via VFD)
  | "withdrawal_completed" | "withdrawal_reversed" | "withdrawal_initiated"
  | "withdrawal_manual_review_required"
  // DR-TL4 (Day 104): an UNRESOLVED outward payment that has passed the 30-minute escalation (provider outcome not known). Not a completion, a reversal or a risk hold. Needs migration 20261128100000 (event_type enum).
  | "outward_payment_delayed"
  // Utilities (airtime, data, bills)
  | "utility_payment_initiated" | "utility_processing_started"
  | "utility_confirmed"         | "utility_failed"          | "utility_reversed"
  | "utility_retry_started"     | "utility_retry_completed"
  | "utility_provider_timeout"  | "utility_provider_rejected" | "utility_provider_switched"
  | "utility_manual_review_required"
  // Payouts (group pool → member wallet)
  | "payout_requested"          | "payout_processing_started"
  | "payout_completed"          | "payout_failed"           | "payout_rejected" | "payout_reversed"
  | "payout_retry_started"      | "payout_retry_completed"
  | "payout_provider_timeout"   | "payout_provider_rejected" | "payout_provider_switched"
  | "payout_manual_review_required"
  // Group lifecycle
  | "group_created" | "group_joined" | "group_left" | "group_dissolved"
  | "group_join_requested" | "group_join_request_resolved"
  | "birthday_reached"
  | "group_activated" | "group_health_degraded"
  | "group_frozen" | "group_unfrozen"
  | "member_invited" | "member_removed" | "group_leadership_changed"
  | "group_cycle_completed" | "group_fully_funded" | "group_milestone_earned"
  | "payout_turn_approaching" | "early_access_purchased"
  | "payout_pool_insufficient" | "group_anniversary"
  | "contribution_recovery_encouragement" | "payout_delayed"
  // First-time milestones (Notification Audit Phase 2 — Needs Wiring)
  | "first_contribution_completed" | "first_payout_completed" | "first_savings_cycle_completed"
  // Fan-out to other members (Notification Audit Phase 2 — Needs Wiring)
  | "group_member_contributed" | "group_member_joined"
  // Behavioral milestones
  | "streak_milestone" | "trust_band_changed" | "trust_score_declining"
  // Account & KYC
  | "account_created" | "tier_upgraded" | "tier_downgraded"
  | "kyc_submitted"   | "kyc_approved"  | "kyc_rejected"
  | "identity_verification_completed" | "phone_verified"
  | "identity_documents_uploaded"
  | "device_registered" | "device_removed" | "new_device_login" | "login_new_location"
  | "reauth_required" | "account_restricted_pending_review" | "additional_verification_required"
  | "scheduled_payment_executed" | "scheduled_payment_failed"
  | "emergency_fund_eligible"
  | "invitation_sent" | "referral_reward_earned" | "referral_milestone_achieved" | "reward_earned"
  | "account_reengagement_nudge" | "membership_milestone_reached"
  | "account_frozen"  | "account_unfrozen" | "fraud_flag_resolved"
  | "transaction_pin_created" | "transaction_pin_changed" | "transaction_pin_reset" | "transaction_pin_locked"
  | "pin_changed" | "pin_locked" | "biometric_setting_changed" | "security_setup_incomplete"
  // AI Operational Layer V1, Phase 1 — Security Instrumentation. All 4
  // Internal (never user-facing — see eventRegistry.ts's entries for these);
  // emitted only when the attempt/change resolves to a real, existing user —
  // never invented for an unresolvable identifier. Pure observability
  // signals for the AI Security Intelligence domain to read/correlate later;
  // no new detection, threshold, or alerting logic lives here.
  | "failed_login_attempt" | "otp_verification_failed"
  | "email_changed" | "phone_changed"
  // AI Operational Layer V1, Phase 2 — the AI layer's own three lifecycle
  // events (architecture doc Section 7). ai_finding_created/failed stay
  // Internal (observability only, same as the Phase 1 security events
  // above); ai_finding_critical is the one non-Internal event in this
  // group — it is what alertOpsAdmins() fans out through the existing
  // Critical-priority notification ladder, mirroring RT-07/RT-08 exactly.
  | "ai_finding_created" | "ai_finding_critical" | "ai_analysis_failed"
  // Admin decisions that change compliance/risk/dispute standing (Layer 16)
  | "aml_case_resolved" | "dispute_resolved"
  | "risk_flag_created" | "risk_flag_resolved"
  // Support
  | "support_ticket_created" | "support_ticket_replied"
  | "support_ticket_status_updated" | "support_ticket_resolved"
  | "support_ticket_assigned" | "support_ticket_escalated"
  | "support_ticket_reopened" | "support_ticket_sla_breached"
  | "support_ticket_taking_longer"
  | "chargeback_opened" | "chargeback_resolved"
  // Fees & emergency fund
  | "fee_deducted" | "fee_reversed"
  | "emergency_fund_requested" | "emergency_fund_approved"  | "emergency_fund_rejected"
  | "emergency_fund_credited"  | "emergency_fund_disbursed" | "emergency_fund_reversed"
  // Emergency Fund debt attribution & recovery
  | "emergency_fund_debt_created" | "emergency_fund_covered_default"
  | "emergency_fund_debt_outstanding_reminder" | "emergency_fund_debt_repaid"
  | "emergency_fund_reserve_low"
  // Existing-Group Migration (GS-49/50). Activation itself reuses the
  // existing "group_activated" value — no new event needed for it.
  | "migration_confirmation_requested" | "migration_dispute_resolved"
  // Ops/Admin alerts (RT-03/RT-04) — pre-AI critical-gap Task 1. Fanned out
  // once per active admin_users row by opsAlerts.ts's alertOpsAdmins(),
  // mirroring broadcasts.ts's own per-recipient emitEvent() pattern exactly.
  | "reconciliation_critical_finding" | "treasury_liquidity_critical"
  // RT-09: an essential scheduled job failed (jobAlerting.ts). The matching
  // DB enum value is added by migration 20261009120000.
  | "scheduled_job_failure_alert"
  // Historical — valid DB enum values, retained for existing records
  | "contribution_initiated" | "contribution_completed"
  | "payout_triggered"
  | "airtime_purchase" | "bill_payment";

type AggregateType = "user" | "group" | "system" | "emergency_fund";

export type EmitEventParams = {
  eventType:     EventType;
  aggregateId:   string;
  aggregateType: AggregateType;
  payload:       Record<string, unknown>;
  amount?:       number;
  currency?:     string;
  transactionId?: string;
  destinationId?: string;
  initiatedBy?:  string;
  correlationId?: string;
  source?:       string;
};

/** Stable JSON: object keys sorted recursively, so the text does not depend on key order (PostgreSQL jsonb reorders keys). */
export function canonicalJson(v: unknown): string {
  const norm = (x: unknown): unknown => Array.isArray(x) ? x.map(norm) : x && typeof x === "object" ? Object.fromEntries(Object.keys(x as object).sort().map(k => [k, norm((x as Record<string, unknown>)[k])])) : x;
  return JSON.stringify(norm(v));
}
export type HashableEvent = { event_type: string; aggregate_id: string; payload: unknown; previous_hash: string; created_at: string };
/** The v2 event hash: a pure function of stored fields. */
export function eventHashFor(e: HashableEvent): string {
  const at = new Date(e.created_at).toISOString();
  return crypto.createHash("sha256").update(`v2:${e.event_type}:${e.aggregate_id}:${canonicalJson(e.payload)}:${e.previous_hash}:${at}`).digest("hex");
}
/** True when the stored hash equals the recomputed v2 hash. False means "legacy (v1) or altered": a v1 event cannot be told apart from a tampered one. */
export function verifyEventContent(e: HashableEvent & { hash: string }): boolean {
  try { return eventHashFor(e) === e.hash; } catch { return false; }
}

// Every action in CHiUBA that affects money or group state emits an event.
// Events are immutable and chained by hash — the complete history of the system.
// Idempotent: re-emitting the same eventType for the same transactionId returns the existing event.
export async function emitEvent(params: EmitEventParams) {
  // Idempotency guard — prevents duplicate events on retries or double-calls
  if (params.transactionId) {
    const { data: existing } = await supabase
      .from("events")
      .select("id, event_type, aggregate_id, hash")
      .eq("transaction_id", params.transactionId)
      .eq("event_type", params.eventType)
      .maybeSingle();

    if (existing) {
      return existing;
    }
  }

  // Fetch the last event hash for this aggregate to maintain chain integrity
  const { data: lastEvent } = await supabase
    .from("events")
    .select("hash")
    .eq("aggregate_id", params.aggregateId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const previousHash = lastEvent?.hash ?? "GENESIS";

  // v2 hash (Stage 3, Phase 1): every input is a STORED field (event_type, aggregate_id, payload, previous_hash, created_at), so a row can be re-hashed and
  // its content checked later (verifyEventContent). The v1 hash used Date.now(), which was never stored. Existing rows are untouched.
  const hashedAt = new Date().toISOString();
  const hash = eventHashFor({ event_type: params.eventType, aggregate_id: params.aggregateId, payload: params.payload, previous_hash: previousHash, created_at: hashedAt });

  const { data: event, error } = await supabase
    .from("events")
    .insert({
      event_type:     params.eventType,
      aggregate_id:   params.aggregateId,
      aggregate_type: params.aggregateType,
      payload:        params.payload,
      amount:         params.amount,
      currency:       params.currency ?? "NGN",
      transaction_id: params.transactionId,
      destination_id: params.destinationId,
      initiated_by:   params.initiatedBy,
      correlation_id: params.correlationId ?? currentContext().correlationId ?? null,     // everything one request caused shares one correlation id (lib/requestContext.ts)
      source:         params.source ?? "backend",
      hash,
      previous_hash:  previousHash,
      created_at:     hashedAt,
      status:         "pending",
    })
    .select()
    .single();

  if (error || !event) {
    // Event failure must never block the primary operation that triggered it.
    // Log loudly — this is an audit gap that requires investigation.
    console.error("[AUDIT FAILURE] Failed to emit event — requires investigation:", {
      eventType:   params.eventType,
      aggregateId: params.aggregateId,
      error:       error?.message,
    });
    // An event that was not recorded is an evidence gap (its signal is skipped too). Make it visible to operations; never block the caller.
    reportBookkeepingFailure({ operation: "events.emit", moneyMoved: "unknown", next: "needs_reconciliation", entityType: "events", entityId: params.aggregateId, transactionId: params.transactionId, detail: `${params.eventType}: ${error?.message ?? "no row returned"}` });
    return { id: null, event_type: params.eventType, aggregate_id: params.aggregateId };
  }

  return event;
}

// ── Event lifecycle ───────────────────────────────────────────────────────────

// Marks an event as processed after all downstream handlers have confirmed success.
// Only advances pending → processed. Never goes backward.
export async function markEventProcessed(eventId: string): Promise<void> {
  const { error } = await supabase
    .from("events")
    .update({ status: "processed", processed_at: new Date().toISOString() } as never)
    .eq("id", eventId)
    .eq("status", "pending");

  if (error) {
    console.error("[EVENTS] markEventProcessed failed:", { eventId, error: error.message });
  }
}

// ── Read API (used by Layer 15 Analytics, Layer 16 Admin, Layer 20 Observability) ──

// Returns event history for a given aggregate in reverse-chronological order.
// Supports optional filtering by event type and cursor-based pagination.
export async function getEventHistory(
  aggregateId: string,
  options: { limit?: number; eventTypes?: EventType[]; after?: string } = {}
) {
  const { limit = 50, eventTypes, after } = options;

  let query = supabase
    .from("events")
    .select("id, event_type, aggregate_type, payload, amount, currency, transaction_id, initiated_by, status, hash, created_at, processed_at")
    .eq("aggregate_id", aggregateId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (eventTypes && eventTypes.length > 0) {
    query = query.in("event_type", eventTypes);
  }
  if (after) {
    query = query.gt("created_at", after);
  }

  const { data, error } = await query;
  if (error) {
    console.error("[EVENTS] getEventHistory failed:", { aggregateId, error: error.message });
    return [];
  }
  return data ?? [];
}

// Returns a summary of event activity for a user — counts by type, total amounts, last seen.
// Primary input for the analytics dashboard (Layer 15).
export async function getUserEventSummary(userId: string) {
  const { data, error } = await supabase
    .from("events")
    .select("event_type, amount, created_at")
    .eq("aggregate_id", userId)
    .eq("aggregate_type", "user")
    .order("created_at", { ascending: false });

  if (error || !data) {
    console.error("[EVENTS] getUserEventSummary failed:", { userId, error: error?.message });
    return null;
  }

  const summary: Record<string, { count: number; totalAmount: number; lastAt: string }> = {};

  for (const event of data) {
    if (!summary[event.event_type]) {
      summary[event.event_type] = { count: 0, totalAmount: 0, lastAt: event.created_at ?? "" };
    }
    summary[event.event_type].count++;
    summary[event.event_type].totalAmount += event.amount ?? 0;
  }

  return { userId, eventCounts: summary, totalEvents: data.length };
}

// Returns recent events for a group — used by group analytics and admin dashboard.
export async function getGroupEvents(groupId: string, limit = 50) {
  return getEventHistory(groupId, { limit });
}

// ── Chain integrity ───────────────────────────────────────────────────────────

// Verifies that the hash chain for an aggregate is intact — no events have been
// tampered with or inserted out of order. Used by compliance audits and Layer 20.
export async function verifyChainIntegrity(aggregateId: string): Promise<{
  valid:        boolean;
  checkedCount: number;
  firstBrokenAt?: string;
  /** Events whose previous_hash is shared with another event of the same aggregate (a forked chain: concurrent emits read the same last hash). */
  forks?:        number;
  /** Events whose stored hash equals the recomputed v2 hash. */
  contentVerified?: number;
  /** Events that could not be content-verified: legacy (v1) events or altered rows (indistinguishable). */
  contentUnverified?: number;
}> {
  const { data: events, error } = await supabase
    .from("events")
    .select("id, event_type, aggregate_id, payload, hash, previous_hash, created_at")
    .eq("aggregate_id", aggregateId)
    .order("created_at", { ascending: true });

  if (error || !events || events.length === 0) {
    return { valid: true, checkedCount: 0 };
  }

  const seen = new Map<string, number>();
  for (const e of events) seen.set(e.previous_hash, (seen.get(e.previous_hash) ?? 0) + 1);
  const forks = [...seen.values()].filter(n => n > 1).reduce((a2, n) => a2 + n, 0);
  const verified = events.filter(e => verifyEventContent(e as unknown as HashableEvent & { hash: string })).length;
  const extra = { forks, contentVerified: verified, contentUnverified: events.length - verified };

  if (events[0].previous_hash !== "GENESIS") {
    return { valid: false, checkedCount: 1, firstBrokenAt: events[0].id, ...extra };
  }

  for (let i = 1; i < events.length; i++) {
    if (events[i].previous_hash !== events[i - 1].hash) {
      return { valid: false, checkedCount: i + 1, firstBrokenAt: events[i].id, ...extra };
    }
  }

  return { valid: true, checkedCount: events.length, ...extra };
}

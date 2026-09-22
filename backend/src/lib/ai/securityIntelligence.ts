// ── AI Operational Layer V1 — Security Intelligence ─────────────────────────
// (docs/AI_OPERATIONAL_LAYER_V1_ARCHITECTURE.md, Section 3.4)
//
// Reads only what is REAL today, per the architecture doc's explicit
// real-vs-not-captured split: sessions, devices, risk_profiles,
// cross_account_signals (via crossAccountIntelligence.ts's own existing
// getNetworkContextForUser), admin_actions, and the events table's own
// real security-relevant event types (6 pre-existing + the 4 Phase 1
// instrumentation events this same pass added: failed_login_attempt,
// otp_verification_failed, email_changed, phone_changed). Nothing here
// invents a data source the codebase doesn't already have — repeated-OTP,
// password/PIN-reset-abuse detail, and identity_audit_logs remain real,
// named blind spots (see the final implementation report), not silently
// worked around.

import { supabase } from "../supabase";
import { aiProvider, type EvidenceItem } from "./aiProvider";
import { validateInvestigationOutput } from "./aiValidation";
import { startInvestigationRun, completeInvestigationRun, createFinding, hasOpenFindingOfType } from "./aiFindings";
import { alertOnAiFinding, recordAnalysisFailed } from "./aiEscalation";

// The real, live-emitted event types this domain treats as security-
// relevant — architecture doc Section 3.4.C, plus the Phase 1 additions
// from this same pass (events.ts's own comment block on those 4 explains
// why they're Internal but still real, sourced, timestamped signals).
export const SECURITY_TRIGGER_EVENT_TYPES = [
  "device_registered", "new_device_login", "login_new_location",
  "reauth_required", "account_restricted_pending_review", "additional_verification_required",
  "failed_login_attempt", "otp_verification_failed", "email_changed", "phone_changed",
] as const;

const HIGH_SEVERITY_TRIGGERS = new Set(["account_restricted_pending_review", "additional_verification_required"]);

export async function investigateSecurityFinding(params: {
  userId: string;
  triggerHint: string;
  triggerEventId: string | null;
}): Promise<void> {
  const { userId, triggerHint, triggerEventId } = params;
  const severityFloor = HIGH_SEVERITY_TRIGGERS.has(triggerHint) ? ("high" as const) : ("notable" as const);

  if (await hasOpenFindingOfType("user", userId, "security_correlation")) {
    return;
  }

  const runIdForLog = await startInvestigationRun({ domain: "security", triggerType: "event", triggerEventId });
  if (!runIdForLog) return;

  try {
    const evidence = await assembleSecurityEvidence(userId);

    const input = { domain: "security" as const, triggerHint: "security_correlation", severityFloor, entityType: "user", entityId: userId, evidence, additionalContext: `Triggered by "${triggerHint}".` };
    const result = await aiProvider.investigate(input);
    const validation = validateInvestigationOutput(input, result.output);

    if (!validation.valid) {
      await completeInvestigationRun(runIdForLog, { status: "validation_failed", result, errorMessage: validation.reason });
      await recordAnalysisFailed("security", "user", userId, validation.reason);
      return;
    }

    const finding = await createFinding({ domain: "security", entityType: "user", entityId: userId, input, output: result.output, result, relatedEventId: triggerEventId });
    await completeInvestigationRun(runIdForLog, { status: "completed", findingId: finding?.id ?? null, result });

    if (finding) await alertOnAiFinding(finding);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "unknown error";
    await completeInvestigationRun(runIdForLog, { status: "failed", errorMessage: message });
    await recordAnalysisFailed("security", "user", userId, message);
    console.error("[AI:SECURITY] investigateSecurityFinding failed:", err);
  }
}

// Hourly correlation sweep (architecture doc Section 3.4.D) — the domain's
// primary analytical value given V1's real data: patterns spanning
// multiple individually-unremarkable events that no single event trigger
// would catch alone. Reads admin_actions for the 3 highest-risk action
// types and any new cross_account_signals row in the window; never
// touches any table this domain doesn't already read elsewhere.
export async function runSecurityCorrelationSweep(windowMinutes = 60): Promise<{ investigated: number; errors: string[] }> {
  const since = new Date(Date.now() - windowMinutes * 60 * 1000).toISOString();
  const errors: string[] = [];
  let investigated = 0;

  const { data: riskyActions, error: actionsError } = await supabase
    .from("admin_actions")
    .select("id, actor_id, action_type, created_at")
    .in("action_type", ["reverse_transactions", "manage_admins", "manage_system_state"])
    .gte("created_at", since);

  if (actionsError) errors.push(`admin_actions query failed: ${actionsError.message}`);

  const distinctActors = [...new Set((riskyActions ?? []).map(a => a.actor_id))];
  for (const actorId of distinctActors) {
    if (await hasOpenFindingOfType("admin", actorId, "admin_activity_correlation")) continue;
    try {
      await investigateAdminActivityCorrelation(actorId, (riskyActions ?? []).filter(a => a.actor_id === actorId));
      investigated++;
    } catch (err: unknown) {
      errors.push(`admin ${actorId}: ${err instanceof Error ? err.message : "unknown error"}`);
    }
  }

  const { data: newSignals, error: signalsError } = await supabase
    .from("cross_account_signals")
    .select("primary_user_id, signal_type, confidence, detected_at")
    .gte("detected_at", since);

  if (signalsError) errors.push(`cross_account_signals query failed: ${signalsError.message}`);

  const distinctPrimaries = [...new Set((newSignals ?? []).map(s => s.primary_user_id))];
  for (const userId of distinctPrimaries) {
    try {
      await investigateSecurityFinding({ userId, triggerHint: "cross_account_signal_sweep", triggerEventId: null });
      investigated++;
    } catch (err: unknown) {
      errors.push(`user ${userId}: ${err instanceof Error ? err.message : "unknown error"}`);
    }
  }

  return { investigated, errors };
}

async function investigateAdminActivityCorrelation(actorId: string, recentActions: { id: string; action_type: string; created_at: string }[]): Promise<void> {
  const runIdForLog = await startInvestigationRun({ domain: "security", triggerType: "scheduled", triggerEventId: null });
  if (!runIdForLog) return;

  try {
    const evidence: EvidenceItem[] = recentActions.map(a => ({
      table: "admin_actions",
      id: a.id,
      summary: { action_type: a.action_type, created_at: a.created_at },
    }));

    const input = { domain: "security" as const, triggerHint: "admin_activity_correlation", severityFloor: "high" as const, entityType: "admin", entityId: actorId, evidence, additionalContext: `${recentActions.length} highest-risk admin action(s) by this admin in the sweep window.` };
    const result = await aiProvider.investigate(input);
    const validation = validateInvestigationOutput(input, result.output);

    if (!validation.valid) {
      await completeInvestigationRun(runIdForLog, { status: "validation_failed", result, errorMessage: validation.reason });
      await recordAnalysisFailed("security", "admin", actorId, validation.reason);
      return;
    }

    const finding = await createFinding({ domain: "security", entityType: "admin", entityId: actorId, input, output: result.output, result, relatedEventId: null });
    await completeInvestigationRun(runIdForLog, { status: "completed", findingId: finding?.id ?? null, result });

    if (finding) await alertOnAiFinding(finding);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "unknown error";
    await completeInvestigationRun(runIdForLog, { status: "failed", errorMessage: message });
    await recordAnalysisFailed("security", "admin", actorId, message);
    console.error("[AI:SECURITY] investigateAdminActivityCorrelation failed:", err);
  }
}

async function assembleSecurityEvidence(userId: string): Promise<EvidenceItem[]> {
  const [sessions, devices, riskProfile, recentEvents, signals] = await Promise.all([
    supabase.from("sessions").select("session_id, device_id, ip_address, location, login_time, is_active").eq("user_id", userId).order("login_time", { ascending: false }).limit(5),
    supabase.from("devices").select("device_id, device_type, trusted, last_seen").eq("user_id", userId).order("last_seen", { ascending: false }).limit(5),
    supabase.from("risk_profiles").select("id, overall_risk, behavior_risk, identity_risk, trust_risk, risk_state, last_calculated_at").eq("user_id", userId).maybeSingle(),
    supabase.from("events").select("id, event_type, created_at, payload").eq("aggregate_id", userId).in("event_type", SECURITY_TRIGGER_EVENT_TYPES as unknown as string[]).order("created_at", { ascending: false }).limit(20),
    supabase.from("cross_account_signals").select("id, signal_type, related_user_ids, confidence, detected_at").or(`primary_user_id.eq.${userId},related_user_ids.cs.{${userId}}`).order("detected_at", { ascending: false }).limit(10),
  ]);

  const evidence: EvidenceItem[] = [];

  for (const s of sessions.data ?? []) {
    evidence.push({ table: "sessions", id: s.session_id, summary: { device_id: s.device_id, ip_address: s.ip_address, location: s.location, login_time: s.login_time, is_active: s.is_active } });
  }
  for (const d of devices.data ?? []) {
    evidence.push({ table: "devices", id: d.device_id, summary: { device_type: d.device_type, trusted: d.trusted, last_seen: d.last_seen } });
  }
  if (riskProfile.data) {
    evidence.push({ table: "risk_profiles", id: riskProfile.data.id, summary: riskProfile.data });
  }
  for (const e of recentEvents.data ?? []) {
    evidence.push({ table: "events", id: e.id, summary: { event_type: e.event_type, created_at: e.created_at, payload: e.payload } });
  }
  for (const sig of signals.data ?? []) {
    evidence.push({ table: "cross_account_signals", id: sig.id, summary: { signal_type: sig.signal_type, related_user_ids: sig.related_user_ids, confidence: sig.confidence, detected_at: sig.detected_at } });
  }

  return evidence;
}

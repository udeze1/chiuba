// ── AI Operational Layer V1 — Finding Escalation ────────────────────────────
// (docs/AI_OPERATIONAL_LAYER_V1_ARCHITECTURE.md, Sections 7/9)
//
// The ONLY place any domain orchestration module reaches toward a human.
// This deliberately reuses opsAlerts.ts's existing fan-out — the same path
// RT-07/RT-08 already use — rather than inventing a second alerting
// mechanism for AI findings. This module has no write access to anything but
// emitEvent() calls (the AI-01/AI-03 records below, and the per-admin
// ai_finding_critical fan-out inside alertOpsAdmins()).
//
// What travels through those events is deliberately narrow: only the
// deterministic domain, the allowlisted finding type, and entity/finding ids.
// The model's narrative, recommendedAction, findingType and evidence never
// enter an event payload, and so can never reach a notification channel.
//
// D1 (AI Finding Delivery): even the narrow ai_finding_critical path above
// is currently disabled by default (AI_EXTERNAL_ESCALATION_ENABLED=false,
// see externalAiEscalationEnabled() below) — for the current CHiUBA stage,
// AI findings are delivered to the Operational Dashboard only, never to an
// external channel. AI-01 (ai_finding_created) is unaffected and always
// fires — it is Internal-classified and never reaches a notification
// channel regardless of this flag.

import { randomUUID } from "crypto";
import { alertOpsAdmins } from "../opsAlerts";
import { emitEvent } from "../events";
import type { AiDomain, AiFindingRow } from "./aiFindings";

// ── Deterministic paging boundary (safety audit F2) ─────────────────────────
// Which (domain, finding type) pairs are ever allowed to page every active
// admin. This is a fixed table in code, not something a model can extend or
// influence: it names exactly the triggers whose own deterministic floor is
// "critical" (critical reconciliation mismatch, critical treasury liquidity,
// a severity>=4 fraud flag). A finding pages only if BOTH hold: its type is
// listed here for its domain, AND its persisted severity is "critical" — and
// persisted severity is itself bounded by the trigger (aiValidation.ts
// boundSeverity), so the model cannot raise anything else to "critical".
// Trust and Security findings never page, by design — they are visible in the
// AI Findings queue but do not interrupt anyone.
export const CRITICAL_ESCALATION_FINDING_TYPES: Record<AiDomain, readonly string[]> = {
  reconciliation: ["critical_mismatch_pattern", "liquidity_critical"],
  fraud_aml: ["fraud_flag_review"],
  trust: [],
  security: [],
};

export function shouldPageAdmins(finding: Pick<AiFindingRow, "domain" | "finding_type" | "severity">): boolean {
  return (
    finding.severity === "critical" &&
    (CRITICAL_ESCALATION_FINDING_TYPES[finding.domain] ?? []).includes(finding.finding_type)
  );
}

// ── D1 — AI Finding Delivery ─────────────────────────────────────────────────
// Reversible kill switch for AI-specific EXTERNAL escalation (push/SMS/
// WhatsApp), independent of shouldPageAdmins() above. shouldPageAdmins()
// still decides WHETHER a finding is critical-worthy (F2's deterministic
// gate, unchanged); this decides whether that verdict is additionally
// delivered outside the dashboard right now. Read fresh on every call
// (never cached at module load, unlike aiProvider.ts's provider singleton),
// so it can be flipped by an ops restart alone, no code change. Default
// "false": the current CHiUBA product decision is that AI findings are
// dashboard-only — every finding, at every severity, is always fully
// visible via GET /admin/ai-findings regardless of this flag. This affects
// ONLY the ai_finding_critical fan-out below — RT-07/RT-08 and every other
// notification already in the platform are untouched.
export function externalAiEscalationEnabled(): boolean {
  return process.env.AI_EXTERNAL_ESCALATION_ENABLED === "true";
}

// Called once, right after a finding is durably persisted (createFinding()
// succeeded). Internal AI-01/AI-03 events exist purely so the Operational
// Dashboard's own audit trail and the eventProcessor.ts consumption path
// see every finding/failure uniformly — they never reach a notification
// channel (Internal classification, eventRegistry.ts AI-01/AI-03).
// aggregateType is "system", and each event's aggregateId is a UUID that
// belongs to the AI layer's own record — never an id borrowed from a
// user/admin/run/flag — because emitEvent() chains hashes by aggregate_id
// alone. AI-01 uses the finding's own id (already its own single-event
// chain); AI-03 uses a fresh UUID per failure (below). The real entity the
// event concerns travels in the payload, and in ai_findings.entity_type/
// entity_id itself.
export async function recordFindingCreated(finding: AiFindingRow): Promise<void> {
  await emitEvent({
    eventType: "ai_finding_created",
    aggregateId: finding.id,
    aggregateType: "system",
    payload: { domain: finding.domain, findingType: finding.finding_type, severity: finding.severity, entityType: finding.entity_type, entityId: finding.entity_id },
    source: "ai_operational_layer",
  }).catch(err => console.error("[AI_ESCALATION] recordFindingCreated failed:", (err as Error).message));
}

// Safety audit F6. This used to pass the investigated entity's own id as the
// event's aggregateId, which (a) threaded an AI event into that user's/admin's/
// run's real hash chain, since emitEvent() looks up the previous hash by
// aggregate_id only, and (b) could never be recorded for the treasury
// singleton, whose entityId is the string "treasury" and events.aggregate_id
// is a uuid column. A fresh UUID per failure gives every failure event its own
// single-event chain and is always a valid uuid; the entity's real identity
// (including a non-uuid id like "treasury") now lives in the payload, where it
// was previously missing entirely.
export async function recordAnalysisFailed(domain: string, entityType: string, entityId: string, reason: string): Promise<void> {
  await emitEvent({
    eventType: "ai_analysis_failed",
    aggregateId: randomUUID(),
    aggregateType: "system",
    payload: { domain, entityType, entityId, reason },
    source: "ai_operational_layer",
  }).catch(err => console.error("[AI_ESCALATION] recordAnalysisFailed failed:", (err as Error).message));
}

// Called for every validated, persisted finding. Pages every active admin
// (exactly like RT-07/RT-08, through the same real Critical-priority
// escalation ladder — push -> sms -> whatsapp, quiet-hours bypass) only when
// shouldPageAdmins() says so. Everything else is visible in the dashboard's
// AI Findings queue but does not interrupt anyone.
//
// Note (unchanged, deliberate): alertOpsAdmins() emits ai_finding_critical
// once per admin with that admin's user id as aggregateId — the notification
// mapping requires aggregate_id to be the recipient, exactly as RT-07/RT-08
// already do — so this one event type sits in each admin's own event stream.
export async function alertOnAiFinding(finding: AiFindingRow): Promise<void> {
  await recordFindingCreated(finding);

  if (!shouldPageAdmins(finding)) return;

  // D1 — dashboard-only delivery for the current CHiUBA stage. The finding
  // is already fully visible in the Operational Dashboard's AI Findings
  // queue (independent of this event path, see aiFindings.ts's getFindings()/
  // getFindingById()) with its real severity/status; only the additional
  // SMS/WhatsApp/push fan-out is suppressed here, reversibly.
  if (!externalAiEscalationEnabled()) {
    console.log(
      `[AI_ESCALATION] Critical finding ${finding.id} (${finding.domain}/${finding.finding_type}) — ` +
      `external escalation disabled (AI_EXTERNAL_ESCALATION_ENABLED=false); dashboard-only for now.`
    );
    return;
  }

  await alertOpsAdmins("ai_finding_critical", {
    domain: finding.domain,
    findingType: finding.finding_type,
    findingId: finding.id,
    entityType: finding.entity_type,
    entityId: finding.entity_id,
  }).catch(err => console.error("[AI_ESCALATION] alertOnAiFinding failed:", (err as Error).message));
}

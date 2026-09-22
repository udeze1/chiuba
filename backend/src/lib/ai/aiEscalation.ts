// ── AI Operational Layer V1 — Finding Escalation ────────────────────────────
// (docs/AI_OPERATIONAL_LAYER_V1_ARCHITECTURE.md, Sections 7/9)
//
// The ONLY place any domain orchestration module reaches toward a human.
// This deliberately reuses opsAlerts.ts's existing fan-out — the same path
// RT-07/RT-08 already use — rather than inventing a second alerting
// mechanism for AI findings. Every AI-authored fact that ever leaves this
// layer (narrative, recommendedAction, evidence) travels only as an
// event payload through the platform's one real notification pipeline;
// this module has no write access to anything but that one emitEvent()
// call and, on the "created but not critical" path, none at all.

import { alertOpsAdmins } from "../opsAlerts";
import { emitEvent } from "../events";
import type { AiFindingRow } from "./aiFindings";

// Called once, right after a finding is durably persisted (createFinding()
// succeeded). Internal AI-01/AI-03 events exist purely so the Operational
// Dashboard's own audit trail and the eventProcessor.ts consumption path
// see every finding/failure uniformly — they never reach a notification
// channel (Internal classification, eventRegistry.ts AI-01/AI-03).
// aggregateType is "system" (not a new "ai_finding"/entity-type value) —
// the real entity this finding concerns (a reconciliation run, a user, a
// group...) already travels in the payload below and, more importantly,
// in ai_findings.entity_type/entity_id itself. These two events are the
// AI layer recording its OWN analysis outcome, not a per-entity hash-chain
// stream — the same reasoning system_events_aggregated (Layer 20) already
// established for cross-cutting system-level signals, reused here rather
// than extending the closed aggregate_type enum for every possible
// entity_type a future domain module might introduce.
export async function recordFindingCreated(finding: AiFindingRow): Promise<void> {
  await emitEvent({
    eventType: "ai_finding_created",
    aggregateId: finding.id,
    aggregateType: "system",
    payload: { domain: finding.domain, findingType: finding.finding_type, severity: finding.severity, entityType: finding.entity_type, entityId: finding.entity_id },
    source: "ai_operational_layer",
  }).catch(err => console.error("[AI_ESCALATION] recordFindingCreated failed:", (err as Error).message));
}

export async function recordAnalysisFailed(domain: string, entityType: string, entityId: string, reason: string): Promise<void> {
  await emitEvent({
    eventType: "ai_analysis_failed",
    aggregateId: entityId,
    aggregateType: "system",
    payload: { domain, entityType, reason },
    source: "ai_operational_layer",
  }).catch(err => console.error("[AI_ESCALATION] recordAnalysisFailed failed:", (err as Error).message));
}

// Called only for a validated, persisted finding whose own severity is
// "critical" — fans out to every active admin_users row exactly like
// RT-07/RT-08, through the exact same real Critical-priority escalation
// ladder (push -> sms -> whatsapp, quiet-hours bypass). Never called for
// any lower severity; a "notable"/"high" finding is visible in the
// dashboard's AI Findings queue but does not interrupt anyone.
export async function alertOnAiFinding(finding: AiFindingRow): Promise<void> {
  await recordFindingCreated(finding);

  if (finding.severity !== "critical") return;

  await alertOpsAdmins("ai_finding_critical", {
    domain: finding.domain,
    findingType: finding.finding_type,
    findingId: finding.id,
    entityType: finding.entity_type,
    entityId: finding.entity_id,
  }).catch(err => console.error("[AI_ESCALATION] alertOnAiFinding failed:", (err as Error).message));
}

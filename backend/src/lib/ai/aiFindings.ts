// ── AI Operational Layer V1 — Findings & Investigation Run Store ────────────
// (docs/AI_OPERATIONAL_LAYER_V1_ARCHITECTURE.md, Section 6)
//
// The ONLY two tables the AI layer ever writes to, anywhere in this
// codebase. Every write here is either (a) the system recording its own
// investigation output, mirroring how ingestSystemEvent()/recordOutcome()
// record deterministic-system facts, or (b) a human action on an existing
// finding (acknowledge/escalate/dismiss/resolve), which always also writes
// through logAdminAction() — the same audit trail every other admin action
// in this codebase uses, no parallel mechanism.

import { supabase } from "../supabase";
import { logAdminAction } from "../security";
import type { AiInvestigationInput, AiInvestigationOutput, AiInvestigationResult } from "./aiProvider";

const ORG_ID = process.env.CHIUBA_ORG_ID ?? "chiuba-main";

export type AiDomain = "reconciliation" | "fraud_aml" | "trust" | "security";
export type AiFindingStatus = "open" | "acknowledged" | "escalated" | "dismissed" | "resolved" | "validation_failed" | "analysis_failed";

export type AiFindingRow = {
  id: string;
  org_id: string;
  domain: AiDomain;
  finding_type: string;
  severity: "informational" | "notable" | "high" | "critical";
  entity_type: string | null;
  entity_id: string | null;
  evidence: { table: string; id: string }[];
  narrative: string;
  recommended_action: string | null;
  model_version: string | null;
  prompt_version: string | null;
  status: AiFindingStatus;
  related_event_id: string | null;
  created_at: string;
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  resolution_notes: string | null;
};

// Starts an investigation-run row before any model call is made — so a
// crash mid-investigation still leaves a real, honest "running" (later
// self-healed to "failed" the same way scheduler.ts's own abandoned-run
// cleanup works) record rather than silently vanishing.
export async function startInvestigationRun(params: {
  domain: AiDomain;
  triggerType: "event" | "scheduled" | "manual";
  triggerEventId?: string | null;
}): Promise<string | null> {
  const { data, error } = await supabase
    .from("ai_investigation_runs")
    .insert({
      org_id: ORG_ID,
      domain: params.domain,
      trigger_type: params.triggerType,
      trigger_event_id: params.triggerEventId ?? null,
      status: "running",
    })
    .select("id")
    .single();

  if (error) {
    console.error("[AI_FINDINGS] startInvestigationRun failed:", error.message);
    return null;
  }
  return data.id;
}

export async function completeInvestigationRun(
  runId: string,
  params: { status: "completed" | "failed" | "validation_failed"; findingId?: string | null; result?: AiInvestigationResult; errorMessage?: string }
): Promise<void> {
  const { error } = await supabase
    .from("ai_investigation_runs")
    .update({
      status: params.status,
      finding_id: params.findingId ?? null,
      model_provider: params.result?.modelProvider ?? null,
      model_version: params.result?.modelVersion ?? null,
      input_tokens: params.result?.inputTokens ?? null,
      output_tokens: params.result?.outputTokens ?? null,
      error_message: params.errorMessage ?? null,
      completed_at: new Date().toISOString(),
    })
    .eq("id", runId);

  if (error) console.error("[AI_FINDINGS] completeInvestigationRun failed:", error.message);
}

// Persists a validated finding. Callers (each domain's orchestration
// module) must have already run validateInvestigationOutput() and confirmed
// { valid: true } before ever calling this — this function itself does not
// re-validate, by design, so there is exactly one place in the codebase
// responsible for that decision (aiValidation.ts), not two.
export async function createFinding(params: {
  domain: AiDomain;
  entityType: string;
  entityId: string;
  input: AiInvestigationInput;
  output: AiInvestigationOutput;
  result: AiInvestigationResult;
  relatedEventId?: string | null;
}): Promise<AiFindingRow | null> {
  const { data, error } = await supabase
    .from("ai_findings")
    .insert({
      org_id: ORG_ID,
      domain: params.domain,
      finding_type: params.output.findingType,
      severity: params.output.severity,
      entity_type: params.entityType,
      entity_id: params.entityId,
      evidence: params.output.citedEvidence,
      narrative: params.output.narrative,
      recommended_action: params.output.recommendedAction,
      model_version: `${params.result.modelProvider}:${params.result.modelVersion}`,
      prompt_version: "v1",
      status: "open",
      related_event_id: params.relatedEventId ?? null,
    })
    .select("*")
    .single();

  if (error) {
    console.error("[AI_FINDINGS] createFinding failed:", error.message);
    return null;
  }
  return data as AiFindingRow;
}

// ── Human actions on an existing finding — always audited via logAdminAction, ──
// exactly like every other admin action in this codebase. None of these
// touch any table other than ai_findings itself — never the underlying
// deterministic system's own case/mismatch/record.
export async function acknowledgeFinding(findingId: string, actorId: string): Promise<boolean> {
  return transitionFinding(findingId, actorId, "acknowledged", "acknowledge_ai_finding", {
    acknowledged_by: actorId,
    acknowledged_at: new Date().toISOString(),
  });
}

export async function dismissFinding(findingId: string, actorId: string, reason: string): Promise<boolean> {
  return transitionFinding(findingId, actorId, "dismissed", "dismiss_ai_finding", {
    resolved_by: actorId,
    resolved_at: new Date().toISOString(),
    resolution_notes: reason,
  }, reason);
}

export async function escalateFinding(findingId: string, actorId: string, reason?: string): Promise<boolean> {
  return transitionFinding(findingId, actorId, "escalated", "escalate_ai_finding", {
    acknowledged_by: actorId,
    acknowledged_at: new Date().toISOString(),
  }, reason);
}

export async function resolveFinding(findingId: string, actorId: string, notes: string): Promise<boolean> {
  return transitionFinding(findingId, actorId, "resolved", "resolve_ai_finding", {
    resolved_by: actorId,
    resolved_at: new Date().toISOString(),
    resolution_notes: notes,
  }, notes);
}

async function transitionFinding(
  findingId: string,
  actorId: string,
  newStatus: AiFindingStatus,
  actionType: string,
  updateFields: Record<string, unknown>,
  reason?: string
): Promise<boolean> {
  const { data: existing } = await supabase.from("ai_findings").select("status").eq("id", findingId).maybeSingle();
  if (!existing) return false;

  const { error } = await supabase
    .from("ai_findings")
    .update({ status: newStatus, ...updateFields })
    .eq("id", findingId);

  if (error) {
    console.error(`[AI_FINDINGS] ${actionType} failed:`, error.message);
    return false;
  }

  await logAdminAction({
    actorId,
    actionType,
    targetEntityType: "ai_finding",
    targetEntityId: findingId,
    beforeState: { status: existing.status },
    afterState: { status: newStatus },
    reason,
  });

  return true;
}

export async function getFindings(filters: { domain?: AiDomain; status?: AiFindingStatus; severity?: string } = {}): Promise<AiFindingRow[]> {
  let query = supabase.from("ai_findings").select("*").order("created_at", { ascending: false }).limit(200);
  if (filters.domain) query = query.eq("domain", filters.domain);
  if (filters.status) query = query.eq("status", filters.status);
  if (filters.severity) query = query.eq("severity", filters.severity);

  const { data, error } = await query;
  if (error) {
    console.error("[AI_FINDINGS] getFindings failed:", error.message);
    return [];
  }
  return (data ?? []) as AiFindingRow[];
}

export async function getFindingById(findingId: string): Promise<AiFindingRow | null> {
  const { data, error } = await supabase.from("ai_findings").select("*").eq("id", findingId).maybeSingle();
  if (error) {
    console.error("[AI_FINDINGS] getFindingById failed:", error.message);
    return null;
  }
  return data as AiFindingRow | null;
}

// De-dup guard for aiEventConsumer.ts — a Critical-tier ops-alert event
// (reconciliation_critical_finding, treasury_liquidity_critical, ...) is
// fanned out once per active admin_users row by opsAlerts.ts, so a single
// underlying finding can produce several `events` rows with the same
// trigger meaning but different ids. This checks whether THIS specific
// event id has already started an investigation run — not full protection
// against a same-tick fan-out race (hasOpenFindingOfType is the real
// protection for that; see reconciliationIntelligence.ts's own comment).
export async function hasInvestigationRunForEvent(eventId: string): Promise<boolean> {
  const { count } = await supabase
    .from("ai_investigation_runs")
    .select("id", { count: "exact", head: true })
    .eq("trigger_event_id", eventId);
  return (count ?? 0) > 0;
}

// De-dup guard (architecture doc Section 14) — an entity with an already-
// open, unresolved finding of the same type is not re-analyzed on every
// subsequent trigger. Read-only; callers decide what to do with the result.
export async function hasOpenFindingOfType(entityType: string, entityId: string, findingType: string): Promise<boolean> {
  const { count } = await supabase
    .from("ai_findings")
    .select("id", { count: "exact", head: true })
    .eq("entity_type", entityType)
    .eq("entity_id", entityId)
    .eq("finding_type", findingType)
    .in("status", ["open", "acknowledged", "escalated"]);
  return (count ?? 0) > 0;
}

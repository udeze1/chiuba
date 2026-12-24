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
import { newAuditKey, auditBestEffort } from "../auditReliable";
import type { AiInvestigationInput, AiInvestigationOutput, AiInvestigationResult } from "./aiProvider";
import { boundSeverity } from "./aiValidation";

const ORG_ID = process.env.CHIUBA_ORG_ID ?? "chiuba-main";

export type AiDomain = "reconciliation" | "fraud_aml" | "trust" | "security";

// Raised when a finding would violate a deterministic AI-layer boundary
// (off-allowlist type, evidence that doesn't resolve). Distinct from a plain
// infrastructure failure, which createFinding still reports by returning null.
// Every domain module already wraps createFinding in a try/catch that records
// the run as failed and emits the AI-03 event, so a violation is durable and
// visible without any new failure path.
export class AiPolicyViolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiPolicyViolationError";
  }
}

// ── Deterministic finding-type allowlist (safety audit F1/F3) ───────────────
// A finding's type is the deterministic trigger that caused the investigation
// — never something the model names. This is the complete, closed set: it is
// what gets stored in ai_findings.finding_type, what every de-dup guard keys
// on, and (via aiEscalation.ts) the only type text that can ever reach an
// admin's push/SMS/WhatsApp. Adding a new domain trigger means adding it here
// on purpose.
export const AI_FINDING_TYPES: Record<AiDomain, readonly string[]> = {
  reconciliation: ["critical_mismatch_pattern", "liquidity_critical"],
  fraud_aml: ["str_investigation_summary", "fraud_flag_review", "aml_case_staleness"],
  trust: ["score_explanation", "engineering_anomaly"],
  security: ["security_correlation", "admin_activity_correlation"],
};

// ── Evidence source map (safety audit F4/F5) ────────────────────────────────
// The only tables an evidence reference may point into, and each one's primary
// key column. A citation must resolve to a real row here or the finding is
// refused — so a pointer that merely *looks* like a record (a user id filed
// under a signals table, a made-up id) can never be persisted.
export const AI_EVIDENCE_SOURCE_KEYS: Record<string, string> = {
  reconciliation_runs: "id",
  reconciliation_mismatches: "id",
  liquidity_health_snapshots: "id",
  liquidity_events: "id",
  trust_engine: "id",
  sessions: "session_id",
  devices: "device_id",
  risk_profiles: "id",
  events: "id",
  cross_account_signals: "id",
  admin_actions: "id",
  str_reports: "id",
  fraud_flags: "id",
  aml_cases: "id",
};

// Read-only. Fails closed: an unknown table, a malformed reference, a row
// that isn't there, or a lookup error all mean "does not resolve".
export async function verifyEvidenceResolves(
  evidence: { table: string; id: string }[]
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!Array.isArray(evidence) || evidence.length === 0) {
    return { ok: false, reason: "no evidence cited — a finding must cite at least one real source record" };
  }

  const idsByTable = new Map<string, Set<string>>();
  for (const e of evidence) {
    if (typeof e?.table !== "string" || typeof e?.id !== "string" || e.id.length === 0) {
      return { ok: false, reason: "malformed evidence reference (table and id must both be non-empty strings)" };
    }
    if (!Object.prototype.hasOwnProperty.call(AI_EVIDENCE_SOURCE_KEYS, e.table)) {
      return { ok: false, reason: `evidence table "${e.table}" is not an allowed evidence source` };
    }
    if (!idsByTable.has(e.table)) idsByTable.set(e.table, new Set());
    idsByTable.get(e.table)!.add(e.id);
  }

  for (const [table, ids] of idsByTable) {
    const pk = AI_EVIDENCE_SOURCE_KEYS[table];
    const { data, error } = await supabase.from(table).select(pk).in(pk, [...ids]);
    if (error) {
      return { ok: false, reason: `could not verify evidence in ${table}: ${error.message}` };
    }
    const found = new Set(((data ?? []) as unknown as Record<string, unknown>[]).map(r => String(r[pk])));
    for (const id of ids) {
      if (!found.has(id)) {
        return { ok: false, reason: `evidence ${table}:${id} does not resolve to a real source record` };
      }
    }
  }

  return { ok: true };
}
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
// { valid: true } before ever calling this — the model-output checks (empty
// narrative, hallucinated citations, severity floor) live in exactly one
// place, aiValidation.ts. What this function adds are the deterministic
// persistence boundaries that don't depend on trusting model output at all
// (safety audit F1/F2/F4): the finding's type comes from the trigger, its
// severity is bounded by the trigger, and its evidence must resolve to real
// rows. Any violation throws AiPolicyViolationError before anything is written.
export async function createFinding(params: {
  domain: AiDomain;
  entityType: string;
  entityId: string;
  input: AiInvestigationInput;
  output: AiInvestigationOutput;
  result: AiInvestigationResult;
  relatedEventId?: string | null;
}): Promise<AiFindingRow | null> {
  // F1/F3 — the type is the deterministic trigger. The model's own
  // output.findingType is intentionally ignored: it never reaches storage,
  // de-dup, or a notification.
  const findingType = params.input.triggerHint;
  if (params.input.domain !== params.domain || !AI_FINDING_TYPES[params.domain]?.includes(findingType)) {
    throw new AiPolicyViolationError(`finding type "${findingType}" is not on the ${params.domain} allowlist`);
  }

  // F2 — severity stays inside the band the trigger defines.
  const { severity, clamped } = boundSeverity(params.input, params.output);
  if (clamped) {
    console.warn(
      `[AI_FINDINGS] severity bounded for ${params.domain}/${findingType}: model returned "${params.output.severity}", stored "${severity}"`
    );
  }

  // F4/F5 — every citation must be a real, existing source record. Normalised
  // to exactly {table, id} (drops any extra model-authored keys) and de-duplicated.
  const evidence = [...new Map(
    params.output.citedEvidence.map(e => [`${e.table}:${e.id}`, { table: e.table, id: e.id }] as const)
  ).values()];
  const resolved = await verifyEvidenceResolves(evidence);
  if (!resolved.ok) {
    throw new AiPolicyViolationError(resolved.reason);
  }

  const { data, error } = await supabase
    .from("ai_findings")
    .insert({
      org_id: ORG_ID,
      domain: params.domain,
      finding_type: findingType,
      severity,
      entity_type: params.entityType,
      entity_id: params.entityId,
      evidence,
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

  await auditBestEffort({ key: newAuditKey(), 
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

// De-dup guard keyed purely on deterministic identifiers (safety audit F3):
// domain + entity + the exact source record a finding already cites. Used by
// Trust, where "already explained" means "this specific trust_engine row was
// already explained" — in ANY finding status (an acknowledged, dismissed or
// resolved explanation of this snapshot is still an explanation of it), and
// with no dependence on a row limit or on anything the model wrote.
export async function hasFindingCitingEvidence(params: {
  domain: AiDomain;
  entityType: string;
  entityId: string;
  evidence: { table: string; id: string };
}): Promise<boolean> {
  const { count, error } = await supabase
    .from("ai_findings")
    .select("id", { count: "exact", head: true })
    .eq("domain", params.domain)
    .eq("entity_type", params.entityType)
    .eq("entity_id", params.entityId)
    // A JSON *string*, deliberately: postgrest-js formats a JS array passed to
    // .contains() as a Postgres array literal ({...}), which is invalid against
    // a jsonb column and errors. A string is sent through as-is (cs.[{...}]).
    .contains("evidence", JSON.stringify([params.evidence]));
  if (error) console.error("[AI_FINDINGS] hasFindingCitingEvidence failed:", error.message || error);
  return (count ?? 0) > 0;
}

// De-dup guard (architecture doc Section 14) — an entity with an already-
// open, unresolved finding of the same type is not re-analyzed on every
// subsequent trigger. Read-only; callers decide what to do with the result.
// `findingType` here is always the deterministic trigger name — since
// createFinding stores that same value (F3), the guard and the stored row can
// no longer drift apart.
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

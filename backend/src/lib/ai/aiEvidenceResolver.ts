// ── AI Operational Layer V1 — Evidence Resolver (D3) ────────────────────────
// (docs/AI_OPERATIONAL_LAYER_V1_ARCHITECTURE.md, Section 6's own
// "evidence-lineage guarantee" — designed, never built until now)
//
// Read-only. Zero .insert()/.update()/.upsert()/.delete() anywhere in this
// file — an evidence pointer can be LOOKED UP here, never altered. This is
// the AI Finding → Evidence → underlying source record path: given the
// {table, id} pairs already stored on a finding (verified to exist at
// creation time by aiFindings.ts's verifyEvidenceResolves(), F4), re-resolve
// each one LIVE against the real table, right now, for display — never a
// cached/copied snapshot, so there is no second source of truth for
// evidence: the real row is the only place its content ever lives.
//
// Reuses AI_EVIDENCE_SOURCE_KEYS from aiFindings.ts as the SAME, single
// allowlist that already gates what a finding may cite at write time (F4) —
// not a second, parallel list that could quietly drift from it. A table not
// in that map, or a row that no longer exists, both resolve to an honest
// `resolved: false` rather than an error or a silent gap — exactly the
// "evidence record no longer available" state the architecture doc always
// intended (Section 6).
//
// Field selection, per table, deliberately mirrors — not "select *" — the
// exact fields each domain module already puts into an evidence bundle's
// own `summary` for the model to reason over (reconciliationIntelligence.ts/
// trustIntelligence.ts/securityIntelligence.ts/fraudAmlIntelligence.ts): an
// admin viewing this is already at least as trusted as that boundary
// already assumed, so this introduces no new exposure. Gated at the route
// level (admin.ts) by the same `review_ai_findings` permission as the rest
// of the AI Findings feature — already more conservative than this admin
// surface's own documented norm for GETs (see admin.ts's permission-
// taxonomy comment: "Read-only (GET) routes are deliberately left ungated
// beyond requireAdmin"). GET /admin/users/:userId/trust-engine, for
// instance, already exposes trust_engine.inputs_snapshot — the most
// sensitive field resolved here — to any admin with no specific permission
// at all.

import { supabase } from "../supabase";
import { AI_EVIDENCE_SOURCE_KEYS } from "./aiFindings";

// One safe, curated column list per allowed evidence table. Every key here
// MUST also be a key of AI_EVIDENCE_SOURCE_KEYS (and vice versa) — enforced
// by a test (aiEvidenceResolver.test.ts), not just this comment, so a future
// new evidence table can never go live write-side (F4) without an equally
// deliberate, reviewed read-side projection, and never silently falls back
// to an unreviewed "select *".
const EVIDENCE_PROJECTIONS: Record<string, string> = {
  reconciliation_runs: "id, run_type, status, started_at, completed_at",
  reconciliation_mismatches: "id, run_id, issue_type, description, severity, transaction_id, resolved, created_at",
  liquidity_health_snapshots: "id, liquidity_ratio, available_liquidity, total_float, total_reserves, status, created_at",
  liquidity_events: "id, event_type, amount, status, reference_type, reference_id, created_at",
  trust_engine: "id, user_id, computed_at, chiuba_trust_score, display_score, display_band, confidence_band, maturity_stage, in_recovery_mode, severe_violation, velocity_cap_hit, score_trend, score_delta, score_velocity, score_velocity_cap, risk_state, inputs_snapshot",
  sessions: "session_id, user_id, device_id, ip_address, location, login_time, is_active",
  devices: "device_id, user_id, device_type, trusted, last_seen",
  risk_profiles: "id, user_id, overall_risk, behavior_risk, identity_risk, trust_risk, risk_state, last_calculated_at",
  events: "id, event_type, aggregate_type, aggregate_id, created_at, payload",
  cross_account_signals: "id, primary_user_id, related_user_ids, signal_type, confidence, detected_at",
  admin_actions: "id, actor_id, action_type, target_entity_type, target_entity_id, reason, created_at",
  str_reports: "id, user_id, risk_reference_id, reason, details, status, created_at",
  fraud_flags: "id, user_id, flag_type, severity, metadata, status, created_at",
  aml_cases: "id, user_id, reason, priority, linked_risk_score, case_status, created_at",
};

export type ResolvedEvidenceItem =
  | { table: string; id: string; resolved: true; record: Record<string, unknown> }
  | { table: string; id: string; resolved: false; reason: string };

export async function resolveEvidenceForDisplay(
  evidence: { table: string; id: string }[]
): Promise<ResolvedEvidenceItem[]> {
  const results: ResolvedEvidenceItem[] = [];

  for (const item of evidence ?? []) {
    if (typeof item?.table !== "string" || typeof item?.id !== "string" || item.id.length === 0) {
      results.push({ table: String(item?.table ?? ""), id: String(item?.id ?? ""), resolved: false, reason: "malformed evidence reference" });
      continue;
    }

    // hasOwnProperty, not a plain AI_EVIDENCE_SOURCE_KEYS[item.table] truthy
    // check — a table name like "constructor" or "toString" would otherwise
    // resolve through the prototype chain to a real (truthy) built-in
    // function, silently passing this gate. The exact same class of bug F4
    // already fixed once in aiFindings.ts's verifyEvidenceResolves(); this
    // reuses that same established check, deliberately, rather than trusting
    // a plain lookup a second time.
    if (!Object.prototype.hasOwnProperty.call(AI_EVIDENCE_SOURCE_KEYS, item.table)) {
      results.push({ table: item.table, id: item.id, resolved: false, reason: "not an allowed evidence source" });
      continue;
    }
    const pk = AI_EVIDENCE_SOURCE_KEYS[item.table];
    const projection = EVIDENCE_PROJECTIONS[item.table]; // guaranteed present — completeness enforced by a test, not by this check

    const { data, error } = await supabase.from(item.table).select(projection).eq(pk, item.id).maybeSingle();
    if (error) {
      console.error(`[AI_EVIDENCE_RESOLVER] lookup failed for ${item.table}:${item.id}:`, error.message);
      results.push({ table: item.table, id: item.id, resolved: false, reason: "lookup failed" });
      continue;
    }
    if (!data) {
      results.push({ table: item.table, id: item.id, resolved: false, reason: "evidence record no longer available" });
      continue;
    }

    results.push({ table: item.table, id: item.id, resolved: true, record: data as unknown as Record<string, unknown> });
  }

  return results;
}

// Exported for the completeness test only — not meant to be imported
// elsewhere; the projections themselves are this module's own concern.
export const __EVIDENCE_PROJECTION_TABLES = Object.keys(EVIDENCE_PROJECTIONS);

// ── AI Operational Layer V1 — Output Validation ─────────────────────────────
// (docs/AI_OPERATIONAL_LAYER_V1_ARCHITECTURE.md, Section 12)
//
// The concrete, deterministic, non-AI mechanism behind "AI findings must
// never claim evidence that does not exist in CHiUBA's source data." This
// is a pure function — no DB access, no model call — checking a provider's
// output against the exact evidence bundle it was given. A finding that
// fails this check is never persisted as trustworthy; the caller (each
// domain's orchestration module) is responsible for recording the failure
// to ai_investigation_runs with status "validation_failed" and NOT writing
// to ai_findings at all.

import type { AiInvestigationInput, AiInvestigationOutput } from "./aiProvider";
// Note: the model's own `findingType` is deliberately never validated or
// trusted here — it is ignored entirely (see aiFindings.ts createFinding),
// because a finding's type must come from the deterministic trigger, not the
// model (safety audit F1/F3).

export type ValidationResult =
  | { valid: true }
  | { valid: false; reason: string };

const VALID_SEVERITIES = new Set(["informational", "notable", "high", "critical"]);
const SEVERITY_RANK: Record<string, number> = { informational: 0, notable: 1, high: 2, critical: 3 };

export function validateInvestigationOutput(
  input: AiInvestigationInput,
  output: AiInvestigationOutput
): ValidationResult {
  if (!output.narrative || output.narrative.trim().length === 0) {
    return { valid: false, reason: "narrative is empty" };
  }

  if (!VALID_SEVERITIES.has(output.severity)) {
    return { valid: false, reason: `severity "${output.severity}" is not one of informational|notable|high|critical` };
  }

  // Severity floor — a critical mismatch can never be presented as less
  // than critical because the model "decided" otherwise (architecture doc
  // Section 3.1.H — the AI may add severity on top, never subtract).
  if (input.severityFloor && SEVERITY_RANK[output.severity] < SEVERITY_RANK[input.severityFloor]) {
    return {
      valid: false,
      reason: `severity "${output.severity}" is below the required floor "${input.severityFloor}"`,
    };
  }

  // A finding with nothing cited is an opinion, not a finding — every
  // persisted finding must point at at least one real source record
  // (safety audit F4). This is checked before membership below so an
  // empty citation list can never pass by having nothing to compare.
  if (!Array.isArray(output.citedEvidence) || output.citedEvidence.length === 0) {
    return { valid: false, reason: "citedEvidence is empty — a finding must cite at least one evidence record" };
  }

  // The core hallucination check: every cited evidence reference must
  // resolve to something actually present in the exact bundle this
  // investigation was given — not a plausible-looking ID the model
  // generated, not a real CHiUBA table it merely knows exists in general.
  const realEvidenceKeys = new Set(input.evidence.map(e => `${e.table}:${e.id}`));
  for (const cited of output.citedEvidence) {
    const key = `${cited.table}:${cited.id}`;
    if (!realEvidenceKeys.has(key)) {
      return {
        valid: false,
        reason: `citedEvidence references "${key}", which is not present in the evidence bundle this investigation was given`,
      };
    }
  }

  return { valid: true };
}

// ── Deterministic severity bounds (safety audit F2) ─────────────────────────
// The model may raise severity above its trigger's floor, but only within a
// band the deterministic trigger — never the model — defines. "critical" is
// reachable only when the trigger's own floor is already "critical" (a
// critical reconciliation mismatch, critical treasury liquidity, a
// severity>=4 fraud flag); for every other trigger the ceiling is "high".
// Since aiEscalation.ts pages admins only for a persisted "critical", this is
// what stops a hallucinated or prompt-injected "critical" from waking every
// admin: the model can no longer decide, on its own, that something is
// critical. Pure function — no DB, no model call.
type Severity = AiInvestigationOutput["severity"];

export function severityCeilingFor(floor: AiInvestigationInput["severityFloor"]): Severity {
  return floor === "critical" ? "critical" : "high";
}

export function boundSeverity(
  input: AiInvestigationInput,
  output: AiInvestigationOutput
): { severity: Severity; clamped: boolean } {
  const rank = SEVERITY_RANK[output.severity];
  if (rank === undefined) throw new Error(`cannot bound unknown severity "${output.severity}"`);

  const floor: Severity = input.severityFloor ?? "informational";
  const ceiling = severityCeilingFor(input.severityFloor);

  if (rank > SEVERITY_RANK[ceiling]) return { severity: ceiling, clamped: true };
  if (rank < SEVERITY_RANK[floor]) return { severity: floor, clamped: true };
  return { severity: output.severity, clamped: false };
}

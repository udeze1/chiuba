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

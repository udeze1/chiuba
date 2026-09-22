import { describe, it, expect } from "vitest";
import { validateInvestigationOutput } from "../../src/lib/ai/aiValidation";
import type { AiInvestigationInput, AiInvestigationOutput } from "../../src/lib/ai/aiProvider";

// AI Operational Layer V1, Phase 4 — Testing & Verification. This is the
// deterministic, non-AI mechanism behind "AI findings must never claim
// evidence that does not exist" (CLAUDE.md's own auditability requirement,
// applied to the AI layer). No DB access — pure function, fast, and the
// single most important test in this whole implementation: if this ever
// regresses, a hallucinated finding could reach a human as if it were
// evidence-backed.

const baseInput: AiInvestigationInput = {
  domain: "reconciliation",
  triggerHint: "critical_mismatch_pattern",
  severityFloor: "critical",
  entityType: "reconciliation_run",
  entityId: "run-1",
  evidence: [
    { table: "reconciliation_runs", id: "run-1", summary: { status: "completed" } },
    { table: "reconciliation_mismatches", id: "mm-1", summary: { issue_type: "amount_mismatch" } },
  ],
};

function output(overrides: Partial<AiInvestigationOutput> = {}): AiInvestigationOutput {
  return {
    findingType: "critical_mismatch_pattern",
    severity: "critical",
    narrative: "Something happened.",
    recommendedAction: "Review the mismatch.",
    citedEvidence: [{ table: "reconciliation_mismatches", id: "mm-1" }],
    ...overrides,
  };
}

describe("validateInvestigationOutput", () => {
  it("accepts a valid output that cites only real evidence", () => {
    const result = validateInvestigationOutput(baseInput, output());
    expect(result.valid).toBe(true);
  });

  it("rejects a hallucinated evidence citation (id not in the bundle)", () => {
    const result = validateInvestigationOutput(baseInput, output({ citedEvidence: [{ table: "reconciliation_mismatches", id: "mm-999-fabricated" }] }));
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.reason).toContain("mm-999-fabricated");
  });

  it("rejects a hallucinated evidence citation (real id, wrong table)", () => {
    const result = validateInvestigationOutput(baseInput, output({ citedEvidence: [{ table: "reconciliation_runs", id: "mm-1" }] }));
    expect(result.valid).toBe(false);
  });

  it("rejects an empty narrative", () => {
    const result = validateInvestigationOutput(baseInput, output({ narrative: "" }));
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.reason).toContain("narrative");
  });

  it("rejects an invalid severity value", () => {
    const result = validateInvestigationOutput(baseInput, output({ severity: "extremely_bad" as unknown as AiInvestigationOutput["severity"] }));
    expect(result.valid).toBe(false);
  });

  it("rejects a severity below the required floor — the AI may never downgrade a critical finding", () => {
    const result = validateInvestigationOutput(baseInput, output({ severity: "notable" }));
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.reason).toContain("floor");
  });

  it("accepts a severity above the floor — the AI may upgrade, never downgrade", () => {
    const input: AiInvestigationInput = { ...baseInput, severityFloor: "notable" };
    const result = validateInvestigationOutput(input, output({ severity: "critical" }));
    expect(result.valid).toBe(true);
  });

  it("accepts an empty citedEvidence array when no evidence was given", () => {
    const input: AiInvestigationInput = { ...baseInput, evidence: [] };
    const result = validateInvestigationOutput(input, output({ citedEvidence: [] }));
    expect(result.valid).toBe(true);
  });

  it("rejects any citation at all when no evidence was given", () => {
    const input: AiInvestigationInput = { ...baseInput, evidence: [] };
    const result = validateInvestigationOutput(input, output({ citedEvidence: [{ table: "reconciliation_mismatches", id: "mm-1" }] }));
    expect(result.valid).toBe(false);
  });

  it("has no severity floor when null — any valid severity passes", () => {
    const input: AiInvestigationInput = { ...baseInput, severityFloor: null };
    const result = validateInvestigationOutput(input, output({ severity: "informational" }));
    expect(result.valid).toBe(true);
  });
});


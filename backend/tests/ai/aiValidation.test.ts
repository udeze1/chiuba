import { describe, it, expect } from "vitest";
import { validateInvestigationOutput, boundSeverity, severityCeilingFor } from "../../src/lib/ai/aiValidation";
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

  // Safety audit F4 — this used to assert the opposite (an empty citation list
  // was accepted when the bundle was empty). A finding that cites nothing is an
  // opinion, not a finding, so it is now rejected in both situations.
  it("rejects an empty citedEvidence array when no evidence was given", () => {
    const input: AiInvestigationInput = { ...baseInput, evidence: [] };
    const result = validateInvestigationOutput(input, output({ citedEvidence: [] }));
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.reason).toContain("citedEvidence is empty");
  });

  it("rejects an empty citedEvidence array even when evidence WAS available to cite", () => {
    const result = validateInvestigationOutput(baseInput, output({ citedEvidence: [] }));
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.reason).toContain("citedEvidence is empty");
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

// Safety audit F2 — the deterministic severity band. "critical" is reachable
// only when the trigger's own floor is already "critical"; the model can never
// raise anything else to critical on its own.
describe("boundSeverity / severityCeilingFor", () => {
  const withFloor = (floor: AiInvestigationInput["severityFloor"]): AiInvestigationInput => ({ ...baseInput, severityFloor: floor });

  it("ceiling is 'high' for every floor below critical, and for a null floor", () => {
    for (const floor of ["informational", "notable", "high", null] as const) {
      expect(severityCeilingFor(floor)).toBe("high");
    }
  });

  it("ceiling is 'critical' only when the trigger's own floor is critical", () => {
    expect(severityCeilingFor("critical")).toBe("critical");
  });

  it("clamps a model-returned 'critical' down to 'high' when the floor is below critical", () => {
    for (const floor of ["informational", "notable", "high"] as const) {
      const bounded = boundSeverity(withFloor(floor), output({ severity: "critical" }));
      expect(bounded).toEqual({ severity: "high", clamped: true });
    }
  });

  it("keeps 'critical' when the floor is critical", () => {
    expect(boundSeverity(withFloor("critical"), output({ severity: "critical" }))).toEqual({ severity: "critical", clamped: false });
  });

  it("leaves a severity inside the band untouched", () => {
    expect(boundSeverity(withFloor("notable"), output({ severity: "high" }))).toEqual({ severity: "high", clamped: false });
    expect(boundSeverity(withFloor("notable"), output({ severity: "notable" }))).toEqual({ severity: "notable", clamped: false });
  });

  it("lifts a severity below the floor back up to the floor (defence in depth behind the validator)", () => {
    expect(boundSeverity(withFloor("high"), output({ severity: "informational" }))).toEqual({ severity: "high", clamped: true });
  });

  it("throws on an unknown severity rather than passing it through", () => {
    expect(() => boundSeverity(withFloor("notable"), output({ severity: "extremely_bad" as unknown as AiInvestigationOutput["severity"] }))).toThrow();
  });
});

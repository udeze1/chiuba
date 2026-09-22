// ── AI Operational Layer V1 — Provider Abstraction ──────────────────────────
// (docs/AI_OPERATIONAL_LAYER_V1_ARCHITECTURE.md, Sections 5/15/17)
//
// Mirrors payments/PaymentProvider.ts's exact shape and rationale: nothing
// outside this file should know which model provider is active. Swapping
// providers means writing one new class implementing AiProvider and
// changing the one selection line at the bottom of this file — no
// orchestration module, no route, no dashboard code changes.
//
// CRITICAL SAFETY PROPERTY, enforced by this interface's own shape, not by
// convention: an AiProvider never receives open database access or a
// free-text query tool. investigate() is given a fixed, pre-assembled
// EvidenceItem[] bundle (built by deterministic, non-AI code in each
// domain's own orchestration module) and must return a response whose
// citedEvidence is validated, by aiValidation.ts, to be a subset of exactly
// that bundle — never a set the provider invented. This is what makes
// "AI findings must never claim evidence that does not exist in CHiUBA's
// source data" a structural guarantee, not a hope.

export type EvidenceItem = {
  table: string;
  id: string;
  // A short, structured, pre-extracted summary of the real row — the ONLY
  // shape of that row's data the model ever sees. Never the raw row itself
  // (data minimization, Section 14) — each domain's evidence-assembly
  // function decides exactly which fields belong here.
  summary: Record<string, unknown>;
};

export type AiInvestigationInput = {
  domain: "reconciliation" | "fraud_aml" | "trust" | "security";
  // A hint, not a directive — describes what triggered this investigation
  // (e.g. "critical_mismatch", "str_draft_created"). The model may propose
  // a more specific findingType in its output, but severity is always
  // floored by severityFloor below, never lowered by the model.
  triggerHint: string;
  severityFloor: "informational" | "notable" | "high" | "critical" | null;
  entityType: string;
  entityId: string;
  evidence: EvidenceItem[];
  // Free-form additional context beyond the evidence bundle (e.g. "this is
  // the 3rd critical mismatch for this run") — still fully pre-assembled,
  // deterministic, minimized. Never a place to smuggle raw PII.
  additionalContext?: string;
};

export type AiInvestigationOutput = {
  findingType: string;
  severity: "informational" | "notable" | "high" | "critical";
  narrative: string;
  recommendedAction: string | null;
  // MUST be validated (aiValidation.ts) against the input's own evidence
  // array before this output is ever trusted or persisted.
  citedEvidence: { table: string; id: string }[];
};

export type AiInvestigationResult = {
  output: AiInvestigationOutput;
  modelProvider: string;
  modelVersion: string;
  inputTokens: number;
  outputTokens: number;
};

export interface AiProvider {
  readonly name: string;
  investigate(input: AiInvestigationInput): Promise<AiInvestigationResult>;
  isMockMode(): boolean;
}

// ── Mock provider — the real, functioning V1 default ───────────────────────
// Not a placeholder: this is what the architecture doc's Section 16 "mock-
// provider-first" rollout phase actually runs on. Deterministic (same input
// always produces the same shape of output — a real property, useful for
// tests), always cites exactly the evidence it was given (never invents),
// and never produces a severity below the caller's own severityFloor.
// Every narrative is unambiguously labeled [MOCK AI] so it can never be
// mistaken for a real model's analysis in a screenshot, log, or dashboard.
export class MockAiProvider implements AiProvider {
  readonly name = "mock";

  isMockMode(): boolean {
    return true;
  }

  async investigate(input: AiInvestigationInput): Promise<AiInvestigationResult> {
    const severity = input.severityFloor ?? "informational";
    const evidenceList = input.evidence.map(e => `${e.table}:${e.id}`).join(", ");

    const narrative =
      `[MOCK AI] Investigated a "${input.triggerHint}" trigger for ${input.entityType} ${input.entityId} ` +
      `in the ${input.domain} domain. ${input.evidence.length} evidence record(s) reviewed: ${evidenceList || "none"}.` +
      (input.additionalContext ? ` Additional context: ${input.additionalContext}` : "") +
      ` This is a deterministic mock response — no real model was called. ` +
      `Enable a real provider (AI_MOCK_MODE=false + ANTHROPIC_API_KEY) for genuine analysis.`;

    return {
      output: {
        findingType: input.triggerHint,
        severity,
        narrative,
        recommendedAction: input.evidence.length > 0
          ? "Review the cited evidence records directly before taking any action."
          : "No evidence was available to investigate — insufficient data to recommend an action.",
        citedEvidence: input.evidence.map(e => ({ table: e.table, id: e.id })),
      },
      modelProvider: "mock",
      modelVersion: "mock-v1",
      inputTokens: 0,
      outputTokens: 0,
    };
  }
}

// ── Real provider — written, complete, NOT verified against a live API key ──
// (none was available while building this). Inert by default: never
// selected unless AI_MOCK_MODE is explicitly "false" AND ANTHROPIC_API_KEY
// is set (env.ts enforces the pairing at boot, matching VFD_MOCK_MODE's own
// convention). Raw fetch() — no new SDK dependency added to package.json,
// matching this codebase's existing precedent of calling external HTTP
// providers directly (otpProvider.ts, geoLocation.ts) rather than pulling
// in a client library for every integration.
export class ClaudeAiProvider implements AiProvider {
  readonly name = "claude";
  private readonly apiKey: string;
  private readonly model = "claude-sonnet-5";

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  isMockMode(): boolean {
    return false;
  }

  async investigate(input: AiInvestigationInput): Promise<AiInvestigationResult> {
    const prompt = buildInvestigationPrompt(input);

    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: 1024,
        messages: [{ role: "user", content: prompt }],
      }),
    });

    if (!res.ok) {
      throw new Error(`Claude API request failed: ${res.status} ${await res.text()}`);
    }

    const body = (await res.json()) as {
      content: { type: string; text?: string }[];
      usage: { input_tokens: number; output_tokens: number };
    };

    const text = body.content.find(c => c.type === "text")?.text ?? "";
    const output = parseInvestigationResponse(text);

    return {
      output,
      modelProvider: "claude",
      modelVersion: this.model,
      inputTokens: body.usage?.input_tokens ?? 0,
      outputTokens: body.usage?.output_tokens ?? 0,
    };
  }
}

function buildInvestigationPrompt(input: AiInvestigationInput): string {
  return [
    `You are an operational intelligence analyst for CHiUBA, a Nigerian fintech platform.`,
    `You are investigating a "${input.triggerHint}" trigger in the ${input.domain} domain, concerning ${input.entityType} ${input.entityId}.`,
    ``,
    `You may reason ONLY over the evidence below. You must never invent, assume, or reference any fact, record, ID, or number not explicitly present in this evidence.`,
    ``,
    `Evidence:`,
    JSON.stringify(input.evidence, null, 2),
    input.additionalContext ? `\nAdditional context: ${input.additionalContext}` : "",
    ``,
    `Respond with ONLY a JSON object matching this exact shape, no other text:`,
    `{"findingType": string, "severity": "informational"|"notable"|"high"|"critical", "narrative": string, "recommendedAction": string|null, "citedEvidence": [{"table": string, "id": string}]}`,
    ``,
    `citedEvidence must be a subset of the evidence records given to you above — never cite a table/id pair not present in the evidence list.`,
    input.severityFloor ? `severity must never be lower than "${input.severityFloor}".` : "",
  ].filter(Boolean).join("\n");
}

function parseInvestigationResponse(text: string): AiInvestigationOutput {
  let parsed: unknown;
  try {
    // Models occasionally wrap JSON in a code fence despite instructions —
    // strip one if present, rather than fail on an otherwise-valid response.
    const cleaned = text.trim().replace(/^```json\s*/i, "").replace(/```\s*$/, "");
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error("Claude response was not valid JSON — cannot trust an unparseable investigation output");
  }

  const p = parsed as Partial<AiInvestigationOutput>;
  if (
    typeof p.findingType !== "string" ||
    typeof p.severity !== "string" ||
    typeof p.narrative !== "string" ||
    !Array.isArray(p.citedEvidence)
  ) {
    throw new Error("Claude response did not match the required investigation output shape");
  }

  return {
    findingType: p.findingType,
    severity: p.severity as AiInvestigationOutput["severity"],
    narrative: p.narrative,
    recommendedAction: typeof p.recommendedAction === "string" ? p.recommendedAction : null,
    citedEvidence: p.citedEvidence.filter(
      (e): e is { table: string; id: string } => typeof e?.table === "string" && typeof e?.id === "string"
    ),
  };
}

// ── Provider selection — the ONLY place that decides which provider is active ──
export const aiProvider: AiProvider =
  process.env.AI_MOCK_MODE === "false" && process.env.ANTHROPIC_API_KEY
    ? new ClaudeAiProvider(process.env.ANTHROPIC_API_KEY)
    : new MockAiProvider();

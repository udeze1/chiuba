// ── AI Operational Layer V1 — Trust Intelligence ────────────────────────────
// (docs/AI_OPERATIONAL_LAYER_V1_ARCHITECTURE.md, Section 3.3)
//
// The authoritative source is `trust_engine` — and ONLY `trust_engine` —
// per the architecture doc's explicit requirement.
// `financial_identity_snapshots.trust_score` (a derived, rescaled copy) is
// never read by this module. This module never writes to trust_engine,
// never recomputes a score, and never disagrees with the stored score —
// its entire job is explaining, in narrative form, why the already-
// computed, already-stored number is what it is, using exactly the inputs
// trust.ts itself already recorded in inputs_snapshot.

import { supabase } from "../supabase";
import { aiProvider, type EvidenceItem } from "./aiProvider";
import { validateInvestigationOutput } from "./aiValidation";
import { startInvestigationRun, completeInvestigationRun, createFinding, hasFindingCitingEvidence } from "./aiFindings";
import { alertOnAiFinding, recordAnalysisFailed } from "./aiEscalation";

export async function investigateTrustFinding(params: {
  userId: string;
  triggerHint: "trust_band_changed" | "trust_score_declining" | "on_demand";
  triggerEventId: string | null;
}): Promise<void> {
  const { userId, triggerHint, triggerEventId } = params;

  // Notable only on a genuine declining-trend crossing (architecture doc
  // Section 3.3.H) — a band change or an on-demand dashboard request is
  // informational, never alerting-tier.
  const severityFloor = triggerHint === "trust_score_declining" ? ("notable" as const) : ("informational" as const);

  const { data: row, error: rowError } = await supabase
    .from("trust_engine")
    .select("id, computed_at, chiuba_trust_score, display_score, display_band, trust_band, confidence_band, maturity_stage, in_recovery_mode, severe_violation, velocity_cap_hit, score_trend, score_delta, score_velocity, score_velocity_cap, risk_state, inputs_snapshot")
    .eq("user_id", userId)
    .order("computed_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (rowError || !row) {
    await recordAnalysisFailed("trust", "user", userId, rowError?.message ?? `no trust_engine row found for user ${userId}`);
    return;
  }

  // Dedup is keyed on THIS specific trust_engine.id, not just "any open
  // score_explanation exists for this user" — architecture doc Section
  // 3.3.G: if the score changes on the next nightly recompute, the old
  // finding stays tied to the old row and a new one is owed for the new
  // row, never silently suppressed by an unrelated still-open finding.
  // Safety audit F3: this is now a targeted query on domain + user + the
  // exact trust_engine row id, in any finding status — previously it scanned
  // only the newest 200 *open* findings, so an acknowledged/dismissed
  // explanation (or a 201st-newest one) was invisible and got re-created.
  const alreadyExplainedThisSnapshot = await hasFindingCitingEvidence({
    domain: "trust",
    entityType: "user",
    entityId: userId,
    evidence: { table: "trust_engine", id: row.id },
  });
  if (alreadyExplainedThisSnapshot) return;

  const runIdForLog = await startInvestigationRun({ domain: "trust", triggerType: triggerHint === "on_demand" ? "manual" : "event", triggerEventId });
  if (!runIdForLog) return;

  try {

    // A genuine anomaly — the stored score's own internal consistency looks
    // wrong (e.g. a severe violation flag with no corresponding score
    // impact visible) — is explicitly NOT a trust judgment about the user;
    // it is flagged as a possible engineering defect instead (Section
    // 3.3.I), routed the same as any other finding, never auto-corrected.
    const looksInconsistent = row.severe_violation === true && row.score_trend !== "declining";
    const findingType = looksInconsistent ? "engineering_anomaly" : "score_explanation";

    const evidence: EvidenceItem[] = [
      {
        table: "trust_engine",
        id: row.id,
        summary: {
          computed_at: row.computed_at,
          chiuba_trust_score: row.chiuba_trust_score,
          display_score: row.display_score,
          display_band: row.display_band,
          confidence_band: row.confidence_band,
          maturity_stage: row.maturity_stage,
          in_recovery_mode: row.in_recovery_mode,
          severe_violation: row.severe_violation,
          velocity_cap_hit: row.velocity_cap_hit,
          score_trend: row.score_trend,
          score_delta: row.score_delta,
          score_velocity: row.score_velocity,
          score_velocity_cap: row.score_velocity_cap,
          risk_state: row.risk_state,
          inputs_snapshot: row.inputs_snapshot,
        },
      },
    ];

    const input = { domain: "trust" as const, triggerHint: findingType, severityFloor, entityType: "user", entityId: userId, evidence };
    const result = await aiProvider.investigate(input);
    const validation = validateInvestigationOutput(input, result.output);

    if (!validation.valid) {
      await completeInvestigationRun(runIdForLog, { status: "validation_failed", result, errorMessage: validation.reason });
      await recordAnalysisFailed("trust", "user", userId, validation.reason);
      return;
    }

    const finding = await createFinding({
      domain: "trust",
      entityType: "user",
      entityId: userId,
      input,
      output: result.output,
      result,
      relatedEventId: triggerEventId,
    });

    await completeInvestigationRun(runIdForLog, { status: "completed", findingId: finding?.id ?? null, result });

    if (finding) {
      await alertOnAiFinding(finding);
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "unknown error";
    await completeInvestigationRun(runIdForLog, { status: "failed", errorMessage: message });
    await recordAnalysisFailed("trust", "user", userId, message);
    console.error("[AI:TRUST] investigateTrustFinding failed:", err);
  }
}

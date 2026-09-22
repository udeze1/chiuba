// ── AI Operational Layer V1 — Reconciliation Intelligence ───────────────────
// (docs/AI_OPERATIONAL_LAYER_V1_ARCHITECTURE.md, Section 3.1)
//
// Read-only against reconciliation.ts/treasury.ts's own existing, already-
// exported functions — zero new queries against reconciliation_mismatches/
// reconciliation_runs/liquidity_health_snapshots beyond what those modules
// already expose. This module never writes to any reconciliation or
// treasury table — its only writes are to ai_findings/ai_investigation_runs
// via aiFindings.ts.

import { getRunDetails } from "../reconciliation";
import { getCurrentHealth, getRecentLiquidityEvents } from "../treasury";
import { aiProvider, type EvidenceItem } from "./aiProvider";
import { validateInvestigationOutput } from "./aiValidation";
import { startInvestigationRun, completeInvestigationRun, createFinding, hasOpenFindingOfType } from "./aiFindings";
import { alertOnAiFinding, recordAnalysisFailed } from "./aiEscalation";

export async function investigateReconciliationCriticalFinding(params: {
  runId: string;
  runType: string;
  criticalCount: number;
  mismatchCount: number;
  triggerEventId: string | null;
}): Promise<void> {
  const { runId, criticalCount, triggerEventId } = params;

  // De-dup guard — this run already has an open investigation finding;
  // don't re-investigate the same run's own already-flagged state.
  if (await hasOpenFindingOfType("reconciliation_run", runId, "critical_mismatch_pattern")) {
    return;
  }

  const runIdForLog = await startInvestigationRun({ domain: "reconciliation", triggerType: "event", triggerEventId });
  if (!runIdForLog) return;

  try {
    const { run, mismatches } = await getRunDetails(runId);
    if (!run) {
      await completeInvestigationRun(runIdForLog, { status: "failed", errorMessage: `reconciliation run ${runId} not found` });
      return;
    }

    const criticalMismatches = mismatches.filter((m: { severity: string }) => m.severity === "critical");
    const evidence: EvidenceItem[] = [
      { table: "reconciliation_runs", id: run.id, summary: { run_type: run.run_type, status: run.status, started_at: run.started_at } },
      ...criticalMismatches.map((m: { id: string; issue_type: string; description: string; transaction_id: string | null }) => ({
        table: "reconciliation_mismatches",
        id: m.id,
        summary: { issue_type: m.issue_type, description: m.description, transaction_id: m.transaction_id },
      })),
    ];

    const result = await aiProvider.investigate({
      domain: "reconciliation",
      triggerHint: "critical_mismatch_pattern",
      severityFloor: "critical", // a critical mismatch can never be presented as less than critical
      entityType: "reconciliation_run",
      entityId: runId,
      evidence,
      additionalContext: `This run reported ${criticalCount} critical mismatch(es) out of ${params.mismatchCount} total.`,
    });

    const validation = validateInvestigationOutput(
      { domain: "reconciliation", triggerHint: "critical_mismatch_pattern", severityFloor: "critical", entityType: "reconciliation_run", entityId: runId, evidence },
      result.output
    );

    if (!validation.valid) {
      await completeInvestigationRun(runIdForLog, { status: "validation_failed", result, errorMessage: validation.reason });
      await recordAnalysisFailed("reconciliation", "reconciliation_run", runId, validation.reason);
      return;
    }

    const finding = await createFinding({
      domain: "reconciliation",
      entityType: "reconciliation_run",
      entityId: runId,
      input: { domain: "reconciliation", triggerHint: "critical_mismatch_pattern", severityFloor: "critical", entityType: "reconciliation_run", entityId: runId, evidence },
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
    await recordAnalysisFailed("reconciliation", "reconciliation_run", runId, message);
    console.error("[AI:RECONCILIATION] investigateReconciliationCriticalFinding failed:", err);
  }
}

export async function investigateTreasuryLiquidityCritical(params: {
  healthStatus: string;
  liquidityRatio: number;
  totalFloat: number;
  triggerEventId: string | null;
}): Promise<void> {
  const entityId = "treasury"; // singleton entity — one treasury position platform-wide

  if (await hasOpenFindingOfType("treasury", entityId, "liquidity_critical")) {
    return;
  }

  const runIdForLog = await startInvestigationRun({ domain: "reconciliation", triggerType: "event", triggerEventId: params.triggerEventId });
  if (!runIdForLog) return;

  try {
    const [health, recentEvents] = await Promise.all([getCurrentHealth(), getRecentLiquidityEvents(10)]);

    const evidence: EvidenceItem[] = [
      ...(health ? [{ table: "liquidity_health_snapshots", id: health.id, summary: { liquidity_ratio: health.liquidity_ratio, available_liquidity: health.available_liquidity, available_funds: health.available_funds } }] : []),
      ...recentEvents.map((e: { id: string; event_type: string; amount: number | null; status: string | null }) => ({
        table: "liquidity_events",
        id: e.id,
        summary: { event_type: e.event_type, amount: e.amount, status: e.status },
      })),
    ];

    const result = await aiProvider.investigate({
      domain: "reconciliation",
      triggerHint: "liquidity_critical",
      severityFloor: "critical",
      entityType: "treasury",
      entityId,
      evidence,
      additionalContext: `Treasury health status: ${params.healthStatus}, liquidity ratio: ${params.liquidityRatio}, total float: ₦${params.totalFloat}.`,
    });

    const validation = validateInvestigationOutput(
      { domain: "reconciliation", triggerHint: "liquidity_critical", severityFloor: "critical", entityType: "treasury", entityId, evidence },
      result.output
    );

    if (!validation.valid) {
      await completeInvestigationRun(runIdForLog, { status: "validation_failed", result, errorMessage: validation.reason });
      await recordAnalysisFailed("reconciliation", "treasury", entityId, validation.reason);
      return;
    }

    const finding = await createFinding({
      domain: "reconciliation",
      entityType: "treasury",
      entityId,
      input: { domain: "reconciliation", triggerHint: "liquidity_critical", severityFloor: "critical", entityType: "treasury", entityId, evidence },
      output: result.output,
      result,
      relatedEventId: params.triggerEventId,
    });

    await completeInvestigationRun(runIdForLog, { status: "completed", findingId: finding?.id ?? null, result });

    if (finding) {
      await alertOnAiFinding(finding);
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "unknown error";
    await completeInvestigationRun(runIdForLog, { status: "failed", errorMessage: message });
    await recordAnalysisFailed("reconciliation", "treasury", entityId, message);
    console.error("[AI:RECONCILIATION] investigateTreasuryLiquidityCritical failed:", err);
  }
}

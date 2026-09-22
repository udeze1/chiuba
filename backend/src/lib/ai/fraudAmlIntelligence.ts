// ── AI Operational Layer V1 — Fraud & AML Intelligence ──────────────────────
// (docs/AI_OPERATIONAL_LAYER_V1_ARCHITECTURE.md, Section 3.2)
//
// Sweep-based (Section D) — none of fraud_flags/aml_cases/str_reports
// creation currently emits an `events` table row, and inventing one for
// this pass would be new detection/alerting infrastructure the user's
// instructions explicitly excluded ("do not invent data sources"). A
// periodic sweep over the real tables is the architecture doc's own
// specified V1 mechanism, anchored on pre-AI Task 4's real STR review
// workflow. This module never writes to fraud_flags, aml_cases, or
// str_reports — never resolves a case, never dismisses a flag, never
// drafts or submits an STR.

import { supabase } from "../supabase";
import { getNetworkContextForUser } from "../crossAccountIntelligence";
import { aiProvider, type EvidenceItem } from "./aiProvider";
import { validateInvestigationOutput } from "./aiValidation";
import { startInvestigationRun, completeInvestigationRun, createFinding, hasOpenFindingOfType } from "./aiFindings";
import { alertOnAiFinding, recordAnalysisFailed } from "./aiEscalation";

const AML_STALENESS_DAYS = 3;

export async function runFraudAmlSweep(): Promise<{ investigated: number; errors: string[] }> {
  const errors: string[] = [];
  let investigated = 0;

  // Highest-value trigger (Section C) — a draft STR is exactly where pre-AI
  // Task 4's review workflow was built to receive an attached investigation
  // summary. Never touches str_reports.status itself.
  const { data: draftReports, error: strError } = await supabase
    .from("str_reports")
    .select("id, user_id, risk_reference_id, reason, details, created_at")
    .eq("status", "draft");
  if (strError) errors.push(`str_reports query failed: ${strError.message}`);

  for (const report of draftReports ?? []) {
    if (await hasOpenFindingOfType("str_report", report.id, "str_investigation_summary")) continue;
    try {
      await investigateStrDraft(report);
      investigated++;
    } catch (err: unknown) {
      errors.push(`str_report ${report.id}: ${err instanceof Error ? err.message : "unknown error"}`);
    }
  }

  // Severity ≥3 fraud flags still open — "the moment it would escalate to
  // AML anyway" (Section C), same threshold fraud.ts's own escalate_at_severity uses.
  const { data: flags, error: flagsError } = await supabase
    .from("fraud_flags")
    .select("id, user_id, flag_type, severity, metadata, created_at")
    .eq("status", "open")
    .gte("severity", 3);
  if (flagsError) errors.push(`fraud_flags query failed: ${flagsError.message}`);

  for (const flag of flags ?? []) {
    if (await hasOpenFindingOfType("fraud_flag", flag.id, "fraud_flag_review")) continue;
    try {
      await investigateFraudFlag(flag);
      investigated++;
    } catch (err: unknown) {
      errors.push(`fraud_flag ${flag.id}: ${err instanceof Error ? err.message : "unknown error"}`);
    }
  }

  // AML staleness nudge (Section D) — open case, no admin_actions activity
  // in N days. Not a new detector; a nudge to look at what already exists.
  const { data: openCases, error: casesError } = await supabase
    .from("aml_cases")
    .select("id, user_id, reason, priority, linked_risk_score, created_at")
    .eq("case_status", "open");
  if (casesError) errors.push(`aml_cases query failed: ${casesError.message}`);

  const staleCutoff = new Date(Date.now() - AML_STALENESS_DAYS * 24 * 60 * 60 * 1000).toISOString();
  for (const amlCase of openCases ?? []) {
    if (await hasOpenFindingOfType("aml_case", amlCase.id, "aml_case_staleness")) continue;
    try {
      const { count } = await supabase
        .from("admin_actions")
        .select("id", { count: "exact", head: true })
        .eq("target_entity_type", "aml_case")
        .eq("target_entity_id", amlCase.id)
        .gte("created_at", staleCutoff);
      if ((count ?? 0) > 0) continue; // real recent human activity — not stale

      await investigateAmlStaleness(amlCase);
      investigated++;
    } catch (err: unknown) {
      errors.push(`aml_case ${amlCase.id}: ${err instanceof Error ? err.message : "unknown error"}`);
    }
  }

  return { investigated, errors };
}

async function investigateStrDraft(report: { id: string; user_id: string | null; risk_reference_id: string | null; reason: string | null; details: unknown; created_at: string }): Promise<void> {
  const runIdForLog = await startInvestigationRun({ domain: "fraud_aml", triggerType: "scheduled", triggerEventId: null });
  if (!runIdForLog) return;

  try {
    const network = report.user_id ? await getNetworkContextForUser(report.user_id) : null;
    const evidence: EvidenceItem[] = [
      { table: "str_reports", id: report.id, summary: { user_id: report.user_id, risk_reference_id: report.risk_reference_id, reason: report.reason, details: report.details, created_at: report.created_at } },
      ...(network ? [{ table: "cross_account_signals", id: report.user_id!, summary: network }] : []),
    ];

    const input = { domain: "fraud_aml" as const, triggerHint: "str_investigation_summary", severityFloor: "high" as const, entityType: "str_report", entityId: report.id, evidence };
    const result = await aiProvider.investigate(input);
    const validation = validateInvestigationOutput(input, result.output);

    if (!validation.valid) {
      await completeInvestigationRun(runIdForLog, { status: "validation_failed", result, errorMessage: validation.reason });
      await recordAnalysisFailed("fraud_aml", "str_report", report.id, validation.reason);
      return;
    }

    const finding = await createFinding({ domain: "fraud_aml", entityType: "str_report", entityId: report.id, input, output: result.output, result, relatedEventId: null });
    await completeInvestigationRun(runIdForLog, { status: "completed", findingId: finding?.id ?? null, result });
    if (finding) await alertOnAiFinding(finding);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "unknown error";
    await completeInvestigationRun(runIdForLog, { status: "failed", errorMessage: message });
    await recordAnalysisFailed("fraud_aml", "str_report", report.id, message);
    console.error("[AI:FRAUD_AML] investigateStrDraft failed:", err);
  }
}

async function investigateFraudFlag(flag: { id: string; user_id: string; flag_type: string; severity: number; metadata: unknown; created_at: string }): Promise<void> {
  const runIdForLog = await startInvestigationRun({ domain: "fraud_aml", triggerType: "scheduled", triggerEventId: null });
  if (!runIdForLog) return;

  try {
    const network = await getNetworkContextForUser(flag.user_id);
    const evidence: EvidenceItem[] = [
      { table: "fraud_flags", id: flag.id, summary: { flag_type: flag.flag_type, severity: flag.severity, metadata: flag.metadata, created_at: flag.created_at } },
      { table: "cross_account_signals", id: flag.user_id, summary: network },
    ];

    const input = { domain: "fraud_aml" as const, triggerHint: "fraud_flag_review", severityFloor: flag.severity >= 4 ? ("critical" as const) : ("high" as const), entityType: "fraud_flag", entityId: flag.id, evidence };
    const result = await aiProvider.investigate(input);
    const validation = validateInvestigationOutput(input, result.output);

    if (!validation.valid) {
      await completeInvestigationRun(runIdForLog, { status: "validation_failed", result, errorMessage: validation.reason });
      await recordAnalysisFailed("fraud_aml", "fraud_flag", flag.id, validation.reason);
      return;
    }

    const finding = await createFinding({ domain: "fraud_aml", entityType: "fraud_flag", entityId: flag.id, input, output: result.output, result, relatedEventId: null });
    await completeInvestigationRun(runIdForLog, { status: "completed", findingId: finding?.id ?? null, result });
    if (finding) await alertOnAiFinding(finding);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "unknown error";
    await completeInvestigationRun(runIdForLog, { status: "failed", errorMessage: message });
    await recordAnalysisFailed("fraud_aml", "fraud_flag", flag.id, message);
    console.error("[AI:FRAUD_AML] investigateFraudFlag failed:", err);
  }
}

async function investigateAmlStaleness(amlCase: { id: string; user_id: string; reason: string | null; priority: number | null; linked_risk_score: number | null; created_at: string }): Promise<void> {
  const runIdForLog = await startInvestigationRun({ domain: "fraud_aml", triggerType: "scheduled", triggerEventId: null });
  if (!runIdForLog) return;

  try {
    const evidence: EvidenceItem[] = [
      { table: "aml_cases", id: amlCase.id, summary: { reason: amlCase.reason, priority: amlCase.priority, linked_risk_score: amlCase.linked_risk_score, created_at: amlCase.created_at } },
    ];

    const input = { domain: "fraud_aml" as const, triggerHint: "aml_case_staleness", severityFloor: "notable" as const, entityType: "aml_case", entityId: amlCase.id, evidence, additionalContext: `Open with no recorded admin activity in ${AML_STALENESS_DAYS}+ days.` };
    const result = await aiProvider.investigate(input);
    const validation = validateInvestigationOutput(input, result.output);

    if (!validation.valid) {
      await completeInvestigationRun(runIdForLog, { status: "validation_failed", result, errorMessage: validation.reason });
      await recordAnalysisFailed("fraud_aml", "aml_case", amlCase.id, validation.reason);
      return;
    }

    const finding = await createFinding({ domain: "fraud_aml", entityType: "aml_case", entityId: amlCase.id, input, output: result.output, result, relatedEventId: null });
    await completeInvestigationRun(runIdForLog, { status: "completed", findingId: finding?.id ?? null, result });
    if (finding) await alertOnAiFinding(finding);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "unknown error";
    await completeInvestigationRun(runIdForLog, { status: "failed", errorMessage: message });
    await recordAnalysisFailed("fraud_aml", "aml_case", amlCase.id, message);
    console.error("[AI:FRAUD_AML] investigateAmlStaleness failed:", err);
  }
}

import { supabase } from "./supabase";
import { getSanctionsProvider } from "./sanctions";
import { writeAuditLog, generateStr } from "./compliance";
import { recomputeRiskProfile } from "./fraud";
import { ingestSystemEvent } from "./systemIntelligence";

export type SanctionsScreeningOutcome = {
  cleared: boolean;      // false means: do not proceed with the action that triggered this (e.g. KYC tier grant)
  riskLevel: "low" | "medium" | "high" | "critical";
};

// Single entry point for sanctions screening — called at onboarding/KYC and
// from the periodic re-screening job below. Every call is logged to
// sanctions_checks (the compliance-facing record) and audit_logs (the
// system-wide action trail), and a match escalates through the exact same
// fraud_flags -> aml_cases -> str_reports pipeline behavioral fraud detection
// already uses, so compliance has one place to review either kind of hit.
export async function runSanctionsScreening(userId: string, fullName: string, dateOfBirth?: string): Promise<SanctionsScreeningOutcome> {
  const provider = getSanctionsProvider();

  let result: Awaited<ReturnType<typeof provider.screenIndividual>>;
  try {
    result = await provider.screenIndividual({ fullName, dateOfBirth });
  } catch (err) {
    // Provider unavailable/misconfigured — fail safe (treat as unresolved, not cleared)
    // and log it so compliance sees a gap in coverage, not a silent pass.
    await writeAuditLog({
      action: "sanctions_screening_error",
      userId,
      entityId: userId,
      entityType: "user",
      metadata: { error: err instanceof Error ? err.message : "Unknown error" },
    });
    return { cleared: false, riskLevel: "high" };
  }

  await supabase.from("sanctions_checks").insert({
    user_id: userId,
    provider: "chiuba_sanctions_gateway",
    result: result.result,
    risk_level: result.riskLevel,
  });

  await writeAuditLog({
    action: result.result === "match" ? "sanctions_screening_matched" : "sanctions_screening_cleared",
    userId,
    entityId: userId,
    entityType: "user",
    metadata: {
      riskLevel: result.riskLevel,
      matches: result.matches,
      providerReference: result.providerReference,
    },
  });

  if (result.result === "match") {
    await escalateSanctionsMatch(userId, result);
  }

  // Identity-driven risk (sanctions result, verification level) feeds the
  // same risk_profiles row behavioral fraud detection updates — a match
  // must be able to push risk_state to "restricted" on its own, with no
  // transaction-behavior signal required.
  await recomputeRiskProfile(userId);

  return { cleared: result.result !== "match", riskLevel: result.riskLevel };
}

async function escalateSanctionsMatch(userId: string, result: { matches: { listName: string; matchedName: string; matchScore: number }[]; providerReference: string | null }): Promise<void> {
  const evidence = result.matches.map(m => `Matched "${m.matchedName}" on ${m.listName} (${m.matchScore}% confidence)`);

  await supabase.from("fraud_flags").insert({
    user_id: userId,
    flag_type: "sanctions_match",
    severity: 4,
    status: "open",
    linked_risk_score: 100,
    metadata: { evidence, providerReference: result.providerReference },
  });

  const { data: amlCase, error } = await supabase
    .from("aml_cases")
    .insert({
      user_id: userId,
      case_status: "open",
      priority: 4,
      reason: "Sanctions/watchlist screening match — requires compliance review before any account action",
      linked_risk_score: 100,
      metadata: { evidence, auto_escalated: true, source: "sanctions_screening" },
    })
    .select("id")
    .single();

  if (error || !amlCase) {
    console.error("[SANCTIONS] Failed to open aml_cases for match:", { userId, error: error?.message });
    return;
  }

  ingestSystemEvent({
    event_type:   "sanctions_match_flagged",
    source_layer: 7,
    source_table: "aml_cases",
    entity_type:  "user",
    entity_id:    userId,
    severity:     "critical",
    metadata:     { amlCaseId: amlCase.id, matchCount: result.matches.length, providerReference: result.providerReference },
  }).catch(err => console.error("[SYSTEM_INTELLIGENCE] sanctions_match_flagged failed:", (err as Error).message));

  // Sanctions matches are inherently CRITICAL tier — same auto-STR threshold
  // fraud.ts uses for severity >= 4 behavioral escalations.
  await generateStr({
    userId,
    amlCaseId: amlCase.id,
    reason: "Sanctions/watchlist screening match",
    patterns: ["sanctions_match"],
    evidence,
    riskScore: 100,
  });
}

// ── Periodic re-screening ──────────────────────────────────────────────────
// "Other compliance review points" beyond onboarding — watchlists change
// over time, so a user cleared at KYC isn't necessarily still clear a year
// later. Screens a bounded batch per run (never unbounded work in a cron
// tick) of verified users whose last screening is stale or nonexistent.
const RESCREEN_BATCH_SIZE = 50;
const RESCREEN_STALE_AFTER_DAYS = 30;

export async function runSanctionsRescreening(): Promise<{ screened: number; matched: number }> {
  const staleCutoff = new Date(Date.now() - RESCREEN_STALE_AFTER_DAYS * 24 * 60 * 60 * 1000).toISOString();

  const { data: candidates } = await supabase
    .from("kyc_profiles")
    .select("user_id, profiles!inner(full_name, date_of_birth)")
    .gte("kyc_tier", 1)
    .limit(RESCREEN_BATCH_SIZE);

  if (!candidates || candidates.length === 0) return { screened: 0, matched: 0 };

  let screened = 0;
  let matched = 0;

  for (const candidate of candidates) {
    const profile = Array.isArray(candidate.profiles) ? candidate.profiles[0] : candidate.profiles;
    if (!profile?.full_name) continue;

    const { data: lastCheck } = await supabase
      .from("sanctions_checks")
      .select("checked_at")
      .eq("user_id", candidate.user_id)
      .order("checked_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (lastCheck?.checked_at && lastCheck.checked_at > staleCutoff) continue; // recently screened, skip

    const outcome = await runSanctionsScreening(candidate.user_id, profile.full_name, profile.date_of_birth ?? undefined);
    screened += 1;
    if (!outcome.cleared) matched += 1;
  }

  return { screened, matched };
}

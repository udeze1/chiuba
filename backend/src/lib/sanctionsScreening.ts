import { createHash } from "node:crypto";
import { supabase } from "./supabase";
import { getSanctionsProvider, isRegisteredLiveSanctionsProvider, sanctionsReadiness } from "./sanctions";
import { isProductionEnvironment } from "./productionEnvironment";
import { fromSanctionsResult } from "./kyc/contract";
import { callProvider } from "./kyc/providerCall";
import { writeAuditLog, generateStr } from "./compliance";
import { recomputeRiskProfile } from "./fraud";
import { ingestSystemEvent } from "./systemIntelligence";
import { planRescreening, type EligibleCustomer } from "./rescreeningSelection";

// S56-08: a provider OUTAGE is not a sanctions match. Every unavailable path below returns outcome "unavailable" (never "match"), writes no screening row, and pages operations (throttled: at most once per window,
// carrying only a coded reason, never a name or an identifier). The customer is NOT held as a sanctions case for an outage (the route returns a retryable answer); a genuine match is a separate state and keeps the hold,
// the AML case and the STR. A page that reached nobody is forgotten so the next outage tries again. This is NOT proof that anyone was reached: delivery must be tested in the real environment.
export const SANCTIONS_PAGE_WINDOW_MS = 15 * 60_000;
let lastOutagePage: number | undefined;
export function pageSanctionsOutage(reason: string, now: number = Date.now()): boolean {
  if (lastOutagePage !== undefined && now - lastOutagePage < SANCTIONS_PAGE_WINDOW_MS) return false;
  lastOutagePage = now;
  void import("./opsAlerts").then(m => m.alertOpsAdmins("scheduled_job_failure_alert", { jobName: "sanctions:screening_unavailable", errors: [reason] }))
    .then(sent => { if (sent && sent.reachedAnyone === false) lastOutagePage = undefined; })
    .catch(() => { lastOutagePage = undefined; });
  return true;
}
export function resetSanctionsPagingForTests(): void { lastOutagePage = undefined; }
function unavailable(reason: string): SanctionsScreeningOutcome { pageSanctionsOutage(reason); return { cleared: false, riskLevel: "high", outcome: "unavailable" }; }

export type SanctionsScreeningOutcome = {
  cleared: boolean;      // false means: do not proceed with the action that triggered this (e.g. KYC tier grant)
  riskLevel: "low" | "medium" | "high" | "critical";
  outcome?: "cleared" | "match" | "unavailable"; // unavailable = failed, pending or unreadable: never a clearance (Stage 5, S56-05)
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
    // Reliability layer: timeout, bounded retry for safe failure classes, single flight for a concurrent duplicate, call history. An unusable outcome with no answer is handled exactly like a thrown error below.
    const call = await callProvider<Awaited<ReturnType<typeof provider.screenIndividual>>>({
      operation: "sanctions_screen", subjectUserId: userId, provider: "sanctions", mode: isProductionEnvironment() ? "live" : "mock", dedupeKey: `${fullName}\u0000${dateOfBirth ?? ""}`,
      call: () => provider.screenIndividual({ fullName, dateOfBirth }), classify: raw => fromSanctionsResult(raw, isProductionEnvironment() ? "live" : "mock"),
    });
    if (call.raw === undefined) throw new Error("sanctions screening produced no usable answer (" + call.result.outcome + (call.result.failureClass ? "/" + call.result.failureClass : "") + ")");
    result = call.raw;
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
    return unavailable("provider_no_answer");
  }

  // A2 (kyc.v1): the answer is validated through the contract. Only a COMPLETED, structurally valid result is usable: a clean no_match clears, any sign of a match is a match. success:false, "error",
  // pending, ambiguous, contradictory, malformed or unreadable answers are never a clearance: hold, audit, no row written.
  const mapped = fromSanctionsResult(result, result?.mode === "live" ? "live" : "mock");
  if (mapped.outcome !== "completed") {
    await writeAuditLog({
      action: "sanctions_screening_error",
      userId,
      entityId: userId,
      entityType: "user",
      metadata: { reason: "unavailable_or_unreadable_result", outcome: mapped.outcome, failureClass: mapped.failureClass, providerReference: (result as { providerReference?: string | null } | null)?.providerReference ?? null },
    });
    return unavailable("unusable_result");
  }
  // A match with incomplete details is still a match: normalise what the downstream escalation reads so a malformed detail can never stop it.
  if (result.result === "match") {
    const okMatch = (m: unknown): m is { listName: string; matchedName: string; matchScore: number } => !!m && typeof (m as { listName?: unknown }).listName === "string" && typeof (m as { matchedName?: unknown }).matchedName === "string" && Number.isFinite((m as { matchScore?: unknown }).matchScore);
    result = { ...result, matches: Array.isArray(result.matches) ? result.matches.filter(okMatch) : [], riskLevel: ["low", "medium", "high", "critical"].includes(String(result.riskLevel)) ? result.riskLevel : "critical", providerReference: typeof result.providerReference === "string" ? result.providerReference : null };
  }

  // F5-7: in production a result counts ONLY when it comes from a registered LIVE provider. A mock, an unmarked result or an unregistered provider is unavailable: hold, audit, no row written
  // (so no clearance is recorded and the re-screening window is not refreshed).
  const genuine = result.mode === "live" && isRegisteredLiveSanctionsProvider(result.providerId);
  if (isProductionEnvironment() && !genuine) {
    await writeAuditLog({
      action: "sanctions_screening_error",
      userId,
      entityId: userId,
      entityType: "user",
      metadata: { reason: "not_a_registered_live_provider", mode: result.mode ?? null },
    });
    return unavailable("not_a_registered_live_provider");
  }

  const { error: saveError } = await supabase.from("sanctions_checks").insert({
    user_id: userId,
    provider: result.mode === "mock" ? "mock_sanctions_fixture" : (genuine ? (result.providerId as string) : "unverified_provider"),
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
  if (saveError) {
    await reportIncomplete({ reason: "screening_result_not_saved", result: result.result });
    // a clearance with no record is not a clearance; a match is never downgraded: it is still restricted from the answer in hand
    if (result.result !== "match") return unavailable("screening_result_not_saved");
  }
  await recomputeRiskProfile(userId, saveError ? { sanctionsMatch: true } : undefined);

  return { cleared: result.result === "no_match", riskLevel: result.riskLevel, outcome: result.result === "match" ? "match" : "cleared" };
}

/** Tell the operators. The customer id only: no name or list entry leaves the case. Accepted by the notification system is not proof that a person read it. */
function pageSanctionsMatch(jobName: string, userId: string): void {
  void import("./opsAlerts").then(m => m.alertOpsAdmins("scheduled_job_failure_alert", { jobName, errors: [`customer ${userId}`] }))
    .then(sent => { if (sent && sent.reachedAnyone === false) console.error("[SANCTIONS] match alert reached NO operator", { userId }); })
    .catch(err => console.error("[SANCTIONS] match alert failed:", (err as Error).message));
}

// ── Duplicate-case prevention (founder-approved W32) ─────────────────────────
// "The same underlying match" = the same set of (list, matched name) pairs for the same customer. The score and the provider reference are NOT part of it
// (they can change between screenings). An UNDECIDED case (open / investigating / escalated, the same set the admin routes treat as undecided) for the same
// match is recognised and nothing new is opened: no second flag, case or STR draft, and the original evidence is never edited. A decided case does not block a
// new one (a customer who matches again after a decision is reviewed again); a genuinely different match opens its own case.
const SANCTIONS_UNDECIDED = ["open", "investigating", "escalated"];
const UNIQUE_VIOLATION = "23505";
type Match = { listName: string; matchedName: string; matchScore: number };

export function sanctionsMatchKey(matches: readonly { listName: string; matchedName: string }[]): string {
  const parts = [...new Set(matches.map(m => `${m.listName.trim().toLowerCase()}|${m.matchedName.trim().toLowerCase()}`))].sort();
  return createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 32);
}
/** Cases and flags written before this change carry only the evidence strings: recover the key from them. */
function keyFromEvidence(evidence: unknown): string | null {
  if (!Array.isArray(evidence) || evidence.length === 0) return null;
  const ms: { listName: string; matchedName: string }[] = [];
  for (const e of evidence) { const m = typeof e === "string" ? /^Matched "(.*)" on (.*) \(\d+(?:\.\d+)?% confidence\)$/.exec(e) : null; if (!m) return null; ms.push({ matchedName: m[1], listName: m[2] }); }
  return sanctionsMatchKey(ms);
}
function recordKey(metadata: unknown): string | null {
  const md = (metadata ?? {}) as { matchKey?: unknown; evidence?: unknown };
  return typeof md.matchKey === "string" ? md.matchKey : keyFromEvidence(md.evidence);
}

// Serialises concurrent screenings of the same customer and match WITHIN this process. Another server instance is not covered: that needs a database
// partial unique index, proposed in the closure register and not applied (no database work is authorised).
const matchLocks = new Map<string, Promise<unknown>>();
async function withMatchLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = matchLocks.get(key) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  const tail = run.catch(() => undefined);
  matchLocks.set(key, tail);
  try { return await run; } finally { if (matchLocks.get(key) === tail) matchLocks.delete(key); }
}

async function escalateSanctionsMatch(userId: string, result: { matches: Match[]; providerReference: string | null }): Promise<void> {
  const matchKey = sanctionsMatchKey(result.matches);
  await withMatchLock(`${userId}:${matchKey}`, () => escalateSanctionsMatchLocked(userId, result, matchKey));
}

async function escalateSanctionsMatchLocked(userId: string, result: { matches: Match[]; providerReference: string | null }, matchKey: string): Promise<void> {
  const evidence = result.matches.map(m => `Matched "${m.matchedName}" on ${m.listName} (${m.matchScore}% confidence)`);

  // Read what is already recorded. A read failure never suppresses a case: a duplicate is better than a missed match.
  let openCases: unknown = null, openFlags: unknown = null, caseReadError: unknown = null, flagReadError: unknown = null;
  try {
    ({ data: openCases, error: caseReadError } = await supabase.from("aml_cases").select("id, metadata").eq("user_id", userId).in("case_status", SANCTIONS_UNDECIDED));
    ({ data: openFlags, error: flagReadError } = await supabase.from("fraud_flags").select("id, metadata").eq("user_id", userId).eq("flag_type", "sanctions_match").eq("status", "open"));
  } catch (err) { caseReadError = flagReadError = err; }
  if (caseReadError || flagReadError) console.error("[SANCTIONS] existing case/flag lookup failed; recording the match anyway:", { userId });
  const existingCase = caseReadError ? undefined : ((openCases ?? []) as { id: string; metadata: unknown }[]).find(c => recordKey(c.metadata) === matchKey);
  const existingFlag = flagReadError ? undefined : ((openFlags ?? []) as { id: string; metadata: unknown }[]).find(f => recordKey(f.metadata) === matchKey);

  if (existingCase || existingFlag) {
    await writeAuditLog({
      action: "sanctions_match_duplicate_suppressed",
      userId,
      entityId: existingCase?.id ?? existingFlag?.id ?? userId,
      entityType: existingCase ? "aml_case" : "fraud_flag",
      metadata: { matchKey, existingCaseId: existingCase?.id ?? null, existingFlagId: existingFlag?.id ?? null, providerReference: result.providerReference },
    }).catch(err => console.error("[SANCTIONS] duplicate-suppressed audit failed:", (err as Error).message));
  }

  let flagError: { message: string; code?: string } | null = null;
  if (!existingFlag) {
    ({ error: flagError } = await supabase.from("fraud_flags").insert({
      user_id: userId,
      flag_type: "sanctions_match",
      severity: 4,
      status: "open",
      linked_risk_score: 100,
      metadata: { evidence, providerReference: result.providerReference, matchKey },
    }));
    if (flagError?.code === UNIQUE_VIOLATION) { flagError = null; }
  }
  // An undecided case for this match already exists: its evidence, audit history and decisions stay exactly as they are. Nothing more to open.
  if (existingCase) {
    if (flagError) { console.error("[SANCTIONS] match could not be fully recorded:", { userId, flag: flagError.message }); pageSanctionsMatch("sanctions:match_NOT_fully_recorded", userId); }
    return;
  }

  const { data: amlCase, error } = await supabase
    .from("aml_cases")
    .insert({
      user_id: userId,
      case_status: "open",
      priority: 4,
      reason: "Sanctions/watchlist screening match — requires compliance review before any account action",
      linked_risk_score: 100,
      metadata: { evidence, auto_escalated: true, source: "sanctions_screening", matchKey },
    })
    .select("id")
    .single();

  if (error?.code === UNIQUE_VIOLATION) {
    // another server recorded the same undecided match between our lookup and this insert: nothing new to open, no STR draft from this attempt
    await writeAuditLog({ action: "sanctions_match_duplicate_suppressed", userId, entityId: userId, entityType: "user", metadata: { matchKey, existingCaseId: null, existingFlagId: null, providerReference: result.providerReference, viaDatabaseUniqueness: true } })
      .catch(err => console.error("[SANCTIONS] duplicate-suppressed audit failed:", (err as Error).message));
    return;
  }
  if (flagError || error || !amlCase) {
    console.error("[SANCTIONS] match could not be fully recorded:", { userId, flag: flagError?.message, case: error?.message });
    pageSanctionsMatch("sanctions:match_NOT_fully_recorded", userId);
  }
  if (error || !amlCase) return;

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

/** What the scheduled job reports. Pure. F5-7: nothing genuinely screened (no live provider) or any unavailable screening is a FAILURE of the job, never a success. */
export function rescreeningJobResult(r: RescreenResult): { success: boolean; errors: string[] } {
  if (r.notConfigured) return { success: false, errors: ["sanctions re-screening did not run: no registered live sanctions provider is configured (nothing was screened)"] };
  const errors: string[] = [];
  if (r.unavailable > 0) errors.push(`${r.unavailable} screening(s) were unavailable and did not count as screened`);
  if (r.matched > 0) errors.push(`${r.matched} of ${r.screened} re-screened user(s) matched — see aml_cases`);
  if (r.listReadFailed) errors.push("the list of customers to screen could not be read: NOTHING was screened");
  if (r.recentHistoryReadFailed) errors.push("recent screening history could not be read: NOBODY was screened and no provider was called (the next run will try again)");
  if (r.incomplete && !r.recentHistoryReadFailed) errors.push("more customers are waiting than one run screens: the rest were NOT re-screened in this run");
  if (r.skippedNoName) errors.push(`${r.skippedNoName} verified customer(s) have no name and were NOT screened`);
  if (r.checkReadErrors) errors.push(`${r.checkReadErrors} previous screening record(s) could not be read`);
  return { success: r.unavailable === 0 && !r.listReadFailed && !r.recentHistoryReadFailed && !r.incomplete && !r.skippedNoName && !r.checkReadErrors, errors };
}

export type RescreenResult = { screened: number; matched: number; unavailable: number; notConfigured?: boolean; listReadFailed?: boolean; recentHistoryReadFailed?: boolean; incomplete?: boolean; skippedNoName?: number; checkReadErrors?: number };

const RESCREEN_PAGE_SIZE = 1000;           // the API's default maximum rows per request: pages of this size are read until a short page ends the list
const RESCREEN_HISTORY_CHUNK = 100;        // customers whose earlier screening history is read together; a failed chunk affects only its own customers
type CheckRow = { user_id: string; provider: string | null; checked_at: string };
/** A screening counts as recent only if it was GENUINE: in production a mock or legacy-labelled row never suppresses a real screening. */
const isGenuineCheck = (provider: string | null | undefined): boolean => !isProductionEnvironment() || isRegisteredLiveSanctionsProvider(provider);

/** Every eligible customer, in stable user_id order. null = the list could not be read (never a partial list). */
async function readEligibleCustomers(pageSize: number): Promise<EligibleCustomer[] | null> {
  const out: EligibleCustomer[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from("kyc_profiles")
      .select("user_id, profiles!inner(full_name, date_of_birth)")
      .gte("kyc_tier", 1)
      .order("user_id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error || !data) return null;
    for (const row of data as { user_id: string; profiles: { full_name: string | null; date_of_birth: string | null } | { full_name: string | null; date_of_birth: string | null }[] | null }[]) {
      const profile = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
      out.push({ userId: row.user_id, fullName: profile?.full_name ?? null, dateOfBirth: profile?.date_of_birth ?? null });
    }
    if (data.length < pageSize) return out;
  }
}

/** Customers with a genuine screening after the cutoff. null = it could not be read: unknown history is never permission to screen. */
async function readRecentlyScreened(cutoffIso: string, pageSize: number): Promise<Set<string> | null> {
  const recent = new Set<string>();
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from("sanctions_checks")
      .select("user_id, provider, checked_at")
      .gt("checked_at", cutoffIso)
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error || !data) return null;
    for (const row of data as CheckRow[]) if (row.user_id && isGenuineCheck(row.provider)) recent.add(row.user_id);
    if (data.length < pageSize) return recent;
  }
}

/** The latest genuine screening time of each customer in one chunk. null = this chunk could not be read. */
async function readHistoryChunk(userIds: string[], pageSize: number): Promise<Map<string, string> | null> {
  const last = new Map<string, string>();
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from("sanctions_checks")
      .select("user_id, provider, checked_at")
      .in("user_id", userIds)
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error || !data) return null;
    for (const row of data as CheckRow[]) {
      if (!row.user_id || !row.checked_at || !isGenuineCheck(row.provider)) continue;
      const prior = last.get(row.user_id);
      if (!prior || Date.parse(row.checked_at) > Date.parse(prior)) last.set(row.user_id, row.checked_at);
    }
    if (data.length < pageSize) return last;
  }
}

/**
 * FG-12 (founder-approved 10 December 2026). Which customers are screened is decided by lib/rescreeningSelection.ts: every eligible customer is read (stable pages), customers genuinely screened inside the 30-day window are
 * excluded BEFORE the 50-per-run cap, customers with no name never use a slot, and the rest rotate (never screened, then unreadable history, then oldest first, user id as tie-break). FAIL CLOSED: if the recent-screening
 * history cannot be read at all, NOBODY is screened and no provider is called (unknown history is never permission to screen); the run is unsuccessful and incomplete and the next scheduled run tries again. Nothing is stored
 * that could make unknown history look safe. A history chunk that cannot be read marks only its own customers; they are still screened (the 30-day exclusion succeeded) and the run is not reported clean.
 */
export async function runSanctionsRescreening(opts: { pageSize?: number } = {}): Promise<RescreenResult> {
  // F5-7: with no registered live provider in production nothing can be genuinely screened. Report that as a failure of the job (the caller fails the job) and do nothing: no calls, no rows, no refreshed window
  if (!sanctionsReadiness().ready) return { screened: 0, matched: 0, unavailable: 0, notConfigured: true };
  const pageSize = Math.max(1, Math.floor(opts.pageSize ?? RESCREEN_PAGE_SIZE));
  const staleCutoff = new Date(Date.now() - RESCREEN_STALE_AFTER_DAYS * 24 * 60 * 60 * 1000).toISOString();

  // A failed read is a failure of the run, never "nothing to do".
  const eligible = await readEligibleCustomers(pageSize);
  if (!eligible) {
    await reportIncomplete({ reason: "customer_list_read_failed", detail: "the customer list could not be read" });
    return { screened: 0, matched: 0, unavailable: 0, listReadFailed: true };
  }
  if (eligible.length === 0) return { screened: 0, matched: 0, unavailable: 0 };

  const recentlyScreened = await readRecentlyScreened(staleCutoff, pageSize);
  if (!recentlyScreened) {
    await reportIncomplete({ reason: "recent_screening_history_read_failed", detail: "recent screening history could not be read, so nobody was screened" });
    return { screened: 0, matched: 0, unavailable: 0, recentHistoryReadFailed: true, incomplete: true };
  }

  // Customers who could still need screening (named, not recently screened): their earlier history decides the order.
  const pending = eligible.filter(c => c.fullName && c.fullName.trim() && !recentlyScreened.has(c.userId)).map(c => c.userId);
  const lastGenuineCheck = new Map<string, string>();
  const unreadable = new Set<string>();
  for (let i = 0; i < pending.length; i += RESCREEN_HISTORY_CHUNK) {
    const chunk = [...new Set(pending.slice(i, i + RESCREEN_HISTORY_CHUNK))];
    const history = await readHistoryChunk(chunk, pageSize);
    if (!history) { for (const id of chunk) unreadable.add(id); continue; }
    for (const [id, at] of history) lastGenuineCheck.set(id, at);
  }

  const plan = planRescreening({ eligible, recentlyScreened, lastGenuineCheck, unreadable, cap: RESCREEN_BATCH_SIZE });

  let screened = 0;
  let matched = 0;
  let unavailable = 0;
  for (const candidate of plan.selected) {
    const outcome = await runSanctionsScreening(candidate.userId, candidate.fullName as string, candidate.dateOfBirth ?? undefined);
    if (outcome.outcome === "unavailable") { unavailable += 1; continue; }   // not a screening: not counted as screened, not reported as success
    screened += 1;
    if (outcome.outcome === "match") matched += 1;
  }

  const gaps = { ...(plan.incomplete ? { incomplete: true } : {}), ...(plan.skippedNoName ? { skippedNoName: plan.skippedNoName } : {}), ...(plan.unreadableCount ? { checkReadErrors: plan.unreadableCount } : {}) };
  if (Object.keys(gaps).length > 0) await reportIncomplete({ reason: "rescreening_incomplete", ...gaps });
  return { screened, matched, unavailable, ...gaps };
}

/** Keep the gap on record and tell an operator. Neither may stop the run from reporting its failure. */
async function reportIncomplete(metadata: Record<string, unknown>): Promise<void> {
  await writeAuditLog({ action: "sanctions_rescreening_incomplete", entityType: "system", metadata }).catch(err => console.error("[SANCTIONS] could not record the screening gap:", (err as Error).message));
  pageSanctionsOutage(String(metadata.reason));
}

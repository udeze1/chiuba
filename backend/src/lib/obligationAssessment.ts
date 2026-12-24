import { loadObligationEvents, classifyAll, type ClassifiedObligation } from "./obligationClassification";
import { loadObligationExemptions } from "./obligationExemptions";
import { resolveObligations, type ResolvedObligations, type ResolverCounters } from "./obligationResolver";
import { MIN_ON_TIME_CONTRIBUTIONS_FOR_EARLY_PAYOUT } from "../config/groupSavingsConfig";

// Stage 3B Part A (R3, FD-01): the ONE place a decision consumer gets "what is this member's obligation record?". It loads the evidence ON REQUEST (no timer, no cache, so no stale
// result), runs the resolver (exactly one source), and offers PURE per-consumer decision functions. Consumers must not load evidence or call the resolver themselves
// (tests/intelligence/decision-consumers enforces: only this module imports the resolver, and only the named consumers import this module).
//
// NOTHING CHANGES BY DEFAULT. Every consumer has its OWN switch (default OFF; exactly the string "true" turns it on) and observation has its own switch. With all of them off a consumer
// runs byte-for-byte its legacy logic and this module is not even called. A switch is never enabled by code, and there is no global switch.
// NO NEW NUMBERS: thresholds below are the existing constants (early-payout minimum, the evidence floor in the resolver, the removal rule passed in by the caller).

export const RESOLVER_CONSUMERS = ["removal", "ranking", "group_behavior", "group_health", "promotion", "early_payout"] as const;
export type ResolverConsumer = (typeof RESOLVER_CONSUMERS)[number];
export const RESOLVER_SWITCH_ENV: Record<ResolverConsumer, string> = {
  removal: "OBLIGATION_RESOLVER_REMOVAL", ranking: "OBLIGATION_RESOLVER_RANKING", group_behavior: "OBLIGATION_RESOLVER_GROUP_BEHAVIOR",
  group_health: "OBLIGATION_RESOLVER_GROUP_HEALTH", promotion: "OBLIGATION_RESOLVER_PROMOTION", early_payout: "OBLIGATION_RESOLVER_EARLY_PAYOUT",
};
export const RESOLVER_OBSERVE_ENV = "OBLIGATION_RESOLVER_OBSERVE";
type Env = Record<string, string | undefined>;
const on = (v: string | undefined) => v === "true";
export const isResolverActive = (c: ResolverConsumer, env: Env = process.env) => on(env[RESOLVER_SWITCH_ENV[c]]);
/** Stage 3B Task 7: is this consumer ON? An env value of "true"/"false" decides (manual override / kill switch). Otherwise ONLY if the activation mechanism's own switch is on AND the latest recorded activation decision is
 *  'activated' (lib/intelligenceActivation). With the mechanism off (the default) this makes NO database read. Any failure -> false (fail closed). */
export async function consumerActive(consumer: ResolverConsumer, env: Env = process.env): Promise<boolean> {
  const v = env[RESOLVER_SWITCH_ENV[consumer]];
  if (v === "true") return true;
  if (v === "false") return false;
  if (env["INTELLIGENCE_AUTO_ACTIVATION"] !== "true") return false;
  try { const { isConsumerActive } = await import("./intelligenceActivation"); return await isConsumerActive(consumer, env); } catch { return false; }
}
export const isResolverObserving = (env: Env = process.env) => on(env[RESOLVER_OBSERVE_ENV]);

/** Stage 3B Task 8: an exemption can only change the classification of an obligation that was MISSED (personalDefault = originalDefault && no exemption), so only those obligation ids need an exemption lookup.
 *  Looking up the rest (the vast majority) only costs round trips: measured on real PostgreSQL, a 200-member group needed 48 exemption queries, of which all but about 7 were for obligations that never missed. The classification is identical. */
export function obligationIdsNeedingExemptions(events: { obligation_id: string; to_status?: string | null; event_type?: string }[]): string[] {
  const ids = new Set<string>();
  for (const e of events) if (e.to_status === "missed" || (e.event_type === "baseline" && e.to_status === "recovered")) ids.add(e.obligation_id);
  return [...ids];
}

/** The single entry point. Never throws: an unreadable log becomes evidence=null, which the resolver turns into counters or "unavailable" (never into a favourable answer). */
export async function assessMemberObligations(input: { userId: string; groupId: string; counters: ResolverCounters | null }): Promise<ResolvedObligations> {
  let evidence: ClassifiedObligation[] | null = null;
  try {
    const events = await loadObligationEvents({ userId: input.userId, groupId: input.groupId }, { throwIfMissing: true });
    const exemptions = await loadObligationExemptions(obligationIdsNeedingExemptions(events));
    evidence = classifyAll(events, exemptions);
  } catch { evidence = null; }
  return resolveObligations({ counters: input.counters, evidence });
}

export type ConsumerOutcome = {
  consumer: ResolverConsumer;
  source: ResolvedObligations["source"];
  reason: string;
  /** The decision this source implies. "unknown" = not enough to decide; a consumer must treat unknown as NOT favourable. */
  decision: "yes" | "no" | "unknown";
  detail: Record<string, unknown>;
};

/** Pure. What would `consumer` decide from `r`? yes = the adverse/active action applies (promote past, block early payout, remove). */
export function decideFromResolved(consumer: "promotion" | "early_payout" | "removal", r: ResolvedObligations, opts: { removalAfter?: number; legacyAdverse?: boolean } = {}): ConsumerOutcome {
  const out = decideRaw(consumer, r, opts);
  // Stage 3B C (founder decision): BASELINE-ONLY or uncertain evidence cannot independently justify a NEW adverse decision. "New" = the legacy counters did not already decide it adversely (opts.legacyAdverse
  // undefined is read strictly: nothing is assumed already decided). It stays visible in the detail, and the decision becomes Unknown, which the consumer resolves by keeping the legacy outcome.
  if (out.decision === "yes" && r.source === "evidence" && opts.legacyAdverse !== true && out.detail.qualified === false)
    return { ...out, decision: "unknown", detail: { ...out.detail, downgraded: "adverse result rests on baseline-only or uncertain evidence; needs a dated, certain default (obligationAssessment.isAdverseQualified)" } };
  return out;
}

function decideRaw(consumer: "promotion" | "early_payout" | "removal", r: ResolvedObligations, opts: { removalAfter?: number }): ConsumerOutcome {
  const base = { consumer, source: r.source, reason: r.reason };
  if (r.source === "unavailable") {
    // missing evidence is not favourable: early payout is refused; promotion and removal are adverse actions against a member, so they need evidence and are not taken on nothing.
    return { ...base, decision: consumer === "early_payout" ? "yes" : "unknown", detail: { why: "nothing known from either source" } };
  }
  if (consumer === "promotion") {
    // legacy: lifetime missed counter > 0. Evidence: a CURRENT unrecovered personal default (a recovered or exempt miss is history, not a current miss).
    const v = r.source === "evidence" ? r.answers.currentPersonalDefault : r.answers.anyDefaultEver;
    return { ...base, decision: v === null ? "unknown" : v ? "yes" : "no", detail: { basis: r.source === "evidence" ? "current_unrecovered_personal_default" : "lifetime_missed_counter", ...(r.source === "evidence" ? { qualified: r.obligations!.adverseQualified > 0, adverseQualified: r.obligations!.adverseQualified, adverseBaselineOnly: r.obligations!.adverseBaselineOnly, adverseUncertain: r.obligations!.adverseUncertain } : {}) } };
  }
  if (consumer === "removal") {
    const n = r.answers.consecutiveUnrecoveredDefaults, after = opts.removalAfter ?? 2;
    const q = r.answers.consecutiveQualifiedDefaults;
    return { ...base, decision: n === null ? "unknown" : n >= after ? "yes" : "no", detail: { consecutiveUnrecoveredDefaults: n, consecutiveQualifiedDefaults: q, removalAfter: after, ...(r.source === "evidence" ? { qualified: (q ?? 0) >= after } : {}) } };
  }
  // early_payout: block ("yes") when too little completed history or a current unresolved default. One recovered miss does not block (D3). Too little evidence is not "eligible".
  if (r.source === "evidence") {
    const o = r.obligations!;
    const tooFew = o.fulfilled < MIN_ON_TIME_CONTRIBUTIONS_FOR_EARLY_PAYOUT;
    const defaultQualified = o.unrecoveredNow > 0 && o.adverseQualified > 0;
    const tooFewQualified = tooFew && r.sufficiency.meetsFloor && r.sufficiency.liveBacked > 0;   // "too few" is an absence: it counts as adverse evidence only with enough decided, partly dated obligations
    return { ...base, decision: tooFew || o.unrecoveredNow > 0 ? "yes" : "no", detail: { fulfilled: o.fulfilled, minimum: MIN_ON_TIME_CONTRIBUTIONS_FOR_EARLY_PAYOUT, unrecoveredNow: o.unrecoveredNow, recoveredHistory: o.recovered, originalDefaults: o.originalDefaults,
      // D3: two or more DISTINCT unresolved member-caused defaults = stronger review/restriction (a flag for the caller and the audit trail; the decision is already "block"). Unique obligations, never attempts; exempt, recovered and in-flight misses are excluded.
      strongerReview: o.unrecoveredNow >= 2, qualified: defaultQualified || tooFewQualified, adverseQualified: o.adverseQualified, adverseBaselineOnly: o.adverseBaselineOnly, adverseUncertain: o.adverseUncertain } };
  }
  const c = r.informational.counters!;
  return { ...base, decision: c.made < MIN_ON_TIME_CONTRIBUTIONS_FOR_EARLY_PAYOUT || c.missed > 0 ? "yes" : "no", detail: { made: c.made, missed: c.missed, basis: "legacy_counters" } };
}

/** Pure. Rate inputs for score consumers (D4): unique-obligation denominator under evidence; attempts under counters (flagged); unknown otherwise. Never zero-for-unknown. */
export function rateInputsFromResolved(r: ResolvedObligations): { source: ResolvedObligations["source"]; numerator: number | null; denominator: number | null; denominatorKind: "unique_obligations" | "attempts_may_double_count" | "unknown"; unknown: boolean } {
  if (r.source === "evidence") { const o = r.obligations!; return { source: r.source, numerator: o.fulfilled, denominator: o.decided, denominatorKind: "unique_obligations", unknown: !r.sufficiency.meetsFloor }; }
  if (r.source === "counters") { const c = r.informational.counters!; return { source: r.source, numerator: c.made, denominator: c.made + c.missed, denominatorKind: "attempts_may_double_count", unknown: false }; }
  return { source: r.source, numerator: null, denominator: null, denominatorKind: "unknown", unknown: true };
}

export type ConsumerObservation = { consumer: ResolverConsumer; legacy: "yes" | "no"; resolver: ConsumerOutcome["decision"]; source: ResolvedObligations["source"]; differs: boolean; active: boolean };
/** Pure comparison used in observation mode: what the legacy rule decided vs what the resolver implies. `active` records whether the consumer's own switch is on. */
export function observe(consumer: "promotion" | "early_payout" | "removal", legacy: "yes" | "no", r: ResolvedObligations, env: Env = process.env, opts: { removalAfter?: number } = {}): ConsumerObservation {
  const o = decideFromResolved(consumer, r, { ...opts, legacyAdverse: legacy === "yes" });
  return { consumer, legacy, resolver: o.decision, source: o.source, differs: o.decision !== legacy, active: isResolverActive(consumer, env) };
}

// ── Batch assessment (Stage 3B, workstream 1) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Many members at once, WITHOUT a query per member: ONE paged read of the evidence log for the scope (a group, or all of one user's groups) and ONE chunked read of the exemptions for the
// obligations found, then each member is resolved from its own slice. Still request-driven (no timer, no cache, no module state). Failure is all-or-nothing for the evidence read: if the
// log or the exemptions cannot be read, EVERY member in the batch is resolved with evidence=null (counters, or unavailable) - a partial or exemption-less read is never used, because a
// wrong evidence answer is worse than the legacy one. Members with no evidence rows are resolved with an empty log slice (-> counters/unavailable, "no_evidence").
export const memberKey = (groupId: string, userId: string) => `${groupId}:${userId}`;

export async function assessObligationsBatch(scope: { groupId?: string; userId?: string }, counters: Map<string, ResolverCounters>): Promise<Map<string, ResolvedObligations>> {
  const out = new Map<string, ResolvedObligations>();
  if (!scope.groupId && !scope.userId) throw new Error("assessObligationsBatch needs a group or a user scope (never the whole log)");
  let classified: ClassifiedObligation[] | null = null;
  try {
    const events = await loadObligationEvents(scope, { throwIfMissing: true });
    const exemptions = await loadObligationExemptions(obligationIdsNeedingExemptions(events));
    classified = classifyAll(events, exemptions);
  } catch { classified = null; }
  const byKey = new Map<string, ClassifiedObligation[]>();
  for (const o of classified ?? []) { const k = memberKey(o.groupId, o.userId); const a = byKey.get(k); if (a) a.push(o); else byKey.set(k, [o]); }
  for (const [k, c] of counters) out.set(k, resolveObligations({ counters: c, evidence: classified === null ? null : (byKey.get(k) ?? []) }));
  return out;
}

export type EffectiveCounters = { made: number; missed: number; consecutiveMissed: number; source: ResolvedObligations["source"] };
/** Pure. The counters a SCORE/RANKING/REMOVAL consumer should use for one member: from the evidence (each unique obligation once; recovered counts as made; only a CURRENT personal default counts as missed)
 *  when the resolver chose the evidence, otherwise exactly the legacy counters. Unknown/unavailable never becomes favourable: it keeps the legacy numbers (which are 0/0 for no history). */
export function effectiveCountersFromResolved(r: ResolvedObligations, legacy: ResolverCounters): EffectiveCounters {
  if (r.source === "evidence") {
    const o = r.obligations!;
    // Stage 3B C: unrecovered defaults resting on baseline-only or uncertain evidence are counted only up to what the legacy counter already counted - never more (no NEW adverse); qualified ones count fully.
    const unqualified = o.unrecoveredNow - o.adverseQualified, allowance = Math.max(0, legacy.missed - o.adverseQualified);
    const run = r.answers.consecutiveUnrecoveredDefaults ?? 0, qrun = r.answers.consecutiveQualifiedDefaults ?? 0;
    return { made: o.fulfilled, missed: o.adverseQualified + Math.min(unqualified, allowance), consecutiveMissed: Math.min(run, Math.max(qrun, legacy.consecutiveMissed ?? 0)), source: "evidence" };
  }
  return { made: legacy.made, missed: legacy.missed, consecutiveMissed: legacy.consecutiveMissed ?? 0, source: r.source };
}

/** The ONE call a counter-reading consumer makes. Returns null (consumer keeps its legacy numbers) unless the consumer's own switch is ON. In observe mode it logs ONE summary line of how many members would change. Never throws. */
export async function effectiveCountersFor(consumer: ResolverConsumer, scope: { groupId?: string; userId?: string }, legacy: Map<string, ResolverCounters>, env: Env = process.env): Promise<Map<string, EffectiveCounters> | null> {
  const active = await consumerActive(consumer, env);
  if (!active && !isResolverObserving(env)) return null;
  try {
    const resolved = await assessObligationsBatch(scope, legacy);
    const eff = new Map<string, EffectiveCounters>(); let changed = 0, evidence = 0, counters = 0, unavailable = 0;
    for (const [k, r] of resolved) {
      const l = legacy.get(k)!; const e = effectiveCountersFromResolved(r, l); eff.set(k, e);
      if (r.source === "evidence") evidence++; else if (r.source === "counters") counters++; else unavailable++;
      if (e.made !== l.made || e.missed !== l.missed || e.consecutiveMissed !== (l.consecutiveMissed ?? 0)) changed++;
    }
    if (changed > 0 || !active) console.info(JSON.stringify({ evt: "obligation_resolver_batch", consumer, scope, members: legacy.size, evidence, counters, unavailable, wouldChange: changed, active }));
    return active ? eff : null;
  } catch { return null; }
}

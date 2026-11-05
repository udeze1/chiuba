import { supabase } from "./supabase";
import { classifyAll, loadObligationEvents, type ClassifiedObligation } from "./obligationClassification";
import { loadObligationExemptions } from "./obligationExemptions";

// Stage 3 / Phase 3 (matrix M-B03…B08, M-F01…F06, M-F08; findings F-01, F-02, F-04, F-06, F-52).
//
// The GROUP-OBLIGATION DIMENSION: an individual's conduct within group obligations, reported on its own and never folded into a score. It is built only from the
// derived obligation classes (obligationClassification.ts), which come from the Stage 1 evidence log. It is a READ MODEL: nothing is stored, no weight is applied, no
// decision (Trust, ranking, eligibility, promotion) reads it. Each rate carries its numerator and denominator; below MIN_ASSESSABLE_OBLIGATIONS the value is UNKNOWN
// (null), not zero and not perfect (settled decision 1). A recovery never removes the original default (settled principle); an exempted obligation (provider/platform/
// administrative cause) is not a PERSONAL default but stays in the record.
//
// Why 3: it is the existing "established" sample floor already used by Group Reputation (confidenceTierFor), so no new policy number is introduced.
// What is deliberately NOT here: severity, weights, bands, thresholds, any judgement of conduct after a payout.

export const MIN_ASSESSABLE_OBLIGATIONS = 3;

export type Rate = { value: number | null; numerator: number; denominator: number; unknown: boolean };
const rate = (n: number, d: number, sufficient: boolean): Rate => ({ value: sufficient && d > 0 ? Math.round((n / d) * 10000) / 10000 : null, numerator: n, denominator: d, unknown: !(sufficient && d > 0) });

export type GroupObligationEvidence = {
  userId: string | null;
  groupId: string | null;
  totalObligations: number;
  assessableObligations: number;
  sufficient: boolean;
  counts: {
    early: number; onTime: number; lateWithinGrace: number; lateAfterGraceUndetected: number;
    missedUnrecovered: number; recovered: number; missedPaymentInFlight: number;
    pending: number; unknownTiming: number; exemptedFromPersonalDefault: number;
  };
  /** Rates over ASSESSABLE obligations. null = unknown (too little evidence), never 0 or 1. */
  rates: { fulfilled: Rate; onTimeOrEarly: Rate; late: Rate; originalDefault: Rate; personalDefault: Rate };
  /** Share of original defaults later recovered. Unknown when there was no default (nothing to recover from is NOT a perfect recovery rate). */
  recoveryRate: Rate;
  recovery: { recovered: number; medianDaysAfterGrace: number | null; maxDaysAfterGrace: number | null };
  /** The current trailing run of unrecovered personal defaults, per group (the largest across groups when no group is given). */
  consecutiveUnrecoveredDefaults: number;
  exposure: { hardDefaults: number; obligationAmountOutstanding: number | null; note?: string };
  flags: string[];
};

const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : Math.round(((s[m - 1] + s[m]) / 2) * 100) / 100; };

/** Pure summary of classified obligations. `amountByGroup` is the obligation size per group (groups.contribution_amount), when known. */
export function summariseObligations(classified: ClassifiedObligation[], scope: { userId?: string; groupId?: string } = {}, amountByGroup: Record<string, number> = {}): GroupObligationEvidence {
  const c = (k: ClassifiedObligation["cls"]) => classified.filter(x => x.cls === k).length;
  const assessable = classified.filter(x => x.assessable);
  const sufficient = assessable.length >= MIN_ASSESSABLE_OBLIGATIONS;
  const counts = {
    early: c("early"), onTime: c("on_time"), lateWithinGrace: c("late_within_grace"), lateAfterGraceUndetected: c("late_after_grace_undetected"),
    missedUnrecovered: c("missed_unrecovered"), recovered: c("recovered"), missedPaymentInFlight: c("missed_payment_in_flight"),
    pending: c("pending"), unknownTiming: c("unknown_timing"), exemptedFromPersonalDefault: classified.filter(x => x.originalDefault && !!x.exemption).length,
  };
  const n = assessable.length;
  const fulfilled = counts.early + counts.onTime + counts.lateWithinGrace + counts.lateAfterGraceUndetected + counts.recovered;
  const originalDefaults = assessable.filter(x => x.originalDefault).length;
  const personalDefaults = assessable.filter(x => x.personalDefault).length;
  const days = classified.filter(x => x.cls === "recovered" && x.recoveryDaysAfterGrace !== null).map(x => x.recoveryDaysAfterGrace as number);

  // consecutive unrecovered personal defaults per group, by cycle order
  const byGroup = new Map<string, ClassifiedObligation[]>();
  for (const x of classified) { const a = byGroup.get(x.groupId); if (a) a.push(x); else byGroup.set(x.groupId, [x]); }
  let consecutive = 0;
  for (const list of byGroup.values()) {
    const sorted = [...list].sort((a, b) => a.cycleNumber - b.cycleNumber);
    let run = 0;
    for (let i = sorted.length - 1; i >= 0; i--) { if (sorted[i].cls === "missed_unrecovered" && sorted[i].personalDefault) run++; else if (sorted[i].cls === "pending") continue; else break; }
    consecutive = Math.max(consecutive, run);
  }

  const hard = classified.filter(x => x.cls === "missed_unrecovered" && x.personalDefault);
  const known = hard.length > 0 && hard.every(x => amountByGroup[x.groupId] !== undefined);
  const flags: string[] = [];
  if (!sufficient) flags.push(`insufficient_evidence: ${n} assessable obligation(s), ${MIN_ASSESSABLE_OBLIGATIONS} needed`);
  if (counts.unknownTiming) flags.push(`${counts.unknownTiming} obligation(s) with unknown timing are not counted either way`);
  if (counts.pending) flags.push(`${counts.pending} obligation(s) still pending`);

  return {
    userId: scope.userId ?? null, groupId: scope.groupId ?? null, totalObligations: classified.length, assessableObligations: n, sufficient, counts,
    rates: {
      fulfilled: rate(fulfilled, n, sufficient),
      onTimeOrEarly: rate(counts.early + counts.onTime, n, sufficient),
      late: rate(counts.lateWithinGrace + counts.lateAfterGraceUndetected, n, sufficient),
      originalDefault: rate(originalDefaults, n, sufficient),
      personalDefault: rate(personalDefaults, n, sufficient),
    },
    recoveryRate: rate(counts.recovered, originalDefaults, originalDefaults > 0 && sufficient),
    recovery: { recovered: counts.recovered, medianDaysAfterGrace: median(days), maxDaysAfterGrace: days.length ? Math.max(...days) : null },
    consecutiveUnrecoveredDefaults: consecutive,
    exposure: {
      hardDefaults: hard.length,
      obligationAmountOutstanding: hard.length === 0 ? 0 : known ? hard.reduce((s, x) => s + amountByGroup[x.groupId], 0) : null,
      ...(hard.length > 0 && !known ? { note: "obligation size unknown for at least one group" } : {}),
    },
    flags,
  };
}

/** Loads the Stage 1 evidence (read-only), applies recorded exemptions, and summarises. Returns an all-unknown summary where the evidence log is absent. */
export async function loadGroupObligationEvidence(scope: { userId?: string; groupId?: string }): Promise<GroupObligationEvidence> {
  const events = await loadObligationEvents(scope);
  const ids = [...new Set(events.map(e => e.obligation_id))];
  const exemptions = await loadObligationExemptions(ids);
  const classified = classifyAll(events, exemptions);
  const groupIds = [...new Set(classified.map(x => x.groupId))];
  const amountByGroup: Record<string, number> = {};
  if (groupIds.length) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data } = await (supabase as any).from("groups").select("id, contribution_amount").in("id", groupIds);
    for (const g of (data ?? []) as { id: string; contribution_amount: number | null }[]) if (g.contribution_amount != null) amountByGroup[g.id] = Number(g.contribution_amount);
  }
  return summariseObligations(classified, scope, amountByGroup);
}

/**
 * Obligation counts for a real time window, from DATED evidence (Stage 3 / Phase 6, M-F12, F-15). A payment or recovery counts at its ledger payment time; a miss at the
 * time the database recorded it. Baseline events (a snapshot taken at installation, with no real event time) are ignored. Returns null when the evidence log cannot be
 * read, so the caller can say it does not know instead of silently substituting lifetime counters.
 */
export async function loadWindowObligationCounts(userId: string, sinceIso: string): Promise<{ made: number; missed: number } | null> {
  try {
    const events = await loadObligationEvents({ userId }, { throwIfMissing: true });
    const since = new Date(sinceIso).getTime();
    let made = 0, missed = 0;
    for (const e of events) {
      if (e.provenance === "baseline" || e.event_type === "baseline") continue;
      if (e.event_type === "paid" || e.event_type === "recovered") { const t = e.payment_at_ledger ?? e.occurred_at; if (t && new Date(t).getTime() >= since) made++; }
      else if (e.to_status === "missed" && e.from_status !== "missed") { if (e.occurred_at && new Date(e.occurred_at).getTime() >= since) missed++; }
    }
    return { made, missed };
  } catch { return null; }
}

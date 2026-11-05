import { supabase } from "./supabase";
import { payoutRankCriteria, rankByCriteria } from "./payoutRanking";
import { scoreToBand } from "./trust";
import { drawKey, payoutDrawSeed } from "./payoutDraw";
import { getRotationInfo } from "./groupRotation";

// FD-03: make UNKNOWN explicit in payout ranking, without changing the ranking. The live ranking (rules.ts rankPayoutOrder, payoutEngine promotion and Paid Early Access) is
// UNCHANGED and does not import this module. This is the descriptive layer beside it: for every member it states whether each ranking input was MEASURED, INSUFFICIENT or MISSING,
// computes the order the live defaults produce (the same criteria builder and engine the live code uses), and an "unknown-aware" shadow order in which a member with unknown
// Group Behaviour evidence is neither above nor below measured performance: all unknowns form one explicit band AFTER the measured members, ordered among themselves only by the
// group's reproducible seeded draw. The differences are reported so the effect is documented before any policy change (STAGE3_FOLLOWUP FD-03).
// Vocabulary:
//   measured      a stored value computed from enough evidence
//   insufficient  a stored value computed from too little evidence (cold-start row, or fewer than two groups for cross-group consistency): the number exists but is not evidence
//   missing       no stored row at all (the live code reads it as 0)
// OBSERVER-ONLY: no decision module imports this (tests/intelligence/decision-consumers).

export type EvidenceState = "measured" | "insufficient" | "missing";
export type RankingMember = {
  userId: string;
  gb: { present: boolean; score: number | null; isColdStart: boolean; groupsWithData: number | null };
  trust: { present: boolean; score: number | null };
  made: number; missed: number; drawKey?: readonly [number, number];
};
export type MemberEvidence = { userId: string; groupBehaviour: EvidenceState; crossGroupConsistency: EvidenceState; trust: EvidenceState; contributionHistory: "measured" | "no_history"; unknownAny: boolean; liveInputs: { groupBehaviorScore: number; contributionConsistency: number; completedContributionHistory: number; trustBand: string } };

export function describeRankingEvidence(members: RankingMember[]) {
  const evidence: MemberEvidence[] = members.map(m => {
    const total = m.made + m.missed;
    const groupBehaviour: EvidenceState = !m.gb.present ? "missing" : m.gb.isColdStart ? "insufficient" : "measured";
    const crossGroup: EvidenceState = !m.gb.present ? "missing" : (m.gb.groupsWithData ?? 0) >= 2 ? "measured" : "insufficient";
    const trust: EvidenceState = m.trust.present ? "measured" : "missing";
    return {
      userId: m.userId, groupBehaviour, crossGroupConsistency: crossGroup, trust, contributionHistory: total > 0 ? "measured" : "no_history",
      unknownAny: groupBehaviour !== "measured" || trust !== "measured",
      // exactly what the live code feeds the ranking: ?? 0 for a missing score, 0.5 for no history, lowest band for a missing Trust row
      liveInputs: { groupBehaviorScore: m.gb.score ?? 0, contributionConsistency: total > 0 ? m.made / total : 0.5, completedContributionHistory: m.made, trustBand: scoreToBand(m.trust.score ?? 0) },
    };
  });
  const byId = new Map(members.map(m => [m.userId, m] as const));
  const crit = (e: MemberEvidence) => payoutRankCriteria({ ...e.liveInputs, trustBand: e.liveInputs.trustBand as never, drawKey: byId.get(e.userId)!.drawKey ?? [0, 0] });
  const liveOrder = rankByCriteria(evidence.map(e => ({ entity: e.userId, criteria: crit(e) })));
  // unknown-aware shadow: measured members by the same criteria, then ONE unknown band ordered only by the seeded draw
  const measured = evidence.filter(e => !e.unknownAny), unknown = evidence.filter(e => e.unknownAny);
  const shadowOrder = [
    ...rankByCriteria(measured.map(e => ({ entity: e.userId, criteria: crit(e) }))),
    ...rankByCriteria(unknown.map(e => ({ entity: e.userId, criteria: (byId.get(e.userId)!.drawKey ?? [0, 0]).map(v => ({ value: v, direction: "asc" as const })) }))),
  ];
  const movedBy = liveOrder.map((id, i) => ({ userId: id, livePosition: i + 1, shadowPosition: shadowOrder.indexOf(id) + 1 })).filter(x => x.livePosition !== x.shadowPosition);
  return {
    members: evidence, liveOrder, unknownAwareShadowOrder: shadowOrder, positionsThatWouldChange: movedBy,
    unknownCount: unknown.length, measuredCount: measured.length,
    // a documented consequence, computed rather than asserted: does any member with unknown evidence currently outrank any member with measured evidence?
    unknownOutranksMeasured: liveOrder.some((id, i) => { const e = evidence.find(x => x.userId === id)!; return e.unknownAny && liveOrder.slice(i + 1).some(o => !evidence.find(x => x.userId === o)!.unknownAny); }),
    notes: ["Descriptive. The live ranking, payout order and promotion are unchanged and do not read this.", "A cold-start Group Behaviour row (score 0.2 from unknown cross-group consistency) is 'insufficient', not measured.", "A missing row is read as 0 by the live code: 'missing' here."],
  };
}

/** Loads one group's members and describes their ranking evidence (read-only). */
export async function loadRankingEvidence(groupId: string) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabase as any;
  const { data: mem, error } = await sb.from("group_members").select("user_id, total_contributions_made, total_contributions_missed").eq("group_id", groupId).in("status", ["active", "pending"]);
  if (error) throw new Error(error.message);
  const ids = ((mem ?? []) as { user_id: string }[]).map(m => m.user_id);
  if (ids.length === 0) return describeRankingEvidence([]);
  const [gb, tr] = await Promise.all([
    sb.from("group_behavior_metrics").select("user_id, group_behavior_score, is_cold_start, groups_with_data").in("user_id", ids).eq("window_type", "lifetime"),
    sb.from("trust_engine").select("user_id, chiuba_trust_score").in("user_id", ids),
  ]);
  if (gb.error || tr.error) throw new Error((gb.error ?? tr.error).message);
  const seed = payoutDrawSeed(groupId, (await getRotationInfo(groupId)).rotationNumber);
  const gbBy = new Map((gb.data ?? []).map((r: { user_id: string }) => [r.user_id, r] as const)), trBy = new Map((tr.data ?? []).map((r: { user_id: string }) => [r.user_id, r] as const));
  return describeRankingEvidence((mem ?? []).map((m: { user_id: string; total_contributions_made: number | null; total_contributions_missed: number | null }) => {
    const g = gbBy.get(m.user_id) as { group_behavior_score: number | null; is_cold_start: boolean | null; groups_with_data: number | null } | undefined; const t = trBy.get(m.user_id) as { chiuba_trust_score: number | null } | undefined;
    return { userId: m.user_id, gb: { present: !!g, score: g?.group_behavior_score ?? null, isColdStart: g?.is_cold_start === true, groupsWithData: g?.groups_with_data ?? null }, trust: { present: !!t && t.chiuba_trust_score != null, score: t?.chiuba_trust_score ?? null }, made: m.total_contributions_made ?? 0, missed: m.total_contributions_missed ?? 0, drawKey: drawKey(seed, m.user_id) };
  }));
}

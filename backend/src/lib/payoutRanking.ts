import type { TrustBand } from "./trust";

// Payout System item 4: one shared, flexible ranking engine — no hardcoded
// weighted percentages. Every payout-order decision in the codebase
// (activation-time base schedule in rules.ts's rankPayoutOrder, the
// automatic promotion-on-default and Paid Early Access rankings in
// payoutEngine.ts) sorts candidates lexicographically by an ordered list of
// criteria instead of combining them into one weighted composite score.
//
// Why lexicographic instead of weighted-sum: a weighted formula (e.g. the
// old 40/35/25 split) has to be recalibrated globally every time a new
// factor is added or a priority changes, and two very different profiles
// can land on the same composite score by coincidence. An ordered list of
// criteria only ever needs a criterion inserted or reordered — the
// direction/priority of every existing factor stays untouched, which is
// what "the ranking engine should remain flexible so future improvements
// don't require architecture changes" concretely means here.

export type RankCriterion = {
  value: number;
  direction: "desc" | "asc"; // desc = higher wins, asc = lower wins (e.g. an earlier timestamp)
};

type RankableEntry<T> = {
  entity: T;
  criteria: RankCriterion[]; // ordered by priority — first criterion decides unless tied
};

export function rankByCriteria<T>(entries: RankableEntry<T>[]): T[] {
  return [...entries]
    .sort((a, b) => {
      for (let i = 0; i < a.criteria.length; i++) {
        const ca = a.criteria[i];
        const cb = b.criteria[i];
        const diff = ca.direction === "desc" ? cb.value - ca.value : ca.value - cb.value;
        if (diff !== 0) return diff;
      }
      return 0;
    })
    .map(e => e.entity);
}

// The standard 5-factor payout-ranking shape shared by every caller: Group
// Behaviour, Contribution Consistency, Completed Contribution History,
// Trust Band (deliberately last before the final tie-break — it only ever
// matters once everything else is tied), then an earliest-position/time
// tie-break as the last resort.
export type PayoutRankInputs = {
  groupBehaviorScore: number;
  contributionConsistency: number;
  completedContributionHistory: number;
  trustBand: TrustBand;
  earliestTiebreakMs: number; // lower (earlier) wins
};

export const TRUST_BAND_RANK: Record<TrustBand, number> = {
  emerging: 0, known: 1, trusted: 2, respected: 3, elder: 4,
};

export function payoutRankCriteria(inputs: PayoutRankInputs): RankCriterion[] {
  return [
    { value: inputs.groupBehaviorScore, direction: "desc" },
    { value: inputs.contributionConsistency, direction: "desc" },
    { value: inputs.completedContributionHistory, direction: "desc" },
    { value: TRUST_BAND_RANK[inputs.trustBand], direction: "desc" },
    { value: inputs.earliestTiebreakMs, direction: "asc" },
  ];
}

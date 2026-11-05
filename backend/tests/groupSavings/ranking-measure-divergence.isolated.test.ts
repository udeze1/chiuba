import { describe, it, expect } from "vitest";

// Audit finding N7, characterised. ISOLATED: the REAL ranking engine, no database.
//
// Activation (rules.ts rankPayoutOrder) measures "contribution consistency" as the on-time RATIO made / (made + missed)
// (0.5 when there is no history). Promotion-on-default and Paid Early Access (payoutEngine.ts) feed the CURRENT STREAK
// (consecutive_on_time) into the same slot. These tests pin what that means today so a later decision to unify them is
// a deliberate change, not a silent one. They assert CURRENT behaviour; they do not endorse it.

import { payoutRankCriteria, rankByCriteria } from "../../src/lib/payoutRanking";
import { drawKey, payoutDrawSeed } from "../../src/lib/payoutDraw";

type P = { id: string; made: number; missed: number; streak: number };
const base = { groupBehaviorScore: 0.7, completedContributionHistory: 0, trustBand: "known" as const, drawKey: [0, 0] as const };

const ratio = (p: P) => (p.made + p.missed > 0 ? p.made / (p.made + p.missed) : 0.5);
function rank(people: P[], measure: (p: P) => number): string[] {
  return rankByCriteria(people.map(p => ({
    entity: p.id,
    criteria: payoutRankCriteria({ ...base, contributionConsistency: measure(p), completedContributionHistory: p.made }),
  })));
}

describe("N7: the two payout-ranking paths measure consistency differently", () => {
  // A: long record with one slip, currently on a long run. B: short perfect record, short run.
  const A: P = { id: "A", made: 20, missed: 1, streak: 20 };
  // B: shorter but spotless.
  const B: P = { id: "B", made: 5, missed: 0, streak: 5 };
  // C: long record with a recent slip.
  const C: P = { id: "C", made: 30, missed: 6, streak: 1 };

  it("a spotless short record beats a long record with one slip when measured as a ratio (activation)", () => {
    expect(rank([A, B], ratio)[0]).toBe("B");
  });

  it("the same two people rank the other way round when measured as a streak (promotion)", () => {
    expect(rank([A, B], p => p.streak)[0]).toBe("A");
  });

  it("so activation and promotion can disagree about who is the more consistent member", () => {
    expect(rank([A, B, C], ratio)).not.toEqual(rank([A, B, C], p => p.streak));
  });

  it("the measures agree when everyone has a clean record, so the divergence only matters when people have missed", () => {
    const clean: P[] = [{ id: "x", made: 4, missed: 0, streak: 4 }, { id: "y", made: 9, missed: 0, streak: 9 }, { id: "z", made: 1, missed: 0, streak: 1 }];
    // Ratio ties at 1, so the next criterion (history) decides; streak orders by length. Both put y first here.
    expect(rank(clean, ratio)[0]).toBe("y");
    expect(rank(clean, p => p.streak)[0]).toBe("y");
  });

  it("a brand-new member (no history) is neutral (0.5) at activation but last (0) in a promotion", () => {
    const fresh: P = { id: "N", made: 0, missed: 0, streak: 0 };
    const weak: P = { id: "W", made: 2, missed: 3, streak: 0 }; // ratio 0.4
    expect(rank([fresh, weak], ratio)[0]).toBe("N");              // 0.5 beats 0.4
    expect(rank([fresh, weak], p => p.streak).includes("N")).toBe(true);
    // with the streak both are 0, so history (0 vs 2) decides: the weak member wins the promotion
    expect(rank([fresh, weak], p => p.streak)[0]).toBe("W");
  });
});

describe("edge cases: equal scores and renewed groups", () => {
  const ids = ["p1", "p2", "p3", "p4"];
  const withDraw = (seed: string, measure: (p: P) => number) =>
    rankByCriteria(ids.map(id => ({ entity: id, criteria: payoutRankCriteria({ ...base, contributionConsistency: measure({ id, made: 4, missed: 0, streak: 4 }), completedContributionHistory: 4, drawKey: drawKey(seed, id) }) })));

  it("identical records fall through to the seeded draw under BOTH measures, in the same order", () => {
    const seed = payoutDrawSeed("g1", 1);
    expect(withDraw(seed, ratio)).toEqual(withDraw(seed, p => p.streak));
  });
  it("a renewed rotation uses a different draw than the first, so tied members are not stuck in the old order", () => {
    expect(withDraw(payoutDrawSeed("g1", 1), ratio)).not.toEqual(withDraw(payoutDrawSeed("g1", 2), ratio));
  });
  it("renewal keeps the lifetime counters (made, missed, streak), so both measures keep seeing a member's whole history", async () => {
    const src = (await import("node:fs")).readFileSync(new URL("../../src/lib/groupRenewal.ts", import.meta.url), "utf8");
    expect(src).not.toMatch(/(total_contributions_made|total_contributions_missed|consecutive_on_time)\s*:\s*0/);
    expect(src).toMatch(/Lifetime contribution counters are kept/);   // guards the pattern above against matching nothing
  });
});

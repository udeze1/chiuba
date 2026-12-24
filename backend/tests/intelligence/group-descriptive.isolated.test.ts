import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { describePayoutPositions, describeEarlyPayouts, describeLeadership, attributeDefaults, describeComposition } from "../../src/lib/groupDescriptiveEvidence";
import type { ClassifiedObligation } from "../../src/lib/obligationClassification";

// Stage 3 completion / Area D: descriptive Phase 6 evidence. ISOLATED pure functions (verification level 2); no decision module consumes them.
let n = 0;
const ob = (userId: string, def: boolean, o: Partial<ClassifiedObligation> = {}): ClassifiedObligation => ({ obligationId: `o${++n}`, groupId: "g", cycleNumber: n, memberId: userId, userId, cls: def ? "missed_unrecovered" : "on_time", originalDefault: def, personalDefault: def,
  dueAt: "", graceEndsAt: "", paidAtLedger: null, missedEventSeq: null, recoveredEventSeq: null, recoveryDaysAfterGrace: null, assessable: true, flags: [], ...o } as ClassifiedObligation);

describe("payout position", () => {
  it("bands by the one-third boundary and reports a missing position or group size as unknown, never late", () => {
    const r = describePayoutPositions([{ user_id: "a", payout_position: 1 }, { user_id: "b", payout_position: 5 }, { user_id: "c", payout_position: 9 }, { user_id: "d", payout_position: null }], 9);
    expect(r.members.map(m => m.band)).toEqual(["early", "middle", "late", "unknown"]);
    expect(describePayoutPositions([{ user_id: "a", payout_position: 3 }], null).members[0].band).toBe("unknown");
  });
});
describe("early / reassigned payouts", () => {
  it("separates scheduled from reassigned, purchased access from promotion after a miss, and collapses duplicate events", () => {
    const r = describeEarlyPayouts([
      { recipientUserId: "a", transactionId: "t1" },
      { recipientUserId: "b", originalScheduledUserId: "c", recipientReassignedReason: "missed_contribution", transactionId: "t2" },
      { recipientUserId: "b", originalScheduledUserId: "c", recipientReassignedReason: "missed_contribution", transactionId: "t2" },
      { recipientUserId: "d", originalScheduledUserId: "e", recipientReassignedReason: "paid_early_access", transactionId: "t3" },
      { recipientUserId: "f", originalScheduledUserId: "g", recipientReassignedReason: "something_new", transactionId: "t4" },
    ]);
    expect(r).toMatchObject({ totalPayouts: 4, scheduled: 1, reassigned: 3, byReason: { missedContributionPromotion: 1, paidEarlyAccess: 1, otherOrUnrecognised: 1 } });
    expect(r.displaced.sort()).toEqual(["c", "e", "g"]);
  });
});
describe("leadership terms", () => {
  it("keeps the leader's own record apart from the group's and reports unknown below the floor", () => {
    const obs = [ob("L", false), ob("L", true), ob("x", true), ob("x", true), ob("x", true)];
    const r = describeLeadership({ createdBy: "C", currentLeaderId: "L", obligations: obs });
    expect(r.creatorIsCurrentLeader).toBe(false);
    expect(r.leaderOwnObligations).toMatchObject({ assessable: 2, originalDefaults: 1, sufficient: false, defaultRate: null });
    const more = describeLeadership({ createdBy: "L", currentLeaderId: "L", obligations: [ob("L", false), ob("L", false), ob("L", true)] });
    expect(more.creatorIsCurrentLeader).toBe(true); expect(more.leaderOwnObligations).toMatchObject({ sufficient: true, defaultRate: 1 / 3 });
    expect(describeLeadership({ createdBy: null, currentLeaderId: null, obligations: [] }).creatorIsCurrentLeader).toBeNull();
  });
});
describe("individual versus collective attribution", () => {
  it("reports each member's share of the group's defaults with denominators and no verdict", () => {
    const r = attributeDefaults([ob("a", true), ob("a", true), ob("b", true), ob("b", false), ob("c", false)]);
    expect(r).toMatchObject({ sufficient: true, groupOriginalDefaults: 3 });
    expect(r.members.find(m => m.userId === "a")).toMatchObject({ originalDefaults: 2, shareOfGroupDefaults: 2 / 3 });
    expect(r.members.find(m => m.userId === "c")).toMatchObject({ originalDefaults: 0, shareOfGroupDefaults: 0 });
  });
  it("a group with no defaults has no shares (not a zero share); thin evidence has unknown shares", () => {
    const none = attributeDefaults([ob("a", false), ob("b", false), ob("c", false)]);
    expect(none.members.every(m => m.shareOfGroupDefaults === null)).toBe(true);
    const thin = attributeDefaults([ob("a", true), ob("b", false)]);
    expect(thin.sufficient).toBe(false); expect(thin.members.every(m => m.shareOfGroupDefaults === null)).toBe(true);
  });
  it("unassessable obligations (pending / unknown timing) are not counted for or against anyone", () => {
    const r = attributeDefaults([ob("a", false), ob("a", false), ob("a", false), ob("z", false, { assessable: false, cls: "pending" } as any)]);
    expect(r.assessableObligations).toBe(3); expect(r.members.map(m => m.userId)).toEqual(["a"]);
  });
});
describe("composition", () => {
  it("counts unknown members apart from every risk class", () => {
    expect(describeComposition(["low", "high", null, undefined, "weird", "medium"])).toMatchObject({ total: 6, low: 1, medium: 1, high: 1, unknown: 3, assessedShare: 0.5 });
    expect(describeComposition([]).assessedShare).toBeNull();
  });
});
describe("guards", () => {
  it("is imported by no source module and carries no threshold decision", () => {
    const root = path.join(__dirname, "..", "..", "src"); const hits: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts") && /["']\.\/groupDescriptiveEvidence["']|lib\/groupDescriptiveEvidence["']/.test(fs.readFileSync(p, "utf8"))) hits.push(p); } };
    walk(root); expect(hits.map(h => String(h).split("\\").join("/").split("src/").pop())).toEqual(["lib/intelligenceEvidenceView.ts"]);   // the read-only admin view is the one intended reader
  });
});

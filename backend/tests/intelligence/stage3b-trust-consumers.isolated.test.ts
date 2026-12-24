import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3B Task 3: the approved Trust decisions T1-T5 respected by EVERY decision consumer. ISOLATED: the REAL rule engine (enforceRules, rankPayoutOrder) over an in-memory database.
// Enforcement is behind TRUST_THREE_STATE_ENFORCEMENT (default OFF); each test sets it explicitly and the afterEach restores it.
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "evt" }) }));
vi.mock("../../src/lib/security", () => ({ logAdminAction: async () => undefined }));
vi.mock("../../src/lib/groupHealth", () => ({ triggerGroupHealth: async () => undefined, getGroupComposition: async () => ({}) }));
vi.mock("../../src/lib/groupMembership", () => ({ removeDefaultingMember: async () => undefined }));
vi.mock("../../src/lib/riskPolicy", () => ({ evaluateRiskPolicy: async () => ({ allowed: true }) }));
vi.mock("../../src/lib/predictions", () => ({ logPrediction: () => undefined }));
vi.mock("../../src/lib/backgroundTask", () => ({ runInBackground: () => undefined }));
vi.mock("../../src/lib/deviceBinding", () => ({ getNewDeviceRestriction: async () => null, getExternalOutflowSince: async () => 0, NEW_DEVICE_OUTFLOW_CAP: 0, NEW_DEVICE_WINDOW_HOURS: 0 }));
vi.mock("../../src/lib/groupRotation", () => ({ getRotationInfo: async () => ({ rotationNumber: 1, startCycle: 1 }) }));
vi.mock("../../src/lib/trust", () => ({ triggerTrust: async () => undefined, scoreToBand: (s: number) => (s >= 0.8 ? "elder" : s >= 0.6 ? "respected" : s >= 0.4 ? "trusted" : s >= 0.2 ? "known" : "emerging") }));
vi.mock("../../src/lib/emergencyFundDebt", () => ({ getOutstandingDebtSummary: async () => ({ hasOutstanding: false, totalOutstanding: 0, debtCount: 0 }) }));

import { enforceRules, rankPayoutOrder } from "../../src/lib/rules";
import { db, resetAll } from "../helpers/fakeMoney";
import { trustStateFromStored, decisionBand, rankingBandsForSet, isTrustThreeStateEnforced, TRUST_THREE_STATE_SWITCH, bandOf, FAVOURABLE_LINE, type StoredTrust } from "../../src/lib/trustThreeState";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const SW = TRUST_THREE_STATE_SWITCH;
const INPUTS = ["success_ratio", "consistency_score", "recency_weighted_score", "failure_ratio", "current_streak", "activity_frequency_score", "capacity_score", "cashflow_stability_score", "income_rhythm_score", "max_lump_sum_capacity"];
/** a stored Trust row; `states` overrides the state of named inputs */
const row = (score: number, states: Record<string, string> = {}, extra: any = {}) => ({ chiuba_trust_score: score, inputs_snapshot: { evidence: { input_states: { inputs: INPUTS.map(i => ({ input: i, state: states[i] ?? "measured", reads_as_favourable: false })) } } }, ...extra });
const set = (on: boolean | undefined) => { if (on === undefined) delete process.env[SW]; else process.env[SW] = on ? "true" : "false"; };
afterEach(() => { delete process.env[SW]; });

describe("T1-T5 as a pure decision API", () => {
  it("the switch is OFF unless exactly 'true'", () => { for (const v of [undefined, "", "1", "TRUE", "yes", "false"]) expect(isTrustThreeStateEnforced({ [SW]: v })).toBe(false); expect(isTrustThreeStateEnforced({ [SW]: "true" })).toBe(true); });
  it("T1: the 0.40 boundary is kept (0.40 favourable, just below unfavourable), and the band equals the existing band function", () => {
    expect(trustStateFromStored(row(0.4)).state).toBe("measured_favourable"); expect(trustStateFromStored(row(0.3999)).state).toBe("measured_unfavourable"); expect(FAVOURABLE_LINE).toBe(0.4);
    for (const s of [0, 0.19, 0.2, 0.39, 0.4, 0.59, 0.6, 0.79, 0.8, 1]) expect(trustStateFromStored(row(s)).band).toBe(bandOf(s));
  });
  it("T2: no partial bands - ONE unmeasured input of ten makes the whole result insufficient; no minimum number of measured inputs exists", () => {
    for (const i of INPUTS) { const r = trustStateFromStored(row(0.9, { [i]: "unknown" })); expect(r.state, i).toBe("insufficient"); expect(r.band).toBeNull(); }
    expect(trustStateFromStored(row(0.9, Object.fromEntries(INPUTS.slice(0, 9).map(i => [i, "unknown"])))).band).toBeNull();   // 1 of 10 measured is not enough either
  });
  it("T3: insufficient means NO band - never the lowest band - and never a state of 'unfavourable'", () => {
    const r = trustStateFromStored(row(0.05, { capacity_score: "unknown" })); expect(r.band).toBeNull(); expect(r.state).toBe("insufficient"); expect(r.band).not.toBe("emerging"); expect(decisionBand(row(0.05, { capacity_score: "unknown" }))).toBeNull();
  });
  it("T5: a missing or insufficient failure ratio withholds the band whatever the score; the score stays available only under an audit-named field", () => {
    for (const st of ["unknown", "insufficient"]) { const r = trustStateFromStored(row(0.95, { failure_ratio: st })); expect(r.state).toBe("insufficient"); expect(r.band).toBeNull(); expect(r.reasons).toContain(`failure_ratio_${st}`); expect(r.auditScoreNotForDecisions).toBe(0.95); }
    const noEntry = { chiuba_trust_score: 0.9, inputs_snapshot: { evidence: { input_states: { inputs: INPUTS.filter(i => i !== "failure_ratio").map(i => ({ input: i, state: "measured" })) } } } };
    expect(trustStateFromStored(noEntry as StoredTrust)).toMatchObject({ state: "insufficient", band: null });
  });
  it("fail closed: no row, no recorded input states, an empty list, a malformed score - all insufficient with no band", () => {
    for (const r of [null, undefined, { chiuba_trust_score: 0.9 }, { chiuba_trust_score: 0.9, inputs_snapshot: {} }, { chiuba_trust_score: 0.9, inputs_snapshot: { evidence: { input_states: { inputs: [] } } } }, row(NaN as any), row(null as any), row("abc" as any)] as StoredTrust[])
      expect(trustStateFromStored(r)).toMatchObject({ state: "insufficient", band: null });
  });
  it("the audit score of an insufficient result is only reachable through a field whose name says so, and the decision API exposes no score", () => {
    const keys = Object.keys(trustStateFromStored(row(0.9, { failure_ratio: "unknown" }))); expect(keys.filter(k => /score/i.test(k))).toEqual(["auditScoreNotForDecisions"]);
    expect(decisionBand.length).toBe(1); expect(typeof decisionBand(row(0.9))).toBe("string");
  });
  it("ranking bands are all-or-none: one insufficient candidate removes the criterion for everyone", () => {
    const allOk = rankingBandsForSet(new Map<string, StoredTrust>([["a", row(0.9)], ["b", row(0.5)]])); expect([...allOk.values()]).toEqual(["elder", "trusted"]);
    const one = rankingBandsForSet(new Map<string, StoredTrust>([["a", row(0.9)], ["b", row(0.5, { failure_ratio: "unknown" })], ["c", undefined]])); expect([...one.values()]).toEqual([null, null, null]);
  });
  it("the confidence factors and Trust weights are untouched by this task (T4): the stored score is used as computed", () => {
    const src = fs.readFileSync(path.join(__dirname, "..", "..", "src", "lib", "trust.ts"), "utf8"); for (const s of ["score: 0.15", "score: 0.45", "score: 0.55", "score: 0.75", "score: 0.90"]) expect(src).toContain(s);
    expect(trustStateFromStored(row(0.2269)).auditScoreNotForDecisions).toBe(0.2269);
  });
});

describe("consumer: group creation (rules.enforceRules)", () => {
  beforeEach(() => { resetAll(); T("trust_engine").length = 0; });
  const seed = (r: any) => { T("trust_engine").push({ user_id: "c", window_type: "30_day", ...r }); };
  const create = () => enforceRules("c", "group_create", { amount: 1000 });
  it("OFF (default): exactly the previous behaviour - a high stored score passes even though a failure ratio was never measured", async () => {
    seed(row(0.9, { failure_ratio: "unknown" })); set(undefined); expect((await create()).allowed).toBe(true);
  });
  it("ON: insufficient evidence is refused (no band), including a legacy row with no recorded input states and a missing row (fail closed)", async () => {
    set(true);
    seed(row(0.9, { failure_ratio: "unknown" })); const r1 = await create(); expect(r1).toMatchObject({ allowed: false }); expect(String(r1.ruleId)).toBeTruthy();
    resetAll(); seed({ chiuba_trust_score: 0.9 }); expect((await create()).allowed).toBe(false);
    resetAll(); expect((await create()).allowed).toBe(false);
  });
  it("ON: a measured favourable result is allowed and a measured unfavourable one is refused, at the 0.40 boundary", async () => {
    set(true);
    seed(row(0.55)); expect((await create()).allowed).toBe(true);
    resetAll(); seed(row(0.4)); expect((await create()).allowed).toBe(true);
    resetAll(); seed(row(0.3999)); expect((await create()).allowed).toBe(false);
  });
});

describe("consumer: early payout eligibility (rules.enforceRules)", () => {
  beforeEach(() => { resetAll(); T("trust_engine").length = 0; T("identity_verification").length = 0; T("identity_verification").push({ user_id: "e", selfie_verified: true }); });   // liveness is checked before the Trust requirement
  const early = () => enforceRules("e", "early_payout", { groupId: "G" });
  const TRUST_REASON = /Early payout slots are available for Trusted members and above/;
  it("OFF: a Trusted+ flag computed from unmeasured inputs still counts (previous behaviour)", async () => {
    T("trust_engine").push({ user_id: "e", early_payout: true, ...row(0.9, { failure_ratio: "unknown" }) }); set(undefined); expect(String((await early()).reason ?? "")).not.toMatch(TRUST_REASON);
  });
  it("ON: the flag counts only with measured evidence - insufficient evidence is refused on the Trust requirement, measured evidence passes that requirement", async () => {
    set(true);
    T("trust_engine").push({ user_id: "e", early_payout: true, ...row(0.9, { failure_ratio: "unknown" }) }); expect(String((await early()).reason ?? "")).toMatch(TRUST_REASON);
    resetAll(); T("identity_verification").push({ user_id: "e", selfie_verified: true }); T("trust_engine").length = 0; T("trust_engine").push({ user_id: "e", early_payout: true, ...row(0.9) }); expect(String((await early()).reason ?? "")).not.toMatch(TRUST_REASON);
    resetAll(); T("identity_verification").push({ user_id: "e", selfie_verified: true }); T("trust_engine").length = 0; T("trust_engine").push({ user_id: "e", early_payout: true, chiuba_trust_score: 0.9 }); expect(String((await early()).reason ?? "")).toMatch(TRUST_REASON);   // legacy row, no states: fail closed
  });
});

describe("consumer: payout ranking (rules.rankPayoutOrder) - skip the criterion, never a lowest-band stand-in", () => {
  const G = "g-1"; const U = (n: number) => `u${n}`;
  function setup(trust: Array<StoredTrust | undefined>) {
    resetAll(); T("trust_engine").length = 0;
    (db as any).groups = [{ id: G, migration_checkpoint_id: null }];
    (db as any).group_members = trust.map((_t, i) => ({ id: `m${i + 1}`, group_id: G, user_id: U(i + 1), status: "active", total_contributions_made: 4, total_contributions_missed: 0, joined_at: "2026-01-01" }));
    (db as any).group_behavior_metrics = trust.map((_t, i) => ({ user_id: U(i + 1), window_type: "lifetime", group_behavior_score: 50 }));   // everything else tied: Trust decides, then the seeded draw
    (db as any).trust_engine = trust.map((t, i) => t ? { user_id: U(i + 1), window_type: "30_day", ...t } : null).filter(Boolean);
    (db as any).group_migration_members = [];
  }
  const order = async () => (await rankPayoutOrder(G)).map(r => r.userId);
  it("OFF: Trust band decides among otherwise-tied members (previous behaviour)", async () => {
    setup([row(0.3), row(0.9), row(0.5)]); set(undefined); expect(await order()).toEqual([U(2), U(3), U(1)]);
  });
  it("ON, everyone measured: the same order (the proposal changes nothing where evidence is complete)", async () => {
    setup([row(0.3), row(0.9), row(0.5)]); set(true); expect(await order()).toEqual([U(2), U(3), U(1)]);
  });
  it("ON, ONE member insufficient: the Trust criterion is skipped for ALL (order = the seeded draw alone); the audit score of the insufficient member changes nothing; it is not ranked last", async () => {
    setup([row(0.3), row(0.95, { failure_ratio: "unknown" }), row(0.5)]); set(true); const a = await order();
    setup([row(0.3), row(0.01, { failure_ratio: "unknown" }), row(0.5)]); const b = await order();
    setup([row(0.5), row(0.5), row(0.5)]); set(undefined); const drawOnly = await order();   // identical Trust for all = the draw decides
    expect(a).toEqual(drawOnly); expect(b).toEqual(drawOnly); expect(a).toHaveLength(3);
  });
  it("ON, a member with NO Trust record or a legacy row without input states: criterion skipped for all (fail closed)", async () => {
    setup([row(0.3), undefined, row(0.9)]); set(true); const a = await order();
    setup([row(0.3), { chiuba_trust_score: 0.99 } as any, row(0.9)]); const b = await order();
    setup([row(0.5), row(0.5), row(0.5)]); set(undefined); const drawOnly = await order(); expect(a).toEqual(drawOnly); expect(b).toEqual(drawOnly);
  });
});

describe("source guards: no consumer reads an audit-only score or a band for an insufficient result", () => {
  const src = (p: string) => fs.readFileSync(path.join(__dirname, "..", "..", "src", p), "utf8");
  it("every Trust-band decision site is wired to the three-state API; the ranking criterion accepts null", () => {
    expect(src("lib/rules.ts")).toContain("trustStateFromStored(await getUserTrustRow(userId))"); expect(src("lib/rules.ts")).toContain("rankingBandsForSet(");
    expect((src("lib/payoutEngine.ts").match(/rankingBandsForSet\(/g) ?? []).length).toBe(2);
    expect(src("routes/groups.ts")).toContain("trustStateFromStored(trustRow).state === \"insufficient\""); expect(src("lib/groupBehavior.ts")).toContain("decisionBand(r as never) !== null");
    expect(src("lib/payoutRanking.ts")).toContain("trustBand: TrustBand | null"); expect(src("lib/payoutRanking.ts")).toContain("inputs.trustBand === null ? 0 :");
  });
  it("trustThreeState never reads a score for a decision: the decision API returns bands only; no module outside the consumers imports the audit field", () => {
    const root = path.join(__dirname, "..", "..", "src"); const hits: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts") && /auditScoreNotForDecisions/.test(fs.readFileSync(p, "utf8"))) hits.push(path.relative(root, p).split(path.sep).join("/")); } };
    walk(root); expect(hits.sort()).toEqual(["lib/decisionSnapshots.ts", "lib/rules.ts", "lib/trustThreeState.ts"]);   // rules.ts and decisionSnapshots.ts use it ONLY for a measured state (group_create) or as the explicitly audit-named record field, never to decide on an insufficient one
  });
  it("the four numeric inputs (formula, weights, confidence factors, band lines) are not edited by this task: trust.ts is unchanged in the Trust arithmetic", () => {
    const t = src("lib/trust.ts"); for (const s of ["inputRatios         * 0.25", "const behavioralWeight = 0.65", "const capacityWeight   = 0.35", "rawTrustScore * confidence.score", "if (score < 0.40)"]) expect(t).toContain(s);
  });
});

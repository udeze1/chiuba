import { describe, it, expect, vi, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3B Step 3: decision snapshots aligned with the three-state Trust treatment (switch TRUST_THREE_STATE_ENFORCEMENT, default OFF). ISOLATED: the REAL live consumers (rankPayoutOrder, enforceRules) over an in-memory
// database, compared with the PURE snapshot builders. With the switch OFF nothing about a snapshot changes (so historical snapshots reproduce exactly); with it ON the recorded ranking equals the live one.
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
vi.mock("../../src/lib/groupLimits", () => ({ countGroupsLed: async () => 0, countActiveMemberships: async () => 0 }));
vi.mock("../../src/lib/trust", () => ({ triggerTrust: async () => undefined, scoreToBand: (s: number) => (s >= 0.8 ? "elder" : s >= 0.6 ? "respected" : s >= 0.4 ? "trusted" : s >= 0.2 ? "known" : "emerging") }));
vi.mock("../../src/lib/emergencyFundDebt", () => ({ getOutstandingDebtSummary: async () => ({ hasOutstanding: false, totalOutstanding: 0, debtCount: 0 }) }));

import { enforceRules, rankPayoutOrder } from "../../src/lib/rules";
import { buildPayoutRanking, captureCreateInputs, reproduceCreateDecision, type CapturedRankingInputs, type CreateInputs } from "../../src/lib/decisionSnapshots";
import { trustStateFromStored, TRUST_THREE_STATE_SWITCH, type StoredTrust } from "../../src/lib/trustThreeState";
import { db, resetAll } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const live = async (u: string, amt: number) => (await enforceRules(u, "group_create", { amount: amt })).allowed;
const SW = TRUST_THREE_STATE_SWITCH; afterEach(() => { delete process.env[SW]; });
const INPUTS = ["success_ratio", "consistency_score", "recency_weighted_score", "failure_ratio", "current_streak", "activity_frequency_score", "capacity_score", "cashflow_stability_score", "income_rhythm_score", "max_lump_sum_capacity"];
const row = (score: number, unknown: string[] = []) => ({ chiuba_trust_score: score, inputs_snapshot: { evidence: { input_states: { inputs: INPUTS.map(i => ({ input: i, state: unknown.includes(i) ? "unknown" : "measured", reads_as_favourable: false })) } } } });
const G = "g-1"; const U = (n: number) => `u${n}`;
function prng(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

type Spec = { n: number; made: number; missed: number; trust: ReturnType<typeof row> | { chiuba_trust_score: number } | undefined; behavior: number };
function seed(specs: Spec[]) {
  resetAll(); T("trust_engine").length = 0;
  (db as any).groups = [{ id: G, migration_checkpoint_id: null }];
  (db as any).group_members = specs.map(m => ({ id: `m${m.n}`, group_id: G, user_id: U(m.n), status: "active", total_contributions_made: m.made, total_contributions_missed: m.missed, joined_at: "2026-01-01" }));
  (db as any).group_behavior_metrics = specs.map(m => ({ user_id: U(m.n), window_type: "lifetime", group_behavior_score: m.behavior }));
  (db as any).trust_engine = specs.filter(m => m.trust).map(m => ({ user_id: U(m.n), window_type: "30_day", ...m.trust! }));
  (db as any).group_migration_members = [];
}
function captured(specs: Spec[], enforced: boolean): CapturedRankingInputs {
  return { read_at: "2026-11-04T00:00:00Z", group_id: G, migration_checkpoint_id: null, ...(enforced ? { trust_three_state: true } : {}), members: specs.map(m => {
    const t = trustStateFromStored(m.trust as StoredTrust);
    return { member_id: `m${m.n}`, user_id: U(m.n), made: m.made, missed: m.missed, joined_at: "2026-01-01", trust_row_present: !!m.trust, trust_score: m.trust ? (m.trust as any).chiuba_trust_score : null, trust_computed_at: null,
      behavior_row_present: true, behavior_score: m.behavior, behavior_computed_at: null, migration_paid_claim: false, ...(enforced ? { trust_state: t.state, trust_band_decision: t.band, trust_reasons: t.reasons } : {}) };
  }) };
}
const cohort = (rnd: () => number): Spec[] => { const n = 2 + Math.floor(rnd() * 6); const pick = <X,>(a: X[]) => a[Math.floor(rnd() * a.length)];
  return Array.from({ length: n }, (_, i) => ({ n: i + 1, made: pick([4, 4, 6]), missed: pick([0, 0, 1]), behavior: pick([50, 50, 60]),
    trust: pick([undefined, row(0.9), row(0.5), row(0.25), row(0.05), row(0.95, ["failure_ratio"]), row(0.6, ["capacity_score"]), { chiuba_trust_score: 0.8 } as never, row(0.45), row(0.75)]) })); };

describe("ranking snapshots: the recorded order equals the live order (switch ON), and nothing changes for OFF", () => {
  it("200 random cohorts with mixed measured / insufficient / missing / legacy rows: recorded order === live order (switch ON)", async () => {
    process.env[SW] = "true"; const rnd = prng(20261104); let mismatches = 0, skipped = 0;
    for (let k = 0; k < 200; k++) {
      const specs = cohort(rnd); seed(specs); const live = (await rankPayoutOrder(G)).map(r => r.userId);
      const built = buildPayoutRanking(captured(specs, true), 1, "2026-11-04T00:00:00Z"); if (built.candidates.every(c => (c.inputs as any).trust_criterion_skipped)) skipped++;
      if (JSON.stringify(live) !== JSON.stringify(built.order.map(o => o.userId))) mismatches++;
    }
    expect(mismatches).toBe(0); expect(skipped).toBeGreaterThan(20);   // many cohorts really exercised the "criterion skipped" path
  });
  it("200 random cohorts, switch OFF: recorded order === live order (the unchanged legacy path), and the recorded candidates carry the legacy fields only", async () => {
    delete process.env[SW]; const rnd = prng(7); let mismatches = 0;
    for (let k = 0; k < 200; k++) {
      const specs = cohort(rnd); seed(specs); const live = (await rankPayoutOrder(G)).map(r => r.userId); const built = buildPayoutRanking(captured(specs, false), 1, "2026-11-04T00:00:00Z");
      if (JSON.stringify(live) !== JSON.stringify(built.order.map(o => o.userId))) mismatches++;
      for (const c of built.candidates) { expect(c.inputs).toHaveProperty("trust_score_used"); expect(c.inputs).not.toHaveProperty("trust_state"); }
    }
    expect(mismatches).toBe(0);
  });
  it("historical integrity: a snapshot input WITHOUT the flag (every earlier snapshot) rebuilds with the legacy arithmetic even if the switch is ON now", () => {
    process.env[SW] = "true"; const specs: Spec[] = [{ n: 1, made: 4, missed: 0, behavior: 50, trust: row(0.3) }, { n: 2, made: 4, missed: 0, behavior: 50, trust: row(0.9, ["failure_ratio"]) }, { n: 3, made: 4, missed: 0, behavior: 50, trust: row(0.5) }];
    const legacy = buildPayoutRanking(captured(specs, false), 1, "2026-11-04T00:00:00Z"); expect(legacy.candidates[1].inputs).toMatchObject({ trust_band: "elder", trust_band_rank: 4 });   // the old snapshot still says what it said
    process.env[SW] = "true"; const again = buildPayoutRanking(captured(specs, false), 1, "2026-11-04T00:00:00Z"); expect(JSON.stringify(again)).toBe(JSON.stringify(legacy));   // deterministic, unaffected by the current switch
  });
  it("the audit score cannot drive the recorded decision: changing an insufficient member's stored score changes neither order nor criteria; the score is recorded only as audit-only", () => {
    const mk = (s: number): Spec[] => [{ n: 1, made: 4, missed: 0, behavior: 50, trust: row(0.5) }, { n: 2, made: 4, missed: 0, behavior: 50, trust: row(s, ["failure_ratio"]) }, { n: 3, made: 4, missed: 0, behavior: 50, trust: row(0.3) }];
    const a = buildPayoutRanking(captured(mk(0.99), true), 1, "t"), b = buildPayoutRanking(captured(mk(0.01), true), 1, "t");
    expect(a.order).toEqual(b.order); expect(a.candidates.map(c => c.criteria)).toEqual(b.candidates.map(c => c.criteria));
    for (const c of a.candidates) { expect(c.inputs).not.toHaveProperty("trust_score_used"); expect(c.inputs).not.toHaveProperty("trust_band"); expect(c.inputs).toMatchObject({ trust_criterion_skipped: true, trust_band_rank: null }); expect(c.inputs).toHaveProperty("trust_score_audit_only"); }
    expect(a.missing.some((m: any) => m.item === "trust_band" && m.status === "insufficient" && m.reasons.includes("failure_ratio_unknown"))).toBe(true);
  });
  it("when everyone is measured the criterion applies and equals the legacy band rank", () => {
    const specs: Spec[] = [{ n: 1, made: 4, missed: 0, behavior: 50, trust: row(0.3) }, { n: 2, made: 4, missed: 0, behavior: 50, trust: row(0.9) }, { n: 3, made: 4, missed: 0, behavior: 50, trust: row(0.5) }];
    const on = buildPayoutRanking(captured(specs, true), 1, "t"), off = buildPayoutRanking(captured(specs, false), 1, "t"); expect(on.order).toEqual(off.order); expect(on.candidates[1].inputs).toMatchObject({ trust_criterion_skipped: false, trust_band_rank: 4 });
  });
});

describe("group-create eligibility snapshots reproduce the live decision (switch ON) and are unchanged (OFF)", () => {
  it("pure: insufficient evidence is 'not assessable' with its own reason code; measured results follow the unchanged rules", () => {
    const base: CreateInputs = { trust_row_present: true, trust_score_used: 0.55, trust_band: "trusted", min_score_group_create: 0.4, bands_allowed_to_create: ["trusted", "respected", "elder"], outstanding_ef_debt: { hasOutstanding: false, totalOutstanding: 0, debtCount: 0 }, requested_contribution: 0, band_ceiling: null, groups_led_now: 0, max_groups_led: 2, active_memberships: 0, max_active_groups: 3 };
    expect(reproduceCreateDecision({ ...base, trust_three_state: true, trust_state: "insufficient", trust_score_used: null, trust_band: "none" })).toMatchObject({ allowed: false, reasonCode: "TRUST_EVIDENCE_INSUFFICIENT" });
    expect(reproduceCreateDecision({ ...base, trust_three_state: true, trust_state: "measured_favourable" })).toMatchObject({ allowed: true });
    expect(reproduceCreateDecision({ ...base, trust_three_state: true, trust_state: "measured_unfavourable", trust_score_used: 0.3, trust_band: "known" })).toMatchObject({ allowed: false, reasonCode: "TRUST_BELOW_CREATE_MINIMUM" });
    expect(reproduceCreateDecision(base)).toMatchObject({ allowed: true });                                                                       // a legacy snapshot input reproduces as before
    expect(reproduceCreateDecision({ ...base, trust_score_used: 0.1, trust_band: "emerging" })).toMatchObject({ allowed: false, reasonCode: "TRUST_BELOW_CREATE_MINIMUM" });
  });
  it("300 random Trust rows: reproduce(capture) === the live enforceRules result, switch ON and switch OFF", async () => {
    const rnd = prng(99); let mismatches = 0; const rows = [undefined, row(0.9), row(0.5), row(0.4), row(0.3999), row(0.05), row(0.95, ["failure_ratio"]), row(0.6, ["capacity_score"]), { chiuba_trust_score: 0.8 }, { chiuba_trust_score: 0.1 }];
    for (let k = 0; k < 300; k++) {
      const trust = rows[Math.floor(rnd() * rows.length)]; const enforced = rnd() < 0.5; if (enforced) process.env[SW] = "true"; else delete process.env[SW];
      resetAll(); T("trust_engine").length = 0; if (trust) T("trust_engine").push({ user_id: "c", window_type: "30_day", ...trust });
      const reproduced = reproduceCreateDecision(await captureCreateInputs("c", 1000)).allowed; if (reproduced !== await live("c", 1000)) mismatches++;
    }
    expect(mismatches).toBe(0);
  });
  it("the recorded eligibility inputs never use the audit score when evidence is insufficient", async () => {
    process.env[SW] = "true"; resetAll(); T("trust_engine").length = 0; T("trust_engine").push({ user_id: "c", window_type: "30_day", ...row(0.97, ["failure_ratio"]) });
    const i = await captureCreateInputs("c", 1000); expect(i).toMatchObject({ trust_state: "insufficient", trust_score_used: null, trust_band: "none", band_ceiling: null, trust_score_audit_only: 0.97 });
  });
});

describe("before / after comparison (printed for the report)", () => {
  it("fixed illustrative cohort: legacy order versus three-state order, and the group-create decisions", async () => {
    const specs: Spec[] = [
      { n: 1, made: 4, missed: 0, behavior: 50, trust: row(0.3) },                       // measured, known
      { n: 2, made: 4, missed: 0, behavior: 50, trust: row(0.95, ["failure_ratio"]) },   // looks elder today; failure ratio unmeasured
      { n: 3, made: 4, missed: 0, behavior: 50, trust: row(0.5) },                       // measured, trusted
      { n: 4, made: 4, missed: 0, behavior: 50, trust: undefined },                      // no Trust row (reads as 0 today)
    ];
    delete process.env[SW]; seed(specs); const before = (await rankPayoutOrder(G)).map(r => r.userId);
    process.env[SW] = "true"; seed(specs); const after = (await rankPayoutOrder(G)).map(r => r.userId);
    const creates: Record<string, [boolean, boolean]> = {};
    for (const [label, trust] of [["measured 0.55", row(0.55)], ["measured 0.30", row(0.3)], ["0.90 but failure ratio unmeasured", row(0.9, ["failure_ratio"])], ["0.90 legacy row (no input states)", { chiuba_trust_score: 0.9 }], ["no Trust row", undefined]] as const) {
      const run = async (on: boolean) => { if (on) process.env[SW] = "true"; else delete process.env[SW]; resetAll(); T("trust_engine").length = 0; if (trust) T("trust_engine").push({ user_id: "c", window_type: "30_day", ...trust }); return live("c", 1000); };
      creates[label] = [await run(false), await run(true)];
    }
    console.info(JSON.stringify({ evt: "trust_snapshot_comparison", rankingBefore: before, rankingAfter: after, groupCreate_before_after: creates }));
    expect(before[0]).toBe(U(2));            // today the unmeasured-failure-ratio member is ranked first on its Trust band
    expect(after).not.toEqual(before);        // after: the Trust criterion is skipped for the whole set, order falls to the seeded draw
    expect(creates["0.90 but failure ratio unmeasured"]).toEqual([true, false]); expect(creates["measured 0.55"]).toEqual([true, true]); expect(creates["measured 0.30"]).toEqual([false, false]);
  });
});

describe("source guards", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "..", "src", "lib", "decisionSnapshots.ts"), "utf8");
  it("the snapshot module reads Trust through the three-state API, fails closed on a read error, and records the treatment version only when applied", () => {
    expect(src).toContain("trustStateFromStored"); expect(src).toContain("throw new DecisionSnapshotError(`trust states unreadable"); expect(src).toContain("captured.trust_three_state ? { trust_treatment:"); expect(src).toContain("...(captured.trust_three_state ? { trust_three_state: true } : {})");
  });
});

describe("fail closed: an actioned decision is never recorded on guessed Trust inputs", () => {
  it("switch ON and the Trust rows cannot be read: decidePayoutOrderRecorded throws and records NOTHING; switch OFF it does not even read them", async () => {
    const { fakeSupabase, rpcHandlers } = await import("../helpers/fakeMoney"); const { decidePayoutOrderRecorded } = await import("../../src/lib/decisionSnapshots");
    const specs: Spec[] = [{ n: 1, made: 4, missed: 0, behavior: 50, trust: row(0.5) }, { n: 2, made: 4, missed: 0, behavior: 50, trust: row(0.7) }];
    let recorded = 0, trustReads = 0;
    rpcHandlers.decision_payout_ranking_inputs = async () => ({ data: captured(specs, false), error: null });
    rpcHandlers.record_decision_snapshot = async () => { recorded++; return { data: [{ snapshot_id: "s", replayed: false }], error: null }; };
    const realFrom = fakeSupabase.from.bind(fakeSupabase);
    const spy = vi.spyOn(fakeSupabase, "from").mockImplementation(((t: string) => t === "trust_engine" ? { select: () => ({ in: async () => { trustReads++; return { data: null, error: { message: "boom", code: "XX000" } }; } }) } : realFrom(t)) as never);
    try {
      process.env[SW] = "true"; await expect(decidePayoutOrderRecorded(G, { purpose: "t", responsibleProcess: "test" })).rejects.toThrow(/trust states unreadable/); expect(recorded).toBe(0); expect(trustReads).toBe(1);
      delete process.env[SW]; trustReads = 0; await decidePayoutOrderRecorded(G, { purpose: "t", responsibleProcess: "test" }).catch(() => undefined); expect(trustReads).toBe(0);   // OFF: the extra read is never made
    } finally { spy.mockRestore(); delete rpcHandlers.decision_payout_ranking_inputs; delete rpcHandlers.record_decision_snapshot; }
  });
});

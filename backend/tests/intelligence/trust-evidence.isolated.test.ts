import { describe, it, expect, vi, beforeEach } from "vitest";

// Stage 3 / Phase 8 (M-H01…H12; F-10…F-13): Trust's numbers are unchanged; its snapshot now records what it could and could not see. ISOLATED: fake database.
// The expected scores below are the values the UNCHANGED engine produced for the same inputs in the earlier synthetic run (characterisation), so a formula change would fail here.
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
import { triggerTrust } from "../../src/lib/trust";
import { db, resetAll, fakeSupabase } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const ago = (d: number) => new Date(Date.now() - d * 86400000).toISOString();
function perfectUser(id: string, ageDays: number, over: { capacity?: Record<string, unknown> } = {}) {
  T("accounts").push({ id: `acc-${id}`, owner_id: id, owner_type: "user", account_status: "active", created_at: ago(ageDays) });
  T("behavioral_metrics").push({ user_id: id, window_type: "30_day", product_context: "combined", success_ratio: 1, failure_ratio: 0, consistency_score: 1, stability_score: 1, recency_weighted_score: 1, current_streak: 12, activity_frequency_score: 2, behavioral_class: "high_performer", signals_processed: 40, is_cold_start: false, predictability_score: 1, volatility_index: 0 });
  T("capacity_metrics").push({ user_id: id, window_type: "30_day", capacity_score: 1, cashflow_stability_score: 1, income_rhythm_score: 1, max_lump_sum_capacity: 200000, capacity_trend: "stable", is_cold_start: false, ...over.capacity });
}
const trust = (id: string) => T("trust_engine").find(r => r.user_id === id);
beforeEach(() => { resetAll(); for (const t of ["trust_engine", "behavioral_metrics", "capacity_metrics", "group_behavior_metrics", "group_emergency_fund_debts", "group_obligation_events", "group_obligation_exemptions", "groups"]) (db as any)[t] = []; });

describe("the score is unchanged (class D protection)", () => {
  it("a perfect record is limited by account age exactly as before: 100 days → 0.40, 400 days → 0.70, 800 days → 0.90", async () => {
    for (const [age, expected] of [[100, 0.4], [400, 0.7], [800, 0.9]] as const) { perfectUser(`u${age}`, age); await triggerTrust(`u${age}`); expect(trust(`u${age}`).chiuba_trust_score).toBeCloseTo(expected, 6); }
  });
  it("the per-computation rise cap is unchanged (documented, pending approval): 0.20, 0.30 from a start of 0.10", async () => {
    perfectUser("v", 800);
    T("trust_engine").push({ user_id: "v", window_type: "30_day", chiuba_trust_score: 0.10, severe_violation: false, clean_cycles_after_failure: 0, in_recovery_mode: false, recovery_cap: 0.05, score_trend: "stable", emergency_access: false, ef_debt_penalty_events_applied: 0, ef_debt_penalty_total: 0 });
    await triggerTrust("v"); const a = trust("v").chiuba_trust_score; await triggerTrust("v"); const b = trust("v").chiuba_trust_score;
    expect(a).toBeCloseTo(0.2, 6); expect(b).toBeCloseTo(0.3, 6);
  });
  it("recovery mode and severe violation are still never switched on by this engine (verified, F-11)", async () => {
    perfectUser("r", 800); await triggerTrust("r");
    expect(trust("r")).toMatchObject({ in_recovery_mode: false, severe_violation: false });
    expect(trust("r").inputs_snapshot.evidence.recovery_mode_ever_set_by_this_engine).toBe(false);
  });
});

describe("the snapshot records what was and was not known", () => {
  it("known inputs are flagged known, and the obligation evidence is attached as SHADOW (not an input)", async () => {
    perfectUser("k", 400);
    for (const c of [1, 2, 3]) T("group_obligation_events").push({ seq: c * 2, obligation_id: `o${c}`, group_id: "g1", cycle_number: c, member_id: "m", user_id: "k", provenance: "live", event_type: "paid", from_status: "pending", to_status: "paid_on_time", due_at: ago(30), grace_ends_at: ago(27), payment_at_ledger: ago(30), detail: {} });
    await triggerTrust("k");
    const e = trust("k").inputs_snapshot.evidence;
    expect(e).toMatchObject({ capacity_known: true, consistency_known: true, cashflow_stability_known: true, behaviour_sufficient: true });
    expect(e.note).toMatch(/not an input to the score/);
    expect(e.group_obligation_shadow).toMatchObject({ sufficient: true, assessable_obligations: 3, fulfilled_rate: 1 });
    expect(trust("k").chiuba_trust_score).toBeCloseTo(0.7, 6);                       // identical to the same user without obligation events
  });
  it("unknown capacity is recorded as unknown and contributes nothing (same number as a zero), not as a good value", async () => {
    perfectUser("n", 400, { capacity: { capacity_score: null, cashflow_stability_score: null, income_rhythm_score: null } });
    await triggerTrust("n");
    expect(trust("n").inputs_snapshot.evidence).toMatchObject({ capacity_known: false, cashflow_stability_known: false, income_rhythm_known: false });
    expect(trust("n").capacity_score).toBeCloseTo(0.1 * Math.min(1, 200000 / 100000), 6);   // only the held-funds term (0.10 weight) remains
  });
  it("fail-open: if the obligation evidence cannot be read, Trust is computed exactly as before and says the shadow is unavailable", async () => {
    perfectUser("f", 400);
    const real = fakeSupabase.from;
    (fakeSupabase as any).from = (t: string) => { if (t !== "group_obligation_events") return real(t); throw new Error("evidence store down"); };
    try { await triggerTrust("f"); } finally { (fakeSupabase as any).from = real; }
    expect(trust("f").chiuba_trust_score).toBeCloseTo(0.7, 6); expect(trust("f").inputs_snapshot.evidence.group_obligation_shadow).toBeNull();
  });
});

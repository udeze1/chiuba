import { describe, it, expect, vi, beforeEach } from "vitest";

// Stage 3B Task 1 (4.1): insufficient evidence must not independently establish a favourable capability. The score, weights, confidence factors and band lines are UNCHANGED (pinned by trust-evidence);
// only the band-derived capabilities (early payout, emergency access, emergency loan limit) are stored as "not granted" when any Trust input was not measured. ISOLATED: fake database, events captured.
const emitted: string[] = [];
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async (p: { eventType: string }) => { emitted.push(p.eventType); return { id: "e" }; } }));
import { triggerTrust } from "../../src/lib/trust";
import { db, resetAll } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const ago = (d: number) => new Date(Date.now() - d * 86400000).toISOString();
const trust = (id: string) => T("trust_engine").find(r => r.user_id === id);
function user(id: string, ageDays: number, behaviour: Record<string, unknown> | null, capacity: Record<string, unknown> | null = {}) {
  T("accounts").push({ id: `acc-${id}`, owner_id: id, owner_type: "user", account_status: "active", created_at: ago(ageDays) });
  if (behaviour) T("behavioral_metrics").push({ user_id: id, window_type: "30_day", product_context: "combined", success_ratio: 1, failure_ratio: 0, consistency_score: 1, stability_score: 1, recency_weighted_score: 1, current_streak: 12, activity_frequency_score: 2, behavioral_class: "high_performer", signals_processed: 40, is_cold_start: false, predictability_score: 1, volatility_index: 0, ...behaviour });
  if (capacity) T("capacity_metrics").push({ user_id: id, window_type: "30_day", capacity_score: 1, cashflow_stability_score: 1, income_rhythm_score: 1, max_lump_sum_capacity: 200000, capacity_trend: "stable", is_cold_start: false, ...capacity });
}
// A previous row so that the "became eligible" notification path is reachable (it never fires on a first computation).
const prev = (id: string) => T("trust_engine").push({ user_id: id, window_type: "30_day", chiuba_trust_score: 0.85, severe_violation: false, clean_cycles_after_failure: 0, in_recovery_mode: false, recovery_cap: 0.05, score_trend: "stable", emergency_access: false, ef_debt_penalty_events_applied: 0, ef_debt_penalty_total: 0 });
beforeEach(() => { resetAll(); emitted.length = 0; for (const t of ["trust_engine", "behavioral_metrics", "capacity_metrics", "group_behavior_metrics", "group_emergency_fund_debts", "group_obligation_events", "group_obligation_exemptions", "groups", "accounts"]) (db as any)[t] = []; });

describe("measured evidence: capabilities are exactly what the band says (unchanged behaviour)", () => {
  it("an established user whose every input is measured keeps early payout, emergency access and the band's loan limit", async () => {
    user("m", 800, {}); await triggerTrust("m"); const r = trust("m");
    expect(r.trust_band).toBe("elder"); expect(r.early_payout).toBe(true); expect(r.emergency_access).toBe(true); expect(Number(r.emergency_loan_limit)).toBe(100000);
    expect(r.inputs_snapshot.evidence.capabilities_withheld_for_insufficient_evidence).toBe(false);
  });
  it("a measured-unfavourable user keeps the band-derived values (known band: loan limit 5,000, no early payout); nothing is withheld", async () => {
    user("u", 100, { success_ratio: 0.2, failure_ratio: 0.8, consistency_score: 0.2, recency_weighted_score: 0.2, current_streak: 0, activity_frequency_score: 0.2 }, { capacity_score: 0.1, cashflow_stability_score: 0.1, income_rhythm_score: 0.1, max_lump_sum_capacity: 1000 }); await triggerTrust("u"); const r = trust("u");
    expect(Number(r.chiuba_trust_score)).toBeLessThan(0.4); expect(r.inputs_snapshot.evidence.capabilities_withheld_for_insufficient_evidence).toBe(false); expect(r.early_payout).toBe(false);
  });
});

describe("insufficient evidence cannot independently establish a favourable capability", () => {
  it("a missing failure ratio (read as perfect recovery by the unchanged formula) leaves the SCORE as before but stores no early payout, no emergency access and a zero loan limit", async () => {
    user("a", 100, {}); user("b", 100, { failure_ratio: null });
    await triggerTrust("a"); await triggerTrust("b");
    expect(trust("b").chiuba_trust_score).toBeCloseTo(trust("a").chiuba_trust_score, 9);   // the formula is untouched
    expect(trust("b").trust_band).toBe(trust("a").trust_band);                            // the stored band stays the audit-calculated one
    expect(trust("a").early_payout).toBe(true);
    expect(trust("b").early_payout).toBe(false); expect(trust("b").emergency_access).toBe(false); expect(Number(trust("b").emergency_loan_limit)).toBe(0);
    expect(trust("b").inputs_snapshot.evidence.capabilities_withheld_for_insufficient_evidence).toBe(true);
  });
  it("a cold-start user (sample-based inputs insufficient) is not granted early payout even when the arithmetic lands on the Trusted line", async () => {
    user("c", 150, { is_cold_start: true, signals_processed: 2 }, { is_cold_start: true }); await triggerTrust("c");
    expect(trust("c").early_payout).toBe(false); expect(trust("c").emergency_access).toBe(false); expect(Number(trust("c").emergency_loan_limit)).toBe(0);
  });
  it("a user with no behaviour record at all, and a user with behaviour but no capacity record, are not granted capabilities", async () => {
    user("n", 800, null); user("k", 800, {}, null);
    await triggerTrust("n"); await triggerTrust("k");
    for (const id of ["n", "k"]) { expect(trust(id).early_payout, id).toBe(false); expect(trust(id).emergency_access, id).toBe(false); expect(Number(trust(id).emergency_loan_limit), id).toBe(0); }
  });
  it("the user-facing 'emergency fund eligible' event is NOT emitted for an insufficient user, and IS emitted for a measured one (unchanged)", async () => {
    user("x", 800, { failure_ratio: null }); user("y", 800, {}); prev("x"); prev("y");
    await triggerTrust("x"); await Promise.resolve(); expect(emitted).not.toContain("emergency_fund_eligible");
    await triggerTrust("y"); await Promise.resolve(); await Promise.resolve(); expect(emitted).toContain("emergency_fund_eligible");
  });
  it("not-assessable stays distinct: the stored input states say which input was not measured, so a reader can tell 'insufficient' from 'measured and low'", async () => {
    user("d", 100, { failure_ratio: null }); await triggerTrust("d");
    const inputs = trust("d").inputs_snapshot.evidence.input_states.inputs as { input: string; state: string }[];
    expect(inputs.find(i => i.input === "failure_ratio")!.state).toBe("unknown");
  });
});

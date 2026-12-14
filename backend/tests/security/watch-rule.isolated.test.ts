import { describe, it, expect, vi, beforeEach } from "vitest";

// FG-01 / FAD-01: "watch" alone never holds a withdrawal or utility payment; every separate reason still applies.
// The REAL rule engine and REAL policy evaluation, with the two policy rows as seeded by migrations 20260731e/f. SIMULATED: the database, device binding.
const h = vi.hoisted(() => ({ riskState: "normal", restrictedPhone: false }));
vi.mock("../../src/lib/supabase", () => {
  const b = (t: string) => {
    let policyType = "";
    const q: Record<string, unknown> = {};
    for (const m of ["select", "neq", "in", "gte", "lte", "gt", "lt", "order", "limit", "is", "or", "insert", "update", "upsert", "delete", "match", "contains"]) q[m] = () => q;
    q.eq = (c: string, v: string) => { if (c === "policy_type") policyType = v; return q; };
    const row = () => t === "risk_policies" ? { id: "p", config: { amountThreshold: policyType === "withdrawal_manual_review" ? 1_000_000 : 100_000, requireOnRiskStates: ["watch", "review"] } }
      : t === "risk_profiles" ? { risk_state: h.riskState } : t === "kyc_profiles" ? { kyc_tier: 3 } : t === "identity_verification" ? { selfie_verified: true } : t === "accounts" ? { balance: 10_000_000 } : null;
    const one = async () => ({ data: row(), error: null }); q.single = one; q.maybeSingle = one;
    q.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: t === "transactions" ? [] : row(), error: null }).then(res);
    return q;
  };
  return { supabase: { from: b, rpc: async () => ({ data: null, error: null }) } };
});
vi.mock("../../src/lib/deviceBinding", () => ({
  getNewDeviceRestriction: async () => (h.restrictedPhone ? { windowStartedAt: new Date().toISOString(), windowEndsAt: new Date(Date.now() + 86400_000).toISOString() } : null),
  getRestrictedOutflowSince: async () => 20_000, NEW_DEVICE_OUTFLOW_CAP: 20_000, NEW_DEVICE_WINDOW_HOURS: 24,
}));
import { enforceRules, ENFORCEMENT_RULES } from "../../src/lib/rules";
import { evaluateRiskPolicy } from "../../src/lib/riskPolicy";

const ACTIONS = ["withdraw", "airtime", "data", "bill"] as const;
const run = (action: (typeof ACTIONS)[number], amount = 5_000) => enforceRules("u1", action, { amount });
beforeEach(() => { h.riskState = "watch"; h.restrictedPhone = false; });

describe("watch alone", () => {
  it.each(ACTIONS)("%s is neither blocked nor held", async (a) => { const r = await run(a); expect(r.allowed).toBe(true); expect(r.requiresManualReview).toBeFalsy(); });
});
describe("a separate reason still applies, watch or not", () => {
  it("a large withdrawal is still held", async () => { expect((await run("withdraw", 1_000_001)).requiresManualReview).toBe(true); });
  it.each(["airtime", "data", "bill"] as const)("a large %s payment is REFUSED before any debit, never left pending (FG-25)", async (a) => {
    const r = await run(a, 100_001); expect(r.allowed).toBe(false); expect(r.requiresManualReview).toBeFalsy(); expect(r.reason).toMatch(/Nothing has been taken/);
  });
  it("the reason recorded for a large payment names the amount, not watch", async () => {
    const e = await evaluateRiskPolicy("withdrawal_manual_review", { amount: 2_000_000, riskState: "watch" }); expect(e.reason).toMatch(/exceeds policy threshold/); expect(e.reason).not.toMatch(/watch/);
  });
  it("review still holds a withdrawal", async () => { h.riskState = "review"; expect((await run("withdraw")).requiresManualReview).toBe(true); });
  it.each(["airtime", "data", "bill"] as const)("review refuses %s", async (a) => { h.riskState = "review"; expect((await run(a)).allowed).toBe(false); });
  it.each(ACTIONS)("restricted still blocks %s", async (a) => { h.riskState = "restricted"; expect((await run(a)).allowed).toBe(false); });
  it.each(ACTIONS)("the new-phone limit still blocks %s", async (a) => { h.restrictedPhone = true; expect((await run(a)).ruleId).toBe(ENFORCEMENT_RULES.NEW_DEVICE_OUTFLOW_CAP); });
});

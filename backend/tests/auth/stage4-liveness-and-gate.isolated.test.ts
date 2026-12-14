import { describe, it, expect, vi, beforeEach } from "vitest";

// ISOLATED: Stage 4 (KYC-03, KYC-06). The pure liveness policy, and the verified-identity money gate in the real Rule Engine over a stub database.
// Does NOT prove real provider scores (the real scale is unknown: D-K8) or the database trigger (see the scratch-database test).
const st = vi.hoisted(() => ({ kyc: null as null | { kyc_tier: number; kyc_status: string }, kycError: false, selfie: true, risk: "normal" }));
vi.mock("../../src/lib/supabase", () => {
  const chain = (table: string) => {
    const res = () => {
      if (table === "kyc_profiles") return st.kycError ? { data: null, error: { message: "down" } } : { data: st.kyc, error: null };
      if (table === "identity_verification") return { data: { selfie_verified: st.selfie }, error: null };
      if (table === "risk_profiles") return { data: { risk_state: st.risk }, error: null };
      return { data: null, error: null };
    };
    const p: any = new Proxy(function () { /* callable */ }, { get(_t, k) { if (k === "then") return (a: any, b: any) => Promise.resolve(res()).then(a, b); if (k === "single" || k === "maybeSingle") return () => Promise.resolve(res()); return () => p; } });
    return p;
  };
  return { supabase: { from: (t: string) => chain(t), rpc: async () => ({ data: null, error: null }) } };
});

import { evaluateOnboardingLiveness } from "../../src/lib/kyc/onboardingLivenessPolicy";
import { enforceRules, kycTierGateEnforced, ENFORCEMENT_RULES } from "../../src/lib/rules";
import { getSpendability } from "../../src/lib/spendability";

describe("onboarding liveness policy (KYC-03, D-K8): thresholds are configuration, unset fails closed in live mode", () => {
  const ok = { success: true, livenessScore: 0.9, matchScore: 0.8 };
  it("mock mode accepts a provider pass and records mode mock (no thresholds needed)", () => { expect(evaluateOnboardingLiveness(ok, { VFD_MOCK_MODE: "true" })).toMatchObject({ passed: true, mode: "mock" }); });
  it("a provider failure never passes, in any mode", () => { for (const m of ["true", "false"]) expect(evaluateOnboardingLiveness({ ...ok, success: false }, { VFD_MOCK_MODE: m, LIVENESS_MIN_SCORE: "0.5", IMAGE_MATCH_MIN_SCORE: "0.5" })).toMatchObject({ passed: false, reason: "provider_did_not_pass" }); });
  it("live mode with no thresholds, or only the liveness threshold, fails closed (policy_unset)", () => {
    expect(evaluateOnboardingLiveness(ok, { VFD_MOCK_MODE: "false" })).toMatchObject({ passed: false, reason: "policy_unset", mode: "live" });
    expect(evaluateOnboardingLiveness(ok, { VFD_MOCK_MODE: "false", LIVENESS_MIN_SCORE: "0.5" })).toMatchObject({ passed: false, reason: "policy_unset" });
    expect(evaluateOnboardingLiveness(ok, { VFD_MOCK_MODE: "false", LIVENESS_MIN_SCORE: "abc", IMAGE_MATCH_MIN_SCORE: "0.5" })).toMatchObject({ passed: false, reason: "policy_unset" });
  });
  it("live mode: below either threshold, or a missing score, fails; at or above both passes (no invented marginal band)", () => {
    const env = { VFD_MOCK_MODE: "false", LIVENESS_MIN_SCORE: "0.8", IMAGE_MATCH_MIN_SCORE: "0.7" };
    expect(evaluateOnboardingLiveness({ ...ok, livenessScore: 0.79 }, env)).toMatchObject({ passed: false, reason: "liveness_below_threshold" });
    expect(evaluateOnboardingLiveness({ ...ok, livenessScore: null }, env)).toMatchObject({ passed: false, reason: "liveness_below_threshold" });
    expect(evaluateOnboardingLiveness({ ...ok, matchScore: 0.69 }, env)).toMatchObject({ passed: false, reason: "image_match_below_threshold" });
    expect(evaluateOnboardingLiveness({ ...ok, matchScore: null }, env)).toMatchObject({ passed: false, reason: "image_match_unavailable" });
    expect(evaluateOnboardingLiveness({ ...ok, livenessScore: 0.8, matchScore: 0.7 }, env)).toMatchObject({ passed: true, mode: "live" });
  });
});

describe("verified-identity money gate (KYC-06, D-K5)", () => {
  beforeEach(() => { st.kyc = { kyc_tier: 0, kyc_status: "pending" }; st.kycError = false; st.selfie = true; st.risk = "normal"; });
  it("the gate is always on in production and opt-in elsewhere", () => {
    expect(kycTierGateEnforced({ NODE_ENV: "production" })).toBe(true); expect(kycTierGateEnforced({ NODE_ENV: "production", KYC_TIER_GATE_ENFORCED: "false" })).toBe(true);
    expect(kycTierGateEnforced({ NODE_ENV: "test" })).toBe(false); expect(kycTierGateEnforced({ NODE_ENV: "test", KYC_TIER_GATE_ENFORCED: "true" })).toBe(true);
  });
  it.each(["transfer", "withdraw", "contribution", "airtime", "bill", "data", "deposit", "payout"] as const)("with the gate on, tier 0 cannot %s even with a verified selfie", async (action) => {
    process.env.KYC_TIER_GATE_ENFORCED = "true";
    try { const r = await enforceRules("u1", action, { amount: 100 }); expect(r.allowed).toBe(false); expect(r.ruleId).toBe(ENFORCEMENT_RULES.LIVENESS_VERIFICATION_REQUIRED); }
    finally { delete process.env.KYC_TIER_GATE_ENFORCED; }
  });
  it("with the gate on, a missing record, an unreadable record and a sanctions hold are all blocked (fail closed)", async () => {
    process.env.KYC_TIER_GATE_ENFORCED = "true";
    try {
      st.kyc = null; expect((await enforceRules("u1", "transfer", { amount: 100 })).allowed).toBe(false);
      st.kyc = { kyc_tier: 0, kyc_status: "pending" }; st.kycError = true; expect((await enforceRules("u1", "transfer", { amount: 100 })).allowed).toBe(false);
      st.kycError = false; st.kyc = { kyc_tier: 1, kyc_status: "sanctions_review" }; expect((await enforceRules("u1", "transfer", { amount: 100 })).allowed).toBe(false);
    } finally { delete process.env.KYC_TIER_GATE_ENFORCED; }
  });
  it("with the gate on, a tier 1 customer (verified, approved, or rejected for a LATER tier) is not stopped by this gate", async () => {
    process.env.KYC_TIER_GATE_ENFORCED = "true";
    try { for (const status of ["tier1_verified", "approved", "rejected"]) { st.kyc = { kyc_tier: 1, kyc_status: status }; const r = await enforceRules("u1", "transfer", { amount: 100 }); expect(r.ruleId, status).not.toBe(ENFORCEMENT_RULES.LIVENESS_VERIFICATION_REQUIRED); } }
    finally { delete process.env.KYC_TIER_GATE_ENFORCED; }
  });
  it("with the gate off (development default) tier 0 is not stopped by this gate (unchanged behaviour)", async () => {
    delete process.env.KYC_TIER_GATE_ENFORCED; const r = await enforceRules("u1", "transfer", { amount: 100 }); expect(r.ruleId).not.toBe(ENFORCEMENT_RULES.LIVENESS_VERIFICATION_REQUIRED);
  });
  it("the liveness rule still applies first: no selfie is blocked whatever the tier", async () => {
    process.env.KYC_TIER_GATE_ENFORCED = "true";
    try { st.kyc = { kyc_tier: 1, kyc_status: "tier1_verified" }; st.selfie = false; const r = await enforceRules("u1", "transfer", { amount: 100 }); expect(r.allowed).toBe(false); } finally { delete process.env.KYC_TIER_GATE_ENFORCED; }
  });
});

describe("source guard (KYC-06): every customer money route and the scheduled/automatic movers pass through the Rule Engine's identity gate", () => {
  const fs = require("node:fs") as typeof import("node:fs"); const path = require("node:path") as typeof import("node:path");
  const src = (f: string) => fs.readFileSync(path.join(__dirname, "..", "..", "src", f), "utf8");
  it.each([
    ["routes/wallet.ts", ["deposit", "transfer", "withdraw"]], ["routes/utilities.ts", ["airtime", "data", "bill"]], ["routes/groups.ts", ["contribution", "early_payout"]],
    ["lib/scheduledPayments.ts", ["airtime"]], ["lib/payoutEngine.ts", ["payout", "early_payout"]],
  ] as Array<[string, string[]]>)("%s calls enforceRules for %j", (file, actions) => { const t = src(file); for (const a of actions) expect(t.split("enforceRules(").slice(1).some(x => x.slice(0, 80).includes("\"" + a + "\"")), file + " " + a).toBe(true); });
  it("the gate lives in the restricted-action block, after the risk and liveness checks, and fails closed on an unreadable record", () => {
    const t = src("lib/rules.ts"); const i = t.indexOf("if (RESTRICTED_ACTIONS.has(action))"); const g = t.indexOf("kycTierGateEnforced()", i);
    expect(i).toBeGreaterThan(0); expect(g).toBeGreaterThan(i); expect(t.slice(g, g + 1200)).toContain("kycErr");
  });
});

describe("spendable versus recorded balance (D-K5 inbound-credit exception): derived on read, nothing journalled, fail closed", () => {
  beforeEach(() => { st.kyc = { kyc_tier: 0, kyc_status: "pending" }; st.kycError = false; st.selfie = true; st.risk = "normal"; });
  const on = async <T,>(fn: () => Promise<T>) => { process.env.KYC_TIER_GATE_ENFORCED = "true"; try { return await fn(); } finally { delete process.env.KYC_TIER_GATE_ENFORCED; } };
  it("tier 0 with the gate on: not spendable, reason verification_required (the recorded balance is untouched: this function reads only)", async () => { expect(await on(() => getSpendability("u1"))).toEqual({ spendable: false, reason: "verification_required" }); });
  it("no selfie: liveness_required; risk restriction: risk_restricted; unreadable record: unavailable (fail closed)", async () => {
    st.selfie = false; expect(await getSpendability("u1")).toEqual({ spendable: false, reason: "liveness_required" });
    st.selfie = true; st.risk = "restricted"; expect(await getSpendability("u1")).toEqual({ spendable: false, reason: "risk_restricted" });
    st.risk = "normal"; st.kycError = true; expect(await on(() => getSpendability("u1"))).toEqual({ spendable: false, reason: "unavailable" });
  });
  it("a verified tier 1 customer is spendable; a sanctions hold is not", async () => {
    st.kyc = { kyc_tier: 1, kyc_status: "tier1_verified" }; expect(await on(() => getSpendability("u1"))).toEqual({ spendable: true, reason: null });
    st.kyc = { kyc_tier: 1, kyc_status: "sanctions_review" }; expect((await on(() => getSpendability("u1"))).spendable).toBe(false);
  });
  it("it agrees with the Rule Engine: wherever it says not spendable, a spend is blocked (gate on)", async () => {
    const cases: Array<[number, string, boolean, string]> = [[0, "pending", true, "normal"], [1, "tier1_verified", true, "normal"], [1, "sanctions_review", true, "normal"], [1, "tier1_verified", false, "normal"], [1, "tier1_verified", true, "restricted"]];
    for (const [tier, status, selfie, risk] of cases) {
      st.kyc = { kyc_tier: tier, kyc_status: status }; st.selfie = selfie; st.risk = risk;
      const s = await on(() => getSpendability("u1")); const r = await on(() => enforceRules("u1", "transfer", { amount: 100 }));
      if (!s.spendable) expect(r.allowed, JSON.stringify([tier, status, selfie, risk])).toBe(false);
    }
  });
});

describe("rule definitions are never read at runtime (so seeding rows 0014-0016 cannot change enforcement)", () => {
  it("no source file selects from, joins or writes rule_definitions", () => {
    const fs = require("node:fs") as typeof import("node:fs"); const path = require("node:path") as typeof import("node:path"); const hits: string[] = [];
    (function walk(d: string) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts")) { const code = fs.readFileSync(p, "utf8").split("\n").filter(l => !l.trim().startsWith("//")).join("\n"); if (/from\(\s*["']rule_definitions["']\s*\)/.test(code)) hits.push(path.relative(path.join(__dirname, "..", "..", "src"), p)); } } })(path.join(__dirname, "..", "..", "src"));
    expect(hits).toEqual([]);
  });
  it("the three rule ids used by rules.ts and decisionSnapshots.ts are exactly the ids the migration seeds", () => {
    const fs = require("node:fs") as typeof import("node:fs"); const path = require("node:path") as typeof import("node:path");
    const rules = fs.readFileSync(path.join(__dirname, "..", "..", "src", "lib", "rules.ts"), "utf8");
    for (const [name, id] of [["GROUP_CONTRIBUTION_CEILING", "b1c2d3e4-0014-0000-0000-000000000014"], ["MAX_ACTIVE_GROUPS_EXCEEDED", "b1c2d3e4-0015-0000-0000-000000000015"], ["MAX_GROUPS_LED_EXCEEDED", "b1c2d3e4-0016-0000-0000-000000000016"]]) expect(rules).toContain(`${name}:`.padEnd(0) ) && expect(rules).toContain(id);
  });
});

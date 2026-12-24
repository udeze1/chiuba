import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { emergencyFundEnabled, effectiveEmergencyFundRate, EMERGENCY_FUND_CONTRIBUTION_RATE } from "../../src/lib/groupAccounts";
import { ACTIVATION_SWITCHES, unapprovedActivations } from "../../src/lib/productionReadinessGate";

// V1 SCOPE (founder decision, 14 December 2026): the Emergency Fund / reserve is NOT part of V1. The behavioural proofs (contribution, payout, no debt) are in contribute-route.isolated and business-state-error-handling.isolated; this file pins the switch itself and the surfaces.
// Evidence: simulated test and source reads. Not shown: the real database (a zero-amount Emergency Fund ledger entry is refused by the ledger's amount > 0 rule, so the V1 contribution uses the existing two-party transfer function instead).
const root = path.resolve(__dirname, "../../..");
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");

describe("the switch", () => {
  it("is OFF by default and the skim rate is 0; enabled it is the configured 3%", () => {
    expect(emergencyFundEnabled({})).toBe(false); expect(effectiveEmergencyFundRate({})).toBe(0); for (const v of ["", "false", "1", "TRUE", "yes"]) expect(emergencyFundEnabled({ EMERGENCY_FUND_ENABLED: v })).toBe(false);
    expect(emergencyFundEnabled({ EMERGENCY_FUND_ENABLED: "true" })).toBe(true); expect(effectiveEmergencyFundRate({ EMERGENCY_FUND_ENABLED: "true" })).toBe(EMERGENCY_FUND_CONTRIBUTION_RATE); expect(EMERGENCY_FUND_CONTRIBUTION_RATE).toBe(0.03);
  });
  it("is a production activation switch: production refuses it unless the founder lists it in LAUNCH_ACTIVATIONS_APPROVED", () => {
    expect(ACTIVATION_SWITCHES).toContain("EMERGENCY_FUND_ENABLED"); expect(unapprovedActivations({ EMERGENCY_FUND_ENABLED: "true" })).toEqual(["EMERGENCY_FUND_ENABLED"]);
    expect(unapprovedActivations({ EMERGENCY_FUND_ENABLED: "true", LAUNCH_ACTIVATIONS_APPROVED: "EMERGENCY_FUND_ENABLED" })).toEqual([]); expect(unapprovedActivations({})).toEqual([]);
  });
});

describe("source: nothing computes the skim from the raw constant any more", () => {
  it("the contribution route, the payout engine and the ownership attribution use the effective rate; the raw rate stays only as the configured value", () => {
    for (const f of ["backend/src/routes/groups.ts", "backend/src/lib/payoutEngine.ts", "backend/src/lib/groupOwnership.ts"]) { const code = read(f).split("\n").filter(l => !l.trim().startsWith("//")).join("\n"); expect(code, f).not.toMatch(/\*\s*EMERGENCY_FUND_CONTRIBUTION_RATE/); }
    expect(read("backend/src/routes/groups.ts")).toContain("effectiveEmergencyFundRate()"); expect(read("backend/src/lib/payoutEngine.ts")).toContain("effectiveEmergencyFundRate()");
  });
  it("the payout engine's shortfall cover and its debt reconciliation both sit behind the switch (so no Emergency Fund debt can be created in V1)", () => {
    const s = read("backend/src/lib/payoutEngine.ts"); expect(s).toContain("if (emergencyFundEnabled() && !moneyAlreadyMoved && poolAccount.balance < payoutAmount)"); expect(s).toContain("if (emergencyFundEnabled()) try {");
  });
  it("the Emergency Fund customer view is refused while off, and history, tables and the voluntary-repayment route are untouched (no deletion, no migration)", () => {
    const g = read("backend/src/routes/groups.ts"); expect(g).toContain('code: "EMERGENCY_FUND_NOT_AVAILABLE"'); expect(g).toContain('router.post("/:groupId/emergency-fund/repay"');
    expect(fs.readdirSync(path.join(root, "supabase", "migrations")).filter(f => f.startsWith("202612"))).toEqual([]);
  });
});

describe("app: the customer-facing surfaces are hidden by one V1 scope constant", () => {
  it("the scope file says the Emergency Fund is out, the 3% sentence on the contribution screen and the Emergency Fund quick action are behind it", () => {
    expect(read("src/lib/v1Scope.ts")).toContain("emergencyFund: false");
    expect(read("src/screens/groupsavings/AddMoneyGroupScreen.tsx")).toMatch(/V1_SCOPE\.emergencyFund && \(\s*<Text[^>]*>\s*3% of every contribution/);
    expect(read("src/screens/groupsavings/GroupDashboardScreen.tsx")).toContain("...(V1_SCOPE.emergencyFund ? [{ icon: \"shield-checkmark-outline\"");
  });
  it("REMAINING (listed, not changed): legal and help text still describes the Emergency Fund, and the screen and route stay registered but unreachable from the V1 UI", () => {
    const named = ["src/content/faq.ts", "src/content/legal/groupSavingsTerms.ts", "src/content/legal/privacyPolicy.ts", "src/content/legal/consumerRights.ts"].filter(f => /emergency fund/i.test(read(f)));
    expect(named.length).toBeGreaterThan(0);        // pinned so the alignment cannot be forgotten: founder and counsel own the wording
  });
});

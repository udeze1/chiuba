import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3B D7 (I-14): administrative resolution is neither good nor bad member behaviour. ISOLATED.
const touched: string[] = [];
vi.mock("../../src/lib/supabase", () => ({ supabase: { from: (t: string) => { touched.push(t); throw new Error(`unexpected database access to ${t}`); }, rpc: (n: string) => { touched.push(`rpc:${n}`); throw new Error("unexpected rpc"); } } }));
import { RULES, emitSignal } from "../../src/lib/signals";
import { ADMINISTRATIVE_OUTCOME_RULE_IDS, isAdministrativeOutcomeRule } from "../../src/lib/administrativeOutcomes";

const src = (p: string) => fs.readFileSync(path.join(__dirname, "..", "..", "src", p), "utf8");
beforeEach(() => { touched.length = 0; });

describe("D7: the four administrative-outcome signals", () => {
  it("the withheld rule ids are exactly AML-cleared, fraud-flag-resolved, dispute-resolved and chargeback-denied (pinned to RULES)", () => {
    expect([...ADMINISTRATIVE_OUTCOME_RULE_IDS].sort()).toEqual([RULES.ADMIN_AML_CASE_CLEARED, RULES.ADMIN_FRAUD_FLAG_RESOLVED, RULES.ADMIN_DISPUTE_RESOLVED, RULES.CHARGEBACK_DENIED].sort());
  });
  it("AML-cleared (+0.20), fraud-flag-resolved (+0.15), dispute-resolved (+0.10) and chargeback-denied (-0.30) write NOTHING, not even a read", async () => {
    const cases: [string, number, "positive" | "negative"][] = [[RULES.ADMIN_AML_CASE_CLEARED, 0.2, "positive"], [RULES.ADMIN_FRAUD_FLAG_RESOLVED, 0.15, "positive"], [RULES.ADMIN_DISPUTE_RESOLVED, 0.1, "positive"], [RULES.CHARGEBACK_DENIED, -0.3, "negative"]];
    for (const [ruleId, rawSignal, signalDirection] of cases) {
      await expect(emitSignal({ userId: "u1", eventId: "e1", eventType: "x", ruleId, signalCore: rawSignal < 0 ? "reliability" : "recovery", rawSignal, signalDirection, intentClass: "neutral", productType: "daily_utilities" } as any)).resolves.toBeUndefined();
    }
    expect(touched).toEqual([]);
  });
  it("other administrative decisions (KYC, freeze, risk flags) are not part of this decision and are not withheld", () => {
    for (const id of [RULES.ADMIN_KYC_APPROVED, RULES.ADMIN_KYC_REJECTED, RULES.ADMIN_RISK_FLAG_CREATED, RULES.ADMIN_RISK_FLAG_RESOLVED, RULES.MEMBER_REMOVED_FOR_DEFAULT]) expect(isAdministrativeOutcomeRule(id)).toBe(false);
    expect(isAdministrativeOutcomeRule(null)).toBe(false); expect(isAdministrativeOutcomeRule(undefined)).toBe(false);
  });
  it("a non-administrative signal still reaches the database (the gate is not a blanket drop)", async () => {
    await expect(emitSignal({ userId: "u1", eventId: "e1", eventType: "x", ruleId: RULES.ADMIN_KYC_APPROVED, signalCore: "recovery", rawSignal: 0.1, signalDirection: "positive", intentClass: "neutral", productType: "daily_utilities" } as any)).rejects.toThrow(/unexpected database access/);
  });
  it("source: the gate is the first statement of emitSignal; the gate is in the single choke point, not at call sites", () => {
    const s = src("lib/signals.ts"); const i = s.indexOf("export async function emitSignal"); expect(s.slice(i, i + 400)).toContain("if (isAdministrativeOutcomeRule(params.ruleId)) return;");
  });
  it("the operational records are untouched: each call site still emits its event and still runs its case logic", () => {
    const a = src("routes/admin.ts"); expect(a).toContain('eventType: "aml_case_resolved"'); expect(a).toContain('eventType: "fraud_flag_resolved"'); expect(a).toContain('eventType: "dispute_resolved"');
    expect(a).toContain("Fraud flag resolved."); expect(a).toContain("Dispute resolved.");
    // R-01 (Day 107): the OW-84 rewrite of the chargeback resolution removed the literal 'resolution === "denied"'; the denial path is now the explicit resolution list plus the conditional terminal-state claim. The requirement (the case logic still handles a denied resolution) is unchanged.
    expect(src("routes/support.ts")).toContain('["refunded", "denied", "closed"]'); expect(src("routes/support.ts")).toContain('"(refunded,denied,closed)"');
  });
  it("history is not rewritten: no delete/update of behavioral_signals was added; metric reads exclude (not delete) the old rows", () => {
    const m = src("lib/metrics.ts"); expect(m).toContain("!isAdministrativeOutcomeRule(r.rule_id)"); expect(m).toContain("rule_id");
    for (const f of ["lib/metrics.ts", "lib/administrativeOutcomes.ts"]) expect(/from\("behavioral_signals"\)\s*\.(delete|update)/.test(src(f)), f).toBe(false);
  });
});

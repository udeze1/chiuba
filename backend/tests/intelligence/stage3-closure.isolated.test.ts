import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3 closure checks that are not covered elsewhere: every Stage 3 output names its calculation version; Financial Capacity stays distinct from Capital Intelligence / Capital Dwell
// Time; no decision module consumes the version registry or any Stage 3 observer. ISOLATED (verification levels 1-2).
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
import { STAGE3_CALCULATION_VERSIONS } from "../../src/lib/intelligenceVersions";
import { buildUserIntelligenceView, buildGroupIntelligenceView } from "../../src/lib/intelligenceEvidenceView";
import { resetAll } from "../helpers/fakeMoney";

const SRC = path.join(__dirname, "..", "..", "src");
const read = (p: string) => fs.readFileSync(path.join(SRC, p), "utf8");

describe("every Stage 3 output names its calculation version", () => {
  it("the registry lists each Stage 3 calculation with a non-empty, versioned name", () => {
    const v = STAGE3_CALCULATION_VERSIONS;
    expect(Object.keys(v).sort()).toEqual(["capitalDwell", "collectiveObligationHealth", "completedCycles", "evidenceSufficiency", "failureAttribution", "financialExposure", "financialIdentityRecord", "groupDescriptiveEvidence", "legacyCounterComparison", "obligationClassification", "obligationDimension", "postPayoutPerformance", "rankingEvidence", "trustInputStates"]);
    for (const [k, name] of Object.entries(v)) expect(name, k).toMatch(/-v\d+$/);
    expect(v.postPayoutPerformance).toBe("post-payout-v1"); expect(v.completedCycles).toBe("completed-cycles-v1"); expect(v.financialIdentityRecord).toBe("fi-record-v1");
  });
  it("the versions registered for outputs that carry their own version match the constants those modules emit", () => {
    expect(read("lib/postPayoutPerformance.ts")).toContain('POST_PAYOUT_VERSION = "post-payout-v1"');
    expect(read("lib/completedCycles.ts")).toContain('COMPLETED_CYCLES_VERSION = "completed-cycles-v1"');
    expect(read("lib/financialIdentityRecord.ts")).toContain('IDENTITY_RECORD_VERSION = "fi-record-v1"');
  });
  it("both admin intelligence views return the registry with their as-of time", async () => {
    resetAll(); const u: any = await buildUserIntelligenceView("u1"); const g: any = await buildGroupIntelligenceView("g1");
    expect(u.calculationVersions).toEqual(STAGE3_CALCULATION_VERSIONS); expect(g.calculationVersions).toEqual(STAGE3_CALCULATION_VERSIONS);
    expect(typeof u.asOf).toBe("string"); expect(typeof g.asOf).toBe("string");
  });
});

describe("Financial Capacity stays distinct from Capital Intelligence and Capital Dwell Time", () => {
  it("capacity.ts reads no capital lot, deployment, retention or dwell data (it only triggers the existing ingestion job)", () => {
    const c = read("lib/capacity.ts");
    for (const t of ["capital_lots", "capital_deployments", "capital_retention_metrics", "capitalDwell"]) expect(c.includes(t), t).toBe(false);
  });
  it("Capital Dwell and capital retention feed no Trust, ranking, eligibility, payout, Health or identity code", () => {
    for (const f of ["lib/trust.ts", "lib/rules.ts", "lib/payoutRanking.ts", "lib/payoutEngine.ts", "lib/groupHealth.ts", "lib/financialIdentity.ts", "lib/capacity.ts"]) expect(/capitalDwell|capital_retention|capital_lots/.test(read(f)), f).toBe(false);
  });
});

describe("no decision module consumes the Stage 3 observers or the version registry", () => {
  it("rules, ranking, payout, membership, Health, Trust and snapshots do not import intelligenceVersions or the view", () => {
    for (const f of ["lib/rules.ts", "lib/payoutRanking.ts", "lib/payoutEngine.ts", "lib/groupMembership.ts", "lib/groupHealth.ts", "lib/trust.ts", "lib/decisionSnapshots.ts", "lib/groupCycles.ts"]) {
      const s = read(f); expect(/intelligenceVersions|intelligenceEvidenceView/.test(s), f).toBe(false);
    }
  });
  it("the grace period is still three days and removal still follows two consecutive misses (settled decision 3)", async () => {
    const cal = await import("../../src/lib/groupCalendar"); expect(cal.GRACE_PERIOD_DAYS).toBe(3); expect(cal.CONSECUTIVE_MISSES_BEFORE_REMOVAL).toBe(2);
  });
});

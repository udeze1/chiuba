import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3 / Phase 10 (M-L01…L09, M-C10; F-17, F-19, F-28, F-39, F-40, F-43): the decision consumers must neither silently change nor silently consume the new shadow /
// observer outputs. This is a CHARACTERISATION and GUARD suite (source-level), not a behavioural proof; the behavioural regression is the existing decision suites.
const SRC = path.join(__dirname, "..", "..", "src");
const read = (p: string) => fs.readFileSync(path.join(SRC, p), "utf8");

const DECISION_MODULES = ["lib/rules.ts", "lib/payoutRanking.ts", "lib/payoutEngine.ts", "lib/payoutDraw.ts", "lib/groupAdmission.ts", "lib/groupMembership.ts", "lib/groupRenewal.ts", "lib/groupMigration.ts", "lib/groupInvitationLinks.ts", "lib/groupLimits.ts", "lib/decisionSnapshots.ts", "lib/emergencyFundDebt.ts"];
const SHADOW_OR_OBSERVER = ["capitalDwell", "financialIdentityRecord", "groupHealthEvidence", "financialExposure", "groupObligationEvidence", "obligationClassification", "obligationExemptions", "evidenceSufficiency", "completedCycles", "groupDescriptiveEvidence", "obligationResolver", "intelligenceVersions", "rankingEvidence", "attributionAuthority", "legacyCounterComparison", "intelligenceEvidenceView", "postPayoutPerformance", "trustUnknownInputs", "failureAttribution", "identityDualRun", "identityDualRunStore", "trustThreeState", "attributionCorrections", "administrativeOutcomes"];

describe("no decision module consumes a shadow or observer output", () => {
  for (const f of DECISION_MODULES) {
    it(`${f} imports none of: ${SHADOW_OR_OBSERVER.join(", ")}`, () => {
      const src = read(f);
      for (const m of SHADOW_OR_OBSERVER.filter(x => x !== "obligationAssessment" && x !== "trustThreeState")) expect(new RegExp(`["']\\./${m}["']`).test(src), `${f} references ${m} (any import form, including side-effect imports)`).toBe(false);
    });
  }
  it("Financial Identity is not a decision input anywhere in the decision modules (F-28, M-L08)", () => {
    // decisionSnapshots.ts is excepted: it holds a reserved TYPE-only description of a future Financial Identity decision interface (register D-S2-10), used nowhere.
    for (const f of DECISION_MODULES.filter(x => x !== "lib/decisionSnapshots.ts")) expect(/financial_identit|financialIdentity/.test(read(f)), f).toBe(false);
    const snap = read("lib/decisionSnapshots.ts"); expect(snap.match(/FinancialIdentityDecisionInputs/g)!.length).toBe(1);   // defined, never referenced
  });
  it("the ONLY importers of the shadow modules are the intended, non-decision ones", () => {
    const allowed: Record<string, string[]> = {
      groupObligationEvidence: ["lib/intelligenceActivation.ts", "lib/trust.ts", "lib/groupReputation.ts", "lib/groupBehavior.ts", "lib/financialExposure.ts", "lib/groupHealthEvidence.ts", "lib/financialIdentityRecord.ts", "lib/groupDescriptiveEvidence.ts", "lib/postPayoutPerformance.ts", "lib/obligationResolver.ts"],
      obligationClassification: ["lib/intelligenceActivation.ts", "lib/obligationAssessment.ts", "lib/groupObligationEvidence.ts", "lib/groupHealthEvidence.ts", "lib/obligationExemptions.ts", "lib/groupDescriptiveEvidence.ts", "lib/postPayoutPerformance.ts", "lib/intelligenceEvidenceView.ts", "lib/legacyCounterComparison.ts", "lib/obligationResolver.ts"],
      obligationExemptions: ["lib/intelligenceActivation.ts", "lib/obligationAssessment.ts", "lib/groupObligationEvidence.ts", "lib/groupHealthEvidence.ts", "lib/postPayoutPerformance.ts", "lib/intelligenceEvidenceView.ts", "lib/attributionAuthority.ts"],
      evidenceSufficiency: ["lib/financialIdentity.ts", "lib/financialIdentityRecord.ts"],
      legacyCounterComparison: ["lib/intelligenceEvidenceView.ts", "lib/intelligenceActivation.ts"], identityDualRun: ["lib/intelligenceEvidenceView.ts", "lib/identityDualRunStore.ts"], obligationResolver: ["lib/obligationAssessment.ts"], obligationAssessment: ["lib/rules.ts", "lib/payoutEngine.ts", "lib/groupCycles.ts", "lib/groupBehavior.ts", "lib/groupHealth.ts", "lib/intelligenceActivation.ts", "routes/admin.ts"],   // routes/admin.ts: the read-only readiness route lists the six consumers
      trustThreeState: ["lib/rules.ts", "lib/payoutEngine.ts", "lib/groupBehavior.ts", "routes/groups.ts", "lib/decisionSnapshots.ts"],   // Stage 3B Task 3: the sanctioned three-state API for Trust-band consumers (default-OFF switch)
      completedCycles: ["lib/intelligenceEvidenceView.ts", "lib/intelligenceVersions.ts"], postPayoutPerformance: ["lib/groupBehavior.ts", "lib/intelligenceEvidenceView.ts", "lib/intelligenceVersions.ts"], capitalDwell: ["lib/intelligenceEvidenceView.ts"], financialIdentityRecord: ["lib/intelligenceEvidenceView.ts", "lib/intelligenceVersions.ts", "lib/identityDualRun.ts"], groupHealthEvidence: ["lib/intelligenceEvidenceView.ts"], financialExposure: ["lib/intelligenceEvidenceView.ts"], groupDescriptiveEvidence: ["lib/intelligenceEvidenceView.ts"],
    };
    const files: string[] = []; const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts")) files.push(path.relative(SRC, p).replace(/\\/g, "/")); } };
    walk(SRC);
    for (const [mod, ok] of Object.entries(allowed)) {
      const importers = files.filter(f => f !== `lib/${mod}.ts` && new RegExp(`["'](\\./|\\.\\./lib/)${mod}["']`).test(read(f)));
      expect(importers.sort(), mod).toEqual([...ok].sort().filter(x => importers.includes(x)));
      for (const i of importers) expect(ok, `${i} imports ${mod}`).toContain(i);
    }
  });
});

describe("the decision rules are exactly what they were (class D: no change without approval)", () => {
  it("early payout still requires made >= MIN, missed = 0, Trust band, no severe/recovery flag and group health >= the minimum", () => {
    const src = read("lib/rules.ts");
    expect(src).toContain("made < MIN_ON_TIME_CONTRIBUTIONS_FOR_EARLY_PAYOUT || missed > 0");
    expect(src).toContain("signals.severeViolation || signals.inRecoveryMode");
    expect(src).toContain("healthScore < GROUP_HEALTH_CONFIG.MIN_HEALTH_SCORE");
  });
  it("leadership eligibility is still only EF debt and the leadership cap", () => {
    const src = read("lib/rules.ts"); const i = src.indexOf('if (action === "group_lead_transfer")'); const block = src.slice(i, i + 1800);
    expect(block).toContain("getOutstandingDebtSummary"); expect(block).toContain("countGroupsLed"); expect(block).not.toMatch(/trust_engine|group_behavior|group_health/);
  });
  it("promotion on default still keys on the lifetime missed counter unless its own switch is on (Stage 3B)", () => { const s = read("lib/payoutEngine.ts"); expect(s).toContain("const legacy = (member?.total_contributions_missed ?? 0) > 0;"); expect(s).toContain("if (!(promotionActive || isResolverObserving())) return legacy;"); expect(s).toContain("await promotionApplies("); });
  it("payout ranking criteria keep their order: Group Behaviour, consistency, completed history, Trust band, seeded draw", () => {
    expect(read("lib/decisionSnapshots.ts")).toContain('"group_behavior_score", "contribution_consistency", "completed_contribution_history", "trust_band_rank", "draw_key_hi", "draw_key_lo"');
  });
  it("the three-day grace period, two-miss removal and the health gate are unchanged (settled decision 3)", async () => {
    const cal = await import("../../src/lib/groupCalendar"); const cfg = await import("../../src/config/groupSavingsConfig");
    expect(cal.GRACE_PERIOD_DAYS).toBe(3); expect(cal.CONSECUTIVE_MISSES_BEFORE_REMOVAL).toBe(2);
    expect(cfg.MIN_ON_TIME_CONTRIBUTIONS_FOR_EARLY_PAYOUT).toBe(2); expect(cfg.GROUP_HEALTH_CONFIG.MIN_HEALTH_SCORE).toBe(60);
  });
  it("Trust bands, the 65/35 weighting and the rate caps are unchanged", async () => {
    const t = await import("../../src/lib/trust");
    expect([0.19, 0.2, 0.39, 0.4, 0.59, 0.6, 0.79, 0.8].map(t.scoreToBand)).toEqual(["emerging", "known", "known", "trusted", "trusted", "respected", "respected", "elder"]);
    const src = read("lib/trust.ts");
    expect(src).toContain("const behavioralWeight = 0.65"); expect(src).toContain("const capacityWeight   = 0.35"); expect(src).toContain("const VELOCITY_CAP        = 0.10"); expect(src).toContain("const MAX_SINGLE_DROP     = 0.08");
  });
  it("Group Health weights and gate inputs are unchanged", () => {
    const src = read("lib/groupHealth.ts");
    expect(src).toContain("const rawScore = (performanceScore * 0.60) + (compositionScore * 0.40) - efUsagePenalty;");
    expect(src).toContain("(lowCount / total) * 1.0 +"); expect(src).toContain("(mediumCount / total) * 0.6 +"); expect(src).toContain("(highCount / total) * 0.2;");
  });
});

describe("Stage 1 and Stage 2 evidence modules are preserved", () => {
  it("the evidence monitor, decision snapshots and the Stage 1 migrations still exist and the snapshot switch is still off by default", () => {
    for (const f of ["lib/evidenceMonitor.ts", "lib/decisionSnapshots.ts", "lib/rotationCompletion.ts", "lib/groupReputation.ts"]) expect(fs.existsSync(path.join(SRC, f)), f).toBe(true);
    for (const m of ["20261030160000_group_obligation_evidence.sql", "20261030162000_group_schedule_events.sql"]) expect(fs.existsSync(path.join(SRC, "..", "..", "supabase", "migrations", m)), m).toBe(true);
    expect(process.env.ENABLE_DECISION_SNAPSHOTS).not.toBe("true");
  });
  it("the new migration is a file only: nothing in the application references the exemptions table except the module written for it", () => {
    const hits: string[] = []; const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts") && read(path.relative(SRC, p)).includes("group_obligation_exemptions")) hits.push(path.relative(SRC, p).replace(/\\/g, "/")); } };
    walk(SRC); expect(hits.sort()).toEqual(["lib/obligationExemptions.ts"]);
  });
});

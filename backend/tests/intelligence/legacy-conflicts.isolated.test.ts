import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3 legacy-conflict characterisation (I-04, I-06, I-07, I-08, I-10). ISOLATED (verification levels 1-2). These tests PIN what the system does TODAY so that a later
// decision to change it is deliberate; they do not endorse the behaviour and change none of it. Nothing here is database verification.
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/trust", () => ({ triggerTrust: async () => undefined }));
import { compareLegacyCounters, compareDecisions, equivalenceSummary, LEGACY_COUNTER_CONSUMERS } from "../../src/lib/legacyCounterComparison";
import { buildUserIntelligenceView } from "../../src/lib/intelligenceEvidenceView";
import { classifyAll, type ObligationEventRow } from "../../src/lib/obligationClassification";
import { payoutRankCriteria, rankByCriteria } from "../../src/lib/payoutRanking";
import { runGroupBehaviorPipeline } from "../../src/lib/groupBehavior";
import { db, resetAll } from "../helpers/fakeMoney";

const SRC = path.join(__dirname, "..", "..", "src");
const read = (p: string) => fs.readFileSync(path.join(SRC, p), "utf8");
const T = (n: string): any[] => ((db as any)[n] ??= []);
const ago = (d: number) => new Date(Date.now() - d * 86400000).toISOString();
let seq = 0;
const ev = (o: Partial<ObligationEventRow> & { event_type: string; obligation_id: string; cycle_number: number }): ObligationEventRow => ({ seq: ++seq, group_id: "g1", member_id: "m1", user_id: "u1", provenance: "live", from_status: null, to_status: null, due_at: ago(20), grace_ends_at: ago(17), payment_at_ledger: null, transaction_id: null, recovers_seq: null, detail: {}, ...o });
const miss = (id: string, c: number) => { const o = ev({ event_type: "opened", to_status: "pending", obligation_id: id, cycle_number: c }); const m = ev({ event_type: "missed", from_status: "pending", to_status: "missed", obligation_id: id, cycle_number: c }); return [o, m]; };
const paid = (id: string, c: number) => [ev({ event_type: "opened", to_status: "pending", obligation_id: id, cycle_number: c }), ev({ event_type: "paid", from_status: "pending", to_status: "paid_on_time", payment_at_ledger: ago(20), obligation_id: id, cycle_number: c })];
beforeEach(() => { seq = 0; resetAll(); });

describe("I-04 legacy miss counters vs authoritative evidence", () => {
  it("a miss that was later recovered: the counter still says 'missed', the evidence says nothing is unpaid", () => {
    const m = miss("a", 1); const rec = ev({ event_type: "recovered", from_status: "missed", to_status: "recovered", payment_at_ledger: ago(15), recovers_seq: m[1].seq, obligation_id: "a", cycle_number: 1 });
    const r = compareLegacyCounters({ made: 1, missed: 1 }, classifyAll([...m, rec]));
    expect(r.legacyTreatsAsDefaulter).toBe(true); expect(r.evidenceTreatsAsCurrentPersonalDefaulter).toBe(false);
    expect(r.disagreements.map(d => d.code)).toContain("recovered_miss_still_blocks");
  });
  it("a miss with a confirmed non-personal cause: the counter cannot represent the exemption", () => {
    const r = compareLegacyCounters({ made: 0, missed: 1 }, classifyAll(miss("a", 1), [{ obligation_id: "a", cause: "provider_failure", note: "n", recorded_at: ago(1) }]));
    expect(r.evidence).toMatchObject({ originalDefaults: 1, personalDefaults: 0, exemptedDefaults: 1 });
    expect(r.legacyTreatsAsDefaulter).toBe(true); expect(r.evidenceTreatsAsCurrentPersonalDefaulter).toBe(false);
    expect(r.disagreements.map(d => d.code)).toContain("exempted_miss_still_counted");
  });
  it("a genuine unrecovered personal default: counter and evidence agree", () => {
    const r = compareLegacyCounters({ made: 0, missed: 1 }, classifyAll(miss("a", 1)));
    expect(r.disagreements).toEqual([]); expect(r.evidenceTreatsAsCurrentPersonalDefaulter).toBe(true);
  });
  it("a clean member: no disagreement; no evidence at all: the evidence side is null (unknown), not 'not a defaulter'", () => {
    expect(compareLegacyCounters({ made: 2, missed: 0 }, classifyAll([...paid("a", 1), ...paid("b", 2)])).disagreements).toEqual([]);
    expect(compareLegacyCounters({ made: 0, missed: 0 }, []).evidenceTreatsAsCurrentPersonalDefaulter).toBeNull();
  });
  it("a counter that drifted from the evidence is reported in both directions; duplicates do not double-count", () => {
    const o = classifyAll(miss("a", 1));
    expect(compareLegacyCounters({ made: 0, missed: 2 }, [...o, ...o]).disagreements.map(d => d.code)).toContain("counter_ahead_of_evidence");   // duplicates collapse: 1 original default, not 2
    expect(compareLegacyCounters({ made: 0, missed: 0 }, o).disagreements.map(d => d.code)).toContain("counter_behind_evidence");
  });
  it("the legacy consumers are exactly those listed in the decision document (source characterisation)", () => {
    const p = read("lib/payoutEngine.ts");
    expect(p).toContain("const legacy = (member?.total_contributions_missed ?? 0) > 0;");                        // promotion-on-default trigger (Stage 3B: kept as the default inside promotionApplies)
    expect(p).toMatch(/unless they currently have a missed contribution/);                                 // the comment says "currently"; the code is lifetime-in-group
    expect(read("lib/rules.ts")).toContain("made < MIN_ON_TIME_CONTRIBUTIONS_FOR_EARLY_PAYOUT || missed > 0");   // early payout
    expect(read("lib/rules.ts")).toContain("const madeCount = e ? e.made : (m.total_contributions_made ?? 0);");            // activation ranking consistency
    expect(read("lib/groupBehavior.ts")).toContain("activeMemberships.reduce((sum, m) => sum + (m.total_contributions_missed ?? 0), 0)");   // lifetime Group Behaviour
    const gc = read("lib/groupCycles.ts"); expect(gc).toContain("total_contributions_missed: (member?.total_contributions_missed ?? 0) + 1"); expect(gc).not.toMatch(/total_contributions_missed:[^\n]*- 1/);   // incremented, never decremented
    expect(read("routes/groups.ts")).toContain("consecutive_missed_cycles: 0");                              // a payment resets the removal streak
  });
  it("the comparison is read-only and imported by no module", () => {
    const src = read("lib/legacyCounterComparison.ts"); expect(src).not.toMatch(/supabase|\.insert\(|\.update\(|\.rpc\(/);
    const hits: string[] = []; const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts") && /["']\.\/legacyCounterComparison["']/.test(fs.readFileSync(p, "utf8"))) hits.push(p); } };
    walk(SRC); expect(hits.map(h => h.split("\\").join("/").split("src/").pop()).sort()).toEqual(["lib/intelligenceActivation.ts", "lib/intelligenceEvidenceView.ts"]);   // the read-only admin view, and (Stage 3B Task 7) the readiness evaluation, which decides no member outcome
  });
});

describe("I-06 / FD-02 security events versus personal behaviour (source characterisation)", () => {
  const admin = read("routes/admin.ts");
  it("freeze, unfreeze, risk-flag-created and flag-resolved emit NO behavioural signal; the security events and audit rows remain", () => {
    for (const r of ["ADMIN_ACCOUNT_FROZEN", "ADMIN_ACCOUNT_UNFROZEN", "ADMIN_RISK_FLAG_CREATED", "ADMIN_RISK_FLAG_RESOLVED"]) expect(admin.includes("ruleId: RULES." + r), r).toBe(false);
    expect((admin.match(/FD-02:/g) ?? []).length).toBe(4);
    expect(admin).toContain('eventType: "risk_flag_created"'); expect(admin).toContain("logAdminAction"); expect(admin).toContain("Freeze reason is required");
  });
  it("negative behaviour for a freeze or flag exists only through a confirmed member finding on that subject (attribution subject types)", () => {
    const a = read("lib/attributionAuthority.ts");
    expect(a).toContain('risk_flag: { eventType: "risk_flag_created"'); expect(a).toContain('account_freeze: { eventType: "account_frozen"');
    expect(a).toContain("confirmedAttribution: true");
  });
  it("metrics still count a negative signal by direction (so the removal of the unconditional signal changes the ratios of frozen/flagged members)", () => {
    expect(read("lib/metrics.ts")).toContain("const failureRatio = negativeCount / total");
  });
});

describe("I-07 / I-10 unknown evidence in payout ranking and in the Group Behaviour score", () => {
  const rank = (rows: [string, { groupBehaviorScore: number; contributionConsistency: number; completedContributionHistory: number; trustBand: any }][]) =>
    rankByCriteria(rows.map(([id, c]) => ({ entity: id, criteria: payoutRankCriteria({ ...c, drawKey: [0, 0] as const }) })));
  const coldStartScore = async () => {
    T("accounts").push({ id: "a", owner_id: "u1", owner_type: "user", account_status: "active" });
    await runGroupBehaviorPipeline(); return T("group_behavior_metrics").find(r => r.window_type === "lifetime");
  };
  it("a user with NO group history gets a Group Behaviour score of 0.2 from an unknown cross-group consistency read as perfect (1 - SD of an empty set)", async () => {
    const row = await coldStartScore(); expect(row).toMatchObject({ is_cold_start: true, consistency_across_groups: 1 });
    expect(row.group_behavior_score).toBeCloseTo(0.2, 5);
  });
  it("consistency across groups is also 'perfect' with ONE group (a single data point cannot vary)", async () => {
    T("accounts").push({ id: "a", owner_id: "u1", owner_type: "user", account_status: "active" });
    T("groups").push({ id: "g1", created_by: "x", max_members: 10, payout_order_type: "automatic", contribution_frequency: "weekly", status: "active", current_cycle: 5, migration_checkpoint_id: null });
    T("group_members").push({ id: "m1", group_id: "g1", user_id: "u1", role: "member", status: "active", total_contributions_made: 1, total_contributions_missed: 4, consecutive_on_time: 0, payout_position: 6, payout_collected: false, joined_at: ago(100), left_at: null, removed_at: null });
    await runGroupBehaviorPipeline(); const row = T("group_behavior_metrics").find(r => r.window_type === "lifetime");
    expect(row.consistency_across_groups).toBe(1);          // even with 4 misses in 5 in the only group
  });
  it("ranking: an unknown-with-a-row (cold-start 0.2) outranks measured poor performance (0.1); a MISSING row (read as 0) ranks below measured poor", () => {
    const order = rank([
      ["established-good", { groupBehaviorScore: 0.8, contributionConsistency: 0.9, completedContributionHistory: 10, trustBand: "trusted" }],
      ["new-member-cold-start-row", { groupBehaviorScore: 0.2, contributionConsistency: 0.5, completedContributionHistory: 0, trustBand: "emerging" }],
      ["measured-poor", { groupBehaviorScore: 0.1, contributionConsistency: 0.2, completedContributionHistory: 3, trustBand: "known" }],
      ["established-but-missing-row", { groupBehaviorScore: 0, contributionConsistency: 0.9, completedContributionHistory: 10, trustBand: "trusted" }],
    ]);
    expect(order).toEqual(["established-good", "new-member-cold-start-row", "measured-poor", "established-but-missing-row"]);
  });
  it("Group Behaviour score is the FIRST ranking criterion, so the three unknown defaults decide order before consistency, history or Trust band", () => {
    const c = payoutRankCriteria({ groupBehaviorScore: 0.3, contributionConsistency: 0.4, completedContributionHistory: 5, trustBand: "known", drawKey: [0, 0] });
    expect(c.map(x => x.value).slice(0, 3)).toEqual([0.3, 0.4, 5]);
  });
  it("the three defaults are in the source as characterised: missing score -> 0, missing Trust -> lowest band, no-history consistency -> 0.5 (deliberate, commented)", () => {
    const r = read("lib/rules.ts");
    expect(r).toContain("behaviorMap.get(m.user_id) ?? 0"); expect(r).toContain("scoreToBand(trustMap.get(m.user_id) ?? 0)");
    expect(r).toMatch(/Neutral 0\.5 for a brand-new member[\s\S]{0,400}: 0\.5;/);
    const p = read("lib/payoutEngine.ts"); expect((p.match(/behaviorScoreByUser\.get\(member\.user_id\) \?\? 0/g) ?? []).length).toBe(2);
  });
  it("early-payout candidate ranking and Paid Early Access feed the STREAK, not the ratio, into the same slot (audit N7, still true)", () => {
    const p = read("lib/payoutEngine.ts"); expect((p.match(/contributionConsistency: member\.consecutive_on_time \?\? 0/g) ?? []).length).toBe(2);
  });
});

describe("I-08 the legacy Financial Identity composite", () => {
  const f = read("lib/financialIdentity.ts");
  it("converts each missing input to 0 inside the composite (characterisation)", () => {
    for (const l of ["(trust?.chiuba_trust_score ?? 0) * 100", "(capacity?.capacity_score ?? 0) * 100", "gbmLifetime?.group_behavior_score      ?? 0", ": 0;"]) expect(f, l).toContain(l);
    expect(f).toMatch(/trust: +0\.30,\s*\n\s*behavioral: +0\.25,\s*\n\s*capacity: +0\.25,\s*\n\s*group: +0\.20/);
  });
  it("the composite is read only by operator surfaces and analytics, never by a decision module or a member-facing route", () => {
    const decision = ["lib/rules.ts", "lib/payoutRanking.ts", "lib/payoutEngine.ts", "lib/groupHealth.ts", "lib/groupMembership.ts", "lib/trust.ts", "lib/decisionSnapshots.ts"];
    for (const m of decision) expect(/reputation_strength|identity_class|financial_identities/.test(read(m)), m).toBe(false);
    const memberFacing = read("routes/auth.ts"); expect(memberFacing).not.toMatch(/reputation_strength|identity_class/);
    expect(read("lib/financialIdentityRecord.ts")).toMatch(/label: "legacy/);       // the four-part record labels it legacy
  });
});

describe("FD-01: every consumer of the legacy counters is registered, and each decision is compared with the evidence before any switch", () => {
  const filesReading = (field: string) => { const hits: string[] = []; const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts") && fs.readFileSync(p, "utf8").includes(field)) hits.push(path.relative(SRC, p).split("\\").join("/")); } }; walk(SRC); return hits.sort(); };
  it("the registry is complete: a new file reading a counter fails this test until it is added and classified", () => {
    const registered = LEGACY_COUNTER_CONSUMERS.map(c => c.file).sort();
    const readers = [...new Set([...filesReading("total_contributions_missed"), ...filesReading("consecutive_missed_cycles")])].sort();
    expect(readers.filter(f => !registered.includes(f))).toEqual([]);
    expect(registered.filter(f => !readers.includes(f) && !["routes/groups.ts"].includes(f))).toEqual([]);     // routes/groups.ts is registered for consecutive_on_time/made writes
  });
  it("the decision consumers are exactly payoutEngine and rules; the score consumers groupBehavior and groupHealth; nothing else is a decision", () => {
    expect(LEGACY_COUNTER_CONSUMERS.filter(c => c.use === "decision").map(c => c.file).sort()).toEqual(["lib/payoutEngine.ts", "lib/rules.ts"]);
    expect(LEGACY_COUNTER_CONSUMERS.filter(c => c.use === "score").map(c => c.file).sort()).toEqual(["lib/groupBehavior.ts", "lib/groupHealth.ts"]);
  });
  const rec = () => { const m = miss("a", 1); return [...m, ev({ event_type: "recovered", from_status: "missed", to_status: "recovered", payment_at_ledger: ago(15), recovers_seq: m[1].seq, obligation_id: "a", cycle_number: 1 })]; };
  it("a clean member agrees on every decision and is safely equivalent", () => {
    const d = compareDecisions({ made: 3, missed: 0, consecutiveMissed: 0 }, classifyAll([...paid("a", 1), ...paid("b", 2), ...paid("c", 3)]));
    expect(d).toMatchObject({ divergences: [], safeEquivalence: true, removal: { equivalent: true }, promotion: { equivalent: true }, earlyPayoutCleanHistory: { equivalent: true } });
  });
  it("a recovered miss: removal and promotion would differ (counter blocks, evidence shows nothing unpaid)", () => {
    const d = compareDecisions({ made: 3, missed: 1, consecutiveMissed: 0 }, classifyAll([...rec(), ...paid("b", 2), ...paid("c", 3)]));
    expect(d.promotion).toMatchObject({ legacy: true, evidence: false, equivalent: false }); expect(d.earlyPayoutCleanHistory.legacy).toBe(true);
    expect(d.safeEquivalence).toBe(false);
  });
  it("an exempted miss counted by the counter streak: the counter would remove the member, the evidence would not", () => {
    const ob = [...miss("a", 1), ...miss("b", 2)];
    const d = compareDecisions({ made: 0, missed: 2, consecutiveMissed: 2 }, classifyAll(ob, [{ obligation_id: "a", cause: "provider_failure", note: "n", recorded_at: ago(1) }, { obligation_id: "b", cause: "provider_failure", note: "n", recorded_at: ago(1) }]));
    expect(d.removal).toMatchObject({ legacy: true, evidence: false, equivalent: false }); expect(d.divergences.join(" ")).toMatch(/removal: the counter would remove/);
  });
  it("two genuine unrecovered personal defaults agree on removal; unknown evidence is null and never 'safe'", () => {
    expect(compareDecisions({ made: 0, missed: 2, consecutiveMissed: 2 }, classifyAll([...miss("a", 1), ...miss("b", 2)])).removal).toMatchObject({ legacy: true, evidence: true, equivalent: true });
    const u = compareDecisions({ made: 0, missed: 0, consecutiveMissed: 0 }, []); expect(u).toMatchObject({ removal: { evidence: null, equivalent: null }, safeEquivalence: false });
  });
  it("the summary says how many members each decision would change and never reports safe on unknown evidence", () => {
    const a = compareDecisions({ made: 3, missed: 0 }, classifyAll([...paid("a", 1), ...paid("b", 2), ...paid("c", 3)]));
    const b = compareDecisions({ made: 3, missed: 1 }, classifyAll([...rec(), ...paid("b", 2), ...paid("c", 3)]));
    const u = compareDecisions({ made: 0, missed: 0 }, []);
    expect(equivalenceSummary([a, b])).toMatchObject({ members: 2, wouldChange: { promotion: 1 }, safeToSwitch: false });
    expect(equivalenceSummary([a])).toMatchObject({ safeToSwitch: true }); expect(equivalenceSummary([a, u]).safeToSwitch).toBe(false); expect(equivalenceSummary([]).safeToSwitch).toBe(false);
  });
  it("the comparison reaches the admin user view per group and reads like the decisions do (counters from group_members, evidence from the log)", async () => {
    T("accounts").push({ id: "a", owner_id: "u1", owner_type: "user", account_status: "active" });
    T("group_members").push({ id: "m1", group_id: "g1", user_id: "u1", role: "member", status: "active", total_contributions_made: 3, total_contributions_missed: 1, consecutive_missed_cycles: 0 });
    for (const e of [...rec(), ...paid("b", 2), ...paid("c", 3)]) T("group_obligation_events").push(e);
    const v: any = await buildUserIntelligenceView("u1");
    expect(v.legacyCounterDecisions).toMatchObject({ available: true, data: { summary: { members: 1, wouldChange: { promotion: 1 }, safeToSwitch: false } } });
    expect(v.legacyCounterDecisions.data.perGroup[0]).toMatchObject({ groupId: "g1", comparison: { promotion: { legacy: true, evidence: false } } });
  });
  it("no decision consumer was switched: promotion, early payout, removal and ranking still read the counters", () => {
    expect(read("lib/payoutEngine.ts")).toContain("const legacy = (member?.total_contributions_missed ?? 0) > 0;");   // Stage 3B: legacy remains the default; a consumer switches only via its own env switch (tests/intelligence/stage3b-assessment)
    expect(read("lib/rules.ts")).toContain("made < MIN_ON_TIME_CONTRIBUTIONS_FOR_EARLY_PAYOUT || missed > 0");
    expect(read("lib/groupCycles.ts")).toContain("let removalCount = newMissCount;");
    for (const f of ["lib/payoutEngine.ts", "lib/rules.ts", "lib/groupCycles.ts", "lib/groupBehavior.ts", "lib/groupHealth.ts"]) expect(read(f).includes("legacyCounterComparison"), f).toBe(false);
  });
});

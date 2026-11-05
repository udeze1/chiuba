import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3B R3: the evidence-first / counter-fallback resolver. ISOLATED (verification levels 1-2): pure functions over classified obligations. It is NOT wired into any consumer.
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
import { resolveObligations, OBLIGATION_RESOLVER_VERSION } from "../../src/lib/obligationResolver";
import { classifyAll, type ObligationEventRow } from "../../src/lib/obligationClassification";

let seq = 0;
const ago = (d: number) => new Date(Date.now() - d * 86400000).toISOString();
const ev = (o: Partial<ObligationEventRow> & { event_type: string; obligation_id: string; cycle_number: number; dueAgo?: number }): ObligationEventRow => {
  const { dueAgo = 30, ...rest } = o as any;
  return { seq: ++seq, group_id: "g1", member_id: "m1", user_id: "u1", provenance: "live", from_status: null, to_status: null, due_at: ago(dueAgo), grace_ends_at: ago(dueAgo - 3), payment_at_ledger: null, transaction_id: null, recovers_seq: null, detail: {}, ...rest };
};
type Kind = "on_time" | "missed" | "recovered" | "pending" | "baseline_missed" | "baseline_recovered" | "baseline_paid";
const obligation = (id: string, cycle: number, dueAgo: number, kind: Kind): ObligationEventRow[] => {
  const k = { obligation_id: id, cycle_number: cycle, dueAgo };
  if (kind === "baseline_missed") return [ev({ ...k, event_type: "baseline", provenance: "baseline", to_status: "missed" })];
  if (kind === "baseline_recovered") return [ev({ ...k, event_type: "baseline", provenance: "baseline", to_status: "recovered" })];
  if (kind === "baseline_paid") return [ev({ ...k, event_type: "baseline", provenance: "baseline", to_status: "paid_on_time" })];
  const o = ev({ ...k, event_type: "opened", to_status: "pending" });
  if (kind === "pending") return [o];
  if (kind === "on_time") return [o, ev({ ...k, event_type: "paid", from_status: "pending", to_status: "paid_on_time", payment_at_ledger: ago(dueAgo) })];
  const m = ev({ ...k, event_type: "missed", from_status: "pending", to_status: "missed" });
  if (kind === "missed") return [o, m];
  return [o, m, ev({ ...k, event_type: "recovered", from_status: "missed", to_status: "recovered", payment_at_ledger: ago(dueAgo - 6), recovers_seq: m.seq })];
};
const classify = (specs: [string, number, number, Kind][], exemptions: any[] = []) => classifyAll(specs.flatMap(([id, c, d, k]) => obligation(id, c, d, k)), exemptions);
// the six-obligation example: 4 on time / recovered paid, 3 original defaults (o2 missed-unrecovered... see below)
const SIX = (): [string, number, number, Kind][] => [["o1", 1, 40, "on_time"], ["o2", 2, 30, "missed"], ["o3", 3, 15, "on_time"], ["o4", 4, 12, "recovered"], ["o5", 5, 8, "missed"], ["o6", 6, 3, "on_time"]];

describe("the evidence is used when it is reliable, and exactly one source is ever used", () => {
  it("six obligations, counters 4 made / 3 missed: the evidence answers, every obligation once, and the legacy 7 attempts are NOT reported as an obligation count", () => {
    const r = resolveObligations({ counters: { made: 4, missed: 3, consecutiveMissed: 0 }, evidence: classify(SIX()) });
    expect(r).toMatchObject({ version: OBLIGATION_RESOLVER_VERSION, source: "evidence", reason: "evidence_corroborated_by_counters", sufficiency: { corroboration: "corroborated", meetsFloor: true } });
    expect(r.obligations).toMatchObject({ total: 6, decided: 6, fulfilled: 4, recovered: 1, originalDefaults: 3, unrecoveredNow: 2 });
    expect(r.legacyAttempts).toBeNull();                                  // the 7-attempt figure exists only under the counters source
    expect(r.answers).toMatchObject({ anyDefaultEver: true, currentPersonalDefault: true, consecutiveUnrecoveredDefaults: 0 });   // the last obligation (o6) was paid, so no trailing run
    expect(r.informational.counters).toEqual({ made: 4, missed: 3, consecutiveMissed: 0 });
  });
  it("a recovered miss keeps the original default and is not a current default; the obligation is not duplicated", () => {
    const r = resolveObligations({ counters: { made: 3, missed: 1 }, evidence: classify([["a", 1, 30, "on_time"], ["b", 2, 20, "recovered"], ["c", 3, 10, "on_time"]]) });
    expect(r.source).toBe("evidence"); expect(r.obligations).toMatchObject({ total: 3, originalDefaults: 1, recovered: 1, unrecoveredNow: 0 });
    expect(r.answers).toMatchObject({ anyDefaultEver: true, currentPersonalDefault: false });
  });
  it("an approved exemption removes the personal default but not the original one", () => {
    const r = resolveObligations({ counters: { made: 0, missed: 1 }, evidence: classify([["a", 1, 30, "missed"]], [{ obligation_id: "a", cause: "provider_failure", note: "n", recorded_at: ago(1) }]) });
    expect(r.source).toBe("evidence"); expect(r.obligations).toMatchObject({ originalDefaults: 1, personalDefaults: 0, exemptedDefaults: 1, unrecoveredNow: 0 }); expect(r.answers).toMatchObject({ anyDefaultEver: true, currentPersonalDefault: false });
  });
  it("a baseline-recovered obligation (R1) is a recovered original default through the resolver too", () => {
    const r = resolveObligations({ counters: { made: 1, missed: 1 }, evidence: classify([["a", 1, 30, "baseline_recovered"]]) });
    expect(r.source).toBe("evidence"); expect(r.obligations).toMatchObject({ total: 1, recovered: 1, originalDefaults: 1 }); expect(r.sufficiency).toMatchObject({ baselineOnly: 1, liveBacked: 0, meetsFloor: false });
  });
  it("duplicated obligations in the input are counted once", () => {
    const e = classify(SIX()); const r = resolveObligations({ counters: null, evidence: [...e, ...e] });
    expect(r.obligations?.total).toBe(6); expect(r.sufficiency.evidenceObligations).toBe(6);
  });
  it("evidence with no counters supplied is used and labelled evidence_only; a counter LOWER than the evidence (a lost update) lets the evidence answer and is labelled evidence_ahead", () => {
    expect(resolveObligations({ counters: null, evidence: classify(SIX()) })).toMatchObject({ source: "evidence", reason: "evidence_only", sufficiency: { corroboration: "no_counters" } });
    expect(resolveObligations({ counters: { made: 4, missed: 1 }, evidence: classify(SIX()) })).toMatchObject({ source: "evidence", reason: "evidence_knows_more_misses_than_the_counters", sufficiency: { corroboration: "evidence_ahead" } });
  });
});

describe("the counters are used only when the evidence cannot answer, and a recorded miss is never lost", () => {
  it("evidence unavailable (null): counters, with the reason; nothing from the evidence is invented", () => {
    const r = resolveObligations({ counters: { made: 5, missed: 2, consecutiveMissed: 1 }, evidence: null });
    expect(r).toMatchObject({ source: "counters", legacyAttempts: 7, obligations: null, answers: { anyDefaultEver: true, currentPersonalDefault: null, consecutiveUnrecoveredDefaults: 1 } });
    expect(r.reason).toMatch(/evidence_unavailable/); expect(r.informational.evidenceOriginalDefaults).toBeNull();
  });
  it("evidence empty, or only pending / unknown-timing obligations: counters (the evidence knows nothing decided)", () => {
    const empty = resolveObligations({ counters: { made: 1, missed: 0 }, evidence: [] });
    expect(empty.source).toBe("counters"); expect(empty.reason).toMatch(/^no_evidence: the log holds no obligation/);       // the reason says WHY, distinct from 'undecided'
    const r = resolveObligations({ counters: { made: 0, missed: 0 }, evidence: classify([["a", 1, 5, "pending"], ["b", 2, 4, "pending"]]) });
    expect(r).toMatchObject({ source: "counters", sufficiency: { decided: 0, undecided: 2 } }); expect(r.reason).toMatch(/evidence_undecided/);
  });
  it("the counters record MORE misses than the evidence knows: counters win, so a recorded miss is never discarded (missing evidence is not favourable)", () => {
    const r = resolveObligations({ counters: { made: 2, missed: 5 }, evidence: classify([["a", 1, 30, "on_time"], ["b", 2, 20, "on_time"], ["c", 3, 10, "missed"]]) });
    expect(r).toMatchObject({ source: "counters", sufficiency: { corroboration: "evidence_incomplete" }, answers: { anyDefaultEver: true } }); expect(r.reason).toMatch(/a recorded miss is never discarded/);
    expect(r.informational.evidenceOriginalDefaults).toBe(1);
  });
  it("no evidence and no counters: UNAVAILABLE - every answer is null, never 'clean'", () => {
    const r = resolveObligations({ counters: null, evidence: null });
    expect(r).toMatchObject({ source: "unavailable", answers: { anyDefaultEver: null, currentPersonalDefault: null, consecutiveUnrecoveredDefaults: null }, legacyAttempts: null, obligations: null });
    expect(resolveObligations({ counters: null, evidence: [] }).source).toBe("unavailable");
  });
  it("zero counters with a missed-looking evidence set is not hidden: evidence shows the miss (evidence_ahead)", () => {
    const r = resolveObligations({ counters: { made: 0, missed: 0 }, evidence: classify([["a", 1, 30, "missed"]]) });
    expect(r).toMatchObject({ source: "evidence", answers: { anyDefaultEver: true, currentPersonalDefault: true } });
  });
});

describe("sufficiency is exposed and never overstated", () => {
  it("reports the floor, decided / undecided, baseline-only and live-backed counts", () => {
    const r = resolveObligations({ counters: { made: 1, missed: 1 }, evidence: classify([["a", 1, 30, "baseline_missed"], ["b", 2, 20, "on_time"], ["c", 3, 5, "pending"]]) });
    expect(r.sufficiency).toMatchObject({ evidenceObligations: 3, decided: 2, undecided: 1, baselineOnly: 1, liveBacked: 2, floor: 3, meetsFloor: false });
    expect(r.notes.join(" ")).toMatch(/baseline snapshot/); expect(r.notes.join(" ")).toMatch(/fewer than 3 decided/);
  });
  it("the inputs are never modified, and the same inputs always give the same output", () => {
    const e = classify(SIX()); const c = { made: 4, missed: 3 }; const snapshot = JSON.stringify([e, c]);
    const a = resolveObligations({ counters: c, evidence: e }); const b = resolveObligations({ counters: c, evidence: e });
    expect(JSON.stringify([e, c])).toBe(snapshot); expect(a).toEqual(b);
  });
  it("the removal-style answer follows the trailing run of unrecovered PERSONAL defaults, and an exempted miss breaks it", () => {
    const two = classify([["a", 1, 30, "missed"], ["b", 2, 20, "missed"]]);
    expect(resolveObligations({ counters: { made: 0, missed: 2, consecutiveMissed: 2 }, evidence: two }).answers.consecutiveUnrecoveredDefaults).toBe(2);
    const ex = classify([["a", 1, 30, "missed"], ["b", 2, 20, "missed"]], [{ obligation_id: "b", cause: "provider_failure", note: "n", recorded_at: ago(1) }]);
    expect(resolveObligations({ counters: { made: 0, missed: 2, consecutiveMissed: 2 }, evidence: ex }).answers.consecutiveUnrecoveredDefaults).toBe(0);
  });
});

describe("not wired", () => {
  it("only the shared gateway imports the resolver; it changes no consumer, counter or rule by default (Stage 3B Part A)", () => {
    const root = path.join(__dirname, "..", "..", "src"); const hits: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts") && /["']\.\/obligationResolver["']/.test(fs.readFileSync(p, "utf8"))) hits.push(path.relative(root, p)); } };
    walk(root); expect(hits.map(h => h.split(path.sep).join("/"))).toEqual(["lib/obligationAssessment.ts"]);
    const src = fs.readFileSync(path.join(root, "lib", "obligationResolver.ts"), "utf8"); expect(src).not.toMatch(/supabase|\.insert\(|\.update\(|\.rpc\(/);
  });
});

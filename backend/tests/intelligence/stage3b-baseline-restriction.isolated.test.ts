import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3B C (founder decision): baseline-only evidence cannot independently justify a NEW adverse customer decision (removal, ranking penalty, adverse promotion, early-payout restriction).
// It stays visible; insufficient or uncertain evidence stays Unknown; historical data is never erased. ISOLATED, pure.
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
import { classifyAll, type ObligationEventRow } from "../../src/lib/obligationClassification";
import { resolveObligations, isAdverseQualified } from "../../src/lib/obligationResolver";
import { decideFromResolved, effectiveCountersFromResolved, observe } from "../../src/lib/obligationAssessment";

let seq = 0; const ago = (d: number) => new Date(Date.now() - d * 86400000).toISOString();
const ev = (o: any): ObligationEventRow => { const { dueAgo = 30, ...r } = o; return { seq: ++seq, group_id: "g1", member_id: "m", user_id: "u1", provenance: "live", from_status: null, to_status: null, due_at: ago(dueAgo), grace_ends_at: ago(dueAgo - 3), payment_at_ledger: null, transaction_id: null, recovers_seq: null, occurred_at: ago(dueAgo), detail: null, ...r } as ObligationEventRow; };
type K = "paid" | "live_missed" | "baseline_missed" | "baseline_paid" | "live_recovered" | "baseline_recovered" | "live_missed_flagged";
const ob = (id: string, cycle: number, dueAgo: number, kind: K): ObligationEventRow[] => {
  const k = { obligation_id: id, cycle_number: cycle, dueAgo };
  if (kind === "baseline_missed") return [ev({ ...k, event_type: "baseline", provenance: "baseline", to_status: "missed" })];
  if (kind === "baseline_paid") return [ev({ ...k, event_type: "baseline", provenance: "baseline", to_status: "paid_on_time", payment_at_ledger: ago(dueAgo) })];
  if (kind === "baseline_recovered") return [ev({ ...k, event_type: "baseline", provenance: "baseline", to_status: "recovered" })];
  const o = ev({ ...k, event_type: "opened", to_status: "pending" });
  if (kind === "paid") return [o, ev({ ...k, event_type: "paid", from_status: "pending", to_status: "paid_on_time", payment_at_ledger: ago(dueAgo) })];
  const m = ev({ ...k, event_type: "missed", from_status: "pending", to_status: "missed", detail: kind === "live_missed_flagged" ? { validation: ["amount_mismatch"] } : null });
  if (kind === "live_recovered") return [o, m, ev({ ...k, event_type: "recovered", from_status: "missed", to_status: "recovered", payment_at_ledger: ago(dueAgo - 6), recovers_seq: m.seq })];
  return [o, m];
};
const cls = (specs: [string, K][], ex: any[] = []) => classifyAll(specs.flatMap(([id, k], i) => ob(id, i + 1, 100 - i * 10, k)), ex);
const resolve = (specs: [string, K][], counters: { made: number; missed: number; consecutiveMissed?: number } | null, ex: any[] = []) => resolveObligations({ counters, evidence: cls(specs, ex) });
const BASE3: [string, K][] = [["a", "baseline_paid"], ["b", "baseline_paid"]];

describe("classification: what each miss rests on", () => {
  it("a baseline missed row is baseline-based, a live missed event is dated, a snapshot 'recovered' is baseline-based, no miss is null", () => {
    const c = cls([["a", "baseline_missed"], ["b", "live_missed"], ["c", "baseline_recovered"], ["d", "paid"]]);
    expect(c.map(x => x.missBasis)).toEqual(["baseline", "dated", "baseline", null]);
  });
  it("qualified = dated + personal + unrecovered + no uncertainty flag", () => {
    const c = cls([["a", "baseline_missed"], ["b", "live_missed"], ["c", "live_missed_flagged"], ["d", "live_recovered"]]);
    expect(c.map(isAdverseQualified)).toEqual([false, true, false, false]);
  });
});

describe("baseline-only evidence cannot create a NEW adverse decision (it stays visible)", () => {
  const r = resolve([...BASE3, ["c", "baseline_missed"]], { made: 2, missed: 0 });   // evidence knows a miss the counters do not (evidence ahead), all undated
  it("the resolver still SHOWS the baseline default (visibility) and counts it as baseline-only", () => {
    expect(r.source).toBe("evidence"); expect(r.reason).toBe("evidence_knows_more_misses_than_the_counters"); expect(r.obligations).toMatchObject({ unrecoveredNow: 1, adverseQualified: 0, adverseBaselineOnly: 1, adverseUncertain: 0 });
    expect(r.answers.currentPersonalDefault).toBe(true);
  });
  it("promotion: legacy (missed = 0) did not promote past the recipient; baseline-only evidence is Unknown, not yes", () => {
    const d = decideFromResolved("promotion", r, { legacyAdverse: false }); expect(d.decision).toBe("unknown"); expect(d.detail.downgraded).toMatch(/baseline-only/);
  });
  it("removal: a run of baseline-only defaults does not remove anyone new", () => {
    const rr = resolve([["a", "baseline_paid"], ["b", "baseline_missed"], ["c", "baseline_missed"]], { made: 1, missed: 0, consecutiveMissed: 0 });
    expect(rr.answers.consecutiveUnrecoveredDefaults).toBe(2); expect(rr.answers.consecutiveQualifiedDefaults).toBe(0);
    expect(decideFromResolved("removal", rr, { legacyAdverse: false }).decision).toBe("unknown");
    expect(effectiveCountersFromResolved(rr, { made: 1, missed: 0, consecutiveMissed: 0 }).consecutiveMissed).toBe(0);
  });
  it("early payout: no NEW restriction; Unknown keeps the legacy outcome in the consumer", () => {
    expect(decideFromResolved("early_payout", r, { legacyAdverse: false }).decision).toBe("unknown");
  });
  it("ranking / behaviour / health counters: baseline-only unrecovered defaults add NO missed beyond what the legacy counter already counted", () => {
    expect(effectiveCountersFromResolved(r, { made: 2, missed: 0 })).toMatchObject({ missed: 0 });                 // legacy counted none -> none added
    expect(effectiveCountersFromResolved(r, { made: 2, missed: 1 })).toMatchObject({ missed: 1 });                 // legacy counted one -> that one stays (no worse, no better)
    expect(effectiveCountersFromResolved(r, { made: 2, missed: 5 })).toMatchObject({ missed: 1 });                 // never more than the evidence shows
  });
  it("it is NOT hidden or erased: where the legacy rule already decided adversely, the decision stands and the baseline default is still reported", () => {
    expect(decideFromResolved("promotion", r, { legacyAdverse: true }).decision).toBe("yes"); expect(r.obligations!.originalDefaults).toBe(1);
  });
  it("observe(): the comparison treats the legacy outcome as already decided", () => {
    expect(observe("promotion", "no", r, {}).resolver).toBe("unknown"); expect(observe("promotion", "yes", r, {}).resolver).toBe("yes");
  });
});

describe("live-backed (dated, certain) evidence MAY justify an adverse decision", () => {
  it("one dated unrecovered default: qualified; promotion and early-payout restriction apply; effective missed counts it fully even if legacy did not", () => {
    const r = resolve([...BASE3, ["c", "live_missed"]], { made: 2, missed: 1 });
    expect(r.obligations).toMatchObject({ adverseQualified: 1, adverseBaselineOnly: 0 });
    expect(decideFromResolved("promotion", r, { legacyAdverse: false }).decision).toBe("yes");
    expect(decideFromResolved("early_payout", r, { legacyAdverse: false }).decision).toBe("yes");
    expect(effectiveCountersFromResolved(r, { made: 2, missed: 0 }).missed).toBe(1);
  });
  it("removal needs a trailing run of QUALIFIED defaults: two dated -> yes", () => {
    const r = resolve([...BASE3, ["c", "live_missed"], ["d", "live_missed"]], { made: 2, missed: 2, consecutiveMissed: 2 });
    expect(r.answers.consecutiveQualifiedDefaults).toBe(2); expect(decideFromResolved("removal", r, { legacyAdverse: false }).decision).toBe("yes");
  });
});

describe("mixed, recovered, exempt, provider-caused and conflicting evidence", () => {
  it("mixed (one baseline-only + one dated): only the dated one is qualified; the run for removal stops at the baseline-only one", () => {
    const r = resolve([["a", "baseline_paid"], ["b", "baseline_missed"], ["c", "live_missed"]], { made: 1, missed: 1, consecutiveMissed: 1 });
    expect(r.obligations).toMatchObject({ adverseQualified: 1, adverseBaselineOnly: 1 }); expect(r.answers.consecutiveUnrecoveredDefaults).toBe(2); expect(r.answers.consecutiveQualifiedDefaults).toBe(1);
    expect(decideFromResolved("removal", r, { legacyAdverse: false }).decision).toBe("unknown");   // 2 unrecovered, but only 1 qualified, and legacy was at 1
    expect(effectiveCountersFromResolved(r, { made: 1, missed: 1, consecutiveMissed: 1 }).consecutiveMissed).toBe(1);   // no worse than the legacy streak
  });
  it("recovered (dated or snapshot) is history, never a current adverse basis; the original miss stays", () => {
    for (const kind of ["live_recovered", "baseline_recovered"] as K[]) {
      const r = resolve([...BASE3, ["c", kind]], { made: 3, missed: 1 }); expect(r.obligations).toMatchObject({ unrecoveredNow: 0, adverseQualified: 0, originalDefaults: 1, recovered: 1 });
      expect(decideFromResolved("promotion", r, { legacyAdverse: true }).decision).toBe("no"); expect(decideFromResolved("early_payout", r, { legacyAdverse: true }).decision).toBe("no");
    }
  });
  it("exempt / provider-caused (confirmed exemption): not a personal default, so never adverse, whatever its basis", () => {
    for (const kind of ["live_missed", "baseline_missed"] as K[]) {
      const r = resolve([...BASE3, ["c", kind]], { made: 2, missed: 1 }, [{ obligation_id: "c", cause: "provider_failure", note: "n", recorded_at: ago(1) }]);
      expect(r.obligations).toMatchObject({ unrecoveredNow: 0, exemptedDefaults: 1, originalDefaults: 1 }); expect(decideFromResolved("promotion", r, { legacyAdverse: false }).decision).toBe("no");
    }
  });
  it("uncertain cause or obligation (a validation flag on a DATED miss): not qualified, reported as uncertain, Unknown not yes", () => {
    const r = resolve([...BASE3, ["c", "live_missed_flagged"]], { made: 2, missed: 0 });
    expect(r.obligations).toMatchObject({ adverseQualified: 0, adverseUncertain: 1 }); expect(decideFromResolved("promotion", r, { legacyAdverse: false }).decision).toBe("unknown");
  });
  it("conflicting evidence - counters hold MORE misses than the evidence: the counters win (nothing lost) and no evidence-based adverse change is made", () => {
    const r = resolve([...BASE3, ["c", "live_missed"]], { made: 2, missed: 4 }); expect(r.source).toBe("counters"); expect(r.reason).toMatch(/evidence_incomplete/);
    expect(effectiveCountersFromResolved(r, { made: 2, missed: 4 })).toMatchObject({ missed: 4, source: "counters" });
  });
  it("insufficient evidence stays Unknown: nothing decided and no counters -> unavailable, never clean", () => {
    const r = resolveObligations({ counters: null, evidence: [] }); expect(r.source).toBe("unavailable"); expect(decideFromResolved("promotion", r).decision).toBe("unknown"); expect(decideFromResolved("removal", r).decision).toBe("unknown");
  });
  it("evidence is never erased: baseline rows still feed originalDefaults, recovered, fulfilled", () => {
    const r = resolve([["a", "baseline_paid"], ["b", "baseline_missed"], ["c", "baseline_recovered"]], { made: 2, missed: 2 });
    expect(r.obligations).toMatchObject({ total: 3, originalDefaults: 2, recovered: 1, unrecoveredNow: 1 }); expect(r.sufficiency.baselineOnly).toBe(3);
  });
});

describe("source guards: consumers apply the rule", () => {
  const src = (p: string) => fs.readFileSync(path.join(__dirname, "..", "..", "src", p), "utf8");
  it("early payout and promotion pass the legacy outcome and keep it on Unknown", () => {
    expect(src("lib/rules.ts")).toContain('decideFromResolved("early_payout", resolved, { legacyAdverse: blockEarly })'); expect(src("lib/rules.ts")).toContain(": blockEarly; }");
    expect(src("lib/payoutEngine.ts")).toContain('decideFromResolved("promotion", resolved, { legacyAdverse: legacy })'); expect(src("lib/payoutEngine.ts")).toContain("d === \"no\" ? false : legacy");
  });
  it("the baseline records are not touched: no write/delete in the assessment or resolver", () => {
    for (const f of ["lib/obligationAssessment.ts", "lib/obligationResolver.ts"]) expect(/\.(insert|update|delete|upsert)\(/.test(src(f)), f).toBe(false);
  });
});

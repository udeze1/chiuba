import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Follow-up: post-payout obligation performance. ISOLATED (verification level 2): real classification over constructed evidence events, pure computation, and a fake-database loader.
// Nothing here is local-database-engine, Chiuba-dev or production verification.
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
import { computePostPayoutPerformance, loadPostPayoutPerformance, resolveRotationRange, summariseForSnapshot } from "../../src/lib/postPayoutPerformance";
import { classifyAll, type ObligationEventRow } from "../../src/lib/obligationClassification";
import { db, resetAll } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
let seq = 0;
const NOW = new Date("2026-12-31T00:00:00Z");
const day = (d: number) => `2026-11-${String(d).padStart(2, "0")}T08:00:00Z`;
const grace = (d: number) => day(d + 3);
const ev = (o: Partial<ObligationEventRow> & { event_type: string; obligation_id: string; cycle_number: number; due: string }): ObligationEventRow => {
  const { due, ...rest } = o as any;
  return { seq: ++seq, group_id: "g1", member_id: "m1", user_id: "u1", provenance: "live", from_status: null, to_status: null, due_at: due, grace_ends_at: new Date(new Date(due).getTime() + 3 * 86400000).toISOString(), payment_at_ledger: null, transaction_id: null, recovers_seq: null, detail: {}, ...rest };
};
type Kind = "on_time" | "late" | "missed" | "recovered" | "pending";
const obligation = (id: string, cycle: number, dueDay: number, kind: Kind): ObligationEventRow[] => {
  const due = day(dueDay); const o = ev({ event_type: "opened", to_status: "pending", obligation_id: id, cycle_number: cycle, due });
  if (kind === "pending") return [o];
  if (kind === "on_time") return [o, ev({ event_type: "paid", from_status: "pending", to_status: "paid_on_time", payment_at_ledger: due, obligation_id: id, cycle_number: cycle, due })];
  if (kind === "late") return [o, ev({ event_type: "paid", from_status: "pending", to_status: "paid_late", payment_at_ledger: day(dueDay + 1), obligation_id: id, cycle_number: cycle, due })];
  const m = ev({ event_type: "missed", from_status: "pending", to_status: "missed", obligation_id: id, cycle_number: cycle, due });
  if (kind === "missed") return [o, m];
  return [o, m, ev({ event_type: "recovered", from_status: "missed", to_status: "recovered", payment_at_ledger: day(dueDay + 6), recovers_seq: m.seq, obligation_id: id, cycle_number: cycle, due })];
};
const classify = (specs: [string, number, number, Kind][]) => classifyAll(specs.flatMap(([id, c, d, k]) => obligation(id, c, d, k)));
const PAYOUT = { at: day(10), source: "ledger_entry_time" as const, transactionId: "tx1" };
beforeEach(() => { seq = 0; resetAll(); });

describe("the payout instant splits obligations (not the cycle number)", () => {
  it("obligations due at or before the payout are pre-payout; only those due after are post-payout", () => {
    const r = computePostPayoutPerformance({ payout: PAYOUT, now: NOW, obligations: classify([["a", 1, 3, "on_time"], ["b", 2, 10, "on_time"], ["c", 3, 17, "on_time"], ["d", 4, 24, "on_time"]]) });
    expect(r.pre.due).toBe(2); expect(r.post.due).toBe(2); expect(r.pre.obligationIds).toEqual(["a", "b"]); expect(r.post.obligationIds).toEqual(["c", "d"]);
  });
  it("a payment made before the payout against an obligation due after it counts as post-payout (by due date), and one paid after for an obligation due before stays pre-payout", () => {
    const early = [...obligation("x", 5, 20, "pending"), ev({ event_type: "paid", from_status: "pending", to_status: "paid_early", payment_at_ledger: day(5), obligation_id: "x", cycle_number: 5, due: day(20) })];
    const lateBefore = obligation("y", 2, 8, "late");
    const r = computePostPayoutPerformance({ payout: PAYOUT, now: NOW, obligations: classifyAll([...early, ...lateBefore]) });
    expect(r.post.obligationIds).toEqual(["x"]); expect(r.post.onTimeOrEarly).toBe(1); expect(r.pre.obligationIds).toEqual(["y"]); expect(r.pre.lateWithinGrace).toBe(1);
  });
  it("pre and post are kept apart: pre-payout misses never appear in the post-payout bucket", () => {
    const r = computePostPayoutPerformance({ payout: PAYOUT, now: NOW, obligations: classify([["a", 1, 3, "missed"], ["b", 2, 6, "recovered"], ["c", 3, 17, "on_time"], ["d", 4, 24, "on_time"], ["e", 5, 28, "on_time"]]) });
    expect(r.pre).toMatchObject({ missed: 1, recovered: 1 }); expect(r.post).toMatchObject({ missed: 0, recovered: 0, onTimeOrEarly: 3 });
  });
});

describe("post-payout outcomes", () => {
  const specs: [string, number, number, Kind][] = [["a", 1, 3, "on_time"], ["p1", 2, 17, "on_time"], ["p2", 3, 20, "late"], ["p3", 4, 22, "missed"], ["p4", 5, 24, "recovered"]];
  it("counts on-time, late, missed, recovered and outstanding after the payout", () => {
    const r = computePostPayoutPerformance({ payout: PAYOUT, now: NOW, obligations: classify(specs) });
    expect(r.post).toMatchObject({ due: 4, onTimeOrEarly: 1, lateWithinGrace: 1, missed: 1, recovered: 1, outstanding: 1, inFlight: 0 });
    expect(r.completedRemaining).toBe(false);
    expect(r.rates.postFulfilled).toMatchObject({ numerator: 3, denominator: 4, value: 0.75, unknown: false });
    expect(r.interpretation).toMatch(/remain unpaid/);
  });
  it("a recovered obligation counts as fulfilled but keeps its original miss visible", () => {
    const r = computePostPayoutPerformance({ payout: PAYOUT, now: NOW, obligations: classify([["p1", 2, 17, "recovered"], ["p2", 3, 20, "on_time"], ["p3", 4, 22, "on_time"]]) });
    expect(r.post).toMatchObject({ recovered: 1, personalDefaults: 1, outstanding: 0 }); expect(r.completedRemaining).toBe(true);
  });
  it("all remaining obligations paid => completedRemaining true", () => {
    expect(computePostPayoutPerformance({ payout: PAYOUT, now: NOW, obligations: classify([["a", 2, 17, "on_time"], ["b", 3, 20, "late"], ["c", 4, 22, "on_time"]]) }).completedRemaining).toBe(true);
  });
  it("an obligation not yet decided or not yet due is neither paid nor missed, and completion stays undetermined (null)", () => {
    const r = computePostPayoutPerformance({ payout: PAYOUT, now: new Date("2026-11-15T00:00:00Z"), obligations: classify([["a", 2, 12, "on_time"], ["b", 3, 20, "pending"], ["c", 4, 14, "pending"]]) });
    expect(r.post).toMatchObject({ notYetDue: 1, awaitingDecision: 1, outstanding: 0 }); expect(r.completedRemaining).toBeNull();
  });
  it("an exempted miss is not a personal default but the original miss stays", () => {
    const events = obligation("p1", 2, 17, "missed");
    const classified = classifyAll(events, [{ obligation_id: "p1", cause: "provider_failure", note: "n", recorded_at: day(20) }]);
    const r = computePostPayoutPerformance({ payout: PAYOUT, now: NOW, obligations: classified });
    expect(r.post.missed).toBe(1); expect(r.post.personalDefaults).toBe(0);
  });
});

describe("unknown is not zero", () => {
  it("nothing due after the payout is reported as nothing to observe: no rate, not a perfect or a failed record", () => {
    const r = computePostPayoutPerformance({ payout: PAYOUT, now: NOW, obligations: classify([["a", 1, 3, "on_time"], ["b", 2, 8, "on_time"]]) });
    expect(r.post.due).toBe(0); expect(r.completedRemaining).toBeNull(); expect(r.rates.postFulfilled.value).toBeNull(); expect(r.interpretation).toMatch(/nothing to observe/);
  });
  it("fewer decided obligations than the evidence floor: counts shown, rates unknown", () => {
    const r = computePostPayoutPerformance({ payout: PAYOUT, now: NOW, obligations: classify([["a", 2, 17, "on_time"], ["b", 3, 20, "on_time"]]) });
    expect(r.sufficient).toBe(false); expect(r.post.onTimeOrEarly).toBe(2); expect(r.rates.postFulfilled).toMatchObject({ value: null, unknown: true, numerator: 2, denominator: 2 });
  });
  it("no verified payout time: the split is unknown and nothing is put in either bucket", () => {
    const r = computePostPayoutPerformance({ payout: { at: null, source: "unknown" }, now: NOW, obligations: classify([["a", 2, 17, "missed"], ["b", 3, 20, "on_time"]]) });
    expect(r.split).toBe("unknown"); expect(r.pre.due + r.post.due).toBe(0); expect(r.completedRemaining).toBeNull(); expect(r.rates.postFulfilled.value).toBeNull();
  });
  it("an obligation with no due date is in neither bucket and is counted as undated", () => {
    const ev0 = ev({ event_type: "opened", to_status: "pending", obligation_id: "u", cycle_number: 9, due: null as any, grace_ends_at: null });
    const r = computePostPayoutPerformance({ payout: PAYOUT, now: NOW, obligations: classifyAll([ev0]) });
    expect(r.undated.count).toBe(1); expect(r.pre.due + r.post.due).toBe(0);
  });
});

describe("duplicates, reproducibility and incomplete cycles", () => {
  it("the same obligation delivered twice counts once", () => {
    const o = classify([["p1", 2, 17, "on_time"]]);
    const r = computePostPayoutPerformance({ payout: PAYOUT, now: NOW, obligations: [...o, ...o] });
    expect(r.post.due).toBe(1);
  });
  it("duplicate events for one obligation do not double-count it", () => {
    const events = obligation("p1", 2, 17, "on_time"); events.push({ ...events[1], seq: ++seq });
    expect(computePostPayoutPerformance({ payout: PAYOUT, now: NOW, obligations: classifyAll(events) }).post.due).toBe(1);
  });
  it("is reproducible: identical inputs give identical output, and the input is not modified", () => {
    const o = classify([["a", 2, 17, "on_time"], ["b", 3, 20, "missed"]]); const copy = JSON.stringify(o);
    const a = computePostPayoutPerformance({ payout: PAYOUT, now: NOW, obligations: o }); const b = computePostPayoutPerformance({ payout: PAYOUT, now: NOW, obligations: o });
    expect(a).toEqual(b); expect(JSON.stringify(o)).toBe(copy);
  });
  it("overall completion stays separate: a member with outstanding obligations is not 'all fulfilled', and open decisions leave it null", () => {
    const r1 = computePostPayoutPerformance({ payout: PAYOUT, now: NOW, obligations: classify([["a", 1, 3, "on_time"], ["b", 2, 17, "missed"]]), rotationOutcome: "rotation_open" });
    expect(r1.overall).toMatchObject({ obligations: 2, fulfilled: 1, allFulfilled: false, rotationOutcome: "rotation_open" });
    const r2 = computePostPayoutPerformance({ payout: PAYOUT, now: new Date("2026-11-15T00:00:00Z"), obligations: classify([["a", 1, 3, "on_time"], ["b", 3, 20, "pending"]]) });
    expect(r2.overall.allFulfilled).toBeNull();
  });
});

describe("rotation range resolution", () => {
  const rows = [{ rotation_number: 1, start_cycle: 1, planned_cycles: 4, status: "completed", started_at: null, completed_at: "2026-11-30T00:00:00Z" }];
  it("a payout inside a recorded rotation uses that rotation's cycles; after it, the implicit next rotation", () => {
    expect(resolveRotationRange("2026-11-10T00:00:00Z", rows, 4)).toEqual({ rotationNumber: 1, startCycle: 1, endCycle: 4 });
    expect(resolveRotationRange("2026-12-10T00:00:00Z", rows, 4)).toEqual({ rotationNumber: 2, startCycle: 5, endCycle: 8 });
    expect(resolveRotationRange("2026-11-10T00:00:00Z", [], 4)).toEqual({ rotationNumber: 1, startCycle: 1, endCycle: 4 });
    expect(resolveRotationRange("2026-11-10T00:00:00Z", [], null)).toBeNull();
  });
});

describe("loader (fake database)", () => {
  const seed = (backed = true) => {
    T("groups").push({ id: "g1", total_cycles_planned: 5, current_member_count: 5 });
    T("transactions").push({ id: "tx1", transaction_type: "payout", status: "success", created_at: day(10), metadata: { group_id: "g1", recipient_user_id: "u1", pool_account_id: "pool" } });
    if (backed) T("ledger_entries").push({ transaction_id: "tx1", account_id: "pool", entry_type: "debit", amount: 100, created_at: day(10) }, { transaction_id: "tx1", account_id: "w", entry_type: "credit", amount: 100, created_at: day(10) });
    T("group_obligation_events").push(...[["a", 1, 3, "on_time"], ["p1", 3, 17, "on_time"], ["p2", 4, 20, "late"], ["p3", 5, 24, "missed"]].flatMap(([id, c, d, k]) => obligation(id as string, c as number, d as number, k as Kind)));
  };
  it("joins the verified payout time to the obligation evidence and observes only the post-payout obligations", async () => {
    seed(); const r = await loadPostPayoutPerformance("u1", NOW);
    expect(r.payouts).toHaveLength(1); expect(r.payouts[0]).toMatchObject({ groupId: "g1", rotationNumber: 1, split: "known" });
    expect(r.payouts[0].post).toMatchObject({ due: 3, onTimeOrEarly: 1, lateWithinGrace: 1, missed: 1 }); expect(r.payouts[0].pre.due).toBe(1);
    expect(summariseForSnapshot(r)).toMatchObject({ payouts_observed: 1, post: { due: 3, missed: 1, outstanding: 1 } });
  });
  it("a payout the ledger does not back is reported as unverified and is never used to split obligations", async () => {
    seed(false); const r = await loadPostPayoutPerformance("u1", NOW);
    expect(r.payouts).toHaveLength(0); expect(r.unverifiedPayouts).toHaveLength(1);
  });
  it("a payout whose ledger entries exist but do not balance is unverified and is not used, even though it has an entry time", async () => {
    seed(false);
    T("ledger_entries").push({ transaction_id: "tx1", account_id: "pool", entry_type: "debit", amount: 100, created_at: day(10) }, { transaction_id: "tx1", account_id: "w", entry_type: "credit", amount: 40, created_at: day(10) });
    const r = await loadPostPayoutPerformance("u1", NOW);
    expect(r.payouts).toHaveLength(0); expect(r.unverifiedPayouts).toEqual([expect.objectContaining({ transactionId: "tx1", reason: expect.stringMatching(/do not balance/) })]);
  });
  it("another member's payout or obligations are never mixed in", async () => {
    seed(); const r = await loadPostPayoutPerformance("someone-else", NOW);
    expect(r.payouts).toEqual([]);
  });
});

describe("guards", () => {
  const src = (p: string) => fs.readFileSync(path.join(__dirname, "..", "..", "src", p), "utf8");
  it("the existing post_payout_continuation boolean and its 50% rule are unchanged, and the new measure is stored only as evidence beside the inputs", () => {
    const g = src("lib/groupBehavior.ts");
    expect(g).toContain("? (postPayoutCompleted / payoutsReceived) >= 0.50"); expect(g).toContain("post_payout_continuation: postPayoutContinuation,");
    expect(g).toContain("post_payout_performance:  postPayout,");
    const score = g.slice(g.indexOf("const groupBehaviorScore"), g.indexOf("// ── Cold start"));
    expect(score).not.toMatch(/postPayout/);
  });
  it("no decision module imports it", () => {
    const root = path.join(__dirname, "..", "..", "src"); const hits: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts") && /["']\.\/postPayoutPerformance["']/.test(fs.readFileSync(p, "utf8"))) hits.push(path.relative(root, p).replace(/\\/g, "/")); } };
    walk(root); expect(hits).toEqual(["lib/groupBehavior.ts", "lib/intelligenceEvidenceView.ts", "lib/intelligenceVersions.ts"]);
  });
});

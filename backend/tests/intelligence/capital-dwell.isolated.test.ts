import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3 / Phase 7 (M-E01…E09; F-22, F-23; settled decision 4): Capital Dwell Time as an observer of observable capital states. ISOLATED: pure + fake database.
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
import { summariseCapital, observeCapital, type LotRow, type DeploymentRow } from "../../src/lib/capitalDwell";
import { db, resetAll } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const NOW = new Date("2026-11-10T00:00:00Z");
const lot = (id: string, original: number, remaining: number, daysAgo: number): LotRow => ({ id, original_amount: original, remaining_amount: remaining, credited_at: new Date(NOW.getTime() - daysAgo * 86400000).toISOString() });
const dep = (lotId: string, amount: number, dwellDays: number, dest: string, status?: string): DeploymentRow => ({ capital_lot_id: lotId, amount_allocated: amount, dwell_time_seconds: dwellDays * 86400, destination_classification: dest, transaction_status: status });
beforeEach(() => { resetAll(); for (const t of ["capital_lots", "capital_deployments"]) (db as any)[t] = []; });

describe("observable states", () => {
  it("each destination maps to its state; idle capital has an open dwell measured to now", () => {
    const o = summariseCapital([lot("a", 1000, 400, 10), lot("b", 500, 0, 8), lot("c", 500, 0, 6)],
      [dep("a", 300, 1, "group_contribution"), dep("a", 300, 2, "internal_transfer_out"), dep("b", 200, 3, "bill_payment"), dep("b", 300, 4, "external_withdrawal"), dep("c", 100, 1, "group_obligation_repayment"), dep("c", 400, 1, "mystery")], NOW);
    expect(o.states.idle).toMatchObject({ amount: 400, allocations: 1, weightedMeanDwellSeconds: 10 * 86400 });
    expect(o.states.committed.amount).toBe(400); expect(o.states.circulating.amount).toBe(300); expect(o.states.deployed.amount).toBe(200); expect(o.states.withdrawn.amount).toBe(300); expect(o.states.unclassified.amount).toBe(400);
    expect(o.totals).toEqual({ creditedIn: 2000, idle: 400, observedLeaving: 1600 });
    expect(o.sufficient).toBe(true);
  });
  it("dwell is weighted by AMOUNT: a large slow movement outweighs a tiny fast one (the stored retention metric is unweighted)", () => {
    const o = summariseCapital([lot("a", 10100, 0, 20)], [dep("a", 10000, 10, "external_withdrawal"), dep("a", 100, 0.001, "external_withdrawal")], NOW);
    const unweighted = (10 * 86400 + 0.001 * 86400) / 2;
    expect(o.states.withdrawn.weightedMeanDwellSeconds!).toBeGreaterThan(unweighted * 1.9);
    expect(o.states.withdrawn.weightedMedianDwellSeconds).toBe(10 * 86400);
  });
  it("a deployment reversed NOW is excluded even when it was stored before the reversal; stored *_reversed tags are excluded too", () => {
    const o = summariseCapital([lot("a", 1000, 0, 5), lot("b", 1000, 0, 5), lot("c", 1000, 0, 5)],
      [dep("a", 700, 1, "external_withdrawal", "reversed"), dep("b", 200, 1, "withdrawal_reversed"), dep("c", 100, 1, "external_withdrawal", "success")], NOW);
    expect(o.reversedExcluded).toEqual({ amount: 900, allocations: 2 }); expect(o.states.withdrawn.amount).toBe(100);
  });
  it("no judgement is made: the notes say FIFO is an allocation, ownership is not established, stationary capital is not assumed unproductive", () => {
    const o = summariseCapital([lot("a", 100, 100, 1)], [], NOW);
    expect(o.sufficient).toBe(false); expect(o.notes.join(" ")).toMatch(/FIFO/); expect(o.notes.join(" ")).toMatch(/not established/); expect(o.notes.join(" ")).toMatch(/no yield is implied/); expect(o.notes.join(" ")).toMatch(/insufficient evidence/);
    expect(Object.keys(o)).not.toContain("score");
  });
  it("empty input is valid and all-unknown", () => {
    const o = summariseCapital([], [], NOW); expect(o.states.idle.weightedMeanDwellSeconds).toBeNull(); expect(o.totals).toEqual({ creditedIn: 0, idle: 0, observedLeaving: 0 });
  });
});

describe("reading the existing tables", () => {
  it("joins the CURRENT transaction status so a later reversal is honoured", async () => {
    T("capital_lots").push({ id: "l1", user_id: "u", original_amount: 1000, remaining_amount: 0, credited_at: "2026-11-01T00:00:00Z" }, { id: "l2", user_id: "u", original_amount: 1, remaining_amount: 0, credited_at: "2026-11-01T00:00:00Z" }, { id: "l3", user_id: "u", original_amount: 1, remaining_amount: 0, credited_at: "2026-11-01T00:00:00Z" });
    T("capital_deployments").push({ id: "d1", user_id: "u", capital_lot_id: "l1", amount_allocated: 600, dwell_time_seconds: 86400, destination_classification: "external_withdrawal", transaction_id: "t1" },
      { id: "d2", user_id: "u", capital_lot_id: "l1", amount_allocated: 400, dwell_time_seconds: 86400, destination_classification: "external_withdrawal", transaction_id: "t2" });
    T("transactions").push({ id: "t1", status: "reversed" }, { id: "t2", status: "success" });
    const o = await observeCapital("u", NOW);
    expect(o.reversedExcluded.amount).toBe(600); expect(o.states.withdrawn.amount).toBe(400);
  });
});

describe("observer-only guard", () => {
  it("nothing outside the module (and its tests) imports it", () => {
    const root = path.join(__dirname, "..", "..", "src"); const hits: string[] = [];
    const walk = (d: string) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (p.endsWith(".ts") && !p.endsWith("capitalDwell.ts") && /capitalDwell/.test(fs.readFileSync(p, "utf8"))) hits.push(path.relative(root, p)); } };
    walk(root); expect(hits.map(h => String(h).split("\\").join("/").split("src/").pop())).toEqual(["lib/intelligenceEvidenceView.ts", "lib/intelligenceVersions.ts"]);   // the read-only admin view and the version registry name it
  });
});

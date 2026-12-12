import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Change A (EV001 route correction): the duplicate-contribution claim must tell "the query succeeded and matched nothing" (a genuine duplicate,
// 409) from "the query failed" (503 CONTRIBUTION_TEMPORARILY_UNAVAILABLE, never alreadyContributed). Isolated over the in-memory database.

vi.hoisted(() => { process.env.EMERGENCY_FUND_ENABLED = "true"; });   // these tests exercise the split path; the V1 default (off) is tested in contribute-route
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));

import { claimCycleContribution, claimFailureResponse, classifyClaimResult } from "../../src/lib/contributionClaim";
import { db, resetAll, faults, fakeSupabase } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const NOW = new Date().toISOString();
const row = () => T("group_cycle_contributions").find(r => r.id === "c1");
beforeEach(() => {
  resetAll(); (db as any).group_cycle_contributions = [];
  T("group_cycle_contributions").push({ id: "c1", status: "pending", transaction_id: null });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("claim outcome", () => {
  it("a successful claim of an unclaimed pending row is 'claimed' and sets the transaction", async () => {
    expect(await claimCycleContribution({ contributionId: "c1", transactionId: "t1", nowIso: NOW })).toBe("claimed");
    expect(row().transaction_id).toBe("t1");
  });
  it("a genuine duplicate (row already claimed) is 'duplicate': no error, zero rows, the first claim is untouched", async () => {
    row().transaction_id = "t0";
    expect(await claimCycleContribution({ contributionId: "c1", transactionId: "t1", nowIso: NOW })).toBe("duplicate");
    expect(row().transaction_id).toBe("t0");
  });
  it("an already paid row is also a 'duplicate'", async () => {
    row().status = "paid_on_time";
    expect(await claimCycleContribution({ contributionId: "c1", transactionId: "t1", nowIso: NOW })).toBe("duplicate");
  });
  it("a database error is 'error', not 'duplicate'", async () => {
    faults.failUpdate = { table: "group_cycle_contributions", nth: 1, seen: 0, message: "canceling statement due to statement timeout" };
    expect(await claimCycleContribution({ contributionId: "c1", transactionId: "t1", nowIso: NOW })).toBe("error");
    expect(row().transaction_id).toBeNull();
  });
  it("a thrown failure (lost connection) is 'error' too", async () => {
    const real = fakeSupabase.from;
    (fakeSupabase as any).from = () => { throw new Error("fetch failed"); };
    try { expect(await claimCycleContribution({ contributionId: "c1", transactionId: "t1", nowIso: NOW })).toBe("error"); }
    finally { (fakeSupabase as any).from = real; }
  });
  it("classifyClaimResult: error wins over data; no data and no error is an error; rows mean claimed; empty means duplicate", () => {
    expect(classifyClaimResult({ data: [{ id: "x" }], error: { message: "e" } })).toBe("error");
    expect(classifyClaimResult({ data: null, error: null })).toBe("error");
    expect(classifyClaimResult({ data: [{ id: "x" }], error: null })).toBe("claimed");
    expect(classifyClaimResult({ data: [], error: null })).toBe("duplicate");
  });
  it("retry after a failed claim works: the row was never claimed, so the next attempt claims it once", async () => {
    faults.failUpdate = { table: "group_cycle_contributions", nth: 1, seen: 0 };
    expect(await claimCycleContribution({ contributionId: "c1", transactionId: "t1", nowIso: NOW })).toBe("error");
    expect(await claimCycleContribution({ contributionId: "c1", transactionId: "t2", nowIso: NOW })).toBe("claimed");
    expect(row().transaction_id).toBe("t2");
    expect(await claimCycleContribution({ contributionId: "c1", transactionId: "t3", nowIso: NOW })).toBe("duplicate");
  });
});

describe("response", () => {
  const ctx = { cycle: 3, groupName: "Ajo" };
  it("duplicate stays exactly the existing 409 with alreadyContributed", () => {
    expect(claimFailureResponse("duplicate", ctx)).toEqual({
      status: 409,
      body: { error: "You've already contributed for cycle 3 of Ajo — this second payment was not taken.", alreadyContributed: true },
    });
  });
  it("error is 503 CONTRIBUTION_TEMPORARILY_UNAVAILABLE and never claims alreadyContributed", () => {
    const r = claimFailureResponse("error", ctx);
    expect(r.status).toBe(503); expect(r.body.code).toBe("CONTRIBUTION_TEMPORARILY_UNAVAILABLE");
    expect(r.body).not.toHaveProperty("alreadyContributed"); expect(JSON.stringify(r.body)).not.toMatch(/already contributed|alreadyContributed/i);
  });
});

describe("route wiring (the handler's claim step)", () => {
  const src = fs.readFileSync(path.join(__dirname, "../../src/routes/groups.ts"), "utf8");
  const start = src.indexOf("claimCycleContribution({");
  const block = src.slice(start, start + 800);
  it("uses the shared claim, marks the NEW transaction failed on any non-claimed outcome, then answers from claimFailureResponse", () => {
    expect(start).toBeGreaterThan(0);
    expect(block).toMatch(/claimOutcome !== "claimed"/);
    expect(block.indexOf('status: "failed"')).toBeGreaterThan(0);
    expect(block.indexOf('status: "failed"')).toBeLessThan(block.indexOf("claimFailureResponse(claimOutcome"));
    expect(block).toMatch(/res\.status\(failure\.status\)\.json\(failure\.body\)/);
    expect(block).not.toMatch(/alreadyContributed/);
  });
  it("the claim runs before the money movement and the old inline claim is gone", () => {
    expect(src.indexOf("claimCycleContribution({")).toBeLessThan(src.indexOf("await creditAccountsSplit("));
    const handler = src.slice(src.indexOf("claimCycleContribution({") - 3000, src.indexOf("await creditAccountsSplit("));
    expect(handler).not.toMatch(/claimedRows|claimError/);
  });
});

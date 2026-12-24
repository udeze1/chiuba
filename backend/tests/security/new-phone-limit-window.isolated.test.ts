import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// FG-41: re-binding a phone must not give a fresh N20,000. The REAL rule engine; the usage lookup really filters by the start time it is given. SIMULATED: the database.
// The database trigger is NOT changed (it still counts since activation): see the last test.
const h = vi.hoisted(() => ({ boundAt: 0 as number, restricted: true, sent: [] as { amount: number; at: number }[], lookups: 0 }));
vi.mock("../../src/lib/supabase", () => {
  const data: Record<string, unknown> = { kyc_profiles: { kyc_tier: 3 }, risk_profiles: { risk_state: "normal" }, identity_verification: { selfie_verified: true }, accounts: { balance: 10_000_000 } };
  const b = (t: string) => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "neq", "in", "gte", "lte", "gt", "lt", "order", "limit", "is", "or", "insert", "update", "upsert", "delete", "match", "contains"]) q[m] = () => q;
    const one = async () => ({ data: data[t] ?? null, error: null }); q.single = one; q.maybeSingle = one;
    q.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: t === "transactions" ? [] : (data[t] ?? null), error: null }).then(res);
    return q;
  };
  return { supabase: { from: (t: string) => b(t), rpc: async () => ({ data: null, error: null }) } };
});
vi.mock("../../src/lib/deviceBinding", () => ({
  getNewDeviceRestriction: async () => (h.restricted ? { windowStartedAt: new Date(h.boundAt).toISOString(), windowEndsAt: new Date(h.boundAt + 86400_000).toISOString() } : null),
  getRestrictedOutflowSince: async (_u: string, since: string) => { h.lookups++; return h.sent.filter(s => s.at >= Date.parse(since)).reduce((a, s) => a + s.amount, 0); },
  NEW_DEVICE_OUTFLOW_CAP: 20_000, NEW_DEVICE_WINDOW_HOURS: 24,
}));
vi.mock("../../src/lib/riskPolicy", () => ({ evaluateRiskPolicy: async () => ({ requiresReview: false, reason: "" }) }));
import { enforceRules, ENFORCEMENT_RULES } from "../../src/lib/rules";

const H = 3600_000;
const capped = async (amount: number, action: "withdraw" | "transfer" | "airtime" | "data" | "bill" | "contribution" = "withdraw") => (await enforceRules("u1", action, { amount })).ruleId === ENFORCEMENT_RULES.NEW_DEVICE_OUTFLOW_CAP;
const sent = (amount: number, msAgo: number) => h.sent.push({ amount, at: Date.now() - msAgo });
beforeEach(() => { h.boundAt = Date.now(); h.restricted = true; h.sent = []; h.lookups = 0; });

describe("re-binding gives no fresh allowance", () => {
  it("money sent before the latest re-binding still counts", async () => { sent(20_000, 10 * 60_000); h.boundAt = Date.now(); expect(await capped(1)).toBe(true); });
  it("four re-bindings in a row: only the first N20,000 ever passes", async () => {
    let moved = 0;
    for (let i = 0; i < 4; i++) { h.boundAt = Date.now(); if (!(await capped(20_000))) { moved += 20_000; sent(20_000, 0); } expect(await capped(1)).toBe(true); }
    expect(moved).toBe(20_000);
  });
});
describe("the 24-hour edges", () => {
  it("23 hours 59 minutes ago counts", async () => { sent(20_000, 24 * H - 60_000); expect(await capped(1)).toBe(true); });
  it("24 hours 1 minute ago does not", async () => { sent(20_000, 24 * H + 60_000); expect(await capped(20_000)).toBe(false); });
  it("no restriction (24 hours after the last re-binding): no cap and no lookup", async () => { h.restricted = false; sent(500_000, H); expect(await capped(90_000)).toBe(false); expect(h.lookups).toBe(0); });
});
describe("the honest customer", () => {
  it("who stayed under the limit keeps the rest of it after changing phone", async () => { sent(12_000, 3 * H); expect(await capped(8_000)).toBe(false); expect(await capped(8_001)).toBe(true); });
  it("who sent a lot earlier that day and then changed phone can send nothing until it ages out, and is told plainly", async () => {
    sent(50_000, 3 * H); const r = await enforceRules("u1", "withdraw", { amount: 100 });
    expect(r.allowed).toBe(false); expect(r.reason).toMatch(/after a phone change/); expect(r.reason).toMatch(/₦0 left/); expect(r.reason).toMatch(/This limit ends /); expect(r.reason).not.toMatch(/first 24 hours/);
  });
  it("can still contribute to their groups", async () => { sent(50_000, H); expect(await capped(50_000, "contribution")).toBe(false); });
  it.each(["transfer", "airtime", "data", "bill"] as const)("the same budget covers %s", async (a) => { sent(20_000, H); expect(await capped(100, a)).toBe(true); });
});
describe("what is NOT yet fixed", () => {
  it("SOURCE GUARD: the database trigger still counts since activation (needs a migration, not approved)", () => {
    const sql = fs.readFileSync(path.resolve(__dirname, "../../../supabase/migrations/20261108120000_new_device_cap_internal_transfers.sql"), "utf8");
    expect(sql).toMatch(/created_at >= v_activated/);
  });
});

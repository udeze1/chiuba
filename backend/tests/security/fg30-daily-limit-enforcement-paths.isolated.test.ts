import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// FG-30: the paths that enforce the EXISTING approved daily limit (CBN_LIMITS, lib/rules.ts), traced and characterised. The REAL rule engine over a fake database. No limit is invented or changed here.
// Two gaps found here were fixed on the founder's explicit approval (10 December 2026): in-flight (pending, processing) payments now count, and an unreadable history now fails closed. The former expected-fail pins are ordinary tests below.
const h = vi.hoisted(() => ({ tx: [] as { initiated_by: string; total_amount: number; status: string; transaction_type: string; created_at: string }[], readError: false, queries: [] as string[] }));
vi.mock("../../src/lib/supabase", () => {
  const data: Record<string, unknown> = { kyc_profiles: { kyc_tier: 1 }, risk_profiles: { risk_state: "normal" }, identity_verification: { selfie_verified: true }, accounts: { balance: 10_000_000 } };
  const b = (t: string) => {
    const f: ((r: any) => boolean)[] = []; const q: Record<string, unknown> = {};
    for (const m of ["select", "neq", "lte", "gt", "lt", "order", "limit", "is", "or", "insert", "update", "upsert", "delete", "match", "contains"]) q[m] = () => q;
    q.eq = (c: string, v: unknown) => { f.push(r => r[c] === v); return q; };
    q.in = (c: string, v: unknown[]) => { f.push(r => v.includes(r[c])); return q; };
    q.gte = (c: string, v: string) => { f.push(r => r[c] >= v); return q; };
    const one = async () => ({ data: data[t] ?? null, error: null });
    q.single = one; q.maybeSingle = one;
    q.then = (res: (v: unknown) => unknown) => {
      if (t === "transactions") { h.queries.push("transactions"); return Promise.resolve(h.readError ? { data: null, error: { message: "read failed" } } : { data: h.tx.filter(r => f.every(x => x(r))), error: null }).then(res); }
      return Promise.resolve({ data: data[t] ?? null, error: null }).then(res);
    };
    return q;
  };
  return { supabase: { from: (t: string) => b(t), rpc: async () => ({ data: null, error: null }) } };
});
vi.mock("../../src/lib/deviceBinding", () => ({ getNewDeviceRestriction: async () => null, getRestrictedOutflowSince: async () => 0, NEW_DEVICE_OUTFLOW_CAP: 20_000, NEW_DEVICE_WINDOW_HOURS: 24 }));
vi.mock("../../src/lib/riskPolicy", () => ({ evaluateRiskPolicy: async () => ({ requiresReview: false, reason: "" }) }));
import { enforceRules, ENFORCEMENT_RULES } from "../../src/lib/rules";

const today = () => new Date().toISOString();
const spend = (amount: number, status = "success", type = "withdrawal", at = today()) => h.tx.push({ initiated_by: "u1", total_amount: amount, status, transaction_type: type, created_at: at });
beforeEach(() => { h.tx = []; h.readError = false; h.queries = []; });

describe("the daily limit as it is enforced today (Tier 1 = ₦50,000)", () => {
  it("successful spending today plus the request over the limit is blocked with the Tier 1 daily rule", async () => {
    spend(40_000); const r = await enforceRules("u1", "withdraw", { amount: 20_000 }); expect(r.allowed).toBe(false); expect(r.ruleId).toBe(ENFORCEMENT_RULES.CBN_TIER1_DAILY_LIMIT); expect(r.reason).toMatch(/₦10,000 remaining/);
  });
  it("exactly at the limit is allowed; one naira over is blocked", async () => { spend(30_000); expect((await enforceRules("u1", "withdraw", { amount: 20_000 })).allowed).toBe(true); expect((await enforceRules("u1", "withdraw", { amount: 20_001 })).allowed).toBe(false); });
  it.each(["withdraw", "airtime", "data", "bill", "transfer"] as const)("%s shares the same daily budget", async (action) => { spend(45_000); expect((await enforceRules("u1", action, { amount: 6_000 })).ruleId).toBe(ENFORCEMENT_RULES.CBN_TIER1_DAILY_LIMIT); });
  it("failed and reversed payments, and spending from earlier days, do not count", async () => {
    spend(45_000, "failed"); spend(45_000, "reversed"); spend(45_000, "success", "withdrawal", new Date(Date.now() - 2 * 86_400_000).toISOString()); expect((await enforceRules("u1", "withdraw", { amount: 50_000 })).allowed).toBe(true);
  });
  it("group contributions are not limited by the numeric daily rule (documented design) but earlier contributions today do count toward the budget of other outflows", async () => {
    spend(45_000, "success", "contribution"); expect((await enforceRules("u1", "contribution", { amount: 90_000 })).ruleId).not.toBe(ENFORCEMENT_RULES.CBN_TIER1_DAILY_LIMIT);
    expect((await enforceRules("u1", "withdraw", { amount: 6_000 })).ruleId).toBe(ENFORCEMENT_RULES.CBN_TIER1_DAILY_LIMIT);
  });
});

describe("every outward money route asks the rule engine (source trace)", () => {
  const src = (p: string) => fs.readFileSync(path.resolve(__dirname, "../../src", p), "utf8");
  it("wallet transfer and withdraw, utilities airtime, data and bill, and scheduled airtime each call enforceRules before moving money", () => {
    expect(src("routes/wallet.ts")).toMatch(/enforceRules\(req\.userId, "transfer", \{ amount \}\)/); expect(src("routes/wallet.ts")).toMatch(/enforceRules\(req\.userId, "withdraw", \{ amount \}\)/);
    for (const a of ["airtime", "data", "bill"]) expect(src("routes/utilities.ts")).toContain(`enforceRules(req.userId, "${a}", { amount })`);
    expect(src("lib/scheduledPayments.ts")).toContain('enforceRules(payment.user_id, "airtime", { amount: payment.amount })');
  });
});

describe("in-flight payments count (founder-approved FG-30, 10 December 2026)", () => {
  it("a payment still PENDING counts toward the daily limit", async () => {
    spend(40_000, "pending"); const r = await enforceRules("u1", "withdraw", { amount: 20_000 }); expect(r.allowed).toBe(false); expect(r.ruleId).toBe(ENFORCEMENT_RULES.CBN_TIER1_DAILY_LIMIT); expect(r.reason).toMatch(/₦10,000 remaining/);
  });
  it("a payment PROCESSING counts too (the in-flight status the transaction engine also uses)", async () => { spend(40_000, "processing"); expect((await enforceRules("u1", "transfer", { amount: 20_000 })).ruleId).toBe(ENFORCEMENT_RULES.CBN_TIER1_DAILY_LIMIT); });
  it.each(["withdraw", "airtime", "data", "bill", "transfer"] as const)("%s: pending spending of another type uses the same budget", async (action) => { spend(45_000, "pending", "bill"); expect((await enforceRules("u1", action, { amount: 6_000 })).ruleId).toBe(ENFORCEMENT_RULES.CBN_TIER1_DAILY_LIMIT); });
  it("pending and successful spending are added together, once each", async () => {
    spend(20_000, "success"); spend(20_000, "pending"); expect((await enforceRules("u1", "withdraw", { amount: 10_000 })).allowed).toBe(true); expect((await enforceRules("u1", "withdraw", { amount: 10_001 })).allowed).toBe(false);
  });
  it("failed and reversed payments never count, whatever their age today", async () => { spend(45_000, "failed"); spend(45_000, "reversed"); spend(45_000, "cancelled"); expect((await enforceRules("u1", "withdraw", { amount: 50_000 })).allowed).toBe(true); });
});

describe("status transitions of ONE payment are counted once", () => {
  it("pending -> processing -> success: the same row, the same ₦30,000 at every step, never doubled", async () => {
    spend(30_000, "pending"); const row = h.tx[0];
    for (const status of ["pending", "processing", "success"]) { row.status = status; expect((await enforceRules("u1", "withdraw", { amount: 20_000 })).allowed, status).toBe(true); expect((await enforceRules("u1", "withdraw", { amount: 20_001 })).allowed, status).toBe(false); }
  });
  it("pending -> failed (or reversed) frees the amount at once", async () => {
    spend(45_000, "pending"); const row = h.tx[0]; expect((await enforceRules("u1", "withdraw", { amount: 20_000 })).allowed).toBe(false);
    row.status = "failed"; expect((await enforceRules("u1", "withdraw", { amount: 20_000 })).allowed).toBe(true); row.status = "reversed"; expect((await enforceRules("u1", "withdraw", { amount: 50_000 })).allowed).toBe(true);
  });
  it("requests made one after another: once the first is recorded pending, the second sees it and is refused (the check runs before the insert, so a retry of the SAME request never counts its own row)", async () => {
    expect((await enforceRules("u1", "withdraw", { amount: 30_000 })).allowed).toBe(true); spend(30_000, "pending");
    expect((await enforceRules("u1", "withdraw", { amount: 30_000 })).allowed).toBe(false); expect((await enforceRules("u1", "withdraw", { amount: 20_000 })).allowed).toBe(true);
  });
  it("the replay check precedes the rule check in every outward route, and the rule check precedes the insert, so neither an idempotent retry nor the request itself is counted against itself (source order)", () => {
    const srcOf = (f: string) => fs.readFileSync(path.resolve(__dirname, "../../src", f), "utf8");
    for (const [file, action] of [["routes/wallet.ts", "transfer"], ["routes/wallet.ts", "withdraw"], ["routes/utilities.ts", "airtime"], ["routes/utilities.ts", "data"], ["routes/utilities.ts", "bill"]] as const) {
      const s = srcOf(file); const rule = s.indexOf(`enforceRules(req.userId, "${action}", { amount })`); expect(rule, `${file} ${action}`).toBeGreaterThan(0);
      const before = s.slice(Math.max(0, rule - 3000), rule); expect(before, `${file} ${action}`).toContain("findIdempotentReplay(idempotencyKey)");
      const after = s.slice(rule, rule + 600); expect(after).toContain(".allowed)"); expect(after).toContain("status(403)");
    }
  });
});

describe("an unreadable spending history fails closed (existing engine catch)", () => {
  it.each(["withdraw", "airtime", "data", "bill", "transfer"] as const)("%s is refused with the engine's 'unable to verify' answer, never allowed as ₦0 spent", async (action) => {
    h.readError = true; const r = await enforceRules("u1", action, { amount: 1_000 }); expect(r.allowed).toBe(false); expect(r.decision).toBe("escalate_to_admin"); expect(r.reason).toMatch(/Unable to verify account limits/); expect(r.riskSeverity).toBe("critical");
  });
  it("actions that never read the spending history are unaffected by the failure (contribution, deposit)", async () => {
    h.readError = true; expect((await enforceRules("u1", "contribution", { amount: 5_000 })).reason).not.toMatch(/Unable to verify/); expect((await enforceRules("u1", "deposit", { amount: 5_000 })).reason).not.toMatch(/Unable to verify/);
  });
  it("the read recovers: the next request is decided normally", async () => { h.readError = true; await enforceRules("u1", "withdraw", { amount: 1_000 }); h.readError = false; expect((await enforceRules("u1", "withdraw", { amount: 1_000 })).allowed).toBe(true); });
});

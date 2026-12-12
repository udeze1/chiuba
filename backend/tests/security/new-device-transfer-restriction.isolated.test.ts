import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// APPROVED POLICY (founder, 2026-11-08): on a newly REPLACED device, for the first 24 hours
//   * external payments (withdraw, airtime, data, bill)  -> capped (existing rule)
//   * Chiuba-to-Chiuba transfers (POST /wallet/transfer)    -> capped, sharing the SAME 20,000 NGN budget
//   * group contributions                                   -> NOT restricted (customers must be able to meet group commitments)
// SIMULATED: the real rule engine (lib/rules.ts) over a fake database, plus text-level checks that the database trigger and the TypeScript list cannot drift apart.
// The trigger's own behaviour was verified separately on the local rehearsal database and on Chiuba-dev (see the ledger).
const h = vi.hoisted(() => ({
  restriction: null as null | { windowStartedAt: string; windowEndsAt: string },
  used: 0, usedCalls: [] as string[],
}));

vi.mock("../../src/lib/supabase", () => {
  const data: Record<string, unknown> = {
    kyc_profiles: { kyc_tier: 3 }, risk_profiles: { risk_state: "normal" }, identity_verification: { selfie_verified: true },
    accounts: { balance: 10_000_000 },
  };
  const b = (t: string) => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "neq", "in", "gte", "lte", "gt", "lt", "order", "limit", "is", "or", "insert", "update", "upsert", "delete", "match", "contains"]) q[m] = () => q;
    const one = async () => ({ data: data[t] ?? null, error: null });
    q.single = one; q.maybeSingle = one;
    q.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: t === "transactions" ? [] : (data[t] ?? null), error: null }).then(res);
    return q;
  };
  return { supabase: { from: (t: string) => b(t), rpc: async () => ({ data: null, error: null }) } };
});
vi.mock("../../src/lib/deviceBinding", () => ({
  getNewDeviceRestriction: async () => h.restriction,
  getRestrictedOutflowSince: async (u: string) => { h.usedCalls.push(u); return h.used; },
  NEW_DEVICE_OUTFLOW_CAP: 20_000, NEW_DEVICE_WINDOW_HOURS: 24,
}));
vi.mock("../../src/lib/riskPolicy", () => ({ evaluateRiskPolicy: async () => ({ requiresReview: false, reason: "" }) }));

import { enforceRules, ENFORCEMENT_RULES } from "../../src/lib/rules";

const WINDOW = { windowStartedAt: new Date().toISOString(), windowEndsAt: new Date(Date.now() + 3600_000).toISOString() };
beforeEach(() => { h.restriction = WINDOW; h.used = 0; h.usedCalls = []; });

describe("rule engine: the cap applies to external payments AND Chiuba-to-Chiuba transfers, never to contributions", () => {
  it.each(["withdraw", "airtime", "data", "bill", "transfer"] as const)("%s over the remaining budget is blocked with the new-device rule", async (action) => {
    h.used = 15_000;
    const r = await enforceRules("u1", action, { amount: 6_000 });
    expect(r.allowed).toBe(false); expect(r.ruleId).toBe(ENFORCEMENT_RULES.NEW_DEVICE_OUTFLOW_CAP);
    expect(r.reason).toMatch(/₦5,000 left/); expect(r.reason).toMatch(/other Chiuba accounts/); expect(r.reason).toMatch(/Group savings contributions aren't affected/);
  });
  it.each(["withdraw", "airtime", "data", "bill", "transfer"] as const)("%s within the budget is not blocked by the cap", async (action) => {
    h.used = 15_000;
    const r = await enforceRules("u1", action, { amount: 5_000 });
    expect(r.ruleId).not.toBe(ENFORCEMENT_RULES.NEW_DEVICE_OUTFLOW_CAP);
  });
  it("a transfer and an external payment share ONE budget (the count is of everything restricted, not per type)", async () => {
    h.used = 19_000;                                                         // e.g. 19,000 already sent by any mix of transfer / withdrawal
    expect((await enforceRules("u1", "transfer", { amount: 2_000 })).allowed).toBe(false);
    expect((await enforceRules("u1", "withdraw", { amount: 2_000 })).allowed).toBe(false);
  });
  it("a group contribution is NEVER limited by the new-device rule, even when the budget is exhausted, and the cap is not even consulted", async () => {
    h.used = 20_000;
    const r = await enforceRules("u1", "contribution", { amount: 50_000 });
    expect(r.ruleId).not.toBe(ENFORCEMENT_RULES.NEW_DEVICE_OUTFLOW_CAP);
    expect(h.usedCalls).toEqual([]);
  });
  it("other actions the policy does not name are untouched (deposit, group actions)", async () => {
    h.used = 20_000;
    for (const a of ["deposit", "group_join", "group_create"] as const) { const r = await enforceRules("u1", a, { amount: 1_000 }); expect(r.ruleId).not.toBe(ENFORCEMENT_RULES.NEW_DEVICE_OUTFLOW_CAP); }
  });
  it("no restriction (first device, same device, or after the 24-hour window) -> no cap on anything", async () => {
    h.restriction = null; h.used = 20_000;
    for (const a of ["transfer", "withdraw", "contribution"] as const) expect((await enforceRules("u1", a, { amount: 90_000 })).ruleId).not.toBe(ENFORCEMENT_RULES.NEW_DEVICE_OUTFLOW_CAP);
    expect(h.usedCalls).toEqual([]);
  });
});

describe("the database trigger and the TypeScript list cannot drift apart, and contributions are in neither", () => {
  const root = path.join(__dirname, "..", "..", "..");
  // FG-41: the LATEST migration that defines the function (the trailing-window one) carries the function; the trigger WHEN clause is still defined by 20261108120000. Both must name the same five types.
  const sql = [["migrations", "20261108120000_new_device_cap_internal_transfers.sql"], ["proposed", "20261210100000_new_device_cap_trailing_window.sql"]].map(([d, f]) => fs.readFileSync(path.join(root, "supabase", d, f), "utf8")).join("\n");
  const ts = fs.readFileSync(path.join(root, "backend", "src", "lib", "deviceBinding.ts"), "utf8");
  const sqlLists = [...sql.matchAll(/transaction_type IN \(([^)]*)\)/g)].map(m => m[1].replace(/['\s]/g, "").split(",").sort());
  it("the trigger's WHEN clause and its SUM name the same five types, in the same order of meaning as deviceBinding.ts", () => {
    expect(sqlLists).toHaveLength(6);                                  // 20261108120000: trigger WHEN and SUM; proposed 20261210100000: SUM, confirmed-outflow loop, insert WHEN and update WHEN
    for (const l of sqlLists) expect(l).toEqual(["airtime", "bill", "data", "transfer", "withdrawal"]);
    expect(ts).toMatch(/EXTERNAL_OUTFLOW_TRANSACTION_TYPES = \["withdrawal", "airtime", "data", "bill"\]/);
    expect(ts).toMatch(/INTERNAL_TRANSFER_TRANSACTION_TYPES = \["transfer"\]/);
  });
  it("'contribution', 'payout', 'deposit' and 'fee' are not covered anywhere", () => {
    for (const t of ["contribution", "payout", "deposit", "fee", "reversal"]) { expect(sqlLists.flat()).not.toContain(t); }
    expect(ts).not.toMatch(/NEW_DEVICE_CAPPED_TRANSACTION_TYPES[^\n]*contribution/);
  });
  it("the rule engine's action list is exactly the capped actions and does not include 'contribution'", () => {
    const rules = fs.readFileSync(path.join(root, "backend", "src", "lib", "rules.ts"), "utf8");
    expect(rules).toMatch(/\["withdraw", "airtime", "data", "bill", "transfer"\]\.includes\(action\) && amount > 0/);
  });
});

describe("route level: transfer and contribution are separate operations", () => {
  const root = path.join(__dirname, "..", "..", "..", "backend", "src", "routes");
  it("POST /wallet/transfer asks the rule engine for 'transfer' and answers a cap refusal from the database trigger with 403 NEW_DEVICE_CAP_EXCEEDED", () => {
    const w = fs.readFileSync(path.join(root, "wallet.ts"), "utf8");
    expect(w).toMatch(/enforceRules\(req\.userId, "transfer", \{ amount \}\)/);
    const block = w.slice(w.indexOf('transaction_type: "transfer",'), w.indexOf('transaction_type: "transfer",') + 1800);
    expect(block).toMatch(/isNewDeviceCapExceeded\(err\)[\s\S]*NEW_DEVICE_CAP_EXCEEDED/);
  });
  it("POST /groups/contribute asks for 'contribution' (never 'transfer'), writes a 'contribution' transaction, and does not touch the new-device helpers", () => {
    const g = fs.readFileSync(path.join(root, "groups.ts"), "utf8");
    expect(g).toMatch(/enforceRules\(req\.userId, "contribution"/); expect(g).not.toMatch(/enforceRules\([^)]*"transfer"/);
    expect(g).not.toMatch(/NewDeviceCap|getRestrictedOutflowSince|getNewDeviceRestriction/);
    expect(g).not.toMatch(/transaction_type: "transfer"/);
  });
  it("the only customer route that creates a 'transfer' transaction is /wallet/transfer", () => {
    const all = ["wallet.ts", "groups.ts", "utilities.ts"].map(f => [f, fs.readFileSync(path.join(root, f), "utf8")] as const);
    const hits = all.filter(([, s]) => /transaction_type: "transfer"/.test(s)).map(([f]) => f);
    expect(hits).toEqual(["wallet.ts"]);
  });
});

describe("a payment scheduled earlier is judged by the rules that apply when it RUNS", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "..", "src", "lib", "scheduledPayments.ts"), "utf8");
  const run = src.slice(src.indexOf("async function executeOne"));
  it("execution asks the rule engine for 'airtime' (so the new-device cap, risk state, tier limits and liveness apply at run time) and creates its transaction through the cap-guarded insert, before any debit", () => {
    const iRule = run.indexOf('enforceRules(payment.user_id, "airtime"'), iInsert = run.indexOf("insertIdempotentTransaction("), iDebit = run.indexOf("executeUtilityPayment(");
    expect(iRule).toBeGreaterThan(-1); expect(iInsert).toBeGreaterThan(iRule); expect(iDebit).toBeGreaterThan(iInsert);
  });
  it("it never creates a schedule itself: creation is only reachable through the PIN/device-gated route", () => {
    const routes = fs.readFileSync(path.join(__dirname, "..", "..", "src", "routes", "utilities.ts"), "utf8");
    expect((routes.match(/createScheduledPayment\(/g) ?? []).length).toBe(1);
    expect(routes).toMatch(/router\.post\("\/airtime\/schedule",[^\n]*requireBoundDevice, requirePinVerified, requireDeviceSignature/);
  });
});

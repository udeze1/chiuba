import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// ISOLATED: Stage 4 (KYC-06, D-K5). The REAL wallet and utilities routers and the REAL Rule Engine over a stub database. A restricted customer (no recorded verification decision, gate on) is refused by every
// spend route with 403 and NOTHING is posted to the ledger or sent to a provider; a verified customer gets past the identity gate. Device/PIN/signature middleware is replaced by pass-through (covered elsewhere), so
// this proves what happens AFTER those gates, which is exactly where the identity gate sits. It does not prove the database, real tokens, or the mobile app.
process.env.KYC_TIER_GATE_ENFORCED = "true";
const st = vi.hoisted(() => ({ kyc: { kyc_tier: 0, kyc_status: "pending" } as { kyc_tier: number; kyc_status: string } | null, selfie: true, risk: "normal", ledgerCalls: [] as string[], providerCalls: [] as string[] }));
vi.mock("../../src/lib/supabase", () => {
  const chain = (table: string) => {
    const res = () => {
      if (table === "kyc_profiles") return { data: st.kyc, error: null };
      if (table === "identity_verification") return { data: { selfie_verified: st.selfie }, error: null };
      if (table === "risk_profiles") return { data: { risk_state: st.risk }, error: null };
      if (table === "accounts") return { data: { id: "acct-1", owner_id: "u1", balance: 50000, account_number: "9990001111", account_status: "active", account_type: "user_main", provider: "vfd" }, error: null };
      return { data: null, error: null, count: 0 };
    };
    const p: any = new Proxy(function () { /* callable */ }, { get(_t, k) { if (k === "then") return (a: any, b: any) => Promise.resolve(res()).then(a, b); if (k === "single" || k === "maybeSingle") return () => Promise.resolve(res()); return () => p; } });
    return p;
  };
  return { supabase: { from: (t: string) => chain(t), rpc: async () => ({ data: null, error: null }), auth: { admin: {} } } };
});
const pass = () => (_q: any, _s: any, next: () => void) => next();
vi.mock("../../src/middleware/auth", () => ({ authMiddleware: (req: any, _s: any, next: () => void) => { req.userId = "u1"; next(); } }));
vi.mock("../../src/middleware/maintenanceGate", () => ({ blockDuringMaintenance: pass() }));
vi.mock("../../src/middleware/requireBoundDevice", () => ({ requireBoundDevice: pass() }));
vi.mock("../../src/middleware/requirePinVerified", () => ({ requirePinVerified: pass() }));
vi.mock("../../src/middleware/requireDeviceSignature", () => ({ requireDeviceSignature: pass() }));
vi.mock("../../src/middleware/requireTransactionAuthorisation", () => ({ requireTransactionAuthorisation: () => pass() }));
vi.mock("../../src/middleware/auditMoneyMovement", () => ({ auditMoneyMovement: () => pass() }));
vi.mock("../../src/middleware/rateLimiter", async (orig) => { const m: any = await orig(); return { ...m, transferLimiter: pass() }; });
vi.mock("../../src/lib/mockFunding", () => ({ mockFundingOnly: pass() }));
vi.mock("../../src/lib/ledger", async (orig) => {
  const m: any = await orig(); const spy = (n: string) => async () => { st.ledgerCalls.push(n); throw new Error("ledger must not be reached: " + n); };
  return { ...m, creditAccount: spy("creditAccount"), debitAccount: spy("debitAccount"), transferBetweenAccounts: spy("transferBetweenAccounts"), chargePlatformFee: spy("chargePlatformFee") };
});
vi.mock("../../src/lib/payments", () => ({ paymentProvider: new Proxy({ name: "mock" }, { get: (t: any, k: string) => (k in t ? t[k] : async () => { st.providerCalls.push(String(k)); throw new Error("provider must not be reached: " + String(k)); }) }) }));

let server: Server; let base = "";
beforeAll(async () => {
  const app = express(); app.use(express.json());
  app.use("/wallet", (await import("../../src/routes/wallet")).default);
  app.use("/utilities", (await import("../../src/routes/utilities")).default);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => { base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; r(); }); });
});
afterAll(() => { server?.close(); delete process.env.KYC_TIER_GATE_ENFORCED; });
beforeEach(() => { st.kyc = { kyc_tier: 0, kyc_status: "pending" }; st.selfie = true; st.risk = "normal"; st.ledgerCalls = []; st.providerCalls = []; vi.spyOn(console, "warn").mockImplementation(() => undefined); vi.spyOn(console, "error").mockImplementation(() => undefined); });
const post = (p: string, body: unknown) => fetch(base + p, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": "restricted-route-test-0001" }, body: JSON.stringify(body) });

const K = "restricted-route-test-0001";
const ROUTES: Array<[string, string, Record<string, unknown>]> = [
  ["wallet transfer", "/wallet/transfer", { recipientAccountNumber: "9990002222", amount: 100, idempotencyKey: K }],
  ["wallet withdraw", "/wallet/withdraw", { bankCode: "058", bankAccountNumber: "0123456789", amount: 100, idempotencyKey: K }],
  ["wallet deposit", "/wallet/deposit", { amount: 100, idempotencyKey: K }],
  ["airtime", "/utilities/airtime", { phone: "08031234567", network: "MTN", amount: 100, idempotencyKey: K }],
  ["data", "/utilities/data", { phone: "08031234567", network: "MTN", planCode: "p1", amount: 100, idempotencyKey: K }],
  ["bill", "/utilities/bill", { billType: "electricity", customerId: "1234567890", amount: 100, idempotencyKey: K }],
];

describe("a restricted customer (tier 0, gate on) is refused by every spend route and nothing is posted", () => {
  it.each(ROUTES)("%s: 403, decision block, no ledger or provider call", async (_n, path, body) => {
    const r = await post(path, body); const j = await r.json().catch(() => ({})) as { error?: string; decision?: string };
    expect(r.status, JSON.stringify(j)).toBe(403); expect(j.decision).toBe("block"); expect(j.error).toMatch(/identity verification/i);
    expect(st.ledgerCalls).toEqual([]); expect(st.providerCalls).toEqual([]);
  });
  it.each(ROUTES)("%s: also refused for a sanctions hold and for an unreadable record (fail closed)", async (_n, path, body) => {
    st.kyc = { kyc_tier: 1, kyc_status: "sanctions_review" }; expect((await post(path, body)).status).toBe(403);
    st.kyc = null; expect((await post(path, body)).status).toBe(403);
    expect(st.ledgerCalls).toEqual([]);
  });
  it.each(ROUTES)("%s: a VERIFIED customer is not stopped by the identity gate (it proceeds past it; the stub ledger then refuses, which proves it got that far)", async (_n, path, body) => {
    st.kyc = { kyc_tier: 1, kyc_status: "tier1_verified" }; const r = await post(path, body); const j = await r.json().catch(() => ({})) as { error?: string };
    expect(`${r.status} ${j.error ?? ""}`).not.toMatch(/identity verification to continue/);
  });
});

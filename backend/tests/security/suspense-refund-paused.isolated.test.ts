import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// ISOLATED (F5/F3 safety containment, Day 76). The REAL admin router over an in-memory database with SPIES on every collaborator that could move money.
// Pins that POST /admin/suspense/:transactionId/refund answers HTTP 503 (code suspense_refund_paused) and does NOTHING else: no payment-provider transfer or
// name enquiry, no transaction insert, no ledger write or balance change, no suspense status update, no audit event, no approval check or consumption, no
// intent record, no database access at all. Also pins that the customer-wallet resolve route is still mounted and unchanged in behaviour, that the ops
// dashboard makes no refund request, and that the verification script expects the pause. Proves OUR containment only; says nothing about VFD behaviour
// (BLOCKED: PRODUCTION API REQUIRED).

const spy = { transfer: 0, nameEnquiry: 0, debit: 0, credit: 0, transferBetween: 0, approvalCheck: 0, approvalConsume: 0, audit: 0, liquidity: 0, idempotency: 0, rpc: 0 };
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
const stub = () => new Proxy({ __esModule: true } as any, { get: (t, k) => (k in t ? t[k] : typeof k === "string" && k !== "then" ? () => undefined : undefined), has: () => true });
for (const m of ["opsSearch", "groupHealth", "groupMembership", "analytics", "fraud", "compliance", "feeReversal", "fees", "riskPolicy", "referrals", "withdrawalRelease",
  "systemIntelligence", "outcomes", "broadcasts", "platformAccounts", "groupMigration", "groupLimits", "ai/aiFindings", "ai/trustIntelligence", "ai/aiEvidenceResolver", "backgroundTask"]) vi.doMock(`../../src/lib/${m}`, stub);
vi.doMock("../../src/lib/payments", () => ({ paymentProvider: { transfer: async () => { spy.transfer++; return { success: true }; }, nameEnquiry: async () => { spy.nameEnquiry++; return { success: true }; } } }));
const ledgerSpies: Record<string, any> = { LedgerCallError: class LedgerCallError extends Error {}, creditAccount: async () => { spy.credit++; }, debitAccount: async () => { spy.debit++; }, transferBetweenAccounts: async () => { spy.transferBetween++; return {}; } };
vi.doMock("../../src/lib/ledger", () => { const base = stub(); return new Proxy(base, { get: (t: any, k: any) => (k in ledgerSpies ? ledgerSpies[k] : t[k]) }); });
vi.doMock("../../src/lib/adminApprovals", () => ({ checkApproval: async () => { spy.approvalCheck++; return { blocked: false }; }, consumeApproval: async () => { spy.approvalConsume++; } }));
vi.doMock("../../src/lib/idempotency", () => ({ findIdempotentReplay: async () => { spy.idempotency++; return null; }, insertIdempotentTransaction: async () => { spy.idempotency++; return { isReplay: false }; } }));
vi.doMock("../../src/lib/treasury", () => ({ triggerLiquidityEvent: () => { spy.liquidity++; }, findReversibleFloatEvent: async () => null }));
vi.doMock("../../src/lib/audit", () => ({ writeAuditLog: async () => { spy.audit++; } }));
vi.doMock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "evt" }) }));
vi.doMock("../../src/lib/signals", () => ({ emitSignal: async () => undefined, RULES: new Proxy({}, { get: (_t, k) => String(k) }) }));
vi.doMock("../../src/lib/security", () => ({ logAdminAction: async () => { spy.audit++; }, hasPermission: (role: any, key: string) => !!role?.permissions?.[key] }));
vi.doMock("../../src/routes/groups", () => ({ getUserAccount: async () => null, getGroupPoolAccount: async () => null, getGroupEmergencyFundAccount: async () => null, generateInviteCode: () => "C", generateGroupAccountNumber: () => "1" }));

import { db, resetAll, fakeSupabase } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const ROOT = path.resolve(__dirname, "../..");
const read = (p: string) => fs.readFileSync(path.resolve(ROOT, p), "utf8");
let server: Server; let base: string; let role: any; let dbCalls: string[];
const ITEM = "11111111-1111-4111-8111-111111111111";

beforeAll(async () => {
  const { default: adminRoutes } = await import("../../src/routes/admin");
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => { req.adminRole = role; req.userId = "admin1"; next(); });
  app.use("/admin", adminRoutes);
  await new Promise<void>(r => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 60_000);
afterAll(async () => { if (server) await new Promise(r => server.close(r)); });

beforeEach(() => {
  resetAll(); role = { name: "t", permissions: { reverse_transactions: true } };
  for (const k of Object.keys(spy)) (spy as any)[k] = 0;
  for (const t of ["transactions", "ledger_entries", "accounts", "audit_logs", "provider_interactions"]) (db as any)[t] = [];
  T("transactions").push({ id: ITEM, transaction_type: "suspense_credit", status: "success", total_amount: 1500, currency: "NGN", metadata: { resolutionStatus: "pending" } });
  T("accounts").push({ id: "susp", account_type: "suspense", balance: 5000 });
  dbCalls = [];
  const real = (fakeSupabase as any).from;
  (fakeSupabase as any).from = (t: string) => { dbCalls.push(t); return real(t); };
  (fakeSupabase as any).__real = real;
});
const restore = () => { (fakeSupabase as any).from = (fakeSupabase as any).__real; };
const post = (p: string, body: any = { reason: "x" }) => fetch(`${base}/admin/suspense/${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const snapshot = () => JSON.stringify([T("transactions"), T("ledger_entries"), T("accounts"), T("audit_logs"), T("provider_interactions")]);
const nothingMoved = () => expect(Object.values(spy).reduce((a, b) => a + b, 0)).toBe(0);

describe("POST /admin/suspense/:id/refund is paused (503) and changes nothing", () => {
  const BODIES: Array<[string, any]> = [
    ["reason only (what the dashboard used to send)", { reason: "unmatched" }],
    ["reason with full bank details (the external-send branch)", { reason: "unmatched", bankCode: "058", bankAccountNumber: "0123456789" }],
    ["no body at all", {}],
    ["bank details without a reason", { bankCode: "058", bankAccountNumber: "0123456789" }],
  ];
  it.each(BODIES)("%s: 503, machine-readable code, clear message; nothing is read, written, sent or consumed", async (_n, body) => {
    const before = snapshot();
    const res = await post(`${ITEM}/refund`, body);
    restore();
    expect(res.status).toBe(503);
    const j = await res.json();
    expect(j.code).toBe("suspense_refund_paused");
    expect(j.paused).toBe(true); expect(j.noChangeMade).toBe(true);
    expect(j.error).toBe("Suspense refunds are temporarily paused for a financial-safety upgrade. Resolving suspense to a Chiuba customer remains available.");
    expect(snapshot()).toBe(before);              // transactions, ledger entries, balances, audit rows, provider evidence: identical
    expect(dbCalls).toEqual([]);                  // the handler never even touched the database (so: no insert, no status update, no intent or attempt record)
    nothingMoved();                               // no provider transfer, no name enquiry, no debit/credit, no approval check or consumption, no audit, no liquidity event
    expect(T("transactions").find((t) => t.id === ITEM).metadata.resolutionStatus).toBe("pending");
    expect(T("transactions").filter((t) => t.transaction_type === "refund")).toEqual([]);
  });

  it("the answer is the same for an unknown item, an already-refunded item and a repeated request (no 404/409 path that could look like progress)", async () => {
    T("transactions").push({ id: "22222222-2222-4222-8222-222222222222", transaction_type: "suspense_credit", status: "success", total_amount: 10, metadata: { resolutionStatus: "refunded" } });
    const statuses = [await post("nope/refund"), await post("22222222-2222-4222-8222-222222222222/refund"), await post(`${ITEM}/refund`), await post(`${ITEM}/refund`)].map((r) => r.status);
    restore();
    expect(statuses).toEqual([503, 503, 503, 503]);
    nothingMoved();
  });

  it("a caller without reverse_transactions is still refused with 403 and nothing moves", async () => {
    role = { name: "t", permissions: {} };
    const res = await post(`${ITEM}/refund`);
    restore();
    expect(res.status).toBe(403);
    nothingMoved();
  });

  it("no alternate route can perform a refund-out: exactly one refund route exists and the router has no payment-provider or direct-refund-insert code", () => {
    restore();
    const src = read("src/routes/admin.ts");
    expect(src.match(/router\.(post|put|patch)\(\s*"[^"]*refund[^"]*"/g)).toEqual(['router.post("/suspense/:transactionId/refund"']);
    expect(src).not.toMatch(/from "\.\.\/lib\/payments"/);
    expect(src).not.toMatch(/paymentProvider/);
    expect(src).not.toMatch(/SUSREF/);
    expect(src).not.toMatch(/transaction_type:\s*"refund"/);
    expect(src).not.toMatch(/referenceType:\s*"refund"/);
    expect(src).not.toMatch(/externalSendAttempted|externalSendSucceeded/);
    expect(src).not.toMatch(/post_suspense_refund_out|postSuspenseRefundOut/);   // the atomic function is not wired in yet (W4/Option B)
    const handler = src.slice(src.indexOf('router.post("/suspense/:transactionId/refund"'), src.indexOf("// GET /admin/ledger/:accountId/verify-chain"));
    expect(handler).not.toMatch(/supabase|await /);                               // the handler body awaits and reads nothing
  });
});

describe("the customer-wallet resolve route is untouched and still mounted", () => {
  it("resolve still validates input (400) and looks the item up (404 unknown, 409 already refunded); it is never answered by the pause", async () => {
    const noBody = await post(`${ITEM}/resolve`, {});
    const unknown = await post(`nope/resolve`, { userId: "u1", reason: "r" });
    T("transactions").push({ id: "33333333-3333-4333-8333-333333333333", transaction_type: "suspense_credit", status: "success", total_amount: 10, metadata: { resolutionStatus: "refunded" } });
    const done = await post(`33333333-3333-4333-8333-333333333333/resolve`, { userId: "u1", reason: "r" });
    restore();
    expect([noBody.status, unknown.status, done.status]).toEqual([400, 404, 409]);
    expect((await done.json()).error).toBe("This suspense item is already refunded");
  });

  it("the resolve handler source is the established flow (wallet transfer, idempotency key, replay check) and is not mentioned by the pause", () => {
    restore();
    const src = read("src/routes/admin.ts");
    const resolve = src.slice(src.indexOf('router.post("/suspense/:transactionId/resolve"'), src.indexOf("// POST /admin/suspense/:transactionId/refund"));
    expect(resolve).toMatch(/transferBetweenAccounts|process_wallet_transfer/);
    expect(resolve).toMatch(/findIdempotentReplay/);
    expect(resolve).toMatch(/resolutionStatus: "resolved"/);
    expect(resolve).not.toMatch(/503|paused/i);
  });
});

describe("the dashboard and the verification script reflect the pause", () => {
  it("the ops dashboard makes NO refund request, shows the paused banner and label, and still exposes the assign-to-customer action", () => {
    restore();
    const page = fs.readFileSync(path.resolve(ROOT, "../ops-dashboard/src/pages/SuspensePage.tsx"), "utf8");
    expect(page).not.toMatch(/\/refund/);                                       // no request to the paused endpoint at all
    expect(page).not.toMatch(/kind: "refund"|"resolve" \| "refund"/);          // no refund modal state
    expect(page).not.toMatch(/Refund recorded|Sends .* back out of suspense/);   // nothing implies a refund was submitted or completed
    expect(page).toMatch(/data-testid="refund-paused-banner"/);
    expect(page).toMatch(/temporarily paused for a financial-safety upgrade/);
    expect(page).toMatch(/No refund has been submitted or completed/);
    expect(page).toMatch(/Refund out \(paused\)/);
    expect(page).toMatch(/\/admin\/suspense\/\$\{acting\.item\.id\}\/resolve/);   // internal resolution still wired
    expect(page).toMatch(/Assign to customer/);
    expect(page).not.toMatch(/relabel|bank refund/i);
  });

  it("the verification script expects 503 and claims no refund, no ledger movement and no balance change succeeded", () => {
    restore();
    const s = read("scripts/verify_suspense_deletion_recovery_reversal.ts");
    expect(s).toMatch(/refundRes\.status === 503/);
    expect(s).toMatch(/suspense_refund_paused/);
    expect(s).toMatch(/Suspense balance UNCHANGED by the paused refund/);
    expect(s).toMatch(/No refund transaction was created/);
    expect(s).not.toMatch(/"Refund succeeds"/);
    expect(s).not.toMatch(/Suspense debited by exactly the refunded amount/);
    expect(s).not.toMatch(/NO transfer_completed event fires for a refund/);
    // unrelated assertions are intact
    expect(s).toMatch(/Resolve succeeds/); expect(s).toMatch(/Target user credited by exactly the resolved amount/); expect(s).toMatch(/Deletion BLOCKED while balance is positive/);
  });
});

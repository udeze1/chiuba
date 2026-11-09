import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// D2: an outward payment (withdrawal, airtime, data, bill) whose provider outcome is UNKNOWN must not be refunded,
// must not be resent, and must be settled exactly once from an authoritative answer. This mounts the REAL wallet,
// utilities and webhook routers and the REAL lib/outwardPayments.ts over an in-memory database, ledger and a
// provider stub whose behaviour each test chooses. Nothing touches the network or the live project.

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/ledger", async () => ({ ...(await import("../helpers/fakeMoney")).fakeLedger }));
vi.mock("../../src/lib/payments", async () => {
  const { provider } = await import("../helpers/fakeMoney");
  return {
    paymentProvider: provider,
    getProviderByName: (n: string) => n !== "vfd" ? undefined : Object.assign(Object.create(provider), {
      verifyWebhookSignature: (_raw: Buffer, h: Record<string, unknown>) => h["x-test-sig"] === "ok",
      parseWebhookEvent: (raw: Buffer) => JSON.parse(raw.toString()),
    }),
  };
});
vi.mock("../../src/lib/events", async () => { const m = await import("../helpers/fakeMoney"); return { emitEvent: async (e: Record<string, unknown>) => { m.events.push(e); return { id: `evt-${m.events.length}` }; } }; });
vi.mock("../../src/lib/signals", async () => { const m = await import("../helpers/fakeMoney"); return { emitSignal: async (s: Record<string, unknown>) => { m.signals.push(s); }, RULES: new Proxy({}, { get: (_t, k) => String(k) }) }; });
vi.mock("../../src/lib/outcomes", async () => { const m = await import("../helpers/fakeMoney"); return { recordOutcome: async (o: Record<string, unknown>) => { m.db.operational_outcomes.push(o); } }; });
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async () => undefined }));
vi.mock("../../src/lib/rules", () => ({ enforceRules: async () => ({ allowed: true }), getUserKycTier: async () => 1, CBN_LIMITS: {} }));
vi.mock("../../src/lib/fees", () => ({ calculateFee: async () => ({ feeAmount: 10, ruleId: "rule-1" }) }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async () => undefined }));
vi.mock("../../src/lib/platformAccounts", () => ({ getChiubaOperatingAccount: async () => ({ id: "acct-operating" }), getSuspenseAccount: async () => ({ id: "suspense-1" }) }));
vi.mock("../../src/lib/treasury", async () => {
  const m = await import("../helpers/fakeMoney");
  return {
    triggerLiquidityEvent: (e: Record<string, unknown>) => { m.liquidity.push(e); },
    lockSettlementReserve: async () => { const id = `reserve-${m.reserves.locked.length + 1}`; m.reserves.locked.push(id); return id; },
    releaseSettlementReserve: async (id: string, reason: string) => { m.reserves.released.push({ id, reason }); },
    createSettlementForecast: async () => "forecast-1", fulfillSettlementForecast: async () => undefined, markForecastFailed: async () => undefined,
    fulfillSettlementForecastByTransaction: async () => undefined, markForecastFailedByTransaction: async () => undefined,
  };
});
vi.mock("../../src/middleware/auth", () => ({ authMiddleware: (req: any, _res: any, next: any) => { req.userId = req.headers["x-user"]; next(); } }));
vi.mock("../../src/middleware/maintenanceGate", () => ({ blockDuringMaintenance: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/requireBoundDevice", () => ({ requireBoundDevice: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/requireDeviceSignature", () => ({ requireDeviceSignature: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/requirePinVerified", () => ({ requirePinVerified: (_q: any, _s: any, n: any) => n() }));   // the account-PIN gate has its own tests (tests/auth/pin-routes); these tests are about the money rules
vi.mock("../../src/middleware/requireTransactionAuthorisation", () => ({ requireTransactionAuthorisation: () => (_q: any, _s: any, n: any) => n() }));   // payment authorisation has its own tests; these tests are about the money rules
vi.mock("../../src/middleware/rateLimiter", () => ({ transferLimiter: (_q: any, _s: any, n: any) => n(), statementLimiter: (_q: any, _s: any, n: any) => n() }));

import walletRoutes from "../../src/routes/wallet";
import utilitiesRoutes from "../../src/routes/utilities";
import webhooksRoutes from "../../src/routes/webhooks";
import { runOutwardPaymentResolution, resolveOutwardPayment, resolveOutwardPaymentByOperator, ESCALATION_AFTER_MS } from "../../src/lib/outwardPayments";
import { releaseHeldWithdrawal } from "../../src/lib/withdrawalRelease";
import { db, events, reserves, liquidity, provider, resetAll, seedUser, balanceOf, entriesFor, eventsOfType, sends } from "../helpers/fakeMoney";

let server: Server; let base: string;
beforeAll(async () => {
  const app = express();
  app.use(express.json({ verify: (req, _res, buf) => { (req as express.Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf); } }));
  app.use("/wallet", walletRoutes);
  app.use("/utilities", utilitiesRoutes);
  app.use("/webhooks", webhooksRoutes);
  await new Promise<void>(r => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise(r => server.close(r)); });
beforeEach(() => {
  resetAll();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

// A ledger call that THROWS does not say whether money moved. For transfers and withdrawals the ledger decides:
// entries exist -> carry on as debited / completed; none -> failed; partial or unreadable -> pending + flagged for an
// operator. Never an automatic retry or refund. Same rule as bills (see bills-journey.test.ts).

import { faults, fakeSupabase } from "../helpers/fakeMoney";
const post = (path: string, body: object, user = "user-1") =>
  fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", "x-user": user }, body: JSON.stringify(body) });
const START = 100_000;
const transfer = (extra: object = {}) => post("/wallet/transfer", { recipientAccountNumber: "2000000002", amount: 3000, idempotencyKey: "t-1", ...extra });
const withdraw = (extra: object = {}) => post("/wallet/withdraw", { bankCode: "058", bankAccountNumber: "0123456789", amount: 5000, idempotencyKey: "w-1", ...extra });
const two = () => { const a = seedUser().account; a.account_number = "2000000001"; const b = seedUser({ userId: "user-22", balance: 500 }).account; b.account_number = "2000000002"; };
const txOf = (type: string) => db.transactions.find(t => t.transaction_type === type)!;
const ledgerEntries = () => db.ledger_entries.filter(e => e.account_id === "acct-user-1" || e.account_id === "acct-user-22");
const ledgerUnreadable = () => {
  const realFrom = fakeSupabase.from;
  vi.spyOn(fakeSupabase, "from").mockImplementation((table: string) => {
    if (table !== "ledger_entries") return realFrom(table);
    const b: any = { select: () => b, eq: () => b, then: (res: any) => Promise.resolve({ data: null, error: { message: "db unreachable" } }).then(res) };
    return b;
  });
};

describe("transfer: the ledger decides after a thrown error", () => {
  it("the transfer committed but the caller was told it failed -> it is COMPLETED, once: both balances moved once, success status, both parties notified", async () => {
    two(); faults.ledger.transferAfterCommit = 1;
    const res = await transfer();
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ success: true, newBalance: START - 3000 });
    expect(txOf("transfer").status).toBe("success");
    expect(ledgerEntries()).toHaveLength(2);
    expect(balanceOf("acct-user-1")).toBe(START - 3000);
    expect(balanceOf("acct-user-22")).toBe(500 + 3000);
    expect(eventsOfType("transfer_completed")).toHaveLength(2);
    expect(eventsOfType("transfer_failed")).toHaveLength(0);
  });

  it("nothing moved -> FAILED, as before: no entries, balances unchanged, a failure event", async () => {
    two(); faults.ledger.transfer = 1;
    const res = await transfer();
    expect(res.status).toBe(500);
    expect(txOf("transfer").status).toBe("failed");
    expect(ledgerEntries()).toHaveLength(0);
    expect(balanceOf("acct-user-1")).toBe(START);
    expect(eventsOfType("transfer_failed")).toHaveLength(1);
  });

  it("only the debit exists (half done) -> PENDING and flagged for an operator; not failed, not refunded, not retried", async () => {
    two(); faults.ledger.credit = 1;
    const res = await transfer();
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ status: "processing" });
    expect(txOf("transfer").status).toBe("pending");
    expect(txOf("transfer").metadata).toMatchObject({ requiresManualReview: true, account_id: "acct-user-1" });
    expect(txOf("transfer").metadata.manualReviewReason).toMatch(/^transfer_ledger_state_unknown/);
    expect(db.transactions.filter(t => t.transaction_type === "reversal")).toHaveLength(0);
    expect(eventsOfType("transfer_failed")).toHaveLength(0);
    expect(eventsOfType("transfer_completed")).toHaveLength(0);
    expect(db.operational_outcomes.some((o: any) => o.status === "pending_review")).toBe(true);
  });

  it("the ledger cannot be read -> PENDING and flagged; a repeat with the same key says it is still processing and does not move money again", async () => {
    two(); faults.ledger.transfer = 1; ledgerUnreadable();
    expect((await transfer()).status).toBe(202);
    expect(txOf("transfer").status).toBe("pending");
    expect(txOf("transfer").metadata.requiresManualReview).toBe(true);
    vi.restoreAllMocks();
    const again = await transfer();
    expect(again.status).toBe(202);
    expect(await again.json()).toMatchObject({ status: "pending", idempotentReplay: true });
    expect(ledgerEntries()).toHaveLength(0);
    expect(db.transactions.filter(t => t.transaction_type === "transfer")).toHaveLength(1);
  });
});

describe("withdrawal: the ledger decides after a thrown debit", () => {
  it("the debit committed but the caller was told it failed -> it carries on as debited: sent ONCE, completed, charged once, fee once", async () => {
    seedUser(); faults.ledger.debitAfterCommit = 1;
    const res = await withdraw();
    expect(res.status).toBeLessThan(300);
    expect(sends()).toHaveLength(1);
    expect(txOf("withdrawal").status).toBe("success");
    expect(db.ledger_entries.filter(e => e.transaction_id === txOf("withdrawal").id && e.entry_type === "debit")).toHaveLength(1);
    expect(balanceOf("acct-user-1")).toBe(START - 5000 - 10);
    expect(db.transactions.filter(t => t.transaction_type === "fee")).toHaveLength(1);
    expect(db.transactions.filter(t => t.transaction_type === "reversal")).toHaveLength(0);
  });

  it("the same, then the provider answer is unknown -> pending, debit stands, no refund, no resend", async () => {
    seedUser(); faults.ledger.debitAfterCommit = 1; provider.behavior = "timeout";
    expect((await withdraw()).status).toBe(202);
    expect(txOf("withdrawal").status).toBe("pending");
    expect(sends()).toHaveLength(1);
    expect(balanceOf("acct-user-1")).toBe(START - 5000);
    expect(db.transactions.filter(t => t.transaction_type === "reversal")).toHaveLength(0);
  });

  it("the debit never happened -> FAILED, reserve released, nothing sent (as before)", async () => {
    seedUser(); faults.ledger.debit = 1;
    const res = await withdraw();
    expect(res.status).toBe(400);
    expect(txOf("withdrawal").status).toBe("failed");
    expect(sends()).toHaveLength(0);
    expect(reserves.released.map(r => r.reason)).toContain("ledger_debit_failed");
    expect(balanceOf("acct-user-1")).toBe(START);
  });

  it("the ledger cannot be read -> PENDING and flagged, the reserve is KEPT, nothing sent, nothing refunded", async () => {
    seedUser(); faults.ledger.debit = 1; ledgerUnreadable();
    const res = await withdraw();
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ status: "processing" });
    expect(txOf("withdrawal").status).toBe("pending");
    expect(txOf("withdrawal").metadata).toMatchObject({ requiresManualReview: true, account_id: "acct-user-1" });
    expect(txOf("withdrawal").metadata.manualReviewReason).toMatch(/^withdrawal_debit_state_unknown/);
    expect(sends()).toHaveLength(0);
    expect(reserves.released).toHaveLength(0);
    expect(db.transactions.filter(t => t.transaction_type === "reversal")).toHaveLength(0);
  });
});

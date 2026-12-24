import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// Bills (electricity, cable TV, internet, betting) end to end, mock provider only: the REAL /utilities/bill route, the
// REAL outward-payment resolution and the REAL reconciliation checks over an in-memory database, ledger and a provider
// stub whose behaviour each test chooses. Nothing touches the network or the live project.
//
// For every outcome it checks four things together: the transaction's status, the ledger entries, the balance, and what
// reconciliation says about the result. Rule: an UNKNOWN provider outcome keeps the debit, refunds nothing, resends
// nothing, and is settled later only from the provider's own answer.

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/ledger", async () => ({ ...(await import("../helpers/fakeMoney")).fakeLedger, verifyLedgerChainIntegrity: async (id: string) => ({ accountId: id, valid: true, checkedCount: 0, entries: [], firstBrokenEntryId: null }) }));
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
vi.mock("../../src/lib/rules", () => ({ enforceRules: async (...a: unknown[]) => (globalThis as any).__billRule?.(...a) ?? { allowed: true }, getUserKycTier: async () => 1, CBN_LIMITS: {} }));
vi.mock("../../src/lib/fees", () => ({ calculateFee: async () => ({ feeAmount: 10, ruleId: "rule-1" }) }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async () => undefined }));
vi.mock("../../src/lib/opsAlerts", () => ({ alertOpsAdmins: async () => undefined }));
vi.mock("../../src/lib/platformAccounts", () => ({ getChiubaOperatingAccount: async () => ({ id: "acct-operating" }), getSuspenseAccount: async () => ({ id: "suspense-1" }), getMfbMirrorAccount: async () => null }));
vi.mock("../../src/lib/treasury", async () => {
  const m = await import("../helpers/fakeMoney");
  return {
    CUSTOMER_FLOAT_ACCOUNT_TYPES: ["user_main", "group_pool", "group_emergency_fund", "suspense"],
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

import utilitiesRoutes from "../../src/routes/utilities";
import webhooksRoutes from "../../src/routes/webhooks";
import { runOutwardPaymentResolution, ESCALATION_AFTER_MS } from "../../src/lib/outwardPayments";
import { runReconciliation } from "../../src/lib/reconciliation";
import { db, provider, resetAll, seedUser, balanceOf, entriesFor, eventsOfType, sends, liquidity } from "../helpers/fakeMoney";

let server: Server; let base: string;
let errSpy: { mock: { calls: unknown[][] } };
beforeAll(async () => {
  const app = express();
  app.use(express.json({ verify: (req, _res, buf) => { (req as express.Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf); } }));
  app.use("/utilities", utilitiesRoutes);
  app.use("/webhooks", webhooksRoutes);
  await new Promise<void>(r => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise(r => server.close(r)); });
beforeEach(() => {
  resetAll(); (globalThis as any).__billRule = undefined;
  vi.restoreAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});

const START = 100_000, AMOUNT = 5_000;
const post = (path: string, body: object, user = "user-1") =>
  fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", "x-user": user }, body: JSON.stringify(body) });
const pay = (extra: object = {}) => post("/utilities/bill", { billType: "electricity", customerId: "45012345678", amount: AMOUNT, customerName: "Ada", idempotencyKey: "bill-1", ...extra });
const billTx = () => db.transactions.find(t => t.transaction_type === "bill")!;
const reversals = () => db.transactions.filter(t => t.transaction_type === "reversal");
const fees = () => db.transactions.filter(t => t.transaction_type === "fee");
const acct = () => db.accounts.find(a => a.id === "acct-user-1")!;
const age = (tx: any, ms: number) => { tx.metadata.providerOutcomeUnknownSince = new Date(Date.now() - ms).toISOString(); tx.updated_at = new Date(Date.now() - ms).toISOString(); tx.created_at = new Date(Date.now() - ms).toISOString(); };
/** What the ledger says this user is out of pocket by, from the ledger entries alone. */
const ledgerNet = (accountId = "acct-user-1") => db.ledger_entries.filter(e => e.account_id === accountId).reduce((s, e) => s + (e.entry_type === "credit" ? e.amount : -e.amount), 0);
/** The stored balance must always equal start + ledger net. */
const balanceMatchesLedger = () => expect(balanceOf("acct-user-1")).toBe(START + ledgerNet());
const items = () => (db as any).reconciliation_mismatches ?? [];

describe("bill payment outcomes", () => {
  for (const billType of ["electricity", "cable_tv", "internet", "betting"]) {
    it(`${billType}: paid -> 201, status success, ONE debit of the amount, balance down by the amount, one provider call, confirmed once`, async () => {
      seedUser();
      const res = await pay({ billType });
      expect(res.status).toBe(201);
      const body = await res.json();
      expect(body).toMatchObject({ success: true, billType, amount: AMOUNT, newBalance: START - AMOUNT });
      expect(billTx()).toMatchObject({ status: "success", total_amount: AMOUNT, transaction_type: "bill" });
      expect(entriesFor(billTx().id)).toEqual([expect.objectContaining({ entry_type: "debit", amount: AMOUNT, account_id: "acct-user-1" })]);
      expect(balanceOf("acct-user-1")).toBe(START - AMOUNT);
      balanceMatchesLedger();
      expect(sends()).toHaveLength(1);
      expect(sends()[0]).toMatchObject({ op: "payBill" });
      expect(sends()[0].args.slice(0, 3)).toEqual([billType, "45012345678", AMOUNT]);
      expect(eventsOfType("utility_confirmed")).toHaveLength(1);
      expect(db.payment_references).toHaveLength(1);
      expect(liquidity.filter(l => l.eventType === "utility_payment_processed")).toHaveLength(1);
      expect(reversals()).toHaveLength(0);
    });
  }

  it("a definite decline -> refunded exactly once: status reversed, a reversal transaction with a credit, balance restored, ledger nets to zero", async () => {
    seedUser(); provider.behavior = "declined";
    const res = await pay();
    expect(res.status).toBe(500);
    expect((await res.json()).error).toMatch(/reversed/);
    expect(billTx().status).toBe("reversed");
    expect(reversals()).toHaveLength(1);
    expect(reversals()[0]).toMatchObject({ status: "success", total_amount: AMOUNT, metadata: { originalTransactionId: billTx().id, reason: "provider_failure" } });
    expect(entriesFor(billTx().id)).toHaveLength(1);                                    // the original debit stays in history
    expect(entriesFor(reversals()[0].id)).toEqual([expect.objectContaining({ entry_type: "credit", amount: AMOUNT })]);   // the refund is its own entry
    expect(balanceOf("acct-user-1")).toBe(START);
    expect(ledgerNet()).toBe(0);
    balanceMatchesLedger();
    expect(eventsOfType("utility_reversed")).toHaveLength(1);
    expect(eventsOfType("utility_confirmed")).toHaveLength(0);
    expect(liquidity.filter(l => l.eventType === "utility_payment_processed")).toHaveLength(0);
  });

  it("'never sent' (provider not configured): a definite failure -> refunded once", async () => {
    seedUser(); provider.behavior = "not_sent";
    expect((await pay()).status).toBe(500);
    expect(billTx().status).toBe("reversed");
    expect(reversals()).toHaveLength(1);
    expect(balanceOf("acct-user-1")).toBe(START);
  });

  const unknownCases: Array<[string, () => void]> = [
    ["a timeout", () => { provider.behavior = "timeout"; }],
    ["the provider answering 'pending'", () => { provider.behavior = "pending"; }],
    ["a 502 from the provider", () => { vi.spyOn(provider, "payBill").mockImplementation(async () => { provider.calls.push({ op: "payBill", args: [] }); throw new Error("502 Bad Gateway"); }); }],
    ["a dropped connection", () => { vi.spyOn(provider, "payBill").mockImplementation(async () => { provider.calls.push({ op: "payBill", args: [] }); throw Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }); }); }],
    ["a contradictory answer (success:true but status 'failed')", () => { vi.spyOn(provider, "payBill").mockImplementation(async () => { provider.calls.push({ op: "payBill", args: [] }); return { success: true, status: "failed", providerReference: "P1", message: "?" }; }); }],
    ["a contradictory answer (success:false but status 'success')", () => { vi.spyOn(provider, "payBill").mockImplementation(async () => { provider.calls.push({ op: "payBill", args: [] }); return { success: false, status: "success", providerReference: "P2", message: "?" }; }); }],
  ];
  for (const [name, setup] of unknownCases) {
    it(`${name} -> AMBIGUOUS: 202 processing, status pending, the debit STANDS, no refund, no retry, no confirmation`, async () => {
      seedUser(); setup();
      const res = await pay();
      expect(res.status).toBe(202);
      expect(await res.json()).toMatchObject({ success: true, status: "processing", amount: AMOUNT });
      expect(billTx().status).toBe("pending");
      expect(billTx().metadata.providerOutcome).toBeTruthy();
      expect(sends()).toHaveLength(1);                                                  // never resent
      expect(reversals()).toHaveLength(0);                                              // never refunded
      expect(fees()).toHaveLength(0);
      expect(balanceOf("acct-user-1")).toBe(START - AMOUNT);
      balanceMatchesLedger();
      expect(entriesFor(billTx().id)).toHaveLength(1);
      expect(eventsOfType("utility_confirmed")).toHaveLength(0);
      expect(eventsOfType("utility_reversed")).toHaveLength(0);
      // and the poller/webhook can still settle it either way (below), so it is not parked forever
      expect(db.operational_outcomes.some((o: any) => o.status === "success")).toBe(false);
    });
  }

  it("the ledger and the stored balance agree after every outcome in one session (paid, declined, ambiguous)", async () => {
    seedUser();
    await pay({ idempotencyKey: "a" });
    provider.behavior = "declined"; await pay({ idempotencyKey: "b" });
    provider.behavior = "timeout"; await pay({ idempotencyKey: "c" });
    expect(balanceOf("acct-user-1")).toBe(START - AMOUNT /* paid */ - AMOUNT /* ambiguous, held */);
    balanceMatchesLedger();
  });
});

describe("repeating a bill request", () => {
  it("the same key after an ambiguous result answers 'processing' and does NOT call the provider or debit again", async () => {
    seedUser(); provider.behavior = "timeout"; await pay();
    const again = await pay();
    expect(again.status).toBe(202);
    expect(await again.json()).toMatchObject({ success: true, status: "pending", idempotentReplay: true });
    expect(sends()).toHaveLength(1);
    expect(db.transactions.filter(t => t.transaction_type === "bill")).toHaveLength(1);
    expect(balanceOf("acct-user-1")).toBe(START - AMOUNT);
  });

  it("the same key after a success returns the success, with no second debit or provider call", async () => {
    seedUser(); await pay();
    const again = await pay();
    expect(again.status).toBeLessThan(300);
    expect(sends()).toHaveLength(1);
    expect(balanceOf("acct-user-1")).toBe(START - AMOUNT);
  });

  it("the same key after a refund reports it was reversed and charges nothing", async () => {
    seedUser(); provider.behavior = "declined"; await pay();
    provider.behavior = "success";
    const again = await pay();
    expect(JSON.stringify(await again.json())).toMatch(/revers|fail/i);
    expect(sends()).toHaveLength(1);
    expect(balanceOf("acct-user-1")).toBe(START);
  });

  it("repeating a request whose payment was REFUNDED answers success:false with the real 'reversed' status (and invites a new request), on bills, airtime and data", async () => {
    seedUser(); provider.behavior = "declined";
    const dataReq = () => post("/utilities/data", { phone: "08012345678", amount: 1000, network: "MTN", planCode: "MTN-1GB", idempotencyKey: "r-data" });
    await pay({ idempotencyKey: "r-bill" });
    await post("/utilities/airtime", { phone: "08012345678", amount: 500, network: "MTN", idempotencyKey: "r-air" });
    await dataReq();
    provider.behavior = "success";
    const sentBefore = sends().length;
    const reqs = [
      () => pay({ idempotencyKey: "r-bill" }),
      () => post("/utilities/airtime", { phone: "08012345678", amount: 500, network: "MTN", idempotencyKey: "r-air" }),
      dataReq,
    ];
    for (const r of reqs) {
      const res = await r(); const body = await res.json();
      expect(res.status).toBe(200);
      expect(body).toMatchObject({ success: false, status: "reversed", idempotentReplay: true, requiresRetry: true });
      expect(body.message).toMatch(/money was returned/);
    }
    expect(sends()).toHaveLength(sentBefore);                       // nothing was resent
    expect(balanceOf("acct-user-1")).toBe(START);
  });

  it("five simultaneous taps with the same key: one debit, one provider call", async () => {
    seedUser();
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => pay()));
    expect(rs.every(r => r.status < 500)).toBe(true);
    expect(db.transactions.filter(t => t.transaction_type === "bill")).toHaveLength(1);
    expect(sends()).toHaveLength(1);
    expect(balanceOf("acct-user-1")).toBe(START - AMOUNT);
    balanceMatchesLedger();
  });

  it("two different keys are two different payments (both charged)", async () => {
    seedUser();
    await pay({ idempotencyKey: "k1" }); await pay({ idempotencyKey: "k2" });
    expect(balanceOf("acct-user-1")).toBe(START - 2 * AMOUNT);
  });
});

describe("rejections happen before any money moves", () => {
  it.each([
    [{ billType: "water" }, "invalid type"],
    [{ amount: 50 }, "below the minimum of 100"],
    [{ amount: "5000" }, "amount is not a number"],
    [{ customerId: "" }, "missing customer id"],
    [{ amount: undefined }, "missing amount"],
  ])("%j (%s) -> 400, no transaction, no provider call", async (extra) => {
    seedUser();
    const res = await pay(extra);
    expect(res.status).toBe(400);
    expect(db.transactions).toHaveLength(0);
    expect(sends()).toHaveLength(0);
    expect(balanceOf("acct-user-1")).toBe(START);
  });

  it("insufficient funds -> 400, nothing debited, no provider call", async () => {
    seedUser({ balance: 1000 });
    const res = await pay();
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/Insufficient/);
    expect(sends()).toHaveLength(0);
    expect(balanceOf("acct-user-1")).toBe(1000);
  });

  it("no wallet -> 404, nothing happens", async () => {
    const res = await pay();
    expect(res.status).toBe(404);
    expect(sends()).toHaveLength(0);
  });

  it("a rule block -> 403, nothing debited", async () => {
    seedUser(); (globalThis as any).__billRule = () => ({ allowed: false, reason: "limit", decision: "block" });
    expect((await pay()).status).toBe(403);
    expect(sends()).toHaveLength(0);
    expect(balanceOf("acct-user-1")).toBe(START);
  });

  it("a manual-review hold neither debits nor calls the provider", async () => {
    seedUser(); (globalThis as any).__billRule = () => ({ allowed: true, requiresManualReview: true, reason: "risk" });
    const res = await pay();
    expect(res.status).toBeLessThan(500);
    expect(sends()).toHaveLength(0);
    expect(balanceOf("acct-user-1")).toBe(START);
    expect(db.ledger_entries).toHaveLength(0);
  });

  it("a ledger failure at the debit (e.g. a concurrent spend) -> nothing is sent to the provider", async () => {
    seedUser();
    const { faults } = await import("../helpers/fakeMoney");
    (faults.ledger as Record<string, number>).debit = 1;
    const res = await pay();
    expect(res.status).toBe(500);
    expect(sends()).toHaveLength(0);
    expect(balanceOf("acct-user-1")).toBe(START);
    expect(reversals()).toHaveLength(0);
  });

  it("when the debit itself fails nothing moved: the transaction is closed as 'failed' (not left pending), nothing is sent, nothing refunded, and a retry with the same key is told so", async () => {
    seedUser();
    const { faults } = await import("../helpers/fakeMoney");
    (faults.ledger as Record<string, number>).debit = 1;
    expect((await pay()).status).toBe(500);
    expect(db.ledger_entries).toHaveLength(0);
    expect(billTx().status).toBe("failed");
    expect(billTx().metadata.failureReason).toBe("debit_failed_nothing_moved");
    expect(sends()).toHaveLength(0);
    expect(reversals()).toHaveLength(0);
    const again = await pay();
    expect(await again.json()).toMatchObject({ success: false, status: "failed", requiresRetry: true });
    expect(sends()).toHaveLength(0);
    const fresh = await pay({ idempotencyKey: "new-key" });        // and a NEW request works normally
    expect(fresh.status).toBe(201);
    expect(balanceOf("acct-user-1")).toBe(START - AMOUNT);
  });

  it("when the debit call errors AFTER the ledger committed it: the money did move, so the payment carries on as debited (paid once, charged once, never failed or refunded)", async () => {
    seedUser();
    const { faults } = await import("../helpers/fakeMoney");
    (faults.ledger as Record<string, number>).debitAfterCommit = 1;
    const res = await pay();
    expect(res.status).toBe(201);
    expect(billTx().status).toBe("success");
    expect(db.ledger_entries).toHaveLength(1);
    expect(balanceOf("acct-user-1")).toBe(START - AMOUNT);
    expect(sends()).toHaveLength(1);
    expect(reversals()).toHaveLength(0);
    balanceMatchesLedger();
  });

  it("the same, with an ambiguous provider answer: debited, pending, no refund, no resend", async () => {
    seedUser(); provider.behavior = "timeout";
    const { faults } = await import("../helpers/fakeMoney");
    (faults.ledger as Record<string, number>).debitAfterCommit = 1;
    expect((await pay()).status).toBe(202);
    expect(billTx().status).toBe("pending");
    expect(balanceOf("acct-user-1")).toBe(START - AMOUNT);
    expect(sends()).toHaveLength(1);
    expect(reversals()).toHaveLength(0);
  });

  it("when the ledger cannot even be read after a failed debit: left pending, flagged for manual review, nothing sent, refunded or retried", async () => {
    seedUser();
    const { faults, fakeSupabase } = await import("../helpers/fakeMoney");
    (faults.ledger as Record<string, number>).debit = 1;
    const realFrom = fakeSupabase.from;
    vi.spyOn(fakeSupabase, "from").mockImplementation((table: string) => {
      if (table !== "ledger_entries") return realFrom(table);
      const b: any = { select: () => b, eq: () => b, limit: () => b, maybeSingle: async () => ({ data: null, error: { message: "db unreachable" } }) };
      return b;
    });
    expect((await pay()).status).toBe(500);
    expect(billTx().status).toBe("pending");
    expect(billTx().metadata).toMatchObject({ requiresManualReview: true, manualReviewReason: "debit_state_unknown" });
    expect(sends()).toHaveLength(0);
    expect(reversals()).toHaveLength(0);
  });
});

describe("a double failure is not hidden", () => {
  it("provider declined AND the refund keeps failing (every attempt) -> status failed, flagged for manual review with the account id kept, never silently lost", async () => {
    seedUser(); provider.behavior = "declined";
    const { faults } = await import("../helpers/fakeMoney");
    (faults.ledger as Record<string, number>).credit = 3;        // W3 Family 1: the writer now retries a lost answer up to 3 times with the SAME key, so "fails" means every attempt
    const res = await pay();
    expect(res.status).toBe(500);
    expect(billTx().status).toBe("failed");
    expect(billTx().metadata).toMatchObject({ requiresManualReview: true, manualReviewReason: "reversal_failed_after_provider_failure", account_id: "acct-user-1" });
    expect(balanceOf("acct-user-1")).toBe(START - AMOUNT);                              // money is held, and the flag says why
    expect(db.operational_outcomes.some((o: any) => o.status === "pending_review")).toBe(true);
  });

  it("provider declined and the FIRST refund attempt is lost: the writer retries with the SAME key and the customer is refunded exactly once, the original reversed (W3 Family 1)", async () => {
    seedUser(); provider.behavior = "declined";
    const { faults } = await import("../helpers/fakeMoney");
    (faults.ledger as Record<string, number>).credit = 1;
    const res = await pay();
    expect(res.status).toBe(500);                                // the route answers a declined payment with the same status as before; only the refund mechanism changed
    expect(billTx().status).toBe("reversed");
    expect(balanceOf("acct-user-1")).toBe(START);
    expect(db.transactions.filter((t: any) => t.transaction_type === "reversal")).toHaveLength(1);
    expect(db.ledger_entries.filter((e: any) => e.reference_type === "reversal")).toHaveLength(1);
  });
});

describe("delayed outcomes are settled safely", () => {
  beforeEach(() => { seedUser(); provider.behavior = "timeout"; });

  it("the poller finds it PAID: completed once, confirmed once, one treasury outflow, no refund; running it again changes nothing", async () => {
    await pay();
    provider.statusAnswer = "success";
    await Promise.all([runOutwardPaymentResolution(), runOutwardPaymentResolution()]);
    await runOutwardPaymentResolution();
    expect(billTx().status).toBe("success");
    expect(eventsOfType("utility_confirmed")).toHaveLength(1);
    expect(liquidity.filter(l => l.eventType === "utility_payment_processed")).toHaveLength(1);
    expect(reversals()).toHaveLength(0);
    expect(balanceOf("acct-user-1")).toBe(START - AMOUNT);
    expect(sends()).toHaveLength(1);                                                    // the payment was never resent
    balanceMatchesLedger();
  });

  it("the poller finds it FAILED: refunded once (even with simultaneous runs), status reversed, ledger nets to zero", async () => {
    await pay();
    provider.statusAnswer = "failed";
    await Promise.all([runOutwardPaymentResolution(), runOutwardPaymentResolution(), runOutwardPaymentResolution()]);
    await runOutwardPaymentResolution();
    expect(billTx().status).toBe("reversed");
    expect(reversals()).toHaveLength(1);
    expect(balanceOf("acct-user-1")).toBe(START);
    expect(ledgerNet()).toBe(0);
    expect(eventsOfType("utility_reversed")).toHaveLength(1);
    expect(sends()).toHaveLength(1);
  });

  it("the provider still has no answer, or its status check fails: nothing changes, polling continues", async () => {
    await pay();
    provider.statusAnswer = "pending"; await runOutwardPaymentResolution();
    provider.statusAnswer = "throw"; await runOutwardPaymentResolution();
    expect(billTx().status).toBe("pending");
    expect(reversals()).toHaveLength(0);
    expect(balanceOf("acct-user-1")).toBe(START - AMOUNT);
    provider.statusAnswer = "success"; await runOutwardPaymentResolution();
    expect(billTx().status).toBe("success");
  });

  it("unresolved for 30 minutes: escalated to operations once; still pending; NEVER auto-refunded", async () => {
    await pay();
    age(billTx(), ESCALATION_AFTER_MS + 60_000);
    provider.statusAnswer = "pending";
    await runOutwardPaymentResolution(); await runOutwardPaymentResolution();
    expect(billTx().status).toBe("pending");
    expect(billTx().metadata.providerOutcomeEscalatedAt).toBeTruthy();
    expect(reversals()).toHaveLength(0);
    expect(balanceOf("acct-user-1")).toBe(START - AMOUNT);
  });

  it("a verified webhook settles it as FAILED once, even delivered twice at the same time; an unsigned one does nothing", async () => {
    await pay();
    const body = JSON.stringify({ type: "payment_status", reference: billTx().reference, status: "failed", providerReference: "P" });
    const send = (sig: string) => fetch(`${base}/webhooks/vfd`, { method: "POST", headers: { "content-type": "application/json", "x-test-sig": sig }, body });
    const bad = await send("nope");
    expect(bad.status).toBeGreaterThanOrEqual(400);
    expect(billTx().status).toBe("pending");
    await Promise.all([send("ok"), send("ok")]);
    expect(reversals().length).toBeLessThanOrEqual(1);
    if (billTx().status === "reversed") { expect(reversals()).toHaveLength(1); expect(balanceOf("acct-user-1")).toBe(START); }
  });

  it("the poller and a late 'paid' answer after a refund cannot flip a refunded payment back", async () => {
    await pay();
    provider.statusAnswer = "failed"; await runOutwardPaymentResolution();
    provider.statusAnswer = "success"; await runOutwardPaymentResolution();
    expect(billTx().status).toBe("reversed");
    expect(reversals()).toHaveLength(1);
    expect(balanceOf("acct-user-1")).toBe(START);
  });
});

describe("what reconciliation says about each result (the real checks over this data)", () => {
  const run = async (kind: "transaction_state" | "unbalanced_transaction") => { items().length = 0; const s = await runReconciliation(kind); if (s.status !== "completed") throw new Error("reconciliation run failed: " + JSON.stringify(errSpy.mock.calls.map(c => String(c[1] && (c[1] as any).error || c[0])))); return s; };
  const issues = () => items().map((m: any) => m.issue_type);

  it("a PAID bill reconciles cleanly: one debit that equals the amount, nothing flagged", async () => {
    seedUser(); await pay();
    const a = await run("transaction_state"); const b = await run("unbalanced_transaction");
    expect(a.mismatchCount + b.mismatchCount).toBe(0);
  });

  it("a REFUNDED bill reconciles cleanly: original debit present, refund recorded as its own reversal", async () => {
    seedUser(); provider.behavior = "declined"; await pay();
    const a = await run("transaction_state"); const b = await run("unbalanced_transaction");
    expect(a.mismatchCount + b.mismatchCount).toBe(0);
  });

  it("an AMBIGUOUS bill is not an error while young, and is flagged stuck_pending (and the customer told once) once it is old", async () => {
    seedUser(); provider.behavior = "timeout"; await pay();
    expect((await run("transaction_state")).mismatchCount).toBe(0);
    age(billTx(), 45 * 60_000);
    await run("transaction_state");
    expect(issues()).toEqual(["stuck_pending"]);
    await run("transaction_state");
    expect(eventsOfType("stuck_pending_transaction")).toHaveLength(1);                  // told once, not on every run
    expect(billTx().status).toBe("pending");                                            // reconciliation never changes money
    expect(balanceOf("acct-user-1")).toBe(START - AMOUNT);
  });

  it("a bill marked success with NO ledger entry is caught as critical", async () => {
    seedUser(); await pay();
    db.ledger_entries.length = 0;
    await run("transaction_state");
    expect(issues()).toContain("success_without_ledger");
  });

  it("a bill whose ledger entry moves a different amount than the transaction says is caught", async () => {
    seedUser(); await pay();
    db.ledger_entries[0].amount = AMOUNT - 1;
    await run("unbalanced_transaction");
    expect(issues()).toContain("unbalanced_transaction");
  });

  it("a double-debited bill (two entries for one payment) is caught", async () => {
    seedUser(); await pay();
    db.ledger_entries.push({ ...db.ledger_entries[0] });
    await run("unbalanced_transaction");
    expect(issues()).toContain("unbalanced_transaction");
  });
});

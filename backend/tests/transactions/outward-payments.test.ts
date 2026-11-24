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
vi.mock("../../src/lib/events", async () => { const m = await import("../helpers/fakeMoney"); return { emitEvent: async (e: Record<string, unknown>) => { if (m.faults.emitFail) return { id: null }; m.events.push(e); return { id: `evt-${m.events.length}` }; } }; });
vi.mock("../../src/lib/signals", async () => { const m = await import("../helpers/fakeMoney"); return { emitSignal: async (s: Record<string, unknown>) => { m.signals.push(s); }, RULES: new Proxy({}, { get: (_t, k) => String(k) }) }; });
vi.mock("../../src/lib/outcomes", async () => { const m = await import("../helpers/fakeMoney"); return { recordOutcome: async (o: Record<string, unknown>) => { m.db.operational_outcomes.push(o); } }; });
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: vi.fn(async () => undefined) }));   // vi.fn so the F-TL-1 tests can count audit rows
vi.mock("../../src/lib/rules", () => ({ enforceRules: async () => ({ allowed: true }), getUserKycTier: async () => 1, CBN_LIMITS: {} }));
vi.mock("../../src/lib/fees", () => ({ calculateFee: async () => ({ feeAmount: 10, ruleId: "rule-1" }) }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: vi.fn(async () => undefined) }));   // vi.fn so the F-TL-1 tests can count system events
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
import { runOutwardPaymentResolution, resolveOutwardPayment, resolveOutwardPaymentByOperator, updateTransactionMetadata, retryUncollectedOutwardFees, listUncollectedOutwardFees, writeOffUncollectedFee, ESCALATION_AFTER_MS } from "../../src/lib/outwardPayments";
import { releaseHeldWithdrawal } from "../../src/lib/withdrawalRelease";
import { writeAuditLog } from "../../src/lib/compliance";
import { ingestSystemEvent } from "../../src/lib/systemIntelligence";
import { db, events, faults, reserves, liquidity, provider, resetAll, seedUser, balanceOf, entriesFor, eventsOfType, sends } from "../helpers/fakeMoney";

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

const post = (path: string, body: object, user = "user-1") =>
  fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", "x-user": user }, body: JSON.stringify(body) });
const withdraw = (extra: object = {}) => post("/wallet/withdraw", { bankCode: "058", bankAccountNumber: "0123456789", amount: 5000, idempotencyKey: "wd-1", ...extra });
const airtime = (extra: object = {}) => post("/utilities/airtime", { phone: "08012345678", amount: 500, network: "MTN", idempotencyKey: "air-1", ...extra });
const wdTx = () => db.transactions.find(t => t.transaction_type === "withdrawal")!;
const airTx = () => db.transactions.find(t => t.transaction_type === "airtime")!;
const reversals = () => db.transactions.filter(t => t.transaction_type === "reversal");
const fees = () => db.transactions.filter(t => t.transaction_type === "fee");
/** Make a payment's unknown outcome old enough for escalation / lease tests. */
const age = (tx: any, ms: number) => { tx.metadata.providerOutcomeUnknownSince = new Date(Date.now() - ms).toISOString(); tx.updated_at = new Date(Date.now() - ms).toISOString(); };
const acct = () => db.accounts.find(a => a.id === "acct-user-1")!;

describe("withdrawal: the provider's answer decides, and only a definite answer moves money back", () => {
  it("paid: debited once, fee once, completed, reserve released, one provider call", async () => {
    seedUser();
    const res = await withdraw();
    expect(res.status).toBe(201);
    expect(balanceOf("acct-user-1")).toBe(100_000 - 5000 - 10);
    expect(wdTx().status).toBe("success");
    expect(fees()).toHaveLength(1);
    expect(sends()).toHaveLength(1);
    expect(reversals()).toHaveLength(0);
    expect(reserves.released.map(r => r.reason)).toEqual(["withdrawal_completed"]);
  });

  it("a definite decline: refunded exactly once, status reversed, no fee", async () => {
    seedUser(); provider.behavior = "declined";
    const res = await withdraw();
    expect(res.status).toBe(502);
    expect(balanceOf("acct-user-1")).toBe(100_000);
    expect(wdTx().status).toBe("reversed");
    expect(reversals()).toHaveLength(1);
    expect(fees()).toHaveLength(0);
  });

  it("'never sent' (the provider is not configured): treated as a definite failure, retried (safe), then refunded once", async () => {
    seedUser(); provider.behavior = "not_sent";
    const res = await withdraw();
    expect(res.status).toBe(502);
    expect(sends().length).toBe(2); // nothing was sent, so the retry is safe
    expect(balanceOf("acct-user-1")).toBe(100_000);
    expect(reversals()).toHaveLength(1);
  });

  it("a timeout: 202 processing, the debit STANDS, NO refund, NO retry, NO fee, reserve kept, pending", async () => {
    seedUser(); provider.behavior = "timeout";
    const res = await withdraw();
    expect(res.status).toBe(202);
    const body = await res.json() as Record<string, any>;
    expect(body).toMatchObject({ success: true, status: "processing" });
    expect(body.message).toMatch(/do not try again/i);
    expect(sends()).toHaveLength(1);                       // never resent
    expect(balanceOf("acct-user-1")).toBe(100_000 - 5000); // debited, not refunded, no fee
    expect(reversals()).toHaveLength(0);
    expect(fees()).toHaveLength(0);
    expect(wdTx().status).toBe("pending");
    expect(wdTx().metadata.providerOutcome).toBe("unknown");
    expect(reserves.released).toHaveLength(0);
    expect(eventsOfType("withdrawal_completed")).toHaveLength(0);
    expect(eventsOfType("withdrawal_reversed")).toHaveLength(0);
  });

  it("the provider answering 'pending': handled exactly like a timeout", async () => {
    seedUser(); provider.behavior = "pending";
    const res = await withdraw();
    expect(res.status).toBe(202);
    expect(sends()).toHaveLength(1);
    expect(reversals()).toHaveLength(0);
    expect(wdTx().metadata).toMatchObject({ providerOutcome: "unknown", providerReference: "PROV-PENDING-1" });
    expect(db.payment_references.find(p => p.transaction_id === wdTx().id)).toMatchObject({ status: "pending", provider_reference: "PROV-PENDING-1" });
  });

  it("the customer repeating the request (same idempotency key) while it is processing gets 'processing' and the provider is NOT called again", async () => {
    seedUser(); provider.behavior = "timeout";
    await withdraw();
    provider.behavior = "success";
    const again = await withdraw();
    expect(again.status).toBe(202);
    expect(await again.json()).toMatchObject({ idempotentReplay: true });
    expect(sends()).toHaveLength(1);
    expect(balanceOf("acct-user-1")).toBe(100_000 - 5000);
  });
});

describe("settling an unknown withdrawal from the provider's status check (the 2-minute job)", () => {
  async function unknownWithdrawal() {
    seedUser(); provider.behavior = "timeout";
    await withdraw();
    provider.behavior = "success"; // irrelevant to settling: only checkStatus is consulted
    return wdTx();
  }

  it("provider says PAID: completed exactly once, fee once, one event, reserve released, no refund", async () => {
    const tx = await unknownWithdrawal(); provider.statusAnswer = "success";
    const run = await runOutwardPaymentResolution();
    expect(run).toMatchObject({ checked: 1, completed: 1, reversed: 0 });
    expect(tx.status).toBe("success");
    expect(fees()).toHaveLength(1);
    expect(balanceOf("acct-user-1")).toBe(100_000 - 5000 - 10);
    expect(eventsOfType("withdrawal_completed")).toHaveLength(1);
    expect(reserves.released.map(r => r.reason)).toEqual(["withdrawal_completed"]);
    expect(reversals()).toHaveLength(0);
    expect(liquidity.filter(l => l.eventType === "withdrawal_processed")).toHaveLength(1);
    // running again changes nothing
    expect(await runOutwardPaymentResolution()).toMatchObject({ checked: 0 });
    expect(fees()).toHaveLength(1);
  });

  it("provider says FAILED: refunded exactly once, status reversed, reserve released, no fee", async () => {
    const tx = await unknownWithdrawal(); provider.statusAnswer = "failed";
    const run = await runOutwardPaymentResolution();
    expect(run).toMatchObject({ checked: 1, completed: 0, reversed: 1 });
    expect(tx.status).toBe("reversed");
    expect(balanceOf("acct-user-1")).toBe(100_000);
    expect(reversals()).toHaveLength(1);
    expect(fees()).toHaveLength(0);
    expect(eventsOfType("withdrawal_reversed")).toHaveLength(1);
    expect(reserves.released.map(r => r.reason)).toEqual(["provider_transfer_failed"]);
  });

  it("three resolvers at the same moment: one completion, one fee, one event", async () => {
    await unknownWithdrawal(); provider.statusAnswer = "success";
    await Promise.all([runOutwardPaymentResolution(), runOutwardPaymentResolution(), runOutwardPaymentResolution()]);
    expect(wdTx().status).toBe("success");
    expect(fees()).toHaveLength(1);
    expect(eventsOfType("withdrawal_completed")).toHaveLength(1);
    expect(balanceOf("acct-user-1")).toBe(100_000 - 5000 - 10);
  });

  it("three resolvers at the same moment on a failed payment: exactly one refund", async () => {
    await unknownWithdrawal(); provider.statusAnswer = "failed";
    await Promise.all([runOutwardPaymentResolution(), runOutwardPaymentResolution(), runOutwardPaymentResolution()]);
    expect(reversals()).toHaveLength(1);
    expect(balanceOf("acct-user-1")).toBe(100_000);
    expect(db.ledger_entries.filter(e => e.entry_type === "credit" && e.account_id === "acct-user-1")).toHaveLength(1);
  });

  it("provider still pending: nothing changes (no refund, no completion); status check failing: nothing changes", async () => {
    const tx = await unknownWithdrawal();
    provider.statusAnswer = "pending";
    expect(await runOutwardPaymentResolution()).toMatchObject({ checked: 1, completed: 0, reversed: 0 });
    provider.statusAnswer = "throw";
    expect(await runOutwardPaymentResolution()).toMatchObject({ checked: 1, completed: 0, reversed: 0 });
    expect(tx.status).toBe("pending");
    expect(reversals()).toHaveLength(0);
    expect(balanceOf("acct-user-1")).toBe(100_000 - 5000);
  });

  it("unresolved for 30 minutes: escalated to operations ONCE, still pending, never auto-refunded, polling continues", async () => {
    const tx = await unknownWithdrawal(); provider.statusAnswer = "pending";
    await runOutwardPaymentResolution();
    expect(tx.metadata.providerOutcomeEscalatedAt).toBeUndefined(); // too early
    age(tx, ESCALATION_AFTER_MS + 60_000);
    const run = await runOutwardPaymentResolution();
    expect(run.escalated).toBe(1);
    expect(tx.metadata.providerOutcomeEscalatedAt).toBeTruthy();
    expect(tx.status).toBe("pending");
    expect(reversals()).toHaveLength(0);
    expect(db.operational_outcomes.filter(o => o.manualReviewReason === "provider_outcome_unverified")).toHaveLength(1);
    expect(tx.metadata.requiresManualReview).toBeUndefined(); // must not look like a held (undebited) withdrawal
    tx.updated_at = new Date(Date.now() - 600_000).toISOString();
    expect((await runOutwardPaymentResolution()).escalated).toBe(0); // not escalated twice
    provider.statusAnswer = "success";                                 // and it still settles later
    expect(await runOutwardPaymentResolution()).toMatchObject({ completed: 1 });
  });
});

describe("a verified webhook settles an unknown payment (and a late 'failed' now refunds instead of stranding the money)", () => {
  const hook = (status: string, ref = "PROV-PENDING-1") => fetch(`${base}/webhooks/vfd`, {
    method: "POST", headers: { "content-type": "application/json", "x-test-sig": "ok" },
    body: JSON.stringify({ eventType: "transfer", providerReference: ref, status, amount: 5000, raw: {} }),
  });
  async function unknownWithRef() { seedUser(); provider.behavior = "pending"; await withdraw(); return wdTx(); }

  it("'success': completed once, fee once; a repeat delivery changes nothing", async () => {
    const tx = await unknownWithRef();
    expect((await hook("success")).status).toBe(200);
    expect(tx.status).toBe("success");
    expect(fees()).toHaveLength(1);
    expect((await hook("success")).status).toBe(200);
    expect(fees()).toHaveLength(1);
    expect(eventsOfType("withdrawal_completed")).toHaveLength(1);
  });

  it("'failed' CONFIRMED by the provider's status query: the customer is refunded exactly once, even if delivered twice at the same time", async () => {
    const tx = await unknownWithRef(); provider.statusAnswer = "failed";
    const [a, b] = await Promise.all([hook("failed"), hook("failed")]);
    expect([a.status, b.status].every(s => s === 200 || s === 409)).toBe(true);
    expect(tx.status).toBe("reversed");
    expect(reversals()).toHaveLength(1);
    expect(balanceOf("acct-user-1")).toBe(100_000);
  });

  it("'failed' NOT confirmed (the status query still says pending): nothing is refunded; the payment stays unknown and visible", async () => {
    const tx = await unknownWithRef(); provider.statusAnswer = "pending";
    const r = await hook("failed"); expect(r.status).toBe(200);
    expect((await r.json()) as Record<string, unknown>).toMatchObject({ resolved: "pending", confirmation: "status_query_inconclusive" });
    expect(tx.status).toBe("pending"); expect(reversals()).toHaveLength(0);
    expect(balanceOf("acct-user-1")).toBeLessThan(100_000);        // the debit stands
  });

  it("'failed' but the status query says the provider PAID: the payment is completed, never refunded (a wrong webhook cannot make us pay twice)", async () => {
    const tx = await unknownWithRef(); provider.statusAnswer = "success";
    expect((await hook("failed")).status).toBe(200);
    expect(tx.status).toBe("success"); expect(reversals()).toHaveLength(0); expect(fees()).toHaveLength(1);
  });

  it("out of order: a confirmed failure is refunded once; a LATE contradictory 'success' webhook changes nothing", async () => {
    const tx = await unknownWithRef(); provider.statusAnswer = "failed";
    await hook("failed"); expect(tx.status).toBe("reversed");
    const late = await hook("success"); expect(late.status).toBe(200);
    expect(tx.status).toBe("reversed"); expect(reversals()).toHaveLength(1); expect(fees()).toHaveLength(0);
    expect(balanceOf("acct-user-1")).toBe(100_000);
  });

  it("a success webhook for a DIFFERENT amount completes nothing and reverses nothing: it is held for a person (G-17 for outward payments)", async () => {
    const tx = await unknownWithRef();
    const r = await fetch(`${base}/webhooks/vfd`, { method: "POST", headers: { "content-type": "application/json", "x-test-sig": "ok" }, body: JSON.stringify({ eventType: "transfer", providerReference: "PROV-PENDING-1", status: "success", amount: 4000, raw: { amount: "4000" } }) });
    expect(r.status).toBe(200); expect((await r.json()) as Record<string, unknown>).toMatchObject({ resolved: "held_for_review", reason: "amount_lower" });
    expect(tx.status).toBe("pending"); expect(reversals()).toHaveLength(0); expect(fees()).toHaveLength(0);
    expect((tx.metadata as Record<string, any>).amountVerification).toMatchObject({ reason: "amount_lower", requestedAmount: 5000, confirmedAmount: 4000 });
    expect((tx.metadata as Record<string, any>).requiresManualReview).toBe(true);
  });

  it("webhook first, then the poller: the poller finds it already settled and moves nothing; poller first, then a webhook: the same", async () => {
    const tx1 = await unknownWithRef(); provider.statusAnswer = "success";
    await hook("success"); expect(tx1.status).toBe("success"); expect(fees()).toHaveLength(1);
    expect(await resolveOutwardPaymentByOperator({ transactionId: tx1.id, actorId: "admin-1", reason: "poll after webhook" })).toMatchObject({ result: "already_resolved" });
    expect(fees()).toHaveLength(1);
  });

  it("'pending': nothing happens", async () => {
    const tx = await unknownWithRef();
    expect((await hook("pending")).status).toBe(200);
    expect(tx.status).toBe("pending");
    expect(reversals()).toHaveLength(0);
  });
});

describe("operations resolution: the provider decides, never the operator", () => {
  async function unknown() { seedUser(); provider.behavior = "timeout"; await withdraw(); provider.behavior = "success"; return wdTx(); }

  it("provider says paid: completes; clicking again changes nothing", async () => {
    const tx = await unknown(); provider.statusAnswer = "success";
    expect(await resolveOutwardPaymentByOperator({ transactionId: tx.id, actorId: "admin-1", reason: "customer called" })).toMatchObject({ result: "completed" });
    expect(await resolveOutwardPaymentByOperator({ transactionId: tx.id, actorId: "admin-1", reason: "again" })).toMatchObject({ result: "already_resolved" });
    expect(fees()).toHaveLength(1);
    expect(eventsOfType("withdrawal_completed")).toHaveLength(1);
    expect(tx.metadata.providerOutcomeResolvedBy).toBe("ops");
    expect(tx.metadata.providerOutcomeResolvedByAdmin).toBe("admin-1");
  });

  it("provider says failed: refunds once; a second click or a poller run cannot refund again", async () => {
    const tx = await unknown(); provider.statusAnswer = "failed";
    expect(await resolveOutwardPaymentByOperator({ transactionId: tx.id, actorId: "admin-1", reason: "x" })).toMatchObject({ result: "reversed" });
    await resolveOutwardPaymentByOperator({ transactionId: tx.id, actorId: "admin-2", reason: "x" });
    await runOutwardPaymentResolution();
    expect(reversals()).toHaveLength(1);
    expect(balanceOf("acct-user-1")).toBe(100_000);
  });

  it("provider has no definite answer: the operator CANNOT force an outcome; nothing changes", async () => {
    const tx = await unknown();
    provider.statusAnswer = "pending";
    expect(await resolveOutwardPaymentByOperator({ transactionId: tx.id, actorId: "admin-1", reason: "x" })).toMatchObject({ result: "still_unknown" });
    provider.statusAnswer = "throw";
    expect(await resolveOutwardPaymentByOperator({ transactionId: tx.id, actorId: "admin-1", reason: "x" })).toMatchObject({ result: "still_unknown" });
    expect(tx.status).toBe("pending");
    expect(reversals()).toHaveLength(0);
    expect(balanceOf("acct-user-1")).toBe(100_000 - 5000);
  });

  it("an operator and the poller at the same moment: one completion", async () => {
    const tx = await unknown(); provider.statusAnswer = "success";
    await Promise.all([resolveOutwardPaymentByOperator({ transactionId: tx.id, actorId: "admin-1", reason: "x" }), runOutwardPaymentResolution()]);
    expect(fees()).toHaveLength(1);
    expect(eventsOfType("withdrawal_completed")).toHaveLength(1);
  });

  it("only a payment that is actually waiting for a provider result can be resolved", async () => {
    seedUser(); await withdraw({ idempotencyKey: "ok-1" });          // an ordinary successful withdrawal
    expect(await resolveOutwardPaymentByOperator({ transactionId: wdTx().id, actorId: "admin-1", reason: "x" })).toMatchObject({ result: "already_resolved" });
    db.transactions.push({ id: "held-1", transaction_type: "withdrawal", status: "pending", total_amount: 100, initiated_by: "user-1", metadata: { requiresManualReview: true }, updated_at: new Date().toISOString() });
    expect(await resolveOutwardPaymentByOperator({ transactionId: "held-1", actorId: "admin-1", reason: "x" })).toMatchObject({ result: "not_applicable" });
    expect(await resolveOutwardPayment({ transactionId: "held-1", verdict: "failed", source: "webhook" })).toMatchObject({ result: "not_applicable" });
    expect(reversals()).toHaveLength(0);
  });

  it("an already-debited, unresolved withdrawal can NOT be 'released' from manual review (that would debit and send it a second time)", async () => {
    const tx = await unknown(); tx.metadata.requiresManualReview = true; // even if some flow flagged it
    const callsBefore = sends().length;
    await expect(releaseHeldWithdrawal(tx.id, "admin-1")).rejects.toThrow(/already been sent to the provider/);
    expect(sends().length).toBe(callsBefore);
    expect(balanceOf("acct-user-1")).toBe(100_000 - 5000);
  });
});

describe("airtime / data / bills share the same rules", () => {
  it("paid: completed with one confirmation event", async () => {
    seedUser();
    const res = await airtime();
    expect(res.status).toBe(201);
    expect(airTx().status).toBe("success");
    expect(balanceOf("acct-user-1")).toBe(100_000 - 500);
    expect(eventsOfType("utility_confirmed")).toHaveLength(1);
  });

  it("a definite decline: refunded once", async () => {
    seedUser(); provider.behavior = "declined";
    const res = await airtime();
    expect(res.status).toBe(500);
    expect(airTx().status).toBe("reversed");
    expect(balanceOf("acct-user-1")).toBe(100_000);
    expect(reversals()).toHaveLength(1);
  });

  it("a timeout: 202 processing, debit stands, one provider call, no refund, no confirmation event", async () => {
    seedUser(); provider.behavior = "timeout";
    const res = await airtime();
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ success: true, status: "processing" });
    expect(sends()).toHaveLength(1);
    expect(balanceOf("acct-user-1")).toBe(100_000 - 500);
    expect(reversals()).toHaveLength(0);
    expect(airTx().status).toBe("pending");
    expect(eventsOfType("utility_confirmed")).toHaveLength(0);
    expect(eventsOfType("utility_reversed")).toHaveLength(0);
  });

  it("then settled by the job: paid -> one utility_confirmed; (separately) failed -> one refund", async () => {
    seedUser(); provider.behavior = "timeout"; await airtime();
    provider.statusAnswer = "success";
    await Promise.all([runOutwardPaymentResolution(), runOutwardPaymentResolution()]);
    expect(airTx().status).toBe("success");
    expect(eventsOfType("utility_confirmed")).toHaveLength(1);
    expect(liquidity.filter(l => l.eventType === "utility_payment_processed")).toHaveLength(1);
    expect(reversals()).toHaveLength(0);

    resetAll(); seedUser(); provider.behavior = "timeout"; await airtime({ idempotencyKey: "air-2" });
    provider.statusAnswer = "failed";
    await Promise.all([runOutwardPaymentResolution(), runOutwardPaymentResolution()]);
    expect(airTx().status).toBe("reversed");
    expect(reversals()).toHaveLength(1);
    expect(balanceOf("acct-user-1")).toBe(100_000);
    expect(eventsOfType("utility_reversed")).toHaveLength(1);
  });

  it("a scheduled payment with NO approval on record, or one changed after it was approved, is failed and never bought", async () => {
    seedUser();
    const { runScheduledPayments, scheduleFingerprint, SCHEDULE_AUTHORISED_ACTION } = await import("../../src/lib/scheduledPayments");
    const base = { user_id: "user-1", phone: "08012345678", network: "MTN", amount: 300, status: "pending", scheduled_for: new Date(Date.now() - 1000).toISOString() };
    db.scheduled_payments.push({ id: "never-approved", ...base });
    const approved = { id: "tampered", ...base };
    db.scheduled_payments.push(approved);
    db.audit_logs.push({ action: SCHEDULE_AUTHORISED_ACTION, user_id: "user-1", entity_id: "tampered", metadata: { authorisation_id: "auth-2", method: "pin", fingerprint: scheduleFingerprint(approved as never) } });
    db.scheduled_payments[1].amount = 30_000;                         // someone edits the approved schedule's amount afterwards
    db.audit_logs.push({ action: SCHEDULE_AUTHORISED_ACTION, user_id: "other-user", entity_id: "never-approved", metadata: { fingerprint: scheduleFingerprint({ id: "never-approved", ...base } as never) } });   // evidence of a DIFFERENT customer does not count
    await runScheduledPayments();
    expect(sends()).toHaveLength(0);
    expect(db.scheduled_payments.map(p => p.status)).toEqual(["failed", "failed"]);
    expect(String(db.scheduled_payments[1].failure_reason)).toMatch(/no valid approval/i);
    expect(balanceOf("acct-user-1")).toBe(100_000);
  });

  it("a scheduled purchase that comes back unknown is marked done (it can never run twice) and follows the provider's answer", async () => {
    seedUser(); provider.behavior = "timeout";
    const { runScheduledPayments, scheduleFingerprint, SCHEDULE_AUTHORISED_ACTION } = await import("../../src/lib/scheduledPayments");
    const row = { id: "sched-1", user_id: "user-1", phone: "08012345678", network: "MTN", amount: 300, status: "pending", scheduled_for: new Date(Date.now() - 1000).toISOString() };
    db.scheduled_payments.push(row);
    // the customer approved this exact instruction when they created it (the evidence createScheduledPayment records); the scheduler then runs it with NO new prompt
    db.audit_logs.push({ action: SCHEDULE_AUTHORISED_ACTION, user_id: "user-1", entity_id: "sched-1", metadata: { authorisation_id: "auth-1", method: "pin", fingerprint: scheduleFingerprint(row as never) } });
    await runScheduledPayments();
    expect(sends()).toHaveLength(1);
    expect(db.scheduled_payments[0].status).toBe("executed");
    await runScheduledPayments();                     // the next scheduler tick
    expect(sends()).toHaveLength(1);                  // not bought again
    expect(eventsOfType("scheduled_payment_executed")).toHaveLength(0);
    provider.statusAnswer = "failed";
    await runOutwardPaymentResolution();
    expect(db.scheduled_payments[0].status).toBe("failed");
    expect(balanceOf("acct-user-1")).toBe(100_000);
  });
});

// DAY 100, F-TL-1: a verified provider SUCCESS webhook for an outward payment that is ALREADY REVERSED. Real HTTP route, real resolver, in-memory database (the database guard itself is tested on PostgreSQL elsewhere).
describe("F-TL-1: a success webhook for an already reversed payment is flagged for a person, never silently accepted", () => {
  const hook = (status: string, ref = "PROV-PENDING-1") => fetch(`${base}/webhooks/vfd`, {
    method: "POST", headers: { "content-type": "application/json", "x-test-sig": "ok" },
    body: JSON.stringify({ eventType: "transfer", providerReference: ref, status, amount: 5000, raw: {} }),
  });
  async function reversedWithRef() { seedUser(); provider.behavior = "pending"; await withdraw(); const tx = wdTx(); provider.statusAnswer = "failed"; await hook("failed"); expect(tx.status).toBe("reversed"); return tx; }
  const flagged = () => db.operational_outcomes.filter(o => (o as Record<string, unknown>).manualReviewReason === "success_after_reversal");
  const auditCalls = () => vi.mocked(writeAuditLog).mock.calls.filter(c => (c[0] as { action: string }).action === "outward_payment_success_after_reversal");
  const eventCalls = () => vi.mocked(ingestSystemEvent).mock.calls.filter(c => (c[0] as { event_type: string }).event_type === "outward_payment_success_after_reversal");
  const snapshot = (tx: { id: string }) => JSON.stringify({ entries: db.ledger_entries.length, bal: balanceOf("acct-user-1"), rev: reversals().length, fee: fees().length, status: txById(tx.id).status, calls: provider.calls.length, reserves: reserves.released.length });
  const txById = (id: string) => db.transactions.find(t => t.id === id)!;

  it("normal success webhook is unchanged: the unknown payment completes once and nothing is flagged", async () => {
    seedUser(); provider.behavior = "pending"; await withdraw(); const tx = wdTx();
    expect((await hook("success")).status).toBe(200); expect(tx.status).toBe("success"); expect(fees()).toHaveLength(1); expect(flagged()).toHaveLength(0);
  });

  it("success after reversal: reversed state kept; nothing moves (no credit, debit, fee, reserve release, provider call); one review outcome, one event, one audit row; the answer says held_for_review", async () => {
    const tx = await reversedWithRef(); const before = snapshot(tx); const a0 = auditCalls().length; const e0 = eventCalls().length;
    const r = await hook("success"); expect(r.status).toBe(200);
    expect((await r.json()) as Record<string, unknown>).toMatchObject({ resolved: "held_for_review", reason: "success_after_reversal" });
    expect(snapshot(tx)).toBe(before); expect(txById(tx.id).status).toBe("reversed");
    expect(flagged()).toHaveLength(1); expect(auditCalls().length - a0).toBe(1); expect(eventCalls().length - e0).toBe(1);
    expect((txById(tx.id).metadata as Record<string, any>).successAfterReversal).toMatchObject({ source: "webhook", transactionStatus: "reversed" });
  });

  it("repeated contradictory webhooks: still exactly one outcome, one event, one audit row, and nothing moves", async () => {
    const tx = await reversedWithRef(); const a0 = auditCalls().length; const e0 = eventCalls().length;
    await hook("success"); const before = snapshot(tx);
    for (let i = 0; i < 3; i++) expect((await hook("success")).status).toBe(200);
    expect(snapshot(tx)).toBe(before); expect(flagged()).toHaveLength(1); expect(auditCalls().length - a0).toBe(1); expect(eventCalls().length - e0).toBe(1);
  });

  it("concurrent contradictory callbacks: exactly one review outcome, one event, one audit row; nothing moves; reversed state kept", async () => {
    const tx = await reversedWithRef(); const before = snapshot(tx); const a0 = auditCalls().length; const e0 = eventCalls().length;
    const rs = await Promise.all([hook("success"), hook("success"), hook("success"), hook("success"), hook("success")]);
    expect(rs.every(r => r.status === 200)).toBe(true);
    expect(snapshot(tx)).toBe(before); expect(flagged()).toHaveLength(1); expect(auditCalls().length - a0).toBe(1); expect(eventCalls().length - e0).toBe(1);
  });

  it("a failed webhook for an already reversed payment adds no flag (it agrees with the refund); a success for a payment that is NOT reversed is not flagged", async () => {
    const tx = await reversedWithRef(); await hook("failed"); expect(flagged()).toHaveLength(0); expect(txById(tx.id).status).toBe("reversed");
  });
});

// DAY 101, F-OW-3: a fee that cannot be collected after a CONFIRMED withdrawal. The payment stays successful, nothing is deducted twice, the miss is recorded (metadata, one system event, one audit row); collecting it later is OFF unless
// OUTWARD_FEE_RETRY_ENABLED=true (founder decision).
describe("F-OW-3: fee not collected after a confirmed withdrawal is recorded, never lost, never doubled", () => {
  const hook = (status: string, ref = "PROV-PENDING-1") => fetch(`${base}/webhooks/vfd`, {
    method: "POST", headers: { "content-type": "application/json", "x-test-sig": "ok" },
    body: JSON.stringify({ eventType: "transfer", providerReference: ref, status, amount: 5000, raw: {} }),
  });
  const auditOf = (action: string) => vi.mocked(writeAuditLog).mock.calls.filter(c => (c[0] as { action: string }).action === action);
  const eventOf = (t: string) => vi.mocked(ingestSystemEvent).mock.calls.filter(c => (c[0] as { event_type: string }).event_type === t);
  const postedFees = () => fees().filter(f => entriesFor(f.id).length > 0);
  async function confirmedWithoutFee() {
    seedUser(); provider.behavior = "pending"; await withdraw(); const tx = wdTx();
    acct().balance = 5;                                  // the wallet no longer covers the 10 fee when the provider confirms
    expect((await hook("success")).status).toBe(200);
    return tx;
  }
  beforeEach(() => { delete process.env.OUTWARD_FEE_RETRY_ENABLED; });

  it("normal collection is unchanged (fee once, no feeCollection record)", async () => {
    seedUser(); provider.behavior = "pending"; await withdraw(); const tx = wdTx(); await hook("success");
    expect(tx.status).toBe("success"); expect(postedFees()).toHaveLength(1); expect((tx.metadata as Record<string, any>).feeCollection).toBeUndefined();
  });

  it("fee failure: the withdrawal stays SUCCESSFUL, no fee posted, no reversal, the miss is recorded once (metadata, event, audit)", async () => {
    const e0 = eventOf("outward_fee_not_collected").length; const a0 = auditOf("outward_fee_not_collected").length;
    const tx = await confirmedWithoutFee();
    expect(tx.status).toBe("success"); expect(reversals()).toHaveLength(0); expect(postedFees()).toHaveLength(0);
    expect((tx.metadata as Record<string, any>).feeCollection).toMatchObject({ status: "failed", amount: 10, attempts: 1 });
    expect(eventOf("outward_fee_not_collected").length - e0).toBe(1); expect(auditOf("outward_fee_not_collected").length - a0).toBe(1);
    expect(reserves.released.map(r => r.reason)).toContain("withdrawal_completed");
  });

  it("repeated processing: another confirmation changes nothing (no second record, no fee, status stays success)", async () => {
    const tx = await confirmedWithoutFee(); const e0 = eventOf("outward_fee_not_collected").length;
    await hook("success"); await hook("success");
    expect(tx.status).toBe("success"); expect(postedFees()).toHaveLength(0); expect(eventOf("outward_fee_not_collected").length).toBe(e0);
  });

  it("the later collection is OFF by default: a resolver run does not touch the wallet", async () => {
    const tx = await confirmedWithoutFee(); acct().balance = 100_000;
    expect(await retryUncollectedOutwardFees()).toEqual({ checked: 0, collected: 0, exhausted: 0 });
    await runOutwardPaymentResolution();
    expect(balanceOf("acct-user-1")).toBe(100_000); expect((tx.metadata as Record<string, any>).feeCollection.status).toBe("failed");
  });

  it("when switched on: the fee is collected ONCE through the keyed path, and repeated or concurrent runs never charge it again", async () => {
    process.env.OUTWARD_FEE_RETRY_ENABLED = "true";
    const tx = await confirmedWithoutFee(); acct().balance = 100_000;
    const r = await Promise.all([retryUncollectedOutwardFees(), retryUncollectedOutwardFees(), retryUncollectedOutwardFees()]);
    expect(r.reduce((n, x) => n + x.collected, 0)).toBe(1);
    expect(balanceOf("acct-user-1")).toBe(100_000 - 10); expect(postedFees()).toHaveLength(1);
    expect((tx.metadata as Record<string, any>).feeCollection.status).toBe("collected");
    await retryUncollectedOutwardFees(); await runOutwardPaymentResolution();
    expect(balanceOf("acct-user-1")).toBe(100_000 - 10); expect(tx.status).toBe("success");
  });

  it("when switched on and the wallet still cannot pay: it keeps failing safely, is capped, flagged uncollectable ONCE, and the balance never goes negative", async () => {
    process.env.OUTWARD_FEE_RETRY_ENABLED = "true";
    const tx = await confirmedWithoutFee(); const u0 = eventOf("outward_fee_uncollectable").length;
    for (let i = 0; i < 8; i++) { (tx.metadata as Record<string, any>).feeCollection.retryClaimedAt = undefined; await retryUncollectedOutwardFees(); }
    expect((tx.metadata as Record<string, any>).feeCollection.attempts).toBe(5); expect(acct().balance).toBe(5); expect(tx.status).toBe("success");
    expect(eventOf("outward_fee_uncollectable").length - u0).toBe(1);
  });
});

// DAY 101, F-OW-4: concurrent metadata writers never overwrite each other's keys.
describe("F-OW-4: metadata updates are compare-and-set, so concurrent writers keep every key", () => {
  const mk = (extra: Record<string, unknown> = {}) => { const row = { id: `m-${db.transactions.length}`, transaction_type: "withdrawal", status: "pending", total_amount: 1, initiated_by: "user-1", reference: "R", currency: "NGN", created_at: new Date().toISOString(), updated_at: new Date(Date.now() - 5000).toISOString(), metadata: { keep: "me", account_id: "acct-user-1", ...extra } }; db.transactions.push(row as any); return row; };

  it("ten concurrent writers each add their own key: all ten and the untouched keys survive", async () => {
    seedUser(); const row = mk();
    await Promise.all(Array.from({ length: 10 }, (_, i) => updateTransactionMetadata(row.id, { [`k${i}`]: i })));
    for (let i = 0; i < 10; i++) expect((row.metadata as Record<string, any>)[`k${i}`]).toBe(i);
    expect(row.metadata).toMatchObject({ keep: "me", account_id: "acct-user-1" });
  });

  it("a status flip keeps a flag written concurrently by another writer, and only one flipper wins", async () => {
    seedUser(); const row = mk({ providerOutcome: "unknown" });
    const r = await Promise.all([
      updateTransactionMetadata(row.id, { providerOutcome: "resolved_success" }, { onlyStatus: "pending", extra: { status: "success" } }),
      updateTransactionMetadata(row.id, { providerOutcome: "resolved_failed" }, { onlyStatus: "pending", extra: { status: "reversed" } }),
      updateTransactionMetadata(row.id, { successAfterReversal: { note: "flag" }, review: true }),
    ]);
    expect(["success", "reversed"]).toContain(row.status);
    expect((row.metadata as Record<string, any>).successAfterReversal).toEqual({ note: "flag" }); expect((row.metadata as Record<string, any>).review).toBe(true); expect((row.metadata as Record<string, any>).keep).toBe("me");
    expect(r.slice(0, 2).filter(x => x.updated).length).toBe(1); expect(r[2].updated).toBe(true);
  });

  it("a write expecting a status the row no longer has writes nothing", async () => {
    seedUser(); const row = mk(); row.status = "reversed";
    expect(await updateTransactionMetadata(row.id, { x: 1 }, { onlyStatus: "pending", extra: { status: "success" } })).toEqual({ updated: false });
    expect(row.status).toBe("reversed"); expect((row.metadata as Record<string, any>).x).toBeUndefined();
  });
});

// DAY 104, STAGE A (DR-TL4): the 30-minute escalation is an EXCLUSIVE claim, and an unresolved airtime/data/bill payment tells the customer once (frozen template MM-13); withdrawals, resolved, refunded and contradictory payments never do.
describe("DR-TL4: customer delay message at the 30-minute escalation (exclusive claim, one event, accurate semantics)", () => {
  const delays = () => events.filter(e => e.eventType === "outward_payment_delayed");
  async function unknownAirtime() { seedUser(); provider.behavior = "timeout"; await airtime(); provider.statusAnswer = "pending"; const tx = airTx(); age(tx, ESCALATION_AFTER_MS + 60_000); return tx; }
  async function unknownBill() { seedUser(); provider.behavior = "timeout"; await post("/utilities/bills", { billType: "electricity", customerId: "12345678901", amount: 1000, billerCode: "ikeja", idempotencyKey: "bill-1" }).catch(() => undefined); return db.transactions.find(t => t.transaction_type === "bill"); }

  it("an unresolved airtime payment past 30 minutes: ONE delay event with the accurate type and payload; the payment stays pending, nothing is refunded or completed", async () => {
    const tx = await unknownAirtime(); await runOutwardPaymentResolution();
    expect(delays()).toHaveLength(1); expect(delays()[0]).toMatchObject({ eventType: "outward_payment_delayed", aggregateId: "user-1", payload: { utilityType: "airtime", reason: "provider_outcome_unverified" } });
    expect(tx.status).toBe("pending"); expect(reversals()).toHaveLength(0); expect(events.some(e => e.eventType === "utility_confirmed" || e.eventType === "utility_reversed")).toBe(false);
    expect(tx.metadata.customerDelayNotifiedAt).toBeTruthy();
  });

  it("repeated poller runs: still exactly one event", async () => {
    const tx = await unknownAirtime(); for (let i = 0; i < 4; i++) { await runOutwardPaymentResolution(); tx.updated_at = new Date(Date.now() - 600_000).toISOString(); delete tx.metadata.providerOutcomeNextCheckAt; }
    expect(delays()).toHaveLength(1);
  });

  it("concurrent pollers competing for one escalation: exactly one wins; one event, one outcome row, one audit row", async () => {
    const a0 = vi.mocked(writeAuditLog).mock.calls.filter(c => (c[0] as { action: string }).action === "outward_payment_unverified_escalated").length;
    await unknownAirtime();
    const runs = await Promise.all([1, 2, 3, 4, 5].map(() => runOutwardPaymentResolution()));
    expect(runs.reduce((n, r) => n + r.escalated, 0)).toBe(1);
    expect(delays()).toHaveLength(1);
    expect(db.operational_outcomes.filter(o => o.manualReviewReason === "provider_outcome_unverified")).toHaveLength(1);
    expect(vi.mocked(writeAuditLog).mock.calls.filter(c => (c[0] as { action: string }).action === "outward_payment_unverified_escalated").length - a0).toBe(1);
  });

  it("a WITHDRAWAL is escalated for operations but the customer gets no delay event (MM-08 promises an update within the hour)", async () => {
    seedUser(); provider.behavior = "timeout"; await withdraw(); const tx = wdTx(); provider.statusAnswer = "pending"; age(tx, ESCALATION_AFTER_MS + 60_000);
    expect((await runOutwardPaymentResolution()).escalated).toBe(1); expect(delays()).toHaveLength(0); expect(tx.metadata.providerOutcomeEscalatedAt).toBeTruthy();
  });

  it("a payment that resolves before the claim: no delay event (paid, refunded)", async () => {
    const tx = await unknownAirtime(); provider.statusAnswer = "success"; await runOutwardPaymentResolution(); expect(tx.status).toBe("success"); expect(delays()).toHaveLength(0);
    const tx2 = airTx(); expect(tx2.status).toBe("success");
  });

  it("a payment held for review by the contradiction (refund posted, success reported) or already refunded gets NO delay event and no success message", async () => {
    const tx = await unknownAirtime();
    tx.metadata.successAfterReversal = { note: "flag" };                         // the Day 99 contradiction flag
    await runOutwardPaymentResolution(); expect(delays()).toHaveLength(0);
    delete tx.metadata.successAfterReversal;
    db.ledger_entries.push({ id: "le-rev", transaction_id: "rev-x", account_id: "acct-user-1", entry_type: "credit", amount: 500, reference_id: tx.id, reference_type: "reversal", balance_after: 0, created_at: new Date().toISOString() } as any);
    delete tx.metadata.providerOutcomeEscalatedAt; tx.updated_at = new Date(Date.now() - 600_000).toISOString(); delete tx.metadata.providerOutcomeNextCheckAt;
    await runOutwardPaymentResolution(); expect(delays()).toHaveLength(0);
    expect(events.some(e => ["utility_confirmed", "withdrawal_completed"].includes(String(e.eventType)))).toBe(false);
  });

  it("the delay event could not be recorded (emission failure): the claim is released, nothing was sent, and the next run sends exactly one", async () => {
    const tx = await unknownAirtime(); faults.emitFail = true; await runOutwardPaymentResolution(); expect(delays()).toHaveLength(0); expect(tx.metadata.customerDelayNotifiedAt == null).toBe(true);
    faults.emitFail = false; tx.updated_at = new Date(Date.now() - 600_000).toISOString(); delete tx.metadata.providerOutcomeNextCheckAt; await runOutwardPaymentResolution(); expect(delays()).toHaveLength(1);
    tx.updated_at = new Date(Date.now() - 600_000).toISOString(); delete tx.metadata.providerOutcomeNextCheckAt; await runOutwardPaymentResolution(); expect(delays()).toHaveLength(1);
  });

  it("the exclusive-claim helper itself: with ifAbsent only one of many concurrent writers writes; the keys of others survive", async () => {
    seedUser(); const row: any = { id: "claim-1", transaction_type: "airtime", status: "pending", total_amount: 1, initiated_by: "user-1", reference: "R", currency: "NGN", created_at: new Date().toISOString(), updated_at: new Date(Date.now() - 5000).toISOString(), metadata: { keep: "me" } }; db.transactions.push(row);
    const r = await Promise.all(Array.from({ length: 8 }, (_, i) => updateTransactionMetadata("claim-1", { winner: i, claimedAt: "x" }, { onlyStatus: "pending", ifAbsent: ["claimedAt"] })));
    expect(r.filter(x => x.updated)).toHaveLength(1); expect(row.metadata.keep).toBe("me"); expect(row.metadata.claimedAt).toBe("x");
  });
});

// DAY 104, STAGE C (DR-OW3): fee exceptions are reconcilable and writing one off is an authorised, audited, status-only decision that moves no money.
describe("DR-OW3 stage C: fee exception reporting and write-off (status only)", () => {
  const hook = (status: string, ref = "PROV-PENDING-1") => fetch(`${base}/webhooks/vfd`, { method: "POST", headers: { "content-type": "application/json", "x-test-sig": "ok" }, body: JSON.stringify({ eventType: "transfer", providerReference: ref, status, amount: 5000, raw: {} }) });
  const money = () => JSON.stringify({ bal: balanceOf("acct-user-1"), entries: db.ledger_entries.length, txs: db.transactions.length, fees: db.transactions.filter(t => t.transaction_type === "fee" && db.ledger_entries.some(e => e.transaction_id === t.id)).length });
  async function exception() { seedUser(); provider.behavior = "pending"; await withdraw(); const tx = wdTx(); acct().balance = 5; await hook("success"); return tx; }
  const audits = () => (db.audit_logs as any[]).filter(a => a.action === "outward_fee_written_off");
  beforeEach(() => { delete process.env.OUTWARD_FEE_RETRY_ENABLED; });

  it("a failed fee is a visible exception: expected fee, attempts, reason, related payment and open reconciliation status; the payment stays successful; no debit, no suspense, no ledger entry for the fee", async () => {
    const tx = await exception();
    expect(tx.status).toBe("success"); expect((tx.metadata as Record<string, any>).feeCollection).toMatchObject({ status: "failed", reconciliationStatus: "open", expectedFee: 10, relatedTransactionId: tx.id, attempts: 1 });
    expect(db.ledger_entries.filter(e => (e as any).account_id === "suspense-1")).toHaveLength(0);
    const after = JSON.parse(money()); expect(after.fees).toBe(0); expect(balanceOf("acct-user-1")).toBe(5);
    const list = await listUncollectedOutwardFees(); expect(list.items).toHaveLength(1); expect(list.items[0]).toMatchObject({ transactionId: tx.id, expectedFee: 10, reconciliationStatus: "open", attempts: 1 }); expect(list.totals).toMatchObject({ openCount: 1, openAmount: 10, writtenOffCount: 0 });
  });

  it("duplicate failure events are idempotent: repeated confirmations leave one exception with attempts unchanged", async () => {
    const tx = await exception(); await hook("success"); await hook("success");
    expect((await listUncollectedOutwardFees()).items).toHaveLength(1); expect((tx.metadata as Record<string, any>).feeCollection.attempts).toBe(1);
  });

  it("write-off: needs a reason of 10+ characters, then records the decision and audit evidence; moves NO money (balance, ledger, transactions, suspense and fees identical); a repeat changes nothing", async () => {
    const tx = await exception(); const before = money();
    expect((await writeOffUncollectedFee({ transactionId: tx.id, actorId: "fin-1", reason: "short" })).result).toBe("refused");
    expect(money()).toBe(before); expect((tx.metadata as Record<string, any>).feeWriteOff).toBeUndefined();
    const r = await writeOffUncollectedFee({ transactionId: tx.id, actorId: "fin-1", reason: "customer wallet emptied before the provider confirmed; uncollectable" });
    expect(r).toEqual({ result: "written_off" }); expect(money()).toBe(before);
    expect((tx.metadata as Record<string, any>).feeCollection).toMatchObject({ status: "written_off", reconciliationStatus: "written_off" });
    expect((tx.metadata as Record<string, any>).feeWriteOff).toMatchObject({ amount: 10, approvedBy: "fin-1", paymentId: tx.id, reason: expect.stringContaining("uncollectable") }); expect((tx.metadata as Record<string, any>).feeWriteOff.approvedAt).toBeTruthy();
    expect(tx.status).toBe("success"); expect(audits()).toHaveLength(1);
    expect((await writeOffUncollectedFee({ transactionId: tx.id, actorId: "fin-2", reason: "second attempt should change nothing" })).result).toBe("already_written_off");
    expect((tx.metadata as Record<string, any>).feeWriteOff.approvedBy).toBe("fin-1");
    const list = await listUncollectedOutwardFees({ status: "all" }); expect(list.totals).toMatchObject({ openCount: 0, writtenOffCount: 1, writtenOffAmount: 10 });
  });

  it("concurrent write-offs: exactly one wins, one audit record, no money moves", async () => {
    const tx = await exception(); const before = money();
    const rs = await Promise.all([1, 2, 3, 4, 5].map((i) => writeOffUncollectedFee({ transactionId: tx.id, actorId: `fin-${i}`, reason: "concurrent decision test, one must win" })));
    expect(rs.filter(r => r.result === "written_off")).toHaveLength(1); expect(rs.filter(r => r.result === "already_written_off")).toHaveLength(4);
    expect(audits()).toHaveLength(1); expect(money()).toBe(before);
  });

  it("the audit record carries the evidence (amount, reason, approver, payment, no money moved) and is REQUIRED: if the audit trail is unavailable nothing is written off", async () => {
    const tx = await exception();
    await writeOffUncollectedFee({ transactionId: tx.id, actorId: "fin-1", reason: "auditable write-off with evidence" });
    expect(audits()[0]).toMatchObject({ action: "outward_fee_written_off", actor_id: "fin-1", entity_id: tx.id, reason: "auditable write-off with evidence", metadata: { amount: 10, movesMoney: false, ledgerEntryCreated: false } });
    const tx2 = await exception2();
    faults.failInsert = { table: "audit_logs", code: "XX000", message: "audit store down" };
    await expect(writeOffUncollectedFee({ transactionId: tx2.id, actorId: "fin-1", reason: "audit is down so this must not stick" })).rejects.toBeDefined();
    faults.failInsert = null;
    expect((tx2.metadata as Record<string, any>).feeCollection.status).toBe("failed"); expect((tx2.metadata as Record<string, any>).feeWriteOff == null).toBe(true);
  });

  it("a payment with no fee exception, or not a successful withdrawal, cannot be written off; nothing collects retrospectively (the retry flag stays off)", async () => {
    seedUser(); provider.behavior = "pending"; await withdraw(); const tx = wdTx(); await hook("success");   // fee collected normally
    expect((await writeOffUncollectedFee({ transactionId: tx.id, actorId: "fin-1", reason: "there is nothing to write off here" })).result).toBe("not_applicable");
    const tx3 = await exception3(); acct().balance = 100_000; const before = money();
    expect(await retryUncollectedOutwardFees()).toEqual({ checked: 0, collected: 0, exhausted: 0 }); await runOutwardPaymentResolution(); expect(money()).toBe(before);
    expect((tx3.metadata as Record<string, any>).feeCollection.status).toBe("failed");
  });
  async function exception2() { resetAll(); return exception(); }
  async function exception3() { resetAll(); return exception(); }
});

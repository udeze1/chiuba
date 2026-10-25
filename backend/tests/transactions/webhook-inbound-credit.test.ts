import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// Route-level test of the REAL src/routes/webhooks.ts inbound-credit path, against an in-memory stand-in for the
// database that mirrors the live constraints that matter here: transactions.idempotency_key is UNIQUE, and
// payment_references has NO uniqueness on provider_reference (confirmed from the live catalog 2026-10-25).
// Every other collaborator (events, signals, rules, treasury, the ledger RPC) is stubbed; the ledger stub records
// each credit so the test can count how many times a customer was actually credited.
// Nothing here touches the network or the live project.

type Row = Record<string, any>;
const db: { accounts: Row[]; transactions: Row[]; payment_references: Row[]; ledger_entries: Row[] } = { accounts: [], transactions: [], payment_references: [], ledger_entries: [] };
const credits: Array<{ accountId: string; transactionId: string; amount: number }> = [];
const faults = { failNextCredit: false };
const DB_LATENCY_MS = 4; // every call yields, so two simultaneous requests genuinely interleave

vi.mock("../../src/lib/supabase", () => {
  const delay = () => new Promise<void>(r => setTimeout(r, DB_LATENCY_MS));
  const from = (table: keyof typeof db) => {
    let op: "select" | "insert" | "update" = "select";
    let payload: Row = {};
    const filters: Array<(r: Row) => boolean> = [];
    let head = false, wantRow = false, one: "single" | "maybe" | null = null;

    const run = async () => {
      await delay();
      const rows = db[table];
      if (op === "insert") {
        if (table === "transactions" && payload.idempotency_key && rows.some(r => r.idempotency_key === payload.idempotency_key)) {
          return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint \"transactions_idempotency_key_key\"" }, count: null };
        }
        const now = new Date().toISOString(); // the live table defaults created_at and updated_at to the same now()
        const row = { status: "pending", created_at: now, updated_at: now, ...payload };
        rows.push(row);
        return { data: wantRow ? row : null, error: null, count: null };
      }
      const matched = rows.filter(r => filters.every(f => f(r)));
      if (op === "update") { matched.forEach(r => Object.assign(r, payload)); return { data: wantRow ? matched.map(r => ({ id: r.id })) : null, error: null, count: null }; }
      if (head) return { data: null, error: null, count: matched.length };
      if (one === "maybe") {
        if (matched.length > 1) return { data: null, error: { code: "PGRST116", message: "multiple rows returned" }, count: null };
        return { data: matched[0] ?? null, error: null, count: null };
      }
      if (one === "single") return matched[0] ? { data: matched[0], error: null, count: null } : { data: null, error: { message: "no rows" }, count: null };
      return { data: matched, error: null, count: matched.length };
    };

    const b: any = {
      select: (_c?: string, opts?: { head?: boolean }) => { if (opts?.head) head = true; if (op !== "select") wantRow = true; return b; },
      insert: (p: Row) => { op = "insert"; payload = p; return b; },
      update: (p: Row) => { op = "update"; payload = p; return b; },
      eq: (c: string, v: unknown) => { filters.push(r => r[c] === v); return b; },
      gte: (c: string, v: unknown) => { filters.push(r => r[c] >= (v as never)); return b; },
      in: (c: string, v: unknown[]) => { filters.push(r => v.includes(r[c])); return b; },
      is: (c: string, v: unknown) => { filters.push(r => (r[c] ?? null) === v); return b; },
      order: () => b, limit: () => b,
      maybeSingle: () => { one = "maybe"; return run(); },
      single: () => { one = "single"; return run(); },
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => run().then(res, rej),
    };
    return b;
  };
  return { supabase: { from } };
});

vi.mock("../../src/lib/payments", () => ({
  getProviderByName: (name: string) => name !== "vfd" ? undefined : ({
    name: "vfd",
    verifyWebhookSignature: (_raw: Buffer, headers: Record<string, unknown>) => headers["x-test-sig"] === "ok",
    parseWebhookEvent: (raw: Buffer) => JSON.parse(raw.toString()),
  }),
}));
vi.mock("../../src/lib/ledger", () => ({
  creditAccount: async (p: { accountId: string; transactionId: string; amount: number }) => {
    await new Promise(r => setTimeout(r, DB_LATENCY_MS));
    if (faults.failNextCredit) { faults.failNextCredit = false; throw new Error("ledger unavailable"); }
    credits.push(p);
    db.ledger_entries.push({ transaction_id: p.transactionId, account_id: p.accountId });
    return { balanceBefore: 0, balanceAfter: p.amount, entryId: "e" };
  },
}));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "evt-1" }) }));
vi.mock("../../src/lib/signals", () => ({ emitSignal: async () => undefined, RULES: new Proxy({}, { get: () => "rule" }) }));
vi.mock("../../src/lib/outcomes", () => ({ recordOutcome: async () => undefined }));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async () => undefined }));
vi.mock("../../src/lib/rules", () => ({ enforceRules: async () => ({ allowed: true }) }));
vi.mock("../../src/lib/treasury", () => ({ triggerLiquidityEvent: () => undefined, fulfillSettlementForecastByTransaction: async () => undefined, markForecastFailedByTransaction: async () => undefined }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async () => undefined }));
vi.mock("../../src/lib/platformAccounts", () => ({ getSuspenseAccount: async () => ({ id: "suspense-1" }) }));

import webhooksRouter from "../../src/routes/webhooks";

let server: Server; let base: string;
beforeAll(async () => {
  const app = express();
  app.use(express.json({ verify: (req, _res, buf) => { (req as express.Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf); } }));
  app.use("/webhooks", webhooksRouter);
  await new Promise<void>(r => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise(r => server.close(r)); });

beforeEach(() => {
  db.accounts = [{ id: "acct-1", owner_id: "user-1", account_status: "active", account_number: "9900000001", provider: "vfd" }];
  db.transactions = []; db.payment_references = []; db.ledger_entries = []; credits.length = 0; faults.failNextCredit = false;
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

const inbound = (providerReference = "VFD-REF-1", amount = 5000) => ({
  eventType: "credit", providerReference, status: "success", amount, destinationAccountNumber: "9900000001", raw: { providerReference },
});
const deliver = (body: object, sig = "ok") => fetch(`${base}/webhooks/vfd`, { method: "POST", headers: { "content-type": "application/json", "x-test-sig": sig }, body: JSON.stringify(body) });

describe("inbound bank-transfer webhook: crediting a customer", () => {
  it("a validly signed inbound credit credits the customer exactly once, with one deposit and one payment reference", async () => {
    const res = await deliver(inbound());
    expect(res.status).toBe(200);
    expect(credits).toHaveLength(1);
    expect(credits[0]).toMatchObject({ accountId: "acct-1", amount: 5000 });
    expect(db.transactions.filter(t => t.transaction_type === "deposit" && t.status === "success")).toHaveLength(1);
    expect(db.payment_references).toHaveLength(1);
  });

  it("an invalid signature is rejected and nothing is credited", async () => {
    const res = await deliver(inbound(), "forged");
    expect(res.status).toBe(401);
    expect(credits).toHaveLength(0);
    expect(db.transactions).toHaveLength(0);
  });

  it("the provider re-delivering the same webhook AFTER the first finished does not credit twice", async () => {
    expect((await deliver(inbound())).status).toBe(200);
    const second = await deliver(inbound());
    expect(second.status).toBe(200);
    expect(credits).toHaveLength(1);
  });

  it("a zero-amount inbound credit is ignored", async () => {
    await deliver(inbound("VFD-REF-0", 0));
    expect(credits).toHaveLength(0);
  });

  it("two different transfers (different provider references) are both credited", async () => {
    await deliver(inbound("VFD-REF-A", 1000));
    await deliver(inbound("VFD-REF-B", 2000));
    expect(credits.map(c => c.amount).sort()).toEqual([1000, 2000]);
  });
});

// D1 (found in Step 1, fixed 2026-10-25): handleInboundCredit used to look the provider reference up, then insert
// the deposit with no idempotency key, so two overlapping deliveries of the same webhook both credited the customer.
// Now the deposit row is keyed on provider + provider reference, and every crediting path must win an atomic claim.
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const depositsFor = (ref: string) => db.transactions.filter(t => t.transaction_type === "deposit" && t.idempotency_key === `inbound-credit-vfd-${ref}`);

describe("D1: overlapping and repeated deliveries credit the customer exactly once", () => {
  it("two overlapping deliveries of the same transfer: one credit, one deposit, one payment reference", async () => {
    const [a, b] = await Promise.all([deliver(inbound("VFD-RACE-1")), deliver(inbound("VFD-RACE-1"))]);
    expect(credits).toHaveLength(1);
    expect(depositsFor("VFD-RACE-1")).toHaveLength(1);
    expect(db.payment_references).toHaveLength(1);
    expect(db.ledger_entries).toHaveLength(1);
    // the winner is told it credited; the other is told it is in progress (409) or already processed (200)
    const statuses = [a.status, b.status].sort();
    expect(statuses[0]).toBe(200);
    expect([200, 409]).toContain(statuses[1]);
  });

  it("five overlapping deliveries: still exactly one credit", async () => {
    const all = await Promise.all([1, 2, 3, 4, 5].map(() => deliver(inbound("VFD-RACE-5", 7000))));
    expect(credits).toHaveLength(1);
    expect(credits[0].amount).toBe(7000);
    expect(depositsFor("VFD-RACE-5")).toHaveLength(1);
    expect(all.filter(r => r.status === 200).length).toBeGreaterThanOrEqual(1);
  });

  it("an in-progress loser gets 409 (so the provider retries later) and a later retry is reported as already processed", async () => {
    const [a, b] = await Promise.all([deliver(inbound("VFD-RACE-2")), deliver(inbound("VFD-RACE-2"))]);
    const loser = a.status === 409 ? a : b.status === 409 ? b : null;
    if (loser) expect((await loser.json()) as object).toMatchObject({ inProgress: true });
    const retry = await deliver(inbound("VFD-RACE-2"));
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ alreadyProcessed: true });
    expect(credits).toHaveLength(1);
  });

  it("overlapping deliveries for DIFFERENT transfers are all credited (the claim is per transfer, not global)", async () => {
    await Promise.all([deliver(inbound("VFD-X1", 100)), deliver(inbound("VFD-X2", 200)), deliver(inbound("VFD-X3", 300))]);
    expect(credits.map(c => c.amount).sort((p, q) => p - q)).toEqual([100, 200, 300]);
  });

  it("if the credit fails, nothing is credited and the deposit stays pending (visible to reconciliation)", async () => {
    faults.failNextCredit = true;
    const res = await deliver(inbound("VFD-FAIL-1"));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ error: "processing_failed" });
    expect(credits).toHaveLength(0);
    expect(depositsFor("VFD-FAIL-1")[0].status).toBe("pending");
  });

  it("a retry while the first attempt's claim is still fresh does NOT credit (the first attempt may still be running)", async () => {
    faults.failNextCredit = true;
    await deliver(inbound("VFD-FAIL-2"));
    const retry = await deliver(inbound("VFD-FAIL-2"));
    expect(retry.status).toBe(409);
    expect(credits).toHaveLength(0);
  });

  it("a retry after the first attempt's claim has expired finishes the deposit exactly once", async () => {
    faults.failNextCredit = true;
    await deliver(inbound("VFD-FAIL-3", 4000));
    depositsFor("VFD-FAIL-3")[0].updated_at = ago(10 * 60 * 1000); // the first attempt died ten minutes ago
    const [r1, r2] = await Promise.all([deliver(inbound("VFD-FAIL-3", 4000)), deliver(inbound("VFD-FAIL-3", 4000))]);
    expect(credits).toHaveLength(1);
    expect(credits[0].amount).toBe(4000);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
    expect(depositsFor("VFD-FAIL-3")[0].status).toBe("success");
    const later = await deliver(inbound("VFD-FAIL-3", 4000));
    expect(await later.json()).toMatchObject({ alreadyProcessed: true });
    expect(credits).toHaveLength(1);
  });

  it("a first attempt that died right after creating the deposit (no payment reference yet) is finished once, with the reference added", async () => {
    db.transactions.push({ id: "tx-dead", transaction_type: "deposit", status: "pending", total_amount: 2500, initiated_by: "user-1",
      idempotency_key: "inbound-credit-vfd-VFD-DEAD-1", metadata: { account_id: "acct-1" }, created_at: ago(20 * 60 * 1000), updated_at: ago(20 * 60 * 1000) });
    const res = await deliver(inbound("VFD-DEAD-1", 2500));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ recovered: true });
    expect(credits).toHaveLength(1);
    expect(db.payment_references).toHaveLength(1);
    expect(db.transactions.find(t => t.id === "tx-dead")!.status).toBe("success");
  });

  it("a deposit whose money already moved but whose status was never closed is marked successful WITHOUT crediting again", async () => {
    db.transactions.push({ id: "tx-moved", transaction_type: "deposit", status: "pending", total_amount: 900, initiated_by: "user-1",
      idempotency_key: "inbound-credit-vfd-VFD-MOVED-1", metadata: { account_id: "acct-1" }, created_at: ago(20 * 60 * 1000), updated_at: ago(20 * 60 * 1000) });
    db.ledger_entries.push({ transaction_id: "tx-moved", account_id: "acct-1" });
    const res = await deliver(inbound("VFD-MOVED-1", 900));
    expect(await res.json()).toMatchObject({ alreadyCredited: true });
    expect(credits).toHaveLength(0);
    expect(db.transactions.find(t => t.id === "tx-moved")!.status).toBe("success");
  });

  it("a recovery attempt never starts on a deposit that is only seconds old (the creating delivery is still working)", async () => {
    const fresh = new Date().toISOString();
    db.transactions.push({ id: "tx-new", transaction_type: "deposit", status: "pending", total_amount: 600, initiated_by: "user-1",
      idempotency_key: "inbound-credit-vfd-VFD-NEW-1", metadata: { account_id: "acct-1" }, created_at: fresh, updated_at: fresh });
    const res = await deliver(inbound("VFD-NEW-1", 600));
    expect(res.status).toBe(409);
    expect(credits).toHaveLength(0);
  });
});

describe("D1: a pending deposit confirmed by a matching payment reference is also claimed before crediting", () => {
  const seedPending = (ref: string, updatedAgo = 0, createdAgo = 0) => {
    db.transactions.push({ id: `tx-${ref}`, transaction_type: "deposit", status: "pending", total_amount: 1500, initiated_by: "user-1",
      metadata: { account_id: "acct-1" }, created_at: ago(createdAgo), updated_at: ago(updatedAgo) });
    db.payment_references.push({ id: `pr-${ref}`, transaction_id: `tx-${ref}`, provider_reference: ref, status: "pending" });
  };
  const confirm = (ref: string) => deliver({ eventType: "credit", providerReference: ref, status: "success", amount: 1500, raw: {} });

  it("two overlapping confirmations credit once", async () => {
    seedPending("PR-1");
    const [a, b] = await Promise.all([confirm("PR-1"), confirm("PR-1")]);
    expect(credits).toHaveLength(1);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(db.transactions.find(t => t.id === "tx-PR-1")!.status).toBe("success");
  });

  it("a single confirmation of an untouched pending deposit credits it (existing behaviour preserved)", async () => {
    seedPending("PR-2");
    expect((await confirm("PR-2")).status).toBe(200);
    expect(credits).toHaveLength(1);
  });

  it("a confirmation while another delivery holds a fresh claim does not credit", async () => {
    seedPending("PR-3", 1000, 60_000); // claimed one second ago
    expect((await confirm("PR-3")).status).toBe(409);
    expect(credits).toHaveLength(0);
  });

  it("a confirmation after a stale claim takes over and credits once", async () => {
    seedPending("PR-4", 10 * 60 * 1000, 20 * 60 * 1000);
    expect((await confirm("PR-4")).status).toBe(200);
    expect(credits).toHaveLength(1);
  });
});

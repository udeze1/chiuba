import { describe, it, expect, vi, afterEach, beforeAll } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";

// DAY 104, STAGE A (DR-TL4) on REAL PostgreSQL (the disposable database; refused anywhere else): the 30-minute escalation of an unresolved airtime/data/bill payment emits ONE accurately named event under concurrent pollers, the existing frozen
// template MM-13 is queued once (notification deduplication keys on the event id, so the dedup happens BEFORE the event exists), and withdrawals, resolved, refunded and contradictory payments never produce a delay message.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);
process.env.VFD_MOCK_MODE = "true"; process.env.OTP_MOCK_MODE = "true"; process.env.NODE_ENV = "test";

import { createTestUser } from "../helpers/testUser";
import { creditAccount, debitAccount } from "../../src/lib/ledger";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { runOutwardPaymentResolution, ESCALATION_AFTER_MS } from "../../src/lib/outwardPayments";
import { paymentProvider } from "../../src/lib/payments";
import { mapEventToNotification } from "../../src/lib/notificationEventMapping";
import { generateNotification } from "../../src/lib/notificationDecisionEngine";
import { supabase } from "../../src/lib/supabase";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim();
// R-01 (Day 107): the migration is now TRACKED (supabase/migrations); only .down files stay in supabase/proposed. Resolve from whichever folder holds the file.
const here = (f: string) => { const p = path.resolve(__dirname, "../../../supabase/proposed", f); return fs.existsSync(p) ? p : path.resolve(__dirname, "../../../supabase/migrations", f); };
beforeAll(() => { if (LOCAL) execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-q", "-v", "ON_ERROR_STOP=1", "-f", here("20261128100000_outward_payment_delayed_event.sql")], { encoding: "utf8" }); });
afterEach(() => { vi.restoreAllMocks(); vi.spyOn(console, "error").mockImplementation(() => undefined); vi.spyOn(console, "warn").mockImplementation(() => undefined); vi.spyOn(console, "log").mockImplementation(() => undefined); });

type W = { user: string; tx: string; acct: string };
async function unknownPayment(type: "airtime" | "data" | "bill" | "withdrawal", opts: { halfReversed?: boolean; flagged?: boolean; aged?: boolean } = {}): Promise<W> {
  const u = await createTestUser(`dl-${randomUUID().slice(0, 6)}`); const acct = (await getUserAccount(u.userId))!;
  const fund = (await insertIdempotentTransaction({ transaction_type: "deposit", total_amount: 10_000, status: "success", metadata: {} })).transaction.transactionId;
  await creditAccount({ accountId: acct.id, transactionId: fund, amount: 10_000, referenceType: "deposit" });
  const tx = randomUUID(); const since = new Date(Date.now() - (opts.aged === false ? 60_000 : ESCALATION_AFTER_MS + 120_000)).toISOString();
  const m = { account_id: acct.id, billerLabel: type === "airtime" ? "MTN airtime" : "IKEDC", providerOutcome: "unknown", providerOutcomeUnknownSince: since, providerReference: `DL-${tx.slice(0, 10)}`, ...(opts.flagged ? { successAfterReversal: { note: "flag" } } : {}) };
  sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, metadata) values ('${tx}', 'DL-${tx.slice(0, 10)}', '${type}', 'pending', 500, 'NGN', '${u.userId}', '${JSON.stringify(m)}'::jsonb)`);
  await debitAccount({ accountId: acct.id, transactionId: tx, amount: 500, description: "payment", referenceType: type === "withdrawal" ? "withdrawal" : "transaction" });
  if (opts.halfReversed) sql(`select outcome from public.post_reversal_credit('${acct.id}'::uuid, '${u.userId}'::uuid, 500, 'outward-reversal-${tx}', '${tx}'::uuid, 'half done', jsonb_build_object('originalTransactionId', '${tx}'))`);
  return { user: u.userId, tx, acct: acct.id };
}
const delayEvents = (w: W) => Number(sql(`select count(*) from events where event_type = 'outward_payment_delayed' and transaction_id = '${w.tx}'`));
const pending = () => vi.spyOn(paymentProvider, "checkStatus").mockResolvedValue({ success: false, status: "pending", providerReference: "x", message: "synthetic" } as never);
const status = (w: W) => sql(`select status from transactions where id='${w.tx}'`);

d("DR-TL4 stage A on PostgreSQL: one escalation, one event, one MM-13 notification", () => {
  it("five concurrent pollers on an unresolved airtime payment: exactly one delay event, flagged once, the payment stays pending, no refund and no completion event", async () => {
    pending(); const w = await unknownPayment("airtime");
    const runs = await Promise.all([1, 2, 3, 4, 5].map(() => runOutwardPaymentResolution()));
    expect(delayEvents(w)).toBe(1); expect(status(w)).toBe("pending");
    expect(Number(sql(`select count(*) from transactions where transaction_type='reversal' and metadata->>'originalTransactionId'='${w.tx}'`))).toBe(0);
    expect(Number(sql(`select count(*) from events where transaction_id='${w.tx}' and event_type in ('utility_confirmed','utility_reversed','withdrawal_completed')`))).toBe(0);
    expect(Number(sql(`select count(*) from operational_outcomes where transaction_id='${w.tx}' and manual_review_reason='provider_outcome_unverified'`))).toBe(1);
    expect(Number(sql(`select count(*) from audit_logs where entity_id='${w.tx}' and action='outward_payment_unverified_escalated'`))).toBe(1);
    expect(runs.length).toBe(5);
    for (let i = 0; i < 3; i++) await runOutwardPaymentResolution();                // repeated runs
    expect(delayEvents(w)).toBe(1);
  });

  it("the event maps to the frozen MM-13 template and is queued ONCE (a second pass is a duplicate no-op); the copy never claims the payment succeeded", async () => {
    pending(); const w = await unknownPayment("bill"); await runOutwardPaymentResolution();
    const { data: ev } = await supabase.from("events").select("*").eq("event_type", "outward_payment_delayed").eq("transaction_id", w.tx).single();
    const mapped = await mapEventToNotification(ev as never); expect(mapped).toMatchObject({ canonicalEventId: "MM-13", userId: w.user });
    const first = await generateNotification({ userId: mapped!.userId, canonicalEventId: mapped!.canonicalEventId, sourceEventId: (ev as { id: string }).id, templateVariables: mapped!.templateVariables });
    const second = await generateNotification({ userId: mapped!.userId, canonicalEventId: mapped!.canonicalEventId, sourceEventId: (ev as { id: string }).id, templateVariables: mapped!.templateVariables });
    expect(["generated", "suppressed"]).toContain(first.outcome); expect(second.outcome).toBe("duplicate");
    expect(Number(sql(`select count(*) from notifications where user_id='${w.user}' and event_id='${(ev as { id: string }).id}'`))).toBeLessThanOrEqual(1);
    const copy = sql(`select coalesce(rendered_copy, '') from notifications where user_id='${w.user}' and event_id='${(ev as { id: string }).id}' limit 1`);
    if (copy) { expect(copy).toMatch(/taking a little longer/); expect(copy).toMatch(/money is safe/); expect(copy).not.toMatch(/paid|sent|success|complete|refund/i); }
  });

  it("a withdrawal is escalated for operations but the customer gets no delay event", async () => {
    pending(); const w = await unknownPayment("withdrawal"); await runOutwardPaymentResolution();
    expect(delayEvents(w)).toBe(0); expect(sql(`select metadata ? 'providerOutcomeEscalatedAt' from transactions where id='${w.tx}'`)).toBe("t");
  });

  it("a payment whose refund is already posted, or that carries the success-after-reversal contradiction flag, gets NO delay event", async () => {
    pending(); const refunded = await unknownPayment("airtime", { halfReversed: true }); const flagged = await unknownPayment("data", { flagged: true });
    await runOutwardPaymentResolution(); expect(delayEvents(refunded)).toBe(0); expect(delayEvents(flagged)).toBe(0);
  });

  it("a payment that is not yet 30 minutes old gets no delay event", async () => {
    pending(); const w = await unknownPayment("airtime", { aged: false }); await runOutwardPaymentResolution(); expect(delayEvents(w)).toBe(0);
  });

  it("a payment the provider confirms paid before the escalation gets no delay event", async () => {
    vi.spyOn(paymentProvider, "checkStatus").mockResolvedValue({ success: true, status: "success", providerReference: "x", message: "synthetic" } as never);
    const w = await unknownPayment("airtime"); await runOutwardPaymentResolution(); expect(delayEvents(w)).toBe(0); expect(status(w)).toBe("success");
  });
});

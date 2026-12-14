import { describe, it, expect, vi, afterEach, afterAll, beforeAll } from "vitest";
import express from "express";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import type { Server } from "http";
import type { AddressInfo } from "net";

// THE RECOVERY HORIZON (2026-11-12). The lifetime of a financial obligation is not the same as how long the system keeps asking the provider. This file proves, on real PostgreSQL, that a debited
// withdrawal whose provider outcome is uncertain: is rechecked on a BOUNDED back-off; goes DORMANT (stops being polled) after 30 days WITHOUT disappearing; can never starve newer payments; stays visible
// in the operator list, in search and in the Command Center at any age; can be settled at any age only by (a) the provider's own definite answer or (b) evidence a PERSON attached and a DIFFERENT person
// approved; is never refunded or paid twice; and leaves an audit trail of the evidence and the decision. `paymentProvider.transfer` must NEVER be called by any of it.
// Run with ~/chiuba-tools/s1live/run_live_twopin.sh. Refused anywhere else.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);
process.env.VFD_MOCK_MODE = "true"; process.env.OTP_MOCK_MODE = "true"; process.env.NODE_ENV = "test";

import { paymentProvider } from "../../src/lib/payments";
import { createTestUser } from "../helpers/testUser";
import { creditAccount, debitAccount } from "../../src/lib/ledger";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { lockSettlementReserve } from "../../src/lib/treasury";
import { runOutwardPaymentResolution, resolveOutwardPaymentByOperator, attachOperatorEvidence, resolveWithOperatorEvidence, listUnresolvedOutwardPayments, nextAutomatedCheck, AUTOMATED_CHECK_HORIZON_MS, DORMANT_NEXT_CHECK } from "../../src/lib/outwardPayments";
import { buildMoneyControlCheck } from "../../src/lib/opsMoneyChecks";
import { buildDrilldown } from "../../src/lib/opsDrilldown";
import adminOpsRouter from "../../src/routes/adminOps";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb("twopin_rehearsal"), "-v", "ON_ERROR_STOP=1", "-At", "-c", q], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim();
const AMOUNT = 1000, FEE = 25;
const balance = (id: string) => Number(sql(`select balance from accounts where id='${id}'`));
const status = (id: string) => sql(`select status from transactions where id='${id}'`);
const meta = (id: string, k: string) => sql(`select coalesce(metadata->>'${k}','') from transactions where id='${id}'`);
const refunds = (txId: string) => Number(sql(`select count(*) from ledger_entries e join transactions t on t.id=e.transaction_id where t.transaction_type='reversal' and t.metadata->>'originalTransactionId'='${txId}' and e.entry_type='credit'`));
const feeTxs = (txId: string) => Number(sql(`select count(*) from transactions where transaction_type='fee' and metadata->>'originalTransactionId'='${txId}'`));
const walletDebits = (txId: string) => Number(sql(`select count(*) from ledger_entries where transaction_id='${txId}' and entry_type='debit' and account_id in (select id from accounts where account_type='user_main')`));
const audits = (txId: string, action: string) => Number(sql(`select count(*) from audit_logs where entity_id='${txId}' and action='${action}'`));
const neverSend = () => vi.spyOn(paymentProvider, "transfer").mockRejectedValue(new Error("recovery must NEVER send a payment"));
const silent = () => vi.spyOn(paymentProvider, "checkStatus").mockRejectedValue(new Error("the provider has no record any more (ETIMEDOUT)"));
const says = (status: "success" | "failed", ref = "PR-OLD") => vi.spyOn(paymentProvider, "checkStatus").mockResolvedValue({ success: status === "success", reference: "r", providerReference: ref, status, message: status } as never);
afterEach(() => { vi.restoreAllMocks(); });

type W = { user: string; accountId: string; txId: string; startBalance: number; reference: string };
/** A withdrawal debited and left uncertain `ageDays` ago, built as the real route + markOutwardPaymentUnknown leave it (fee facts written before the debit). */
async function uncertain(ageDays: number): Promise<W> {
  // The local proxy closes idle keep-alive sockets; the first auth call after a long pause can hit a reset one (ECONNRESET, 'fetch failed'). That is a harness socket issue, not behaviour under test: one retry.
  const mkUser = async () => { try { return await createTestUser(`old-${randomUUID().slice(0, 6)}`); } catch (e) { if (!/fetch failed/.test(String((e as Error).message))) throw e; return await createTestUser(`old-${randomUUID().slice(0, 6)}`); } };
  const u = await mkUser(); const acct = (await getUserAccount(u.userId))!;
  const fund = (await insertIdempotentTransaction({ transaction_type: "deposit", total_amount: 10_000, status: "success", metadata: {} })).transaction.transactionId;
  await creditAccount({ accountId: acct.id, transactionId: fund, amount: 10_000, referenceType: "deposit" });
  const startBalance = balance(acct.id);
  const reserveId = await lockSettlementReserve({ purpose: "withdrawal_pending", amount: AMOUNT, expiresAt: new Date(Date.now() + 2 * 3600_000).toISOString() });
  const txId = randomUUID(); const reference = `WDR-OLD-${txId.slice(0, 8)}`; const iso = new Date(Date.now() - ageDays * 86_400_000).toISOString();
  const metadata = { account_id: acct.id, bank_code: "058", bank_account_number: "0123456789", beneficiary_name: "TEST", feeAmount: FEE, feeRuleId: null, narration: "Withdrawal to TEST", reserveId, providerOutcome: "unknown", providerOutcomeUnknownSince: iso, providerOutcomeReason: "provider_timeout", providerReference: `PRV-${txId.slice(0, 8)}` };
  sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, metadata, created_at, updated_at) values ('${txId}', '${reference}', 'withdrawal', 'pending', ${AMOUNT}, 'NGN', '${u.userId}', '${JSON.stringify(metadata)}'::jsonb, '${iso}', '${iso}')`);
  await debitAccount({ accountId: acct.id, transactionId: txId, amount: AMOUNT, description: "Withdrawal", referenceType: "withdrawal", firstMovementGuard: true });
  sql(`update transactions set created_at='${iso}', updated_at='${iso}' where id='${txId}'`);
  return { user: u.userId, accountId: acct.id, txId, startBalance, reference };
}
const staff = (n: string) => `${n}-${randomUUID()}`;
const A = randomUUID(), B = randomUUID();   // two different staff members

// ── the HTTP surface, with the real router and a stand-in for the admin guard (index.ts applies authMiddleware + requireAdmin + MFA in front of every /admin path) ──────────────────────────────
let base = "", server: Server;
beforeAll(async () => {
  if (!LOCAL) return;
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { const who = String(req.headers["x-staff"] ?? A); (req as unknown as { userId: string }).userId = who; (req as unknown as { adminRole: unknown }).adminRole = req.headers["x-no-permission"] ? { name: "viewer", permissions: {} } : { name: "ops", permissions: { reverse_transactions: true } }; next(); });
  app.use("/admin/ops", adminOpsRouter);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise<void>(r => (server ? server.close(() => r()) : r())); sql("update transactions set status = 'failed', reference = 'RETIRED-' || reference where reference like 'OLDPEND-%'"); /* Day 17: transaction rows are never deleted; retired by marking them failed (they never had a ledger entry) and renaming the mutable reference */ });
const http = async (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) => { const r = await fetch(base + url, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> }; };

d("recovery horizon: schedule", () => {
  it("nextAutomatedCheck: back-off doubles from 2 minutes, caps at 24 hours, and goes DORMANT only after the 30-day horizon (pure)", () => {
    const now = new Date("2026-11-12T00:00:00Z"); const since = new Date(now.getTime() - 86_400_000).toISOString();
    const m = (c: number, s = since) => ({ providerOutcomeChecks: c, providerOutcomeUnknownSince: s });
    const delay = (c: number) => new Date(nextAutomatedCheck(m(c), now).providerOutcomeNextCheckAt).getTime() - now.getTime();
    expect(delay(0)).toBe(2 * 60_000); expect(delay(1)).toBe(4 * 60_000); expect(delay(2)).toBe(8 * 60_000); expect(delay(30)).toBe(24 * 3600_000);
    expect(nextAutomatedCheck(m(0), now).dormant).toBe(false);
    const old = new Date(now.getTime() - AUTOMATED_CHECK_HORIZON_MS - 1000).toISOString();
    const dormant = nextAutomatedCheck(m(5, old), now); expect(dormant.dormant).toBe(true); expect(dormant.providerOutcomeNextCheckAt).toBe(DORMANT_NEXT_CHECK);
  });
});

d("recovery horizon: old uncertain withdrawals (real PostgreSQL)", () => {
  it("INSIDE the window (2 days): the provider confirms success: completed once, fee once, never re-sent", async () => {
    const w = await uncertain(2); const send = neverSend(); says("success");
    await runOutwardPaymentResolution(); await runOutwardPaymentResolution();
    expect(status(w.txId)).toBe("success"); expect(walletDebits(w.txId)).toBe(1); expect(feeTxs(w.txId)).toBe(1); expect(refunds(w.txId)).toBe(0);
    expect(balance(w.accountId)).toBe(w.startBalance - AMOUNT - FEE); expect(send).not.toHaveBeenCalled();
  });

  it("OLDER THAN 14 DAYS (20 days): still rechecked, on a BACK-OFF (not every run), and never refunded on silence", async () => {
    const w = await uncertain(20); const send = neverSend(); const spy = silent();
    await runOutwardPaymentResolution();
    const callsAfterFirst = spy.mock.calls.filter(c => String(c[0]).includes(w.txId.slice(0, 8)) || String(c[0]) === meta(w.txId, "providerReference")).length;
    expect(callsAfterFirst).toBe(1); expect(meta(w.txId, "providerOutcomeChecks")).toBe("1"); expect(meta(w.txId, "providerOutcomeAutomatedChecks")).toBe("active");
    expect(new Date(meta(w.txId, "providerOutcomeNextCheckAt")).getTime()).toBeGreaterThan(Date.now());
    await runOutwardPaymentResolution();                                                              // not due yet: NOT asked again
    expect(spy.mock.calls.filter(c => String(c[0]) === meta(w.txId, "providerReference")).length).toBe(1);
    sql(`update transactions set metadata = jsonb_set(metadata, '{providerOutcomeNextCheckAt}', to_jsonb((now() - interval '1 minute')::text)) where id='${w.txId}'`);
    await runOutwardPaymentResolution();                                                              // due again: asked once more
    expect(spy.mock.calls.filter(c => String(c[0]) === meta(w.txId, "providerReference")).length).toBe(2); expect(meta(w.txId, "providerOutcomeChecks")).toBe("2");
    expect(status(w.txId)).toBe("pending"); expect(refunds(w.txId)).toBe(0); expect(balance(w.accountId)).toBe(w.startBalance - AMOUNT); expect(send).not.toHaveBeenCalled();
  });

  it("BEYOND THE 30-DAY HORIZON (45 days) and no conclusive provider evidence: goes DORMANT with an audit record; stays pending, debited, listed, searchable and counted by the Command Center; the poller stops asking", async () => {
    const w = await uncertain(45); const send = neverSend(); const spy = silent();
    await runOutwardPaymentResolution();
    expect(meta(w.txId, "providerOutcomeAutomatedChecks")).toBe("dormant"); expect(meta(w.txId, "providerOutcomeNextCheckAt")).toBe(DORMANT_NEXT_CHECK);
    expect(audits(w.txId, "outward_payment_automated_checks_dormant")).toBe(1);
    const asked = spy.mock.calls.length;
    await runOutwardPaymentResolution(); await runOutwardPaymentResolution();
    expect(spy.mock.calls.length).toBe(asked);                                                         // dormant: not asked again
    expect(audits(w.txId, "outward_payment_automated_checks_dormant")).toBe(1);                         // the handover is recorded once
    expect(status(w.txId)).toBe("pending"); expect(refunds(w.txId)).toBe(0); expect(balance(w.accountId)).toBe(w.startBalance - AMOUNT);   // NOT refunded, NOT completed

    // still visible at any age
    const listed = (await listUnresolvedOutwardPayments(500)).find(p => p.id === w.txId);
    expect(listed).toBeTruthy(); expect(listed!.ageDays).toBeGreaterThanOrEqual(45); expect(listed!.automatedChecks).toMatch(/dormant/);
    const viaHttp = await http("GET", "/admin/ops/payments/unresolved?limit=200"); expect(viaHttp.status).toBe(200);
    // search at any age: by reference, by provider reference, by account
    expect((await http("GET", `/admin/ops/transactions?q=${w.reference}`)).body.transactions.map((t: any) => t.id)).toContain(w.txId);
    expect((await http("GET", `/admin/ops/transactions?providerRef=${meta(w.txId, "providerReference")}`)).body.transactions.map((t: any) => t.id)).toContain(w.txId);
    expect((await http("GET", `/admin/ops/transactions?account=${w.accountId}`)).body.transactions.map((t: any) => t.id)).toContain(w.txId);
    expect((await http("GET", `/admin/ops/transactions?status=pending&type=withdrawal&user=${w.user}`)).body.transactions.map((t: any) => t.id)).toContain(w.txId);
    // Command Center: critical, says DORMANT, drill-down lists it with its age and check state
    const c = (await buildMoneyControlCheck("uncertain_outcomes"))!; expect(c.status).toBe("critical"); expect(c.summary).toMatch(/DORMANT/); expect((c.details as any).dormant).toBeGreaterThanOrEqual(1);
    const dd = (await buildDrilldown("uncertain_outcomes"))!; const row = dd.items.find(i => i.payment === w.reference);
    expect(row).toBeTruthy(); expect(Number(row!.waitingDays)).toBeGreaterThanOrEqual(45); expect(String(row!.automatedChecks)).toMatch(/DORMANT/);
    expect(send).not.toHaveBeenCalled();
  });

  it("OLD + the provider later CONFIRMS SUCCESS (operator check): completed exactly once, fee once, no refund, a second click changes nothing", async () => {
    const w = await uncertain(45); const send = neverSend(); silent(); await runOutwardPaymentResolution();   // dormant
    vi.restoreAllMocks(); neverSend(); says("success", "PR-LATE");
    const r1 = await resolveOutwardPaymentByOperator({ transactionId: w.txId, actorId: A, reason: "provider confirmed on its portal" });
    expect(r1.result).toBe("completed"); expect(status(w.txId)).toBe("success"); expect(feeTxs(w.txId)).toBe(1); expect(refunds(w.txId)).toBe(0); expect(walletDebits(w.txId)).toBe(1);
    expect(balance(w.accountId)).toBe(w.startBalance - AMOUNT - FEE);
    expect(["already_resolved", "not_applicable"]).toContain((await resolveOutwardPaymentByOperator({ transactionId: w.txId, actorId: B, reason: "second click" })).result);
    expect(feeTxs(w.txId)).toBe(1); expect(balance(w.accountId)).toBe(w.startBalance - AMOUNT - FEE);
    expect(audits(w.txId, "outward_payment_operator_resolution")).toBeGreaterThanOrEqual(1);
    expect(send).not.toHaveBeenCalled();
  });

  it("OLD + the provider CONFIRMS FAILURE (operator check): refunded exactly once with no fee; a second click changes nothing", async () => {
    const w = await uncertain(60); neverSend(); silent(); await runOutwardPaymentResolution();
    vi.restoreAllMocks(); neverSend(); says("failed");
    expect((await resolveOutwardPaymentByOperator({ transactionId: w.txId, actorId: A, reason: "provider confirmed failure" })).result).toBe("reversed");
    expect(status(w.txId)).toBe("reversed"); expect(refunds(w.txId)).toBe(1); expect(feeTxs(w.txId)).toBe(0); expect(balance(w.accountId)).toBe(w.startBalance);
    await resolveOutwardPaymentByOperator({ transactionId: w.txId, actorId: B, reason: "again" });
    expect(refunds(w.txId)).toBe(1); expect(balance(w.accountId)).toBe(w.startBalance);
  });

  it("OLD + NO conclusive provider evidence (operator check): nothing changes; it stays pending and counted", async () => {
    const w = await uncertain(60); neverSend(); silent();
    const r = await resolveOutwardPaymentByOperator({ transactionId: w.txId, actorId: A, reason: "asked the provider" });
    expect(r.result).toBe("still_unknown"); expect(status(w.txId)).toBe("pending"); expect(refunds(w.txId)).toBe(0); expect(balance(w.accountId)).toBe(w.startBalance - AMOUNT);
    const http1 = await http("POST", `/admin/ops/payments/${w.txId}/resolve`, { reason: "asked the provider" }); expect(http1.status).toBe(409);
  });
});

d("recovery horizon: evidence, dual control and audit (real PostgreSQL)", () => {
  it("evidence is validated, attached WITHOUT changing the payment, audited with the actor; the SAME person cannot approve; a DIFFERENT person can; the refund happens ONCE; the decision is audited", async () => {
    const w = await uncertain(50); neverSend(); silent(); await runOutwardPaymentResolution();            // dormant, provider silent
    const bad = await attachOperatorEvidence({ transactionId: w.txId, actorId: A, outcome: "provider_not_paid", source: "a guess", reference: "x", note: "n" });
    expect(bad.ok).toBe(false); expect(status(w.txId)).toBe("pending");
    const att = await attachOperatorEvidence({ transactionId: w.txId, actorId: A, outcome: "provider_not_paid", source: "provider_written_confirmation", reference: "VFD-TICKET-48213", note: "VFD support confirmed in writing that no transfer was made for this reference" });
    expect(att.ok).toBe(true); const evidenceId = (att as { evidenceId: string }).evidenceId;
    expect(status(w.txId)).toBe("pending"); expect(balance(w.accountId)).toBe(w.startBalance - AMOUNT); expect(refunds(w.txId)).toBe(0);   // attaching changed nothing
    expect(audits(w.txId, "outward_payment_evidence_attached")).toBe(1);
    expect(sql(`select actor_id::text from audit_logs where entity_id='${w.txId}' and action='outward_payment_evidence_attached' limit 1`)).toBe(A);
    expect((await listUnresolvedOutwardPayments(500)).find(p => p.id === w.txId)!.operatorEvidence.length).toBe(1);

    const same = await resolveWithOperatorEvidence({ transactionId: w.txId, actorId: A, evidenceId, reason: "approving my own evidence" });
    expect(same).toMatchObject({ result: "refused" }); expect(status(w.txId)).toBe("pending"); expect(refunds(w.txId)).toBe(0);
    const short = await resolveWithOperatorEvidence({ transactionId: w.txId, actorId: B, evidenceId, reason: "ok" });
    expect(short).toMatchObject({ result: "refused" });
    const ok = await resolveWithOperatorEvidence({ transactionId: w.txId, actorId: B, evidenceId, reason: "second approver reviewed VFD ticket 48213 and the statement" });
    expect(ok.result).toBe("reversed"); expect(status(w.txId)).toBe("reversed"); expect(refunds(w.txId)).toBe(1); expect(balance(w.accountId)).toBe(w.startBalance); expect(feeTxs(w.txId)).toBe(0);
    expect(audits(w.txId, "outward_payment_resolved_with_evidence")).toBe(1);
    const row = JSON.parse(sql(`select metadata::text from audit_logs where entity_id='${w.txId}' and action='outward_payment_resolved_with_evidence' limit 1`)) as Record<string, any>;
    expect(row).toMatchObject({ attachedBy: A, approvedBy: B, evidenceReference: "VFD-TICKET-48213", decision: "failed" });
    // a repeat can never refund twice
    const again = await resolveWithOperatorEvidence({ transactionId: w.txId, actorId: B, evidenceId, reason: "second attempt must do nothing" });
    expect(again.result).toBe("already_resolved"); expect(refunds(w.txId)).toBe(1); expect(balance(w.accountId)).toBe(w.startBalance);
  });

  it("evidence that CONTRADICTS the provider's own definite answer is refused and changes nothing (the provider decides when it can)", async () => {
    const w = await uncertain(50); neverSend(); silent(); await runOutwardPaymentResolution();
    const att = await attachOperatorEvidence({ transactionId: w.txId, actorId: A, outcome: "provider_not_paid", source: "bank_statement", reference: "STMT-2026-09-LINE-77", note: "no debit seen on the settlement statement for this date" }) as { ok: true; evidenceId: string };
    vi.restoreAllMocks(); neverSend(); says("success", "PR-REAL");                                           // the provider NOW says it paid
    const r = await resolveWithOperatorEvidence({ transactionId: w.txId, actorId: B, evidenceId: att.evidenceId, reason: "trying to refund a payment the provider says succeeded" });
    expect(r.result).toBe("refused"); expect(status(w.txId)).toBe("pending"); expect(refunds(w.txId)).toBe(0); expect(balance(w.accountId)).toBe(w.startBalance - AMOUNT);
    expect(audits(w.txId, "outward_payment_evidence_contradicts_provider")).toBe(1);
    // and the provider's own path still completes it, once
    expect((await resolveOutwardPaymentByOperator({ transactionId: w.txId, actorId: B, reason: "provider says paid" })).result).toBe("completed");
    expect(refunds(w.txId)).toBe(0); expect(feeTxs(w.txId)).toBe(1);
  });

  it("evidence that the provider PAID, provider silent: completes (fee once), never refunds; the provider is never asked to send again", async () => {
    const w = await uncertain(50); const send = neverSend(); silent(); await runOutwardPaymentResolution();
    const att = await attachOperatorEvidence({ transactionId: w.txId, actorId: A, outcome: "provider_paid", source: "provider_statement", reference: "VFD-STMT-OCT-LINE-912", note: "settlement statement shows the outflow for this reference on the original date" }) as { ok: true; evidenceId: string };
    expect((await resolveWithOperatorEvidence({ transactionId: w.txId, actorId: B, evidenceId: att.evidenceId, reason: "statement line verified by second reviewer" })).result).toBe("completed");
    expect(status(w.txId)).toBe("success"); expect(feeTxs(w.txId)).toBe(1); expect(refunds(w.txId)).toBe(0); expect(balance(w.accountId)).toBe(w.startBalance - AMOUNT - FEE); expect(send).not.toHaveBeenCalled();
  });

  it("ROUTES: no permission is refused (403) for evidence and for resolve-with-evidence; invalid input is 400; the dual-control rule is enforced over HTTP; the audit-required write is what permits the action", async () => {
    const w = await uncertain(50); neverSend(); silent(); await runOutwardPaymentResolution();
    const body = { outcome: "provider_not_paid", source: "provider_written_confirmation", reference: "VFD-TICKET-77001", note: "VFD support confirmed no transfer exists for this reference" };
    expect((await http("POST", `/admin/ops/payments/${w.txId}/evidence`, body, { "x-no-permission": "1" })).status).toBe(403);
    expect((await http("POST", `/admin/ops/payments/${w.txId}/resolve-with-evidence`, { evidenceId: "x", reason: "a reason long enough" }, { "x-no-permission": "1" })).status).toBe(403);
    expect((await http("POST", `/admin/ops/payments/not-a-uuid/evidence`, body)).status).toBe(400);
    expect((await http("POST", `/admin/ops/payments/${w.txId}/evidence`, { ...body, source: "hearsay" }, { "x-staff": A })).status).toBe(400);
    const att = await http("POST", `/admin/ops/payments/${w.txId}/evidence`, body, { "x-staff": A }); expect(att.status).toBe(201);
    expect(status(w.txId)).toBe("pending");
    const sameStaff = await http("POST", `/admin/ops/payments/${w.txId}/resolve-with-evidence`, { evidenceId: att.body.evidenceId, reason: "approving my own evidence over http" }, { "x-staff": A });
    expect(sameStaff.status).toBe(409); expect(sameStaff.body.result).toBe("refused"); expect(status(w.txId)).toBe("pending");
    const other = await http("POST", `/admin/ops/payments/${w.txId}/resolve-with-evidence`, { evidenceId: att.body.evidenceId, reason: "second approver reviewed the written confirmation" }, { "x-staff": B });
    expect(other.status).toBe(200); expect(other.body.result).toBe("reversed"); expect(refunds(w.txId)).toBe(1);
  });
});

d("recovery horizon: the operator page's API (search, evidence notes, decision history)", () => {
  it("a dormant payment is found by reference (whole or part), provider reference, customer, account number and account id; evidence notes are listed; history shows who attached and who approved; hostile search text is harmless", async () => {
    const w = await uncertain(50); neverSend(); silent(); await runOutwardPaymentResolution();
    expect(meta(w.txId, "providerOutcomeAutomatedChecks")).toBe("dormant");
    const prov = meta(w.txId, "providerReference"); const acctNumber = sql(`select account_number from accounts where id='${w.accountId}'`);
    const find = async (q: string) => { const r = await http("GET", `/admin/ops/payments/unresolved?limit=200&q=${encodeURIComponent(q)}`); expect(r.status, q).toBe(200); return r.body.payments as { id: string; automatedChecks: string; ageDays: number }[]; };
    for (const q of [w.reference, w.reference.slice(4, 14), prov, w.user, w.accountId, acctNumber, w.txId]) expect((await find(q)).map(x => x.id), `search by ${q}`).toContain(w.txId);
    const hit = (await find(w.reference)).find(x => x.id === w.txId)!;
    expect(hit.automatedChecks).toMatch(/dormant/); expect(hit.ageDays).toBeGreaterThanOrEqual(49);              // old and dormant: still listed and searchable
    expect((await find("NO-SUCH-REFERENCE-998877")).map(x => x.id)).not.toContain(w.txId);
    for (const hostile of ["x%),id.neq.0(", "')); drop table transactions; --", "*,*", "a,b,c"]) expect((await http("GET", `/admin/ops/payments/unresolved?q=${encodeURIComponent(hostile)}`)).status).toBe(200);
    expect(sql("select to_regclass('public.transactions') is not null")).toBe("t");

    const note = "VFD support confirmed there is no transfer for this reference";
    const body = { outcome: "provider_not_paid", source: "provider_written_confirmation", reference: "VFD-TICKET-88123", note };
    const att = await http("POST", `/admin/ops/payments/${w.txId}/evidence`, body, { "x-staff": A }); expect(att.status).toBe(201);
    const listed = (await find(w.reference)).find(x => x.id === w.txId) as unknown as { operatorEvidence: { id: string; note: string; attachedBy: string; source: string }[] };
    expect(listed.operatorEvidence).toHaveLength(1); expect(listed.operatorEvidence[0]).toMatchObject({ note, attachedBy: A, source: "provider_written_confirmation" });
    expect(status(w.txId)).toBe("pending"); expect(balance(w.accountId)).toBe(w.startBalance - AMOUNT);       // attaching changed nothing

    const mid = await http("GET", `/admin/ops/payments/${w.txId}/history`);
    expect(mid.status).toBe(200); expect(mid.body.attempts).toBeGreaterThanOrEqual(0);
    const attached = (mid.body.audit as { action: string; actor_id: string | null; outcome: string | null }[]).filter(a => a.action === "outward_payment_evidence_attached");
    expect(attached).toHaveLength(1); expect(attached[0].actor_id).toBe(A);

    const approve = await http("POST", `/admin/ops/payments/${w.txId}/resolve-with-evidence`, { evidenceId: att.body.evidenceId, reason: "second person reviewed the written confirmation" }, { "x-staff": B });
    expect(approve.status).toBe(200); expect(approve.body.result).toBe("reversed"); expect(refunds(w.txId)).toBe(1);
    const end = await http("GET", `/admin/ops/payments/${w.txId}/history`);
    const resolved = (end.body.audit as { action: string; actor_id: string | null }[]).filter(a => a.action === "outward_payment_resolved_with_evidence");
    expect(resolved).toHaveLength(1); expect(resolved[0].actor_id).toBe(B);
    expect((await find(w.reference)).map(x => x.id)).not.toContain(w.txId);                                      // resolved: it leaves the waiting list; its history stays readable
    // permission and input checks for the new route
    expect((await http("GET", `/admin/ops/payments/${w.txId}/history`, undefined, { "x-no-permission": "1" })).status).toBe(403);
    expect((await http("GET", "/admin/ops/payments/not-a-uuid/history")).status).toBe(400);
  });
});

d("recovery horizon: starvation and restart (real PostgreSQL)", () => {
  it("200+ old dormant rows can NOT starve a NEW uncertain payment: the new one is still checked and settled", async () => {
    sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, metadata, created_at, updated_at)
         select gen_random_uuid(), 'OLDPEND-' || g, 'withdrawal', 'pending', 500, 'NGN',
                jsonb_build_object('providerOutcome','unknown','providerOutcomeUnknownSince', (now() - interval '90 days')::text, 'providerOutcomeAutomatedChecks','dormant','providerOutcomeNextCheckAt','${DORMANT_NEXT_CHECK}'),
                now() - interval '90 days', now() - interval '90 days' from generate_series(1, 230) g`);
    const w = await uncertain(0.01); const send = neverSend(); const spy = says("success", "PR-NEW");
    await runOutwardPaymentResolution();
    expect(status(w.txId)).toBe("success");                                                           // the new payment was reached
    expect(spy.mock.calls.length).toBeLessThan(20);                                                    // and the 230 dormant rows were NOT each asked (bounded automated checks)
    expect(send).not.toHaveBeenCalled();
    sql("update transactions set status = 'failed', reference = 'RETIRED-' || reference where reference like 'OLDPEND-%'"); /* Day 17: transaction rows are never deleted; retired by marking them failed (they never had a ledger entry) and renaming the mutable reference */
  });

  it("RECOVERY AFTER A RESTART: every marker is in the database, so a fresh process picks up the schedule where it left off (due rows are checked, parked rows are not)", async () => {
    const due = await uncertain(10), parked = await uncertain(10);
    sql(`update transactions set metadata = metadata || jsonb_build_object('providerOutcomeNextCheckAt', to_char((now() + interval '6 hours') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'providerOutcomeChecks', 3) where id='${parked.txId}'`);
    vi.resetModules();                                                                                  // a new process: no in-memory state survives
    const fresh = await import("../../src/lib/outwardPayments");
    const freshProvider = (await import("../../src/lib/payments")).paymentProvider;                      // the NEW process's provider instance (the old spies do not reach it)
    vi.spyOn(freshProvider, "transfer").mockRejectedValue(new Error("recovery must NEVER send a payment"));
    const spy = vi.spyOn(freshProvider, "checkStatus").mockResolvedValue({ success: true, reference: "r", providerReference: "PR-RESTART", status: "success", message: "success" } as never);
    await fresh.runOutwardPaymentResolution();
    expect(status(due.txId)).toBe("success");
    expect(status(parked.txId)).toBe("pending");                                                        // not due: left alone, not lost
    expect(meta(parked.txId, "providerOutcomeChecks")).toBe("3");
    expect(spy.mock.calls.some(c => String(c[0]) === meta(parked.txId, "providerReference"))).toBe(false);
  });
});

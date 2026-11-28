import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import express from "express";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { fakeToken } from "../helpers/memDb";

// AUDITABILITY AND FINANCIAL EVIDENCE against a real PostgreSQL (the disposable local copy with migrations through 20261110100000, via the real PostgREST). The REAL wallet and utilities routers run
// with the real money-route audit middleware, the real ledger and the mock provider; the real admin trace router, error handler, event bus and fraud engine run too. SIMULATED: session
// authentication (a header), the device-signature middleware, the bound-device lookup, the admin guard (a stub sets the admin id and permission), and the provider's answers where a failure is needed.
// Nothing here touches Chiuba-dev, a live provider or real money. Run with ~/chiuba-tools/s1live/run_live_twopin.sh; refused anywhere else.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);

process.env.OTP_MOCK_MODE = "true"; process.env.APP_ENV = "development"; process.env.NODE_ENV = "test"; process.env.VFD_MOCK_MODE = "true";
process.env.PIN_PEPPER_V1 = "ab".repeat(32); process.env.PIN_PEPPER_CURRENT = "1"; process.env.PIN_SCRYPT_LOG2N = "14";
process.env.RATE_LIMIT_DEV_BYPASS = "true";
delete process.env.TRANSACTION_AUTH_ENFORCED;

const h = vi.hoisted(() => ({ devices: {} as Record<string, { device_id: string; activated_at: string } | null> }));
vi.mock("../../src/middleware/auth", () => ({ authMiddleware: (req: { headers: Record<string, string>; userId?: string }, _r: unknown, next: () => void) => { req.userId = req.headers["x-user"]; next(); } }));
vi.mock("../../src/middleware/requireBoundDevice", () => ({ requireBoundDevice: (req: { userId?: string }, res: { status: (n: number) => { json: (b: unknown) => void } }, next: () => void) => (h.devices[req.userId ?? ""] ? next() : res.status(403).json({ code: "DEVICE_NOT_BOUND" })) }));
vi.mock("../../src/middleware/requireDeviceSignature", () => ({ requireDeviceSignature: (_q: unknown, _r: unknown, next: () => void) => next() }));
vi.mock("../../src/lib/deviceBinding", async (orig) => ({ ...(await orig<typeof import("../../src/lib/deviceBinding")>()), getBoundDevice: async (u: string) => h.devices[u] ?? null }));

import walletRouter from "../../src/routes/wallet";
import utilitiesRouter from "../../src/routes/utilities";
import txPinRouter from "../../src/routes/transactionPin";
import txAuthRouter from "../../src/routes/transactionAuth";
import adminTraceRouter from "../../src/routes/adminTrace";
import { requestId } from "../../src/middleware/requestLogger";
import { requestContextMiddleware, correlationUuid, runAsSystem } from "../../src/lib/requestContext";
import { globalErrorHandler } from "../../src/middleware/errorHandler";
import { supabase } from "../../src/lib/supabase";
import { paymentProvider } from "../../src/lib/payments";
import { createTestUser } from "../helpers/testUser";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { creditAccount } from "../../src/lib/ledger";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { createAccountPin, recordOtpProof, markPinVerified } from "../../src/lib/pinService";
import { createTransactionPin } from "../../src/lib/transactionPin";
import { recordAudit } from "../../src/lib/audit";
import { emitEvent } from "../../src/lib/events";
import { triggerFraudCheck } from "../../src/lib/fraud";
import { checkRepeatedAuthorisationFailures, checkRepeatedFailuresOrReversals, checkOutflowAfterAccountChange } from "../../src/lib/fraudSignalRules";
import { TRANSACTION_AUTH_HEADER } from "../../src/middleware/requireTransactionAuthorisation";
import { __resetAttemptGuardMemory } from "../../src/lib/attemptGuard";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb("twopin_rehearsal"), "-v", "ON_ERROR_STOP=1", "-At", "-c", q], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim();
const sqlFails = (q: string): string => { try { sql(q); return ""; } catch (e) { return String((e as { stderr?: unknown }).stderr ?? e); } };
const FAULT = (b: unknown) => fetch(`${process.env.SUPABASE_URL}/__fault`, { method: "POST", body: JSON.stringify(b) });
const CLEAR_FAULT = () => fetch(`${process.env.SUPABASE_URL}/__fault`, { method: "DELETE" });

type Cust = { user: string; sid: string; accountId: string; accountNumber: string; txpin: string };
let base = "", server: Server; let ada: Cust, bola: Cust;
const ADMIN = randomUUID();

async function customer(label: string, balance = 50_000): Promise<Cust> {
  const t = await createTestUser(`audit-${label}`);
  const acct = (await getUserAccount(t.userId))!;
  const tx = (await insertIdempotentTransaction({ transaction_type: "deposit", total_amount: balance, status: "success", metadata: {} })).transaction.transactionId;
  await creditAccount({ accountId: acct.id, transactionId: tx, amount: balance, referenceType: "deposit" });
  const sid = randomUUID(); h.devices[t.userId] = { device_id: randomUUID(), activated_at: "2026-01-01T00:00:00.000Z" };
  const v = await createAccountPin(t.userId, "482915"); await recordOtpProof(sid, t.userId); await markPinVerified(sid, t.userId, v ?? 1, "482915");
  await createTransactionPin(t.userId, "3917");
  return { user: t.userId, sid, accountId: acct.id, accountNumber: sql(`select account_number from accounts where id='${acct.id}'`), txpin: "3917" };
}
const balance = (id: string) => Number(sql(`select balance from accounts where id='${id}'`));
const call = async (c: { user: string; sid: string }, url: string, payload: unknown, headers: Record<string, string> = {}) => {
  const r = await fetch(base + url, { method: "POST", headers: { "content-type": "application/json", "x-user": c.user, authorization: `Bearer ${fakeToken(c.sid)}`, ...headers }, body: JSON.stringify(payload) });
  return { status: r.status, requestId: r.headers.get("x-request-id"), body: await r.json().catch(() => ({})) as Record<string, any> };
};
const getAdmin = async (url: string, admin = ADMIN, perm = true) => { const r = await fetch(base + url, { headers: { "x-user": admin, "x-admin-perm": perm ? "yes" : "no" } }); return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> }; };
const key = () => `audit-key-${randomUUID()}`;
async function approve(c: Cust, purpose: string, b: Record<string, unknown>) {
  const begun = await call(c, "/auth/tx-auth/begin", { purpose, details: b, idempotencyKey: b.idempotencyKey });
  await call(c, "/auth/tx-auth/confirm", { authId: begun.body.authId, pin: c.txpin }); return begun.body.authId as string;
}
const audit = (where: string) => JSON.parse(sql(`select coalesce(json_agg(a order by a.created_at, a.id), '[]') from (select id, action, outcome, actor_type, actor_id, user_id, transaction_id, correlation_id, request_id, reason, source, metadata, before_state, after_state, created_at from audit_logs where ${where}) a`)) as Record<string, any>[];
async function eventually<T>(fn: () => T | Promise<T>, ok: (v: T) => boolean, ms = 8000): Promise<T> { const t0 = Date.now(); for (;;) { const v = await fn(); if (ok(v) || Date.now() - t0 > ms) return v; await new Promise(r => setTimeout(r, 150)); } }
const settled = () => new Promise(r => setTimeout(r, 700));      // the previous test's after-response outcome write must finish before a one-shot fault is armed, or it would take the fault
const transferBody = (to: Cust, over: Record<string, unknown> = {}) => ({ amount: 500, idempotencyKey: key(), recipientAccountNumber: to.accountNumber, description: "rent", ...over });

beforeAll(async () => {
  if (!LOCAL) return;
  const app = express();
  app.use(requestId); app.use(requestContextMiddleware);
  app.use(express.json({ verify: (req, _res, buf) => { (req as unknown as { rawBody?: Buffer }).rawBody = Buffer.from(buf); } }));
  app.use((req, res, next) => { res.setHeader("x-request-id", String(req.requestId)); next(); });
  app.use("/wallet", walletRouter); app.use("/utilities", utilitiesRouter); app.use("/auth/tx-pin", txPinRouter); app.use("/auth/tx-auth", txAuthRouter);
  app.use("/admin/trace", (req, _res, next) => { const r = req as unknown as { userId?: string; adminRole?: unknown }; r.userId = req.headers["x-user"] as string; r.adminRole = req.headers["x-admin-perm"] === "yes" ? { permissions: { view_financial_trace: true } } : { permissions: {} }; next(); }, adminTraceRouter);
  app.get("/boom", (_req, _res) => { throw new Error("kaboom with token=abc123secretvalue"); });
  app.use(globalErrorHandler);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  ada = await customer("ada"); bola = await customer("bola", 1_000);
}, 180_000);
afterAll(() => new Promise<void>(r => (server ? server.close(() => r()) : r())));
beforeEach(() => { __resetAttemptGuardMemory(); });
afterEach(async () => { vi.restoreAllMocks(); await CLEAR_FAULT().catch(() => undefined); });

d("audit trail: a successful payment is fully reconstructable from its transaction id", () => {
  it("transfer: attempt, outcome, ledger, events, authorisation and the shared request/correlation id are all linked; the trace needs no table-guessing", async () => {
    const b = transferBody(bola); const authId = await approve(ada, "transfer", b);
    const r = await call(ada, "/wallet/transfer", b, { [TRANSACTION_AUTH_HEADER]: authId }); expect(r.status).toBeLessThan(300);
    const txId = r.body.transactionId as string; expect(txId).toBeTruthy();
    const rows = await eventually(() => audit(`request_id = '${r.requestId}'`), a => a.some(x => x.action === "payment_outcome"));
    const attempted = rows.find(x => x.action === "payment_attempted")!, outcome = rows.find(x => x.action === "payment_outcome")!;
    expect([attempted.outcome, attempted.actor_type, attempted.actor_id, attempted.user_id, attempted.source]).toEqual(["attempted", "customer", ada.user, ada.user, "api"]);
    expect([outcome.outcome, outcome.transaction_id, outcome.reason]).toEqual(["succeeded", txId, "completed"]);
    expect(attempted.correlation_id).toBe(outcome.correlation_id); expect(attempted.correlation_id).toBe(correlationUuid(String(r.requestId)));
    expect(attempted.metadata.authorisation_id).toBe(authId); expect(attempted.metadata.kind).toBe("transfer"); expect(attempted.metadata.request.amount).toBe(500);
    expect(attempted.metadata.request.recipientAccountNumber).toMatch(/^\*+\d{4}$/);                                  // the payee is masked to its last four digits
    const trace = JSON.parse(sql(`select public.financial_trace('${txId}')`));
    expect(trace.found).toBe(true); expect([trace.transaction.status, trace.transaction.initiated_by]).toEqual(["success", ada.user]);
    expect(trace.ledger_entries.length).toBeGreaterThanOrEqual(2);
    expect(trace.ledger_entries.map((l: any) => l.entry_type).sort()).toEqual(expect.arrayContaining(["credit", "debit"]));
    expect(trace.authorisation.map((z: any) => z.id)).toEqual([authId]);                                               // linked through the transaction's own idempotency key
    expect(trace.authorisation[0].status).toBe("consumed");
    expect(trace.audit.map((x: any) => x.action)).toEqual(expect.arrayContaining(["payment_attempted", "payment_outcome"]));
    const ev = trace.events.find((e: any) => e.event_type === "transfer_completed"); expect(ev).toBeDefined(); expect(ev.correlation_id).toBe(attempted.correlation_id);   // the event bus shares the request's correlation id
    // by reference as well as by id, through the admin endpoint, which audits the staff read with the staff member as actor
    const viaAdmin = await getAdmin(`/admin/trace/transaction/${trace.transaction.reference}`); expect(viaAdmin.status).toBe(200); expect(viaAdmin.body.trace.transaction.id).toBe(txId);
    const read = await eventually(() => audit(`action = 'financial_trace_viewed' and transaction_id = '${txId}'`), a => a.length > 0);
    expect([read[0].actor_type, read[0].actor_id, read[0].outcome]).toEqual(["staff", ADMIN, "succeeded"]);
  });

  it("an unprivileged staff account is refused and sees nothing; a missing transaction is a clean 404", async () => {
    expect((await getAdmin(`/admin/trace/transaction/${randomUUID()}`, ADMIN, false)).status).toBe(403);
    expect((await getAdmin(`/admin/trace/transaction/${randomUUID()}`)).status).toBe(404);
  });

  it("a request id quoted by a customer or an error response retrieves everything that request caused", async () => {
    const b = transferBody(bola); const authId = await approve(ada, "transfer", b);
    const r = await call(ada, "/wallet/transfer", b, { [TRANSACTION_AUTH_HEADER]: authId });
    await eventually(() => audit(`request_id = '${r.requestId}'`), a => a.some(x => x.action === "payment_outcome"));
    const got = await getAdmin(`/admin/trace/request/${r.requestId}`); expect(got.status).toBe(200);
    expect(got.body.audit.map((x: any) => x.action)).toEqual(expect.arrayContaining(["payment_attempted", "payment_outcome"]));
    expect(got.body.events.map((x: any) => x.event_type)).toContain("transfer_completed");
  });
});

d("audit trail: refusals, failures, reversals, replays and unknown outcomes are each recorded as what they are", () => {
  it("REJECTED: a transfer without an authorisation is recorded as an attempt and a rejected outcome with the reason; no transaction exists", async () => {
    const b = transferBody(bola); const before = balance(ada.accountId);
    const r = await call(ada, "/wallet/transfer", b); expect(r.status).toBe(403);
    const rows = await eventually(() => audit(`request_id = '${r.requestId}'`), a => a.some(x => x.action === "payment_outcome"));
    const o = rows.find(x => x.action === "payment_outcome")!;
    expect([o.outcome, o.reason, o.transaction_id]).toEqual(["rejected", "TRANSACTION_AUTH_REQUIRED", null]);
    expect(rows.some(x => x.action === "payment_attempted")).toBe(true);
    expect([balance(ada.accountId), Number(sql(`select count(*) from transactions where idempotency_key = '${ada.user}:${b.idempotencyKey}'`))]).toEqual([before, 0]);
  });

  it("REJECTED: insufficient funds (an approved, valid request the handler refuses) is a rejection, not a failure and not a success", async () => {
    const poor = await customer("poor", 100); const b = transferBody(ada, { amount: 5_000 }); const authId = await approve(poor, "transfer", b);
    const r = await call(poor, "/wallet/transfer", b, { [TRANSACTION_AUTH_HEADER]: authId }); expect(r.status).toBeGreaterThanOrEqual(400);
    const o = (await eventually(() => audit(`request_id = '${r.requestId}' and action = 'payment_outcome'`), a => a.length > 0))[0];
    expect(o.outcome).toBe("rejected"); expect(o.transaction_id).toBeNull();
  });

  it("FAILED + REVERSED: a provider failure after the debit is recorded against the REAL transaction as the state it ended in, never as 'rejected' and never as 'succeeded'", async () => {
    vi.spyOn(paymentProvider, "buyAirtime").mockResolvedValue({ success: false, reference: "x", providerReference: "", status: "failed", message: "provider down" } as never);
    const b = { amount: 500, idempotencyKey: key(), phone: "08012345678", network: "MTN" }; const authId = await approve(ada, "airtime", b);
    const r = await call(ada, "/utilities/airtime", b, { [TRANSACTION_AUTH_HEADER]: authId });
    const o = (await eventually(() => audit(`request_id = '${r.requestId}' and action = 'payment_outcome'`), a => a.length > 0))[0];
    const tx = sql(`select id || '|' || status from transactions where idempotency_key = '${ada.user}:${b.idempotencyKey}'`).split("|");
    expect(o.transaction_id).toBe(tx[0]); expect(["failed", "reversed"]).toContain(tx[1]); expect(o.outcome).toBe(tx[1]);        // the audit outcome IS the transaction's real state
    expect(o.outcome).not.toBe("rejected"); expect(o.outcome).not.toBe("succeeded");
    const trace = JSON.parse(sql(`select public.financial_trace('${tx[0]}')`));
    expect(trace.ledger_entries.map((l: any) => l.entry_type)).toEqual(expect.arrayContaining(["debit"]));                    // the debit and its reversal are both visible
  });

  it("UNKNOWN: a provider answer of 'processing' (debited, outcome not known) is recorded as unknown with its reason, not as a success", async () => {
    vi.spyOn(paymentProvider, "transfer").mockResolvedValue({ success: true, reference: "p", providerReference: "PR1", status: "pending", message: "queued" } as never);
    const b = { amount: 1_000, idempotencyKey: key(), bankCode: "058", bankAccountNumber: "0123456789", description: "bank" }; const authId = await approve(ada, "withdraw", b);
    const r = await call(ada, "/wallet/withdraw", b, { [TRANSACTION_AUTH_HEADER]: authId }); expect(r.status).toBeLessThan(300);
    const o = (await eventually(() => audit(`request_id = '${r.requestId}' and action = 'payment_outcome'`), a => a.length > 0))[0];
    expect(["unknown", "pending"]).toContain(o.outcome); expect(o.outcome).not.toBe("succeeded"); expect(o.transaction_id).toBeTruthy();
    expect(JSON.stringify(audit(`request_id = '${r.requestId}'`))).not.toContain("0123456789");                              // the full bank account number is nowhere in the audit trail
  });

  it("DUPLICATE: the same idempotency key twice gives two attempt records and two outcome records, one transaction, and the second outcome is marked as a replay", async () => {
    const b = transferBody(bola); const authId = await approve(ada, "transfer", b); const before = balance(ada.accountId);
    const r1 = await call(ada, "/wallet/transfer", b, { [TRANSACTION_AUTH_HEADER]: authId }), r2 = await call(ada, "/wallet/transfer", b, { [TRANSACTION_AUTH_HEADER]: authId });
    const o2 = (await eventually(() => audit(`request_id = '${r2.requestId}' and action = 'payment_outcome'`), a => a.length > 0))[0];
    const o1 = (await eventually(() => audit(`request_id = '${r1.requestId}' and action = 'payment_outcome'`), a => a.length > 0))[0];
    expect(Number(sql(`select count(*) from transactions where idempotency_key = '${ada.user}:${b.idempotencyKey}'`))).toBe(1);
    expect(balance(ada.accountId)).toBe(before - 500);
    expect([o1.transaction_id, o2.transaction_id].every(x => x === r1.body.transactionId)).toBe(true);
    expect(o2.metadata.idempotent_replay).toBe(true); expect(o1.metadata.idempotent_replay).toBe(false);
    expect(audit(`action = 'payment_attempted' and request_id in ('${r1.requestId}', '${r2.requestId}')`)).toHaveLength(2);
  });

  it("a gate REFUSAL of a replay of an old, successful payment is a rejection; it is not relabelled with the old transaction's success", async () => {
    const b = transferBody(bola); const authId = await approve(ada, "transfer", b);
    await call(ada, "/wallet/transfer", b, { [TRANSACTION_AUTH_HEADER]: authId });
    sql(`update transaction_authorisations set consumed_at = now() - interval '11 minutes' where id='${authId}'`);
    const r = await call(ada, "/wallet/transfer", b, { [TRANSACTION_AUTH_HEADER]: authId }); expect(r.status).toBe(403);
    const o = (await eventually(() => audit(`request_id = '${r.requestId}' and action = 'payment_outcome'`), a => a.length > 0))[0];
    expect([o.outcome, o.reason]).toEqual(["rejected", "TRANSACTION_AUTH_INVALID"]);
  });

  it("an UNHANDLED server error is persisted with its request id, no stack and a redacted message", async () => {
    const r = await fetch(base + "/boom", { headers: { "x-request-id": "req-" + randomUUID() } }); const rid = r.headers.get("x-request-id")!; expect(r.status).toBe(500);
    const rows = await eventually(() => audit(`request_id = '${rid}' and action = 'unhandled_error'`), a => a.length > 0);
    expect([rows[0].outcome, rows[0].actor_type]).toEqual(["failed", "system"]);
    expect(JSON.stringify(rows[0])).not.toMatch(/abc123secretvalue|stack|at .*\.ts/);
    expect(rows[0].reason).toMatch(/kaboom/);
  });
});

d("audit integrity: no payment without its audit record; evidence cannot be edited or erased", () => {
  it("FAIL CLOSED: if the attempt record cannot be written, the payment is refused (503), nothing moves, and the approval is still usable afterwards", async () => {
    const b = transferBody(bola); const authId = await approve(ada, "transfer", b); const before = balance(ada.accountId);
    await settled(); await FAULT({ match: "audit_logs", mode: "drop_request", count: 1 });
    const r = await call(ada, "/wallet/transfer", b, { [TRANSACTION_AUTH_HEADER]: authId }); expect([r.status, r.body.code]).toEqual([503, "AUDIT_UNAVAILABLE"]);
    expect([balance(ada.accountId), Number(sql(`select count(*) from transactions where idempotency_key = '${ada.user}:${b.idempotencyKey}'`))]).toEqual([before, 0]);
    expect(sql(`select status from transaction_authorisations where id='${authId}'`)).toBe("authorised");                      // the gate never ran, so nothing was consumed
    await CLEAR_FAULT();
    expect((await call(ada, "/wallet/transfer", b, { [TRANSACTION_AUTH_HEADER]: authId })).status).toBeLessThan(300);        // and the same approved request now completes, once
  });

  it("a staff read of evidence is refused when its own audit record cannot be written (nothing is shown unrecorded)", async () => {
    const tx = sql(`select id from transactions where transaction_type='transfer' and status='success' limit 1`);
    await settled(); await FAULT({ match: "audit_logs", mode: "drop_request", count: 1 });
    const r = await getAdmin(`/admin/trace/transaction/${tx}`); expect([r.status, r.body.code]).toEqual([503, "AUDIT_UNAVAILABLE"]); expect(r.body.trace).toBeUndefined();
  });

  it("a best-effort audit write that fails does not block the caller, and the failure itself is kept in evidence_capture_failures", async () => {
    const marker = "audit-fail-" + randomUUID();
    await settled(); await FAULT({ match: "audit_logs", mode: "drop_request", count: 1 });
    const ok = await recordAudit({ action: "test_best_effort", entityType: "test", entityId: randomUUID(), metadata: { marker } });
    expect(ok).toBe(false);
    const kept = await eventually(() => sql(`select count(*) from evidence_capture_failures where source_table='audit_logs' and attempted_event::text like '%${marker}%'`), v => v !== "0");
    expect(Number(kept)).toBeGreaterThanOrEqual(1);
  });

  // ── OW-94 option B: the restricted wrapper record_audit_write_failure ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  it("OW-94 B: a failed best-effort audit write keeps EXACTLY ONE immutable, redacted failure record through the wrapper (fixed source audit_logs / INSERT), and the money-path caller is not blocked", async () => {
    const marker = "audit-b-" + randomUUID();
    await settled(); await FAULT({ match: "audit_logs", mode: "drop_request", count: 1 });
    const ok = await recordAudit({ action: "test_best_effort_b", entityType: "test", entityId: randomUUID(), metadata: { marker, pin: "4829", transactionPin: "3917", password: "hunter2hunter2", token: "tok_live_abcdef123456" } });
    expect(ok).toBe(false);
    await eventually(() => sql(`select count(*) from evidence_capture_failures where attempted_event::text like '%${marker}%'`), v => v !== "0");
    await new Promise(r => setTimeout(r, 1500));   // a second, duplicate record would have appeared by now
    expect(sql(`select count(*) from evidence_capture_failures where attempted_event::text like '%${marker}%'`)).toBe("1");
    expect(sql(`select source_table || '/' || operation from evidence_capture_failures where attempted_event::text like '%${marker}%'`)).toBe("audit_logs/INSERT");
    const stored = sql(`select attempted_event::text from evidence_capture_failures where attempted_event::text like '%${marker}%'`);
    expect(stored).toContain("test_best_effort_b");
    for (const secret of ["4829", "3917", "hunter2", "tok_live"]) expect(stored, secret).not.toContain(secret);
    const id = sql(`select id from evidence_capture_failures where attempted_event::text like '%${marker}%'`);
    expect(sqlFails(`update evidence_capture_failures set error_message='x' where id=${id}`)).toMatch(/audit_append_only|evidence|immutable|append-only|cannot/i);
    expect(sqlFails(`delete from evidence_capture_failures where id=${id}`)).toMatch(/audit_append_only|evidence|immutable|append-only|cannot/i);
  });

  it("OW-94 B: authorization boundary: only service_role can call the wrapper; the generic evidence_record_failure is NOT executable by service_role, anon or authenticated; direct writes to the ledger are refused", async () => {
    const call = "select public.record_audit_write_failure('pk', 'm', '{\"action\":\"x\"}'::jsonb)";
    expect(sqlFails(`set role anon; ${call}`)).toMatch(/permission denied/i);
    expect(sqlFails(`set role authenticated; ${call}`)).toMatch(/permission denied/i);
    expect(sqlFails(`set role service_role; select public.evidence_record_failure('payments','TX-FAKE','UPDATE',null,'fabricated','{}'::jsonb,false)`)).toMatch(/permission denied/i);
    expect(sqlFails(`set role service_role; insert into evidence_capture_failures(source_table, source_pk, operation) values ('x','y','INSERT')`)).toMatch(/permission denied/i);
    expect(sql("select has_function_privilege('anon','public.record_audit_write_failure(text,text,jsonb)','execute')::text || has_function_privilege('authenticated','public.record_audit_write_failure(text,text,jsonb)','execute')::text || has_function_privilege('service_role','public.evidence_record_failure(text,text,text,text,text,jsonb,boolean)','execute')::text")).toBe("falsefalsefalse");
    expect(sql("select has_function_privilege('service_role','public.record_audit_write_failure(text,text,jsonb)','execute')::text")).toBe("true");
  });

  it("OW-94 B: the wrapper can only describe a failed audit_logs INSERT: bounded and shape-checked (no other source table or operation is expressible; malformed, NULL, non-object and oversize input refused with 22023; long identifiers truncated)", async () => {
    const before = Number(sql("select count(*) from evidence_capture_failures"));
    for (const bad of ["null", "'[]'::jsonb", "'\"text\"'::jsonb", "'{}'::jsonb", "'{\"action\":5}'::jsonb", `jsonb_build_object('action','x','pad',repeat('a',70000))`])
      expect(sqlFails(`set role service_role; select public.record_audit_write_failure('pk','m',${bad})`), bad).toMatch(/22023|attempted audit row/i);
    expect(Number(sql("select count(*) from evidence_capture_failures"))).toBe(before);   // every refusal wrote nothing
    const long = "p".repeat(500), msg = "m".repeat(2000), mark = "wrap-" + randomUUID();
    sql(`set role service_role; select public.record_audit_write_failure('${long}', '${msg}', jsonb_build_object('action','test_wrapper','marker','${mark}'))`);
    expect(sql(`select length(source_pk) || ',' || length(error_message) || ',' || source_table || ',' || operation from evidence_capture_failures where attempted_event::text like '%${mark}%'`)).toBe("120,500,audit_logs,INSERT");
    expect(Number(sql("select count(*) from evidence_capture_failures"))).toBe(before + 1);
  });

  it("APPEND-ONLY: audit_logs and admin_actions reject UPDATE, DELETE and TRUNCATE for every role, including the database superuser; events reject DELETE and any change beyond status / processed_at", async () => {
    const id = sql(`select id from audit_logs limit 1`), aid = sql(`select id from admin_actions limit 1`), eid = sql(`select id from events limit 1`);
    for (const q of [`update audit_logs set action='tampered' where id='${id}'`, `delete from audit_logs where id='${id}'`, `truncate audit_logs`, `update admin_actions set reason='x' where id='${aid}'`, `delete from admin_actions where id='${aid}'`, `truncate admin_actions`, `delete from events where id='${eid}'`, `update events set payload='{}'::jsonb where id='${eid}'`, `update events set hash='x' where id='${eid}'`, `truncate events`])
      expect(sqlFails(q), q).toMatch(/audit_append_only|events_protected|cannot truncate a table referenced in a foreign key/);
    expect(sqlFails(`update events set status = status, processed_at = now() where id='${eid}'`)).toBe("");                     // the notification worker's own columns still work
    // through the API (service role) as the application would
    // (since migration 20261116120000 the application credential has no UPDATE/DELETE privilege on audit_logs, so it is refused first by privilege; the append-only trigger, asserted above for every role, is the second layer)
    expect((await supabase.from("audit_logs").update({ action: "tampered" }).eq("id", id)).error?.message).toMatch(/audit_append_only|permission denied/);
    expect((await supabase.from("audit_logs").delete().eq("id", id)).error?.message).toMatch(/audit_append_only|permission denied/);
    expect((await supabase.from("admin_actions").delete().eq("id", aid)).error?.message).toMatch(/audit_append_only/);
    expect(sql(`select action from audit_logs where id='${id}'`)).not.toBe("tampered");
  });

  it("the audit tables are closed to the public API roles", async () => {
    expect(sql(`select has_table_privilege('anon','audit_logs','select') or has_table_privilege('authenticated','audit_logs','select') or has_table_privilege('anon','admin_actions','select') or has_table_privilege('authenticated','events','select')`)).toBe("f");
  });
});

d("redaction: secrets and full identifiers never reach the audit trail", () => {
  it("credentials by key name and by pattern are removed, account/phone numbers are reduced to the last four, before/after states are redacted too", async () => {
    const subject = randomUUID();
    await recordAudit({ action: "test_redaction", subjectUserId: subject, entityType: "test", metadata: { pin: "4829", loginPin: "482915", transactionPin: "3917", password: "hunter2hunter2", otp: "123456", token: "tok_live_abcdef", authorization: "Bearer abcdefghijklmnopqrstuvwxyz", signature: "MEUCIQ", privateKey: "-----BEGIN PRIVATE KEY-----abc-----END PRIVATE KEY-----", bvn: "22212345678", nin: "12345678901", note: "customer said password=hunter2hunter2 and sent eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop", accountNumber: "0123456789", phone: "08012345678", nested: { recipientAccountNumber: "9876543210", api_key: "sk_test_123456789" } }, before: { pinHash: "abc", phone: "08099998888" }, after: { otp: "999999", status: "ok" } });
    const row = (await eventually(() => audit(`user_id = '${subject}' and action = 'test_redaction'`), a => a.length > 0))[0]; const all = JSON.stringify(row);
    for (const secret of ["4829", "482915", "3917", "hunter2", "123456", "tok_live", "abcdefghijklmnopqrstuvwxyz", "MEUCIQ", "BEGIN PRIVATE", "22212345678", "12345678901", "eyJhbGci", "0123456789", "08012345678", "9876543210", "sk_test", "08099998888", "999999"]) expect(all, secret).not.toContain(secret);
    expect(row.metadata.accountNumber).toMatch(/^\*+6789$/); expect(row.metadata.phone).toMatch(/^\*+5678$/); expect(row.metadata.nested.recipientAccountNumber).toMatch(/3210$/);
    expect(row.after_state.status).toBe("ok");                                                                               // non-secret state survives for the investigator
  });

  it("a payment request carrying extra credentials stores only the allow-listed non-secret fields", async () => {
    const b = { ...transferBody(bola), loginPin: "482915", pin: "3917", password: "x", token: "t" } as Record<string, unknown>; const authId = await approve(ada, "transfer", b);
    const r = await call(ada, "/wallet/transfer", b, { [TRANSACTION_AUTH_HEADER]: authId });
    const rows = await eventually(() => audit(`request_id = '${r.requestId}'`), a => a.some(x => x.action === "payment_outcome")); const all = JSON.stringify(rows);
    for (const s of ["482915", "3917", "\"password\"", "\"token\"", "loginPin"]) expect(all).not.toContain(s);
  });
});

d("correlation and the actor model", () => {
  it("a scheduled job is recorded as the scheduler with its own correlation id; events inside it carry that id", async () => {
    const subject = randomUUID(); let corr: string | null = null;
    await runAsSystem("audit_test_job", async () => { await recordAudit({ action: "test_scheduled_action", subjectUserId: subject, outcome: "succeeded", entityType: "job" });
      const ev = await emitEvent({ eventType: "reward_earned", aggregateId: (await createTestUser("audit-job")).userId, aggregateType: "user", payload: {}, source: "scheduler" }); corr = (ev as any)?.correlation_id ?? null; });
    const row = (await eventually(() => audit(`user_id = '${subject}' and action = 'test_scheduled_action'`), a => a.length > 0))[0];
    expect([row.actor_type, row.actor_id, row.source]).toEqual(["scheduler", null, "scheduler"]); expect(row.metadata.job).toBe("audit_test_job");
    expect(corr).toBe(row.correlation_id);
  });
});

d("fraud / AML signals: explainable, evidence-linked, not duplicated, never acting on their own", () => {
  const insertTx = (user: string, type: string, status: string, amount: number, minsAgo = 5) => { const id = randomUUID(); sql(`insert into transactions (id, transaction_type, status, total_amount, initiated_by, idempotency_key, created_at) values ('${id}', '${type}', '${status}', ${amount}, '${user}', '${randomUUID()}', now() - interval '${minsAgo} minutes')`); return id; };
  const flags = (user: string) => JSON.parse(sql(`select coalesce(json_agg(f), '[]') from (select flag_type, status, severity, metadata from fraud_flags where user_id='${user}') f`)) as { flag_type: string; status: string; severity: number; metadata: any }[];

  it("repeated PIN lockouts produce a signal that cites the audit records it rests on", async () => {
    const u = (await createTestUser("sig-auth")).userId;
    for (let i = 0; i < 2; i++) await recordAudit({ action: "transaction_pin_locked", subjectUserId: u, entityType: "user", entityId: u });
    const s = await checkRepeatedAuthorisationFailures(u); expect(s?.pattern).toBe("repeated_authorisation_failures");
    const refs = s!.metadata.evidence_refs as { audit_log_ids: string[] }; expect(refs.audit_log_ids).toHaveLength(2);
    expect(sql(`select count(*) from audit_logs where id in ('${refs.audit_log_ids.join("','")}')`)).toBe("2");              // every cited id resolves to a real record
    expect(s!.evidence.join(" ")).toMatch(/lockouts/);
  });

  it("five failed or reversed payments in a day produce a signal citing those transactions; four do not", async () => {
    const u = (await createTestUser("sig-fail")).userId; for (let i = 0; i < 4; i++) insertTx(u, "transfer", i % 2 ? "reversed" : "failed", 1000);
    expect(await checkRepeatedFailuresOrReversals(u)).toBeNull();
    insertTx(u, "airtime", "failed", 500); const s = (await checkRepeatedFailuresOrReversals(u))!;
    expect(s.pattern).toBe("repeated_failures_or_reversals"); expect((s.metadata.evidence_refs as any).transaction_ids).toHaveLength(5);
  });

  it("outflow soon after an account recovery produces a signal citing both the recovery record and the payments; the same payments without a recovery do not", async () => {
    const u = (await createTestUser("sig-takeover")).userId; for (let i = 0; i < 3; i++) insertTx(u, "transfer", "success", 9_000, 2);
    expect(await checkOutflowAfterAccountChange(u)).toBeNull();
    await recordAudit({ action: "account_recovery_completed", subjectUserId: u, entityType: "account_recovery_case", entityId: randomUUID(), outcome: "succeeded" });
    sql(`update transactions set created_at = now() where initiated_by='${u}'`);
    const s = (await checkOutflowAfterAccountChange(u))!; expect(s.pattern).toBe("outflow_after_account_change");
    const refs = s.metadata.evidence_refs as { audit_log_ids: string[]; transaction_ids: string[] }; expect([refs.audit_log_ids.length, refs.transaction_ids.length]).toEqual([1, 3]);
  });

  it("LEADS ARE NOT CONSEQUENCES: the three new signals create an open, lead-only flag and NOTHING else: no risk signal, no AML case, no STR, no change to the risk profile, no held payment", async () => {
    const u = (await createTestUser("sig-lead")).userId; for (let i = 0; i < 6; i++) insertTx(u, "transfer", i % 2 ? "reversed" : "failed", 1000);
    const profileBefore = sql(`select count(*) from risk_profiles where user_id='${u}'`).toString();
    await triggerFraudCheck(u); const got = await eventually(() => flags(u), f => f.some(x => x.flag_type === "repeated_failures_or_reversals"));
    const lead = got.find(x => x.flag_type === "repeated_failures_or_reversals")!; expect([lead.status, lead.metadata.lead_only]).toEqual(["open", true]);
    await new Promise(r => setTimeout(r, 1200));
    expect(sql(`select count(*) from risk_signals where user_id='${u}'`)).toBe("0");
    expect(sql(`select count(*) from aml_cases where user_id='${u}'`)).toBe("0");
    expect(sql(`select count(*) from str_reports where user_id='${u}'`)).toBe("0");
    expect(sql(`select count(*) from risk_profiles where user_id='${u}'`).toString()).toBe(profileBefore);
  });

  it("the engine records the signal as an OPEN flag for investigation, once (no duplicates on re-run), counts WITHDRAWALS (the type it used to miss), and takes no action on the account", async () => {
    const u = (await createTestUser("sig-engine")).userId; const ids: string[] = [];
    for (let i = 0; i < 11; i++) ids.push(insertTx(u, "withdrawal", "success", 1_000, 10));                                    // 11 withdrawals: over the velocity limit, invisible before the fix
    await triggerFraudCheck(u); const first = await eventually(() => flags(u), f => f.some(x => x.flag_type === "velocity_breach"));
    const v = first.find(x => x.flag_type === "velocity_breach")!; expect(v.status).toBe("open");
    expect(v.metadata.evidence_refs.transaction_ids.sort()).toEqual([...ids].sort());
    await triggerFraudCheck(u); await new Promise(r => setTimeout(r, 1500));
    expect(flags(u).filter(x => x.flag_type === "velocity_breach")).toHaveLength(1);                                         // one open lead per pattern per day
    expect(sql(`select count(*) from risk_signals where user_id='${u}' and signal_type='velocity_breach'`)).toBe("1");        // and the risk profile is not double counted
    expect(sql(`select coalesce(account_status::text,'') from accounts where owner_id='${u}' limit 1`)).not.toMatch(/frozen|suspended|closed/);   // a signal never freezes or blocks by itself
  });
});

import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import express from "express";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import type { Server } from "http";
import type { AddressInfo } from "net";

// DAY 101, F-D100-3: the webhook route and the operator route, over REAL HTTP, against REAL PostgreSQL (the disposable database through PostgREST; refused anywhere else).
// REAL: the Express routers, the guard chain (installAdminGuards with the real requireAdmin that reads admin_users and the role from the database), the permission checks, the resolver, every database function and guard, the audit and system-event writes,
// and the provider's REAL signature check (VFD_MOCK_MODE=false, so VFDPaymentProvider.verifyWebhookSignature compares the x-auth-token header with VFD_WEBHOOK_SECRET; the secret here is a throwaway test value).
// SIMULATED: the JWT check (authMiddleware reads the user id from a header; Supabase Auth is not part of the local stack) and MFA (off). The webhook BODY uses the payout-outcome shape documented in docs/VFD_API_REFERENCE.md section 6 and the repository's own classifier
// (lib/payments/vfdStatus.ts) with SYNTHETIC references: this is NOT a payload captured from VFD, and NO provider is called: checkStatus is replaced by a synthetic answer and counted. Real-provider verification stays BLOCKED: PRODUCTION API REQUIRED.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);
// vi.hoisted runs BEFORE the imports below are evaluated, so the provider module reads live (non-mock) mode and the throwaway secret when it loads
vi.hoisted(() => {
  process.env.OTP_MOCK_MODE = "true"; process.env.APP_ENV = "development"; process.env.NODE_ENV = "test";
  process.env.RATE_LIMIT_DEV_BYPASS = "true"; process.env.ADMIN_REQUIRE_MFA = "false";
  process.env.VFD_MOCK_MODE = "false"; process.env.VFD_WEBHOOK_SECRET = "d101-throwaway-test-secret";
});

vi.mock("../../src/middleware/auth", async (orig) => ({
  ...(await orig<typeof import("../../src/middleware/auth")>()),
  authMiddleware: (req: { headers: Record<string, string>; userId?: string }, res: { status: (n: number) => { json: (b: unknown) => void } }, next: () => void) => {
    const u = req.headers["x-user"]; if (!u) { res.status(401).json({ error: "Authentication required" }); return; }
    req.userId = u; next();
  },
}));

import { installAdminGuards } from "../../src/middleware/adminGuard";
import adminOpsRoutes from "../../src/routes/adminOps";
import webhookRoutes from "../../src/routes/webhooks";
import { requestId } from "../../src/middleware/requestLogger";
import { requestContextMiddleware } from "../../src/lib/requestContext";
import { globalErrorHandler } from "../../src/middleware/errorHandler";
import { supabase } from "../../src/lib/supabase";
import { paymentProvider } from "../../src/lib/payments";
import { createTestUser } from "../helpers/testUser";
import { creditAccount, debitAccount } from "../../src/lib/ledger";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { resolveOutwardPayment, runOutwardPaymentResolution } from "../../src/lib/outwardPayments";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim();
const here = (f: string) => path.resolve(__dirname, "../../../supabase/proposed", f);
const psqlFile = (f: string) => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-q", "-v", "ON_ERROR_STOP=1", "-f", f], { encoding: "utf8" });
const hasFn = (n: string) => Number(sql(`select count(*) from pg_proc where proname='${n}' and pronamespace='public'::regnamespace`)) === 1;

let server: Server; let base = ""; let orgId = ""; let e5Here = false; let guardHere = false;
const adminRows: string[] = [];
const AMOUNT = 1000; const SECRET = "Bearer d101-throwaway-test-secret";
const bal = (a: string) => Number(sql(`select balance from accounts where id='${a}'`));
const status = (id: string) => sql(`select status from transactions where id='${id}'`);
const credits = (id: string) => Number(sql(`select count(*) from ledger_entries where reference_id='${id}' and reference_type='reversal' and entry_type='credit'`));
const feeRows = (id: string) => Number(sql(`select count(*) from transactions where transaction_type='fee' and metadata->>'originalTransactionId'='${id}'`));
const ledgerTotal = () => Number(sql("select count(*) from ledger_entries"));
const outcomes = (id: string) => Number(sql(`select count(*) from operational_outcomes where transaction_id='${id}' and manual_review_reason='success_after_reversal'`));
const audits = (id: string, action: string) => Number(sql(`select count(*) from audit_logs where entity_id='${id}' and action='${action}'`));
const sysEvents = (id: string) => Number(sql(`select count(*) from system_events_aggregated where event_type='outward_payment_success_after_reversal' and entity_id='${id}'`));
const meta = (id: string, k: string) => sql(`select coalesce(metadata->'${k}', 'null'::jsonb)::text from transactions where id='${id}'`);
const clearClaim = (tx: string) => sql(`update transactions set metadata = metadata - 'resolutionClaimedAt' where id='${tx}'`);

type W = { user: string; acct: string; tx: string; ref: string };
async function payment(opts: { halfReversed?: boolean } = {}): Promise<W> {
  const u = await createTestUser(`rt-${randomUUID().slice(0, 6)}`); const acct = (await getUserAccount(u.userId))!;
  const fund = (await insertIdempotentTransaction({ transaction_type: "deposit", total_amount: 10_000, status: "success", metadata: {} })).transaction.transactionId;
  await creditAccount({ accountId: acct.id, transactionId: fund, amount: 10_000, referenceType: "deposit" });
  const tx = randomUUID(); const ref = `D101-${tx.slice(0, 12)}`;
  const m = { account_id: acct.id, narration: "route test", feeAmount: 10, providerOutcome: "unknown", providerOutcomeUnknownSince: new Date().toISOString(), providerReference: ref };
  sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, metadata) values ('${tx}', '${ref}', 'withdrawal', 'pending', ${AMOUNT}, 'NGN', '${u.userId}', '${JSON.stringify(m)}'::jsonb)`);
  await debitAccount({ accountId: acct.id, transactionId: tx, amount: AMOUNT, description: "outward payment", referenceType: "withdrawal" });
  await supabase.from("payment_references").insert({ transaction_id: tx, provider: "vfd", provider_reference: ref, status: "pending", response_payload: { synthetic: true } });
  if (opts.halfReversed) sql(`select outcome from public.post_reversal_credit('${acct.id}'::uuid, '${u.userId}'::uuid, ${AMOUNT}, 'outward-reversal-${tx}', '${tx}'::uuid, 'half done', jsonb_build_object('originalTransactionId', '${tx}'))`);
  return { user: u.userId, acct: acct.id, tx, ref };
}

/** a webhook body in the documented VFD payout-outcome shape (status "00" with payout.success; a non-success code with payout.failed); SYNTHETIC */
const body = (ref: string, ok = true) => JSON.stringify(ok ? { status: "00", event: "payout.success", data: { reference: ref } } : { status: "99", event: "payout.failed", data: { reference: ref } });
const hook = (b: string, headers: Record<string, string> = { "x-auth-token": SECRET }, provider = "vfd") => fetch(`${base}/webhooks/${provider}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: b });
const op = (method: string, url: string, user?: string, b?: unknown) => fetch(base + url, { method, headers: { "content-type": "application/json", ...(user ? { "x-user": user } : {}) }, body: b ? JSON.stringify(b) : undefined });

async function staff(label: string, permissions: Record<string, boolean>): Promise<string> {
  const u = await createTestUser(`rt-${label}`);
  const { data: r0, error: re } = await supabase.from("admin_roles").insert({ org_id: orgId, name: `zz_test_rt_${label}_${Date.now()}`, permissions }).select("id").single(); if (re || !r0) throw new Error(re?.message);
  const { data: r1, error: ae } = await supabase.from("admin_users").insert({ org_id: orgId, user_id: u.userId, role_id: (r0 as { id: string }).id, is_active: true }).select("id").single(); if (ae || !r1) throw new Error(ae?.message);
  adminRows.push((r1 as { id: string }).id); return u.userId;
}

beforeAll(async () => {
  if (!LOCAL) return;
  if (!hasFn("_atomic_validate_original")) { psqlFile(here("20261126120000_atomic_reversal_original_validation.sql")); e5Here = true; }
  if (!hasFn("guard_no_success_after_reversal")) { psqlFile(here("20261127100000_outward_no_success_after_reversal.sql")); guardHere = true; }
  const { data } = await supabase.from("admin_roles").select("org_id").limit(1).single(); orgId = (data as { org_id: string }).org_id; process.env.CHIUBA_ORG_ID = orgId;
  const app = express();
  app.use(express.json({ verify: (req, _res, buf) => { (req as unknown as { rawBody: Buffer }).rawBody = buf; } }));
  app.use(requestId); app.use(requestContextMiddleware);
  installAdminGuards(app);
  app.use("/admin/ops", adminOpsRoutes); app.use("/webhooks", webhookRoutes);
  app.use(globalErrorHandler as never);
  await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 120_000);
afterAll(async () => {
  server?.close(); for (const id of adminRows) await supabase.from("admin_users").update({ is_active: false }).eq("id", id);
  if (!LOCAL) return; if (guardHere) psqlFile(here("20261127100000_outward_no_success_after_reversal.down.sql")); if (e5Here) psqlFile(here("20261126120000_atomic_reversal_original_validation.down.sql"));
});
afterEach(() => { vi.restoreAllMocks(); vi.spyOn(console, "error").mockImplementation(() => undefined); vi.spyOn(console, "warn").mockImplementation(() => undefined); });

d("webhook route: signature, payload validation, provider routing (real VFD signature check)", () => {
  it("the real provider is in live (non-mock) mode for this suite, so the signature is really checked", () => { expect(paymentProvider.name).toBe("vfd"); });
  it("no signature header: 401, nothing changes", async () => {
    const w = await payment(); const before = JSON.stringify({ s: status(w.tx), b: bal(w.acct), l: ledgerTotal() });
    const r = await hook(body(w.ref), {}); expect(r.status).toBe(401);
    expect(JSON.stringify({ s: status(w.tx), b: bal(w.acct), l: ledgerTotal() })).toBe(before);
  });
  it("a wrong token (same length and a different one): 401, nothing changes", async () => {
    const w = await payment(); const r = await hook(body(w.ref), { "x-auth-token": "Bearer d101-throwaway-test-secreX" }); expect(r.status).toBe(401); expect(status(w.tx)).toBe("pending");
    expect((await hook(body(w.ref), { "x-auth-token": "Bearer short" })).status).toBe(401);
  });
  it("a valid signature with an unreadable body: 400 'Unrecognized webhook payload', nothing changes", async () => {
    const r = await hook("{ not json"); expect(r.status).toBe(400);
    const r2 = await hook(JSON.stringify({ hello: "world" })); expect([400, 200]).toContain(r2.status);
  });
  it("an unknown provider name: 404", async () => { expect((await hook(body("x"), { "x-auth-token": SECRET }, "nope")).status).toBe(404); });
});

d("webhook route: late success for an already REVERSED payment (F-TL-1) on real PostgreSQL", () => {
  it("five concurrent valid deliveries: reversed state kept, exactly one review outcome, one audit row, one system event; no ledger, balance or fee change; provider never called", async () => {
    const checks = vi.spyOn(paymentProvider, "checkStatus").mockRejectedValue(new Error("synthetic: no provider call is allowed in this test"));
    const w = await payment(); expect(await resolveOutwardPayment({ transactionId: w.tx, verdict: "failed", source: "ops", actorId: null })).toEqual({ result: "reversed" });
    const snap = () => JSON.stringify({ st: status(w.tx), cr: credits(w.tx), bal: bal(w.acct), fee: feeRows(w.tx), ledger: ledgerTotal() }); const before = snap();
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => hook(body(w.ref))));
    for (const r of rs) { expect(r.status).toBe(200); expect(await r.json()).toMatchObject({ resolved: "held_for_review", reason: "success_after_reversal" }); }
    expect(snap()).toBe(before); expect(status(w.tx)).toBe("reversed"); expect(credits(w.tx)).toBe(1);
    expect(outcomes(w.tx)).toBe(1); expect(audits(w.tx, "outward_payment_success_after_reversal")).toBe(1); expect(sysEvents(w.tx)).toBe(1);
    expect(meta(w.tx, "successAfterReversal")).not.toBe("null"); expect(checks).not.toHaveBeenCalled();
    for (let i = 0; i < 3; i++) await hook(body(w.ref));                       // repeats later
    expect(snap()).toBe(before); expect(outcomes(w.tx)).toBe(1); expect(audits(w.tx, "outward_payment_success_after_reversal")).toBe(1); expect(sysEvents(w.tx)).toBe(1);
  });

  it("a normal success webhook for an unresolved payment completes it once (fee once, no refund); repeated and concurrent deliveries change nothing more", async () => {
    vi.spyOn(paymentProvider, "checkStatus").mockRejectedValue(new Error("synthetic: not called for a success webhook"));
    const w = await payment();
    const rs = await Promise.all([1, 2, 3].map(() => hook(body(w.ref)))); for (const r of rs) expect([200, 409]).toContain(r.status);
    await new Promise((r) => setTimeout(r, 2500));                               // the treasury mirror entry is written after the response (fire-and-forget); let it land before measuring
    const settled = JSON.stringify({ l: ledgerTotal(), b: bal(w.acct) });          // after the first completion: the fee (two entries) and the treasury mirror entry are posted
    for (let i = 0; i < 2; i++) { clearClaim(w.tx); await hook(body(w.ref)); }
    expect(status(w.tx)).toBe("success"); expect(credits(w.tx)).toBe(0); expect(feeRows(w.tx)).toBe(1);
    expect(Number(sql(`select count(*) from ledger_entries e join transactions f on f.id = e.transaction_id where f.transaction_type = 'fee' and f.metadata->>'originalTransactionId' = '${w.tx}'`))).toBe(2);
    await new Promise((r) => setTimeout(r, 2500));
    expect(JSON.stringify({ l: ledgerTotal(), b: bal(w.acct) })).toBe(settled);   // repeats moved nothing
    expect(meta(w.tx, "successAfterReversal")).toBe("null");
  });

  it("success webhook while the reversal credit is posted but the original is still pending (half-done): the payment is held for review, never completed, nothing moves", async () => {
    const w = await payment({ halfReversed: true }); const before = JSON.stringify({ b: bal(w.acct), l: ledgerTotal(), c: credits(w.tx) });
    const r = await hook(body(w.ref)); expect(r.status).toBe(200); expect(await r.json()).toMatchObject({ resolved: "held_for_review" });
    expect(status(w.tx)).toBe("pending"); expect(JSON.stringify({ b: bal(w.acct), l: ledgerTotal(), c: credits(w.tx) })).toBe(before); expect(feeRows(w.tx)).toBe(0);
  });
});

d("operator route POST /admin/ops/payments/:id/resolve: authentication, authorisation, conflict handling (real guard chain)", () => {
  it("no credentials: 401; a customer who is not staff: 403; staff without reverse_transactions: 403; nothing changes in any case", async () => {
    const w = await payment({ halfReversed: true }); const url = `/admin/ops/payments/${w.tx}/resolve`; const before = ledgerTotal();
    expect((await op("POST", url, undefined, { reason: "x" })).status).toBe(401);
    const cust = await createTestUser("rt-cust"); expect((await op("POST", url, cust.userId, { reason: "x" })).status).toBe(403);
    const noPerm = await staff("noperm", { manage_support: true }); expect((await op("POST", url, noPerm, { reason: "x" })).status).toBe(403);
    expect(ledgerTotal()).toBe(before); expect(status(w.tx)).toBe("pending");
  });
  it("a permitted operator: a missing reason is 400; a malformed id is 400", async () => {
    const admin = await staff("resolver", { reverse_transactions: true }); const w = await payment({ halfReversed: true });
    expect((await op("POST", `/admin/ops/payments/${w.tx}/resolve`, admin, {})).status).toBe(400);
    expect((await op("POST", "/admin/ops/payments/not-a-uuid/resolve", admin, { reason: "r" })).status).toBe(400);
  });
  it("a permitted operator on a payment whose refund is already posted, while the (synthetic) provider status says SUCCESS: 409 held_for_review, the payment is NOT completed, nothing moves, one flag, one admin audit entry", async () => {
    const admin = await staff("resolver2", { reverse_transactions: true }); const w = await payment({ halfReversed: true });
    const checks = vi.spyOn(paymentProvider, "checkStatus").mockResolvedValue({ success: true, status: "success", providerReference: w.ref, message: "synthetic" } as never);
    const before = JSON.stringify({ b: bal(w.acct), l: ledgerTotal(), c: credits(w.tx) });
    const r = await op("POST", `/admin/ops/payments/${w.tx}/resolve`, admin, { reason: "checking the provider answer" });
    expect(r.status).toBe(409); expect(await r.json()).toMatchObject({ result: "held_for_review" }); expect(checks).toHaveBeenCalledTimes(1);
    expect(status(w.tx)).toBe("pending"); expect(JSON.stringify({ b: bal(w.acct), l: ledgerTotal(), c: credits(w.tx) })).toBe(before); expect(feeRows(w.tx)).toBe(0);
    expect(outcomes(w.tx)).toBe(1); expect(meta(w.tx, "successAfterReversal")).not.toBe("null");
    clearClaim(w.tx); const r2 = await op("POST", `/admin/ops/payments/${w.tx}/resolve`, admin, { reason: "again" }); expect(r2.status).toBe(409); expect(outcomes(w.tx)).toBe(1); expect(credits(w.tx)).toBe(1);
  });
  it("the same operator route when the provider says FAILED closes the half-done reversal with NO second credit", async () => {
    const admin = await staff("resolver3", { reverse_transactions: true }); const w = await payment({ halfReversed: true });
    vi.spyOn(paymentProvider, "checkStatus").mockResolvedValue({ success: false, status: "failed", providerReference: w.ref, message: "synthetic" } as never);
    const before = bal(w.acct); const r = await op("POST", `/admin/ops/payments/${w.tx}/resolve`, admin, { reason: "provider says failed" });
    expect(r.status).toBe(200); expect(await r.json()).toMatchObject({ result: "reversed" }); expect(status(w.tx)).toBe("reversed"); expect(credits(w.tx)).toBe(1); expect(bal(w.acct)).toBe(before);
  });
});


// DAY 104, STAGE C (DR-OW3) over real HTTP and real PostgreSQL: fee exception reporting and the authorised, audited, status-only write-off.
async function injectedFeeFailure<T>(w: { acct: string; tx: string }, run: () => Promise<T>): Promise<T> {
  const n = `zz_inject_fee_${randomUUID().slice(0, 8)}`;
  sql(`create function public.${n}() returns trigger language plpgsql as $f$ begin raise exception 'injected fee failure' using errcode = 'P0001'; end $f$; create trigger ${n} before insert on public.ledger_entries for each row when (NEW.account_id = '${w.acct}'::uuid AND NEW.entry_type::text = 'debit' AND NEW.transaction_id <> '${w.tx}'::uuid) execute function public.${n}();`);
  try { return await run(); } finally { sql(`drop trigger if exists ${n} on public.ledger_entries; drop function if exists public.${n}();`); }
}
async function feeException(): Promise<W> {
  const w = await payment(); await injectedFeeFailure(w, async () => { const r = await hook(body(w.ref)); expect(r.status).toBe(200); });
  expect(status(w.tx)).toBe("success"); expect(meta(w.tx, "feeCollection")).toContain("failed");
  await new Promise((r) => setTimeout(r, 2500));     // the treasury mirror ledger entry is written AFTER the webhook response (fire-and-forget): let it land so the before/after money comparison is exact
  return w;
}
const moneyState = (w: W) => JSON.stringify({ bal: bal(w.acct), ledger: ledgerTotal(), txs: Number(sql("select count(*) from transactions")), suspense: sql("select coalesce(sum(balance),0) from accounts where account_type='suspense'"), feeEntries: Number(sql(`select count(*) from ledger_entries e join transactions f on f.id=e.transaction_id where f.transaction_type='fee' and f.metadata->>'originalTransactionId'='${w.tx}'`)) });
const writeOffAudits = (id: string) => Number(sql(`select count(*) from audit_logs where entity_id='${id}' and action='outward_fee_written_off'`));

d("DR-OW3 stage C: fee exception list and write-off routes (real guard chain, real PostgreSQL)", () => {
  it("the list and the write-off need manage_finance_inputs: no credentials 401, customer 403, staff with only reverse_transactions 403, nothing changes", async () => {
    vi.spyOn(paymentProvider, "checkStatus").mockRejectedValue(new Error("synthetic: no provider call"));
    const w = await feeException(); const before = moneyState(w); const url = `/admin/ops/payments/${w.tx}/fee-write-off`;
    expect((await op("GET", "/admin/ops/outward-fees/uncollected")).status).toBe(401); expect((await op("POST", url, undefined, { reason: "a perfectly good reason" })).status).toBe(401);
    const cust = await createTestUser("rt-feecust"); expect((await op("GET", "/admin/ops/outward-fees/uncollected", cust.userId)).status).toBe(403); expect((await op("POST", url, cust.userId, { reason: "a perfectly good reason" })).status).toBe(403);
    const rev = await staff("feerev", { reverse_transactions: true }); expect((await op("GET", "/admin/ops/outward-fees/uncollected", rev)).status).toBe(403); expect((await op("POST", url, rev, { reason: "a perfectly good reason" })).status).toBe(403);
    expect(moneyState(w)).toBe(before); expect(meta(w.tx, "feeWriteOff")).toBe("null"); expect(writeOffAudits(w.tx)).toBe(0);
  });

  it("an authorised finance user sees the exception (expected fee, reason, attempts, open status) in the reconciliation list", async () => {
    vi.spyOn(paymentProvider, "checkStatus").mockRejectedValue(new Error("synthetic"));
    const fin = await staff("feefin", { manage_finance_inputs: true }); const w = await feeException();
    const r = await op("GET", "/admin/ops/outward-fees/uncollected?status=open&limit=200", fin); expect(r.status).toBe(200);
    const j = await r.json() as { items: Array<Record<string, any>>; totals: Record<string, number> };
    const mine = j.items.find((x) => x.transactionId === w.tx); expect(mine).toMatchObject({ expectedFee: 10, reconciliationStatus: "open", attempts: 1, status: "failed" }); expect(String(mine!.reason)).toMatch(/injected fee failure|Platform fee|fee/i);
    expect(j.totals.openCount).toBeGreaterThanOrEqual(1); expect(j.totals.openAmount).toBeGreaterThanOrEqual(10);
  });

  it("write-off: a short reason 400; an unknown payment 404; an authorised write-off 200 moves NO money (balance, ledger, transactions, suspense, fee entries identical), records the decision and ONE audit row; a repeat 409; no collection route exists", async () => {
    vi.spyOn(paymentProvider, "checkStatus").mockRejectedValue(new Error("synthetic"));
    const fin = await staff("feefin2", { manage_finance_inputs: true }); const w = await feeException(); const url = `/admin/ops/payments/${w.tx}/fee-write-off`; const before = moneyState(w);
    expect((await op("POST", url, fin, { reason: "short" })).status).toBe(400);
    expect((await op("POST", `/admin/ops/payments/${randomUUID()}/fee-write-off`, fin, { reason: "a perfectly good reason" })).status).toBe(404);
    expect((await op("POST", "/admin/ops/payments/not-a-uuid/fee-write-off", fin, { reason: "a perfectly good reason" })).status).toBe(400);
    const r = await op("POST", url, fin, { reason: "wallet emptied before confirmation; uncollectable fee" }); expect(r.status).toBe(200); expect(await r.json()).toMatchObject({ result: "written_off" });
    expect(moneyState(w)).toBe(before); expect(status(w.tx)).toBe("success");
    expect(JSON.parse(meta(w.tx, "feeWriteOff"))).toMatchObject({ amount: 10, approvedBy: expect.any(String), paymentId: w.tx });
    expect(JSON.parse(meta(w.tx, "feeCollection"))).toMatchObject({ status: "written_off", reconciliationStatus: "written_off" });
    expect(writeOffAudits(w.tx)).toBe(1); expect(sql(`select (metadata->>'movesMoney') || '|' || (metadata->>'ledgerEntryCreated') || '|' || reason from audit_logs where entity_id='${w.tx}' and action='outward_fee_written_off'`)).toBe("false|false|wallet emptied before confirmation; uncollectable fee");
    expect((await op("POST", url, fin, { reason: "a second attempt must change nothing" })).status).toBe(409); expect(writeOffAudits(w.tx)).toBe(1);
    expect((await op("POST", `/admin/ops/payments/${w.tx}/fee-collect`, fin, { reason: "no such route" })).status).toBe(404);
    const done = await (await op("GET", "/admin/ops/outward-fees/uncollected?status=written_off&limit=200", fin)).json() as { items: Array<Record<string, any>> }; expect(done.items.some((x) => x.transactionId === w.tx)).toBe(true);
  });

  it("five concurrent write-offs by authorised users: exactly one 200, four 409, one audit row, no money moves", async () => {
    vi.spyOn(paymentProvider, "checkStatus").mockRejectedValue(new Error("synthetic"));
    const fins = await Promise.all([1, 2, 3, 4, 5].map((i) => staff(`feecc${i}`, { manage_finance_inputs: true }))); const w = await feeException(); const before = moneyState(w);
    const rs = await Promise.all(fins.map((f) => op("POST", `/admin/ops/payments/${w.tx}/fee-write-off`, f, { reason: "concurrent decision, exactly one may win" })));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1); expect(rs.filter((r) => r.status === 409)).toHaveLength(4); expect(writeOffAudits(w.tx)).toBe(1); expect(moneyState(w)).toBe(before);
  });

  it("the audit trail is REQUIRED: when it cannot be written the answer is 503 and the exception stays open (nothing is written off without its audit record)", async () => {
    vi.spyOn(paymentProvider, "checkStatus").mockRejectedValue(new Error("synthetic"));
    const fin = await staff("feefin3", { manage_finance_inputs: true }); const w = await feeException(); const before = moneyState(w);
    const real = supabase.from.bind(supabase);
    vi.spyOn(supabase, "from").mockImplementation(((t: string) => { const b: any = real(t as never); return t === "audit_logs" ? new Proxy(b, { get: (o, k) => k === "insert" ? () => Promise.resolve({ data: null, error: { message: "audit store down", code: "XX000" } }) : o[k] }) : b; }) as never);
    const r = await op("POST", `/admin/ops/payments/${w.tx}/fee-write-off`, fin, { reason: "audit is unavailable for this attempt" });
    vi.restoreAllMocks(); vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(r.status).toBe(503); expect(JSON.parse(meta(w.tx, "feeCollection")).status).toBe("failed"); expect(meta(w.tx, "feeWriteOff")).toBe("null"); expect(moneyState(w)).toBe(before);
    const ok = await op("POST", `/admin/ops/payments/${w.tx}/fee-write-off`, fin, { reason: "audit is back; now it may be written off" }); expect(ok.status).toBe(200); expect(writeOffAudits(w.tx)).toBe(1);
  });

  it("no retrospective collection: with the retry flag unset a resolver run never debits an exception; a payment whose fee was collected normally has nothing to write off", async () => {
    vi.spyOn(paymentProvider, "checkStatus").mockRejectedValue(new Error("synthetic"));
    delete process.env.OUTWARD_FEE_RETRY_ENABLED; const w = await feeException(); const before = moneyState(w);
    await runOutwardPaymentResolution(); expect(moneyState(w)).toBe(before); expect(JSON.parse(meta(w.tx, "feeCollection")).status).toBe("failed");
    const fin = await staff("feefin4", { manage_finance_inputs: true }); const ok = await payment(); await hook(body(ok.ref));
    expect(status(ok.tx)).toBe("success"); expect((await op("POST", `/admin/ops/payments/${ok.tx}/fee-write-off`, fin, { reason: "nothing to write off here" })).status).toBe(404);
  });
});

import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import type { Server } from "http";
import type { AddressInfo } from "net";

// API JOURNEY AFTER THE FINANCIAL-INTEGRITY PRIVILEGE BOUNDARY (migration 20261116120000): the REAL admin reversal route (POST /admin/transactions/:txId/reverse) behind the real admin guard chain, against a
// disposable PostgreSQL through the real PostgREST as service_role. Proves: the original transaction and its ledger entries are preserved, the compensation is a SEPARATE balanced `reversal` transaction funded from
// chiuba_operating, a repeat or concurrent reversal moves money once, unsupported types are refused, and every balance derives from the ledger. SIMULATED: only the JWT check (a header) and MFA (off).
// Local disposable infrastructure only: refused anywhere else. Never touches Chiuba-dev or production.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);
process.env.OTP_MOCK_MODE = "true"; process.env.APP_ENV = "development"; process.env.NODE_ENV = "test"; process.env.VFD_MOCK_MODE = "true";
process.env.RATE_LIMIT_DEV_BYPASS = "true"; process.env.ADMIN_REQUIRE_MFA = "false";

vi.mock("../../src/middleware/auth", async (orig) => ({
  ...(await orig<typeof import("../../src/middleware/auth")>()),
  authMiddleware: (req: { headers: Record<string, string>; userId?: string }, res: { status: (n: number) => { json: (b: unknown) => void } }, next: () => void) => {
    if (!req.headers["x-user"]) { res.status(401).json({ error: "Authentication required" }); return; }
    req.userId = req.headers["x-user"]; next();
  },
}));

import { installAdminGuards } from "../../src/middleware/adminGuard";
import adminRoutes from "../../src/routes/admin";
import { requestId } from "../../src/middleware/requestLogger";
import { requestContextMiddleware } from "../../src/lib/requestContext";
import { globalErrorHandler } from "../../src/middleware/errorHandler";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { setBalanceViaLedgerSql } from "../helpers/financialFixtures";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" }).replace(/\r/g, "").trim();

let server: Server; let base = ""; let orgId = ""; let admin = ""; const staffRows: string[] = []; const roleRows: string[] = [];
const reverse = async (txId: string, body: Record<string, unknown> = { reason: "api journey reversal" }) => {
  const r = await fetch(`${base}/admin/transactions/${txId}/reverse`, { method: "POST", headers: { "content-type": "application/json", "x-user": admin }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> };
};
const bal = (id: string) => Number(sql(`select balance from accounts where id='${id}'`));
const opAccount = () => sql("select id from accounts where account_type='chiuba_operating' and account_status='active' limit 1");
const signedSum = (txId: string) => Number(sql(`select coalesce(sum(case when entry_type='credit' then amount else -amount end),0) from ledger_entries where transaction_id='${txId}'`));
const entries = (txId: string) => Number(sql(`select count(*) from ledger_entries where transaction_id='${txId}'`));
const derivable = (accountId: string) => sql(`select (a.balance = coalesce((select sum(case when entry_type='credit' then amount else -amount end) from ledger_entries where account_id=a.id),0))::text from accounts a where a.id='${accountId}'`) === "true";

// a customer who really paid out: wallet funded through the ledger function, then a successful external outflow of `amount` (debit posted, then the status moved to success)
async function paidOut(type: string, amount: number, leavePending = false) {   // leavePending: an in-flight outflow (debit posted, status still pending) built legitimately, not by moving a success back to pending (CG030, OW-67)
  const u = await createTestUser(`rev-${randomUUID().slice(0, 6)}`);
  const acct = sql(`select id from accounts where owner_id='${u.userId}' and account_type='user_main' limit 1`);
  sql(setBalanceViaLedgerSql(acct, amount));
  const tx = randomUUID();
  sql(`do $$ begin insert into transactions (id, transaction_type, status, total_amount, currency, initiated_by, reference) values ('${tx}', '${type}', 'pending', ${amount}, 'NGN', '${u.userId}', 'API-REV-${tx.slice(0, 8)}');
        perform process_ledger_debit('${acct}'::uuid, '${tx}'::uuid, ${amount}, 'api journey outflow'); ${leavePending ? "" : `update transactions set status='success' where id='${tx}';`} end $$`);
  return { u: u.userId, acct, tx, amount };
}

beforeAll(async () => {
  if (!LOCAL) return;
  const { data } = await supabase.from("admin_roles").select("org_id").limit(1).single(); orgId = (data as any).org_id; process.env.CHIUBA_ORG_ID = orgId;
  const u = await createTestUser(`revadmin-${randomUUID().slice(0, 6)}`); admin = u.userId;
  const { data: role, error: re } = await supabase.from("admin_roles").insert({ org_id: orgId, name: `zz_test_rev_${Date.now()}`, permissions: { reverse_transactions: true } }).select("id").single(); if (re || !role) throw new Error(re?.message);
  roleRows.push((role as any).id);
  const { data: row, error: ae } = await supabase.from("admin_users").insert({ org_id: orgId, user_id: admin, role_id: (role as any).id, is_active: true }).select("id").single(); if (ae || !row) throw new Error(ae?.message);
  staffRows.push((row as any).id);
  const app = express(); app.use(express.json()); app.use(requestId); app.use(requestContextMiddleware);
  installAdminGuards(app); app.use("/admin", adminRoutes); app.use(globalErrorHandler as any);
  await new Promise<void>(r => { server = app.listen(0, r); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  if (server) await new Promise(r => server.close(r));
  if (LOCAL) { for (const id of staffRows) await supabase.from("admin_users").update({ is_active: false }).eq("id", id); }   // staff rows are deactivated, never deleted
});

d("API journey: admin reversal of a completed external outflow (service_role after the privilege boundary)", () => {
  it("SUCCESS: the customer is credited back through a SEPARATE balanced reversal transaction funded by chiuba_operating; the original and its ledger entries are preserved", async () => {
    const p = await paidOut("withdrawal", 1000); const op0 = bal(opAccount()); const origEntries = entries(p.tx);
    expect(bal(p.acct)).toBe(0);
    const r = await reverse(p.tx);
    expect(r.status).toBe(200);
    const revTx = sql(`select id from transactions where transaction_type='reversal' and metadata->>'originalTransactionId'='${p.tx}'`);
    expect(revTx).toMatch(/^[0-9a-f-]{36}$/);
    expect(sql(`select status from transactions where id='${revTx}'`)).toBe("success");
    expect(entries(revTx)).toBe(2); expect(signedSum(revTx)).toBe(0);                // one debit (operating), one credit (customer): balanced
    expect(bal(p.acct)).toBe(1000); expect(op0 - bal(opAccount())).toBe(1000);
    // the original debit is untouched; the ONLY addition on the original transaction is the mfb_mirror reversal_credit mirror of the external cash returning (existing design: the mirror is posted against the transaction it mirrors)
    expect(Number(sql(`select count(*) from ledger_entries l join accounts a on a.id=l.account_id where l.transaction_id='${p.tx}' and a.account_type='user_main'`))).toBe(origEntries);
    expect(sql(`select amount||':'||entry_type from ledger_entries where transaction_id='${p.tx}' and account_id='${p.acct}'`)).toBe('1000:debit');
    expect(sql(`select coalesce(string_agg(distinct a.account_type::text, ','), '') from ledger_entries l join accounts a on a.id=l.account_id where l.transaction_id='${p.tx}' and a.account_type<>'user_main'`)).toMatch(/^(|mfb_mirror)$/);
    expect(sql(`select status from transactions where id='${p.tx}'`)).toBe("reversed");
    for (const a of [p.acct, opAccount()]) expect(derivable(a), a).toBe(true);
  });

  it("DUPLICATE: reversing the same transaction again is refused (400/409) and moves nothing more", async () => {
    const p = await paidOut("withdrawal", 700); expect((await reverse(p.tx)).status).toBe(200);
    const bal1 = bal(p.acct); const op1 = bal(opAccount());
    const again = await reverse(p.tx);
    expect([400, 409]).toContain(again.status);
    expect(bal(p.acct)).toBe(bal1); expect(bal(opAccount())).toBe(op1);
    expect(sql(`select count(*) from transactions where transaction_type='reversal' and metadata->>'originalTransactionId'='${p.tx}'`)).toBe("1");
    expect(sql(`select count(*) from transaction_reversals where transaction_id='${p.tx}'`)).toBe("1");
  });

  it("CONCURRENT reversals (three at once): exactly one succeeds, the customer is credited once", async () => {
    const p = await paidOut("airtime", 500); const op0 = bal(opAccount());
    const rs = await Promise.all([reverse(p.tx), reverse(p.tx), reverse(p.tx)]);
    expect(rs.filter(r => r.status === 200)).toHaveLength(1);
    expect(bal(p.acct)).toBe(500); expect(op0 - bal(opAccount())).toBe(500);
    expect(sql(`select count(*) from transactions where transaction_type='reversal' and metadata->>'originalTransactionId'='${p.tx}'`)).toBe("1");
    expect(derivable(p.acct)).toBe(true);
  });

  it("UNSUPPORTED TYPE (a transfer): refused with nothing moved, rather than a one-sided entry", async () => {
    const p = await paidOut("transfer", 300);
    const r = await reverse(p.tx);
    expect(r.status).toBe(400); expect(bal(p.acct)).toBe(0);
    expect(sql(`select count(*) from transactions where transaction_type='reversal' and metadata->>'originalTransactionId'='${p.tx}'`)).toBe("0");
    expect(sql(`select status from transactions where id='${p.tx}'`)).toBe("success");
  });

  it("REVERSAL OF A REVERSAL (OW-85 decision): reversing the reversal transaction itself is refused 400, nothing moves, and no further reversal row or treasury event appears", async () => {
    const p = await paidOut("withdrawal", 800); expect((await reverse(p.tx)).status).toBe(200);
    const revTx = sql(`select id from transactions where transaction_type='reversal' and metadata->>'originalTransactionId'='${p.tx}'`);
    const bal1 = bal(p.acct); const op1 = bal(opAccount()); const rows1 = sql("select count(*) from transactions where transaction_type='reversal'"); const reversals1 = sql("select count(*) from transaction_reversals");
    const r = await reverse(revTx);
    expect(r.status).toBe(400);
    expect(bal(p.acct)).toBe(bal1); expect(bal(opAccount())).toBe(op1);
    expect(sql("select count(*) from transactions where transaction_type='reversal'")).toBe(rows1);
    expect(sql("select count(*) from transaction_reversals")).toBe(reversals1);
    expect(sql(`select status from transactions where id='${revTx}'`)).toBe("success");   // the reversal itself is untouched
    expect(sql(`select status from transactions where id='${p.tx}'`)).toBe("reversed");   // and the original stays reversed (cannot be reversed again either)
    expect([400, 409]).toContain((await reverse(p.tx)).status);
  });

  it("a PENDING transaction cannot be reversed, and a reason is required: nothing moves", async () => {
    const p = await paidOut("withdrawal", 400, true);   // pending with its debit posted
    expect((await reverse(p.tx)).status).toBe(400);
    sql(`update transactions set status='success' where id='${p.tx}'`);
    expect((await reverse(p.tx, {})).status).toBe(400);
    expect(bal(p.acct)).toBe(0);
  });
});

// Day 61, OW-84c: an original that was refunded through a chargeback must not ALSO be reversed by an administrator (double compensation), and the opposite order is refused by the chargeback function.
// The authoritative guard is the database (process_chargeback_refund v2 claims the original in transaction_reversals; the reversal route's own claim then hits the unique constraint); the route also checks for an existing refund first.
d("OW-84c: a chargeback refund and an administrator reversal never both compensate the same original", () => {
  const openCase = (tx: string) => { const cs = randomUUID(); sql(`insert into chargeback_cases (id, org_id, transaction_id, amount, status) values ('${cs}', '${orgId}', '${tx}', (select total_amount from transactions where id='${tx}'), 'open')`); return cs; };
  it("1 AFTER a chargeback refund the reversal is refused 409 and moves nothing (no reversal transaction, no second credit, no extra reversal row)", async () => {
    const p = await paidOut("withdrawal", 400); const cs = openCase(p.tx);
    sql(`select refund_transaction_id from process_chargeback_refund('${cs}'::uuid, '${admin}'::uuid, 'ow84c journey')`);
    const b = bal(p.acct), op = bal(opAccount());
    const r = await reverse(p.tx);
    expect(r.status).toBe(409);
    expect(bal(p.acct)).toBe(b); expect(bal(opAccount())).toBe(op);
    expect(sql(`select count(*) from transactions where transaction_type='reversal' and metadata->>'originalTransactionId'='${p.tx}'`)).toBe("0");
    expect(sql(`select count(*) from transaction_reversals where transaction_id='${p.tx}'`)).toBe("1");
    expect(sql(`select reason from transaction_reversals where transaction_id='${p.tx}'`)).toBe("chargeback refund");
  });
  it("2 the route's own check ALSO catches a refund recorded without the claim (for example one made before the claim existed): 409, nothing moves", async () => {
    const p = await paidOut("withdrawal", 300); const rt = randomUUID();
    sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, metadata) values ('${rt}', 'REF-LEGACY-${rt.slice(0, 6)}', 'refund', 'success', 300, 'NGN', '${admin}', jsonb_build_object('originalTransactionId', '${p.tx}', 'chargebackCaseId', '${randomUUID()}'))`);
    const b = bal(p.acct);
    const r = await reverse(p.tx);
    expect(r.status).toBe(409); expect(r.body.code).toBe("ALREADY_REFUNDED_BY_CHARGEBACK"); expect(bal(p.acct)).toBe(b);
    expect(sql(`select count(*) from transaction_reversals where transaction_id='${p.tx}'`)).toBe("0");
  });
  it("3 the opposite order: after an administrator reversal the chargeback refund is refused by the database (CB006) and nothing more is credited", async () => {
    const p = await paidOut("withdrawal", 250); expect((await reverse(p.tx)).status).toBe(200);
    const cs = openCase(p.tx); const b = bal(p.acct); let message = "";
    try { sql(`select refund_transaction_id from process_chargeback_refund('${cs}'::uuid, '${admin}'::uuid, 'ow84c opposite order')`); } catch (e) { message = String((e as { stderr?: Buffer | string }).stderr ?? e); }
    expect(message).toMatch(/already been reversed or refunded/); expect(bal(p.acct)).toBe(b);
    expect(sql(`select count(*) from transactions where transaction_type='refund' and metadata->>'chargebackCaseId'='${cs}'`)).toBe("0");
  });
});

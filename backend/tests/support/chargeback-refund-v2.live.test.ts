import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import { randomUUID } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import type { Server } from "http";
import type { AddressInfo } from "net";

// OW-84a-f (Day 61): process_chargeback_refund v2 (supabase/proposed/20261124100000_chargeback_refund_eligibility_audit_and_fee.sql, installed on THIS DISPOSABLE database only) and the REAL route in front of it. Local disposable
// infrastructure only (refused anywhere else, like the Day 14 suite). Each test builds its own customer, its own original transaction (through the ledger functions, never by editing a balance) and its own case.
// What it proves: eligibility (CB011 status, CB012 type, CB013 no customer debit); the fee rule (full dispute returns the transaction-specific fee actually charged net of any fee already returned, a partial case returns only
// its amount, an unrelated fee is never included); double-compensation protection (a second case, an administrator reversal claim after a refund, and a refund after an administrator reversal, plus two concurrent cases on one original);
// audit atomicity (the admin_actions row is written in the refund's own transaction and an audit failure rolls the entire refund back, including the claim); recovery of an older half-finished attempt (no double credit, same amount);
// and the HTTP answers. It does NOT prove anything about Chiuba-dev or production, and the Day 14 suite (chargeback-refund-integrity.live.test.ts) is not repeated here.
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

import supportRoutes from "../../src/routes/support";
import { authMiddleware } from "../../src/middleware/auth";
import { requestId } from "../../src/middleware/requestLogger";
import { requestContextMiddleware } from "../../src/lib/requestContext";
import { globalErrorHandler } from "../../src/middleware/errorHandler";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { setBalanceViaLedgerSql } from "../helpers/financialFixtures";
import { testDb } from "../helpers/targetDb";
import { finishChargebackFollowUps, recoverChargebackFollowUps, FOLLOW_UP_LEASE_MS } from "../../src/lib/chargebackFollowUps";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const args = (q: string) => ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-c", q];
const sql = (q: string): string => execFileSync(PSQL, args(q), { encoding: "utf8" }).replace(/\r/g, "").trim();
/** run SQL that is expected to raise; returns the SQLSTATE and message instead of throwing */
const sqlTry = (q: string): { ok: boolean; state: string; out: string } => {
  try { return { ok: true, state: "", out: sql(q) }; }
  catch (e) { const err = String((e as { stderr?: Buffer | string }).stderr ?? e); const m = /ERROR:\s+([0-9A-Z]{5}):/.exec(err); return { ok: false, state: m ? m[1] : "?", out: err }; }
};

let server: Server; let base = ""; let orgId = ""; let admin = ""; const staffRows: string[] = []; const roleRows: string[] = [];
const call = async (method: string, url: string, user: string, body?: Record<string, unknown>) => {
  const r = await fetch(`${base}${url}`, { method, headers: { "content-type": "application/json", "x-user": user }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> };   // eslint-disable-line @typescript-eslint/no-explicit-any
};
const resolveRoute = (caseId: string) => call("PATCH", `/support/admin/chargebacks/${caseId}/resolve`, admin, { resolution: "refunded", notes: "OW-84 v2 journey" });
const bal = (id: string) => Number(sql(`select balance from accounts where id='${id}'`));
const opAccount = () => sql("select id from accounts where account_type='chiuba_operating' and account_status='active' limit 1");
const fn = (cs: string) => `select refund_transaction_id, amount from public.process_chargeback_refund('${cs}'::uuid, '${admin}'::uuid, 'v2 test')`;

type P = { u: string; acct: string; tx: string; cs: string; amount: number; fee: number };
/** a customer, an original transaction of the given type/status, optionally debited through the ledger, optionally with a fee transaction (also through the ledger), and an open case */
async function dispute(o: { amount?: number; type?: string; status?: string; debit?: boolean; fee?: number; caseAmount?: number; feeStatus?: string; ticket?: boolean } = {}): Promise<P & { tk: string | null }> {
  const amount = o.amount ?? 200, fee = o.fee ?? 0, type = o.type ?? "withdrawal", status = o.status ?? "success", debit = o.debit ?? true;
  const u = await createTestUser(`cbv2-${randomUUID().slice(0, 6)}`);
  const acct = sql(`select id from accounts where owner_id='${u.userId}' and account_type='user_main' limit 1`);
  sql(setBalanceViaLedgerSql(acct, amount + fee));
  const tx = randomUUID(), cs = randomUUID(), feeTx = randomUUID();
  sql(`do $$ begin insert into transactions (id, transaction_type, status, total_amount, currency, initiated_by, reference) values ('${tx}', '${type}', 'pending', ${amount}, 'NGN', '${u.userId}', 'T2-${tx.slice(0, 8)}');
        ${debit ? `perform process_ledger_debit('${acct}'::uuid, '${tx}'::uuid, ${amount}, 'v2 outflow');` : ""}
        ${status !== "pending" ? `update transactions set status='${status}' where id='${tx}';` : ""} end $$`);
  if (fee > 0) sql(`do $$ begin insert into transactions (id, transaction_type, status, total_amount, currency, initiated_by, metadata) values ('${feeTx}', 'fee', '${o.feeStatus ?? "success"}', ${fee}, 'NGN', '${u.userId}', jsonb_build_object('originalTransactionId', '${tx}', 'reason', 'withdrawal_fee'));
        perform process_platform_fee_charge('${acct}'::uuid, '${opAccount()}'::uuid, '${feeTx}'::uuid, ${fee}, 'v2 fee'); end $$`);
  const tk = o.ticket ? randomUUID() : null;
  if (tk) sql(`insert into support_tickets (id, org_id, user_id, ticket_type, subject, description, status, priority, updated_at) values ('${tk}', '${orgId}', '${u.userId}', 'Transactions & Payments', 'Double debit', 'v2 journey', 'open', 'medium', now() - interval '1 hour')`);
  sql(`insert into chargeback_cases (id, org_id, transaction_id, ticket_id, amount, status) values ('${cs}', '${orgId}', '${tx}', ${tk ? `'${tk}'` : "null"}, ${o.caseAmount ?? amount}, 'open')`);
  return { u: u.userId, acct, tx, cs, amount, fee, tk };
}
const caseStatus = (p: P) => sql(`select status from chargeback_cases where id='${p.cs}'`);
const refundTxs = (cs: string) => Number(sql(`select count(*) from transactions where transaction_type='refund' and metadata->>'chargebackCaseId'='${cs}'`));
const claims = (tx: string) => Number(sql(`select count(*) from transaction_reversals where transaction_id='${tx}'`));
const audits = (cs: string) => Number(sql(`select count(*) from admin_actions where action_type='resolve_chargeback' and target_entity_id::text='${cs}'`));
const untouched = (p: P, balanceBefore: number) => { expect(caseStatus(p)).toBe("open"); expect(refundTxs(p.cs)).toBe(0); expect(claims(p.tx)).toBe(0); expect(audits(p.cs)).toBe(0); expect(bal(p.acct)).toBe(balanceBefore); };
async function injected<T>(table: "admin_actions" | "ledger_entries", whenSql: string, run: () => Promise<T>): Promise<T> {
  const n = `zz_inject_${randomUUID().slice(0, 8)}`;
  sql(`create function public.${n}() returns trigger language plpgsql as $f$ begin raise exception 'injected failure (${n})' using errcode = 'P0001'; end $f$;
       create trigger ${n} before insert on public.${table} for each row when (${whenSql}) execute function public.${n}();`);
  try { return await run(); } finally { sql(`drop trigger if exists ${n} on public.${table}; drop function if exists public.${n}();`); }
}

beforeAll(async () => {
  if (!LOCAL) return;
  const { data } = await supabase.from("admin_roles").select("org_id").limit(1).single(); orgId = (data as any).org_id; process.env.CHIUBA_ORG_ID = orgId;   // eslint-disable-line @typescript-eslint/no-explicit-any
  const u = await createTestUser(`cbv2admin-${randomUUID().slice(0, 6)}`); admin = u.userId;
  const { data: role, error: re } = await supabase.from("admin_roles").insert({ org_id: orgId, name: `zz_test_cbv2_${Date.now()}`, permissions: { resolve_chargebacks: true } }).select("id").single(); if (re || !role) throw new Error(re?.message);
  roleRows.push((role as any).id);   // eslint-disable-line @typescript-eslint/no-explicit-any
  const { data: row, error: ae } = await supabase.from("admin_users").insert({ org_id: orgId, user_id: admin, role_id: (role as any).id, is_active: true }).select("id").single(); if (ae || !row) throw new Error(ae?.message);   // eslint-disable-line @typescript-eslint/no-explicit-any
  staffRows.push((row as any).id);   // eslint-disable-line @typescript-eslint/no-explicit-any
  const app = express(); app.use(express.json()); app.use(requestId); app.use(requestContextMiddleware);
  app.use("/support", authMiddleware as any, supportRoutes); app.use(globalErrorHandler as any);   // eslint-disable-line @typescript-eslint/no-explicit-any
  await new Promise<void>(r => { server = app.listen(0, r); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterAll(async () => {
  if (server) await new Promise(r => server.close(r));
  if (LOCAL) { for (const id of staffRows) await supabase.from("admin_users").update({ is_active: false }).eq("id", id); }   // staff rows are deactivated, never deleted
});

d("OW-84d eligibility: only a SUCCESSFUL original with a real customer debit, of a refundable type", () => {
  it("0 PRECONDITION: the installed function is v2 (it knows CB011, CB012 and CB013), SECURITY DEFINER, pinned search_path, service_role only", () => {
    const def = sql("select pg_get_functiondef('public.process_chargeback_refund(uuid,uuid,text)'::regprocedure)");
    expect(def).toMatch(/CB011/); expect(def).toMatch(/CB012/); expect(def).toMatch(/CB013/); expect(def).toMatch(/SECURITY DEFINER/); expect(def).toMatch(/search_path/);
    expect(sql("select concat_ws(',', has_function_privilege('anon','public.process_chargeback_refund(uuid,uuid,text)','EXECUTE'), has_function_privilege('authenticated','public.process_chargeback_refund(uuid,uuid,text)','EXECUTE'), has_function_privilege('service_role','public.process_chargeback_refund(uuid,uuid,text)','EXECUTE'))")).toBe("f,f,t");
  });
  it.each([["pending"], ["processing"], ["failed"]])("1 a %s original is refused CB011 and NOTHING changes (no refund transaction, no claim, no audit row, no credit)", async (status) => {
    const p = await dispute({ status, debit: false }); const b = bal(p.acct);
    const r = sqlTry(fn(p.cs)); expect(r.ok).toBe(false); expect(r.state).toBe("CB011"); untouched(p, b);
  });
  it("2 an original already reversed by STATUS or by an administrator reversal row is refused CB006", async () => {
    const a = await dispute(); sql(`update transactions set status='reversed' where id='${a.tx}'`); const ba = bal(a.acct);
    expect(sqlTry(fn(a.cs)).state).toBe("CB006"); expect(refundTxs(a.cs)).toBe(0); expect(bal(a.acct)).toBe(ba);
    const b = await dispute(); sql(`insert into transaction_reversals (org_id, transaction_id, reason, reversed_by) values ('${orgId}', '${b.tx}', 'admin reversal', '${admin}')`); const bb = bal(b.acct);
    expect(sqlTry(fn(b.cs)).state).toBe("CB006"); expect(refundTxs(b.cs)).toBe(0); expect(bal(b.acct)).toBe(bb);
  });
  it.each([["deposit"], ["transfer"], ["contribution"], ["fee"]])("3 a %s original is refused CB012 (money did not leave Chiuba's custody, so a refund from chiuba_operating is wrong)", async (type) => {
    const p = await dispute({ type }); const b = bal(p.acct);
    const r = sqlTry(fn(p.cs)); expect(r.ok).toBe(false); expect(r.state).toBe("CB012"); untouched(p, b);
  });
  it("3b a payout can never carry a debit on a customer wallet: the ledger's own fund-segregation guard refuses it, so a refundable payout original cannot exist", async () => {
    const u = await createTestUser(`cbv2p-${randomUUID().slice(0, 6)}`); const acct = sql(`select id from accounts where owner_id='${u.userId}' and account_type='user_main' limit 1`);
    sql(setBalanceViaLedgerSql(acct, 100)); const tx = randomUUID();
    sql(`insert into transactions (id, transaction_type, status, total_amount, currency, initiated_by) values ('${tx}', 'payout', 'pending', 100, 'NGN', '${u.userId}')`);
    const r = sqlTry(`select public.process_ledger_debit('${acct}'::uuid, '${tx}'::uuid, 100, 'x')`); expect(r.ok).toBe(false); expect(r.out).toMatch(/Fund segregation/);
  });
  it("4 a SUCCESSFUL original with NO customer ledger debit is refused CB013 (when the database allows such a row to exist at all)", async () => {
    const p = await dispute({ debit: false, status: "pending" });
    const mark = sqlTry(`update transactions set status='success' where id='${p.tx}'`);
    if (!mark.ok) { expect(mark.out).toMatch(/ledger|success|CG0/i); return; }   // the database's own success-requires-ledger guard already makes this state unreachable: the stronger protection
    const b = bal(p.acct); const r = sqlTry(fn(p.cs)); expect(r.state).toBe("CB013"); untouched(p, b);
  });
  it("5 a debit that was already credited back (a ledger credit on the same transaction) leaves no NET debit: refused CB013", async () => {
    const p = await dispute({ amount: 150 });
    // credit the SAME original transaction id so the customer's net debit for it is zero
    const r0 = sqlTry(`select public.process_ledger_credit('${p.acct}'::uuid, '${p.tx}'::uuid, 150, 'repro credit back')`);
    if (!r0.ok) { expect(r0.out.length).toBeGreaterThan(0); return; }   // a second posting on the same transaction may itself be refused by the ledger: also acceptable protection
    const b = bal(p.acct); const r = sqlTry(fn(p.cs)); expect(r.ok).toBe(false); expect(r.state).toBe("CB013"); untouched(p, b);
  });
  it("6 the four refundable types (withdrawal, airtime, data, bill) are each refunded exactly once, credit equals the debit", async () => {
    for (const type of ["withdrawal", "airtime", "data", "bill"]) {
      const p = await dispute({ type, amount: 120 }); const b = bal(p.acct); const op = bal(opAccount());
      const r = sqlTry(fn(p.cs)); expect(r.ok, type).toBe(true);
      expect(caseStatus(p)).toBe("refunded"); expect(refundTxs(p.cs)).toBe(1); expect(bal(p.acct)).toBe(b + 120); expect(bal(opAccount())).toBe(op - 120);
    }
  });
});

d("OW-84f fee treatment: the full amount actually debited, including the transaction-specific fee", () => {
  it("1 a full dispute refunds principal + the fee that was charged (200 + 20 = 220): the customer is made whole, one balanced pair, the breakdown is recorded", async () => {
    const p = await dispute({ amount: 200, fee: 20 }); const b = bal(p.acct); const op = bal(opAccount());
    expect(b).toBe(0);                                   // the customer paid 220 in total
    const r = sqlTry(fn(p.cs)); expect(r.ok).toBe(true); expect(r.out).toMatch(/\|220/);
    expect(bal(p.acct)).toBe(220); expect(bal(opAccount())).toBe(op - 220);
    const meta = JSON.parse(sql(`select metadata::text from transactions where transaction_type='refund' and metadata->>'chargebackCaseId'='${p.cs}'`));
    expect(meta.principalAmount).toBe(200); expect(meta.feeRefunded).toBe(20); expect(meta.originalTransactionId).toBe(p.tx);
    expect(sql(`select count(*) from ledger_entries l join transactions t on t.id=l.transaction_id where t.transaction_type='refund' and t.metadata->>'chargebackCaseId'='${p.cs}'`)).toBe("2");
    expect(sql(`select coalesce(sum(case when entry_type='credit' then amount else -amount end),0) from ledger_entries l join transactions t on t.id=l.transaction_id where t.transaction_type='refund' and t.metadata->>'chargebackCaseId'='${p.cs}'`)).toBe("0");
  });
  it("2 a fee that was already returned (a fee_reversal credit) is NOT refunded again: only the principal comes back", async () => {
    const p = await dispute({ amount: 200, fee: 20 });
    const feeTx = sql(`select id from transactions where transaction_type='fee' and metadata->>'originalTransactionId'='${p.tx}'`); const rev = randomUUID();
    sql(`do $$ begin insert into transactions (id, transaction_type, status, total_amount, currency, initiated_by, metadata) values ('${rev}', 'fee_reversal', 'success', 20, 'NGN', '${p.u}', jsonb_build_object('original_transaction_id', '${feeTx}'));
          perform process_platform_fee_reversal('${p.acct}'::uuid, '${opAccount()}'::uuid, '${rev}'::uuid, 20, 'v2 fee reversal'); end $$`);
    const b = bal(p.acct); expect(b).toBe(20);
    expect(sqlTry(fn(p.cs)).ok).toBe(true); expect(bal(p.acct)).toBe(b + 200);
  });
  it("3 a fee transaction that is not successful, and a fee belonging to a DIFFERENT original, are never included", async () => {
    const a = await dispute({ amount: 200, fee: 20, feeStatus: "pending" }); const ba = bal(a.acct);
    expect(sqlTry(fn(a.cs)).ok).toBe(true); expect(bal(a.acct)).toBe(ba + 200);
    const other = await dispute({ amount: 90, fee: 10 }); const mine = await dispute({ amount: 200 });
    const bm = bal(mine.acct); expect(sqlTry(fn(mine.cs)).ok).toBe(true); expect(bal(mine.acct)).toBe(bm + 200); expect(other.fee).toBe(10);
  });
  it("4 a PARTIAL case amount (less than the net debit) refunds only that amount: the fee is not added", async () => {
    const p = await dispute({ amount: 200, fee: 20, caseAmount: 120 }); const b = bal(p.acct);
    expect(sqlTry(fn(p.cs)).ok).toBe(true); expect(bal(p.acct)).toBe(b + 120);
  });
  it("5 a case amount ABOVE what the customer was actually debited is refused CB004", async () => {
    const p = await dispute({ amount: 200, caseAmount: 200 }); sql(`update chargeback_cases set amount=250 where id='${p.cs}'`); const b = bal(p.acct);
    const r = sqlTry(fn(p.cs)); expect(r.state).toBe("CB004"); untouched(p, b);
  });
});

d("OW-84c double-compensation protection (the original is claimed in transaction_reversals)", () => {
  it("1 after a chargeback refund the original is CLAIMED: an administrator reversal claim hits the unique constraint (23505) and no second credit is possible", async () => {
    const p = await dispute({ amount: 100 }); expect(sqlTry(fn(p.cs)).ok).toBe(true); expect(claims(p.tx)).toBe(1);
    const r = sqlTry(`insert into transaction_reversals (org_id, transaction_id, reason, reversed_by) values ('${orgId}', '${p.tx}', 'admin reversal after chargeback', '${admin}')`);
    expect(r.ok).toBe(false); expect(r.state).toBe("23505");
    expect(sql(`select reason from transaction_reversals where transaction_id='${p.tx}'`)).toBe("chargeback refund");
  });
  it("2 a SECOND case on the same original is refused CB006: exactly one refund, one credit", async () => {
    const p = await dispute({ amount: 100 }); const cs2 = randomUUID(); sql(`insert into chargeback_cases (id, org_id, transaction_id, amount, status) values ('${cs2}', '${orgId}', '${p.tx}', 100, 'open')`);
    expect(sqlTry(fn(p.cs)).ok).toBe(true); const b = bal(p.acct);
    const r = sqlTry(fn(cs2)); expect(r.ok).toBe(false); expect(r.state).toBe("CB006");
    expect(bal(p.acct)).toBe(b); expect(refundTxs(cs2)).toBe(0); expect(sql(`select status from chargeback_cases where id='${cs2}'`)).toBe("open"); expect(claims(p.tx)).toBe(1);
  });
  it("3 TWO CONCURRENT cases on one original (two database sessions at once): exactly one refund, one credit, one claim", async () => {
    const p = await dispute({ amount: 100 }); const cs2 = randomUUID(); sql(`insert into chargeback_cases (id, org_id, transaction_id, amount, status) values ('${cs2}', '${orgId}', '${p.tx}', 100, 'open')`);
    const run = (cs: string) => new Promise<{ code: number | null; out: string }>((resolve) => {
      const c = spawn(PSQL, args(fn(cs)), { stdio: ["ignore", "pipe", "pipe"] }); let out = ""; c.stdout.on("data", (x) => (out += x)); c.stderr.on("data", (x) => (out += x)); c.on("close", (code) => resolve({ code, out }));
    });
    const [x, y] = await Promise.all([run(p.cs), run(cs2)]);
    expect([x.code, y.code].filter((c) => c === 0)).toHaveLength(1);
    expect(refundTxs(p.cs) + refundTxs(cs2)).toBe(1); expect(claims(p.tx)).toBe(1); expect(bal(p.acct)).toBe(100);
  });
  it("4 the opposite order is also safe: an administrator reversal FIRST makes the chargeback refund refuse CB006 (already covered by eligibility test 2); the claim row belongs to whoever came first", async () => {
    const p = await dispute({ amount: 100 }); sql(`insert into transaction_reversals (org_id, transaction_id, reason, reversed_by) values ('${orgId}', '${p.tx}', 'admin reversal first', '${admin}')`);
    expect(sqlTry(fn(p.cs)).state).toBe("CB006"); expect(sql(`select reason from transaction_reversals where transaction_id='${p.tx}'`)).toBe("admin reversal first");
  });
  it("5 a refund that FAILS (injected at the customer's ledger credit) leaves NO claim behind: the original can still be refunded or reversed afterwards", async () => {
    const p = await dispute({ amount: 100 }); const b = bal(p.acct);
    const r = await injected("ledger_entries", `NEW.account_id = '${p.acct}'::uuid AND NEW.entry_type = 'credit'`, async () => sqlTry(fn(p.cs)));
    expect(r.ok).toBe(false); untouched(p, b);
    expect(sqlTry(fn(p.cs)).ok).toBe(true); expect(bal(p.acct)).toBe(b + 100); expect(claims(p.tx)).toBe(1);
  });
});

d("OW-84b audit integrity: the administrator audit row is part of the refund's own transaction", () => {
  it("1 a successful refund writes exactly ONE admin_actions row: the authorising admin, the case, the refund transaction and the amount", async () => {
    const p = await dispute({ amount: 100, fee: 10 });
    expect(sqlTry(fn(p.cs)).ok).toBe(true); expect(audits(p.cs)).toBe(1);
    const row = JSON.parse(sql(`select row_to_json(a)::text from admin_actions a where action_type='resolve_chargeback' and target_entity_id::text='${p.cs}'`));
    expect(row.actor_id).toBe(admin); expect(row.target_entity_type).toBe("chargeback_case"); expect(row.after_state.status).toBe("refunded"); expect(row.after_state.amount).toBe(110); expect(row.metadata.fee_refunded).toBe(10);
    expect(row.after_state.refund_transaction_id).toBe(sql(`select id from transactions where transaction_type='refund' and metadata->>'chargebackCaseId'='${p.cs}'`));
  });
  it("2 if the audit write FAILS (injected), the ENTIRE refund rolls back: case open, no refund transaction, no claim, no credit, no audit row; after the fault is removed ONE retry succeeds", async () => {
    const p = await dispute({ amount: 100 }); const b = bal(p.acct);
    const r = await injected("admin_actions", `NEW.action_type = 'resolve_chargeback' AND NEW.target_entity_id::text = '${p.cs}'`, async () => sqlTry(fn(p.cs)));
    expect(r.ok).toBe(false); untouched(p, b);
    expect(sqlTry(fn(p.cs)).ok).toBe(true); expect(audits(p.cs)).toBe(1); expect(bal(p.acct)).toBe(b + 100); expect(refundTxs(p.cs)).toBe(1);
  });
  it("3 a duplicate or repeated call writes NO second audit row and no second credit (CB005)", async () => {
    const p = await dispute({ amount: 100 }); expect(sqlTry(fn(p.cs)).ok).toBe(true); const b = bal(p.acct);
    expect(sqlTry(fn(p.cs)).state).toBe("CB005"); expect(audits(p.cs)).toBe(1); expect(bal(p.acct)).toBe(b);
  });
});

d("recovery of an older half-finished attempt (a v1-style refund transaction that already holds its posting)", () => {
  it("the attempt is COMPLETED: the claim, the audit row and the case are written, the customer is NOT credited again, the amount is the one already posted", async () => {
    const p = await dispute({ amount: 100 });
    const rt = randomUUID(), op = opAccount();
    sql(`do $$ begin insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key, metadata)
          values ('${rt}', 'REF-OLD-${rt.slice(0, 6)}', 'refund', 'pending', 100, 'NGN', '${admin}', 'chargeback-refund-${p.cs}', jsonb_build_object('chargebackCaseId', '${p.cs}', 'originalTransactionId', '${p.tx}', 'beneficiary_user_id', '${p.u}', 'account_id', '${p.acct}'));
          perform process_platform_expense('${op}'::uuid, '${p.acct}'::uuid, '${rt}'::uuid, 100, 'Chargeback refund'); end $$`);
    const b = bal(p.acct); expect(b).toBe(100);
    const r = sqlTry(fn(p.cs)); expect(r.ok).toBe(true); expect(r.out).toMatch(/\|100/);
    expect(bal(p.acct)).toBe(b); expect(caseStatus(p)).toBe("refunded"); expect(claims(p.tx)).toBe(1); expect(audits(p.cs)).toBe(1); expect(refundTxs(p.cs)).toBe(1);
    expect(sql(`select status from transactions where id='${rt}'`)).toBe("success");
  });
});

d("the route in front of the function", () => {
  it("1 HTTP: a refund with a fee answers 200 and the customer is credited principal + fee; an immediate repeat is 409 CB005 with refunded:true and NO second credit", async () => {
    const p = await dispute({ amount: 200, fee: 20 });
    const r = await resolveRoute(p.cs); expect(r.status).toBe(200); expect(r.body.success).toBe(true); expect(bal(p.acct)).toBe(220);
    const again = await resolveRoute(p.cs); expect(again.status).toBe(409); expect(again.body.code).toBe("CB005"); expect(again.body.refunded).toBe(true); expect(bal(p.acct)).toBe(220); expect(refundTxs(p.cs)).toBe(1); expect(audits(p.cs)).toBe(1);
  });
  it("2 HTTP: the new refusals are stable 422s with the database's own message and change nothing", async () => {
    const a = await dispute({ status: "pending", debit: false }); const b = await dispute({ type: "deposit" });
    const ra = await resolveRoute(a.cs); const rb = await resolveRoute(b.cs);
    expect(ra.status).toBe(422); expect(ra.body.code).toBe("CB011"); expect(rb.status).toBe(422); expect(rb.body.code).toBe("CB012");
    expect(caseStatus(a)).toBe("open"); expect(caseStatus(b)).toBe("open"); expect(refundTxs(a.cs) + refundTxs(b.cs)).toBe(0);
  });
  it("3 HTTP: a second case on a refunded original is refused 422 CB006 and nothing is credited", async () => {
    const p = await dispute({ amount: 100 }); const cs2 = randomUUID(); sql(`insert into chargeback_cases (id, org_id, transaction_id, amount, status) values ('${cs2}', '${orgId}', '${p.tx}', 100, 'open')`);
    expect((await resolveRoute(p.cs)).status).toBe(200); const b = bal(p.acct);
    const r = await resolveRoute(cs2); expect(r.status).toBe(422); expect(r.body.code).toBe("CB006"); expect(bal(p.acct)).toBe(b);
  });
  it("4 GLOBAL INVARIANTS over every refund this file created: no success refund without its ledger posting; each refunded case has exactly one refund transaction, one claim and one audit row; every refund pair nets to zero", () => {
    expect(sql(`select count(*) from transactions t where t.transaction_type='refund' and t.status='success' and t.metadata->>'chargebackCaseId' in (select id::text from chargeback_cases where resolution_notes in ('v2 test','OW-84 v2 journey')) and not exists (select 1 from ledger_entries l where l.transaction_id=t.id)`)).toBe("0");
    expect(sql(`select count(*) from chargeback_cases c where c.status='refunded' and c.resolution_notes in ('v2 test','OW-84 v2 journey') and ((select count(*) from transactions t where t.transaction_type='refund' and t.metadata->>'chargebackCaseId'=c.id::text) <> 1 or (select count(*) from transaction_reversals r where r.transaction_id=c.transaction_id) <> 1 or (select count(*) from admin_actions a where a.action_type='resolve_chargeback' and a.target_entity_id::text=c.id::text) <> 1)`)).toBe("0");
    expect(sql(`select count(*) from (select l.transaction_id, sum(case when entry_type='credit' then amount else -amount end) s from ledger_entries l join transactions t on t.id=l.transaction_id where t.transaction_type='refund' and t.metadata->>'chargebackCaseId' in (select id::text from chargeback_cases where resolution_notes in ('v2 test','OW-84 v2 journey')) group by 1 having sum(case when entry_type='credit' then amount else -amount end) <> 0) x`)).toBe("0");
  });
});

const eventCount = (tx: string, type: string) => Number(sql(`select count(*) from events where transaction_id='${tx}' and event_type='${type}'`));
const refundTxId = (cs: string) => sql(`select id from transactions where transaction_type='refund' and metadata->>'chargebackCaseId'='${cs}'`);
const ticketRow = (tk: string) => JSON.parse(sql(`select row_to_json(t)::text from support_tickets t where id='${tk}'`)) as { status: string; updated_at: string };
const agentMessages = (tk: string) => Number(sql(`select count(*) from ticket_messages where ticket_id='${tk}' and sender_type='agent'`));

d("OW-84a event recovery on the REAL events and support_tickets tables (disposable database)", () => {
  it("1 a normal refund through the route: exactly ONE chargeback_resolved and ONE support_ticket_resolved event, both identified by the REFUND transaction; the ticket is resolved; one message; one audit row; a repeat (409) changes nothing", async () => {
    const p = await dispute({ amount: 100, ticket: true });
    const r = await resolveRoute(p.cs); expect(r.status).toBe(200); expect(r.body.followUp).toBeUndefined();
    const rt = refundTxId(p.cs);
    expect(eventCount(rt, "chargeback_resolved")).toBe(1); expect(eventCount(rt, "support_ticket_resolved")).toBe(1);
    expect(ticketRow(p.tk!).status).toBe("resolved"); expect(agentMessages(p.tk!)).toBe(1); expect(audits(p.cs)).toBe(1);
    const again = await resolveRoute(p.cs); expect(again.status).toBe(409); expect(again.body.refunded).toBe(true);
    expect(eventCount(rt, "chargeback_resolved")).toBe(1); expect(eventCount(rt, "support_ticket_resolved")).toBe(1); expect(agentMessages(p.tk!)).toBe(1); expect(refundTxs(p.cs)).toBe(1);
  });
  it("2 an INTERRUPTED refund (the money committed, the request died before any follow-up): the scheduled sweep finishes it ONCE (both events, message, ticket) and a second sweep changes nothing; no money moves", async () => {
    const p = await dispute({ amount: 100, ticket: true });
    expect(sqlTry(fn(p.cs)).ok).toBe(true);                                     // the database function only: no route, so no follow-ups happened
    const rt = refundTxId(p.cs); const b = bal(p.acct);
    expect(eventCount(rt, "chargeback_resolved") + eventCount(rt, "support_ticket_resolved")).toBe(0); expect(ticketRow(p.tk!).status).toBe("open");
    const one = await recoverChargebackFollowUps({ withinDays: 0.02, settleMs: 0 });
    expect(one.errors.filter((e) => e.startsWith(p.cs))).toEqual([]);
    expect(eventCount(rt, "chargeback_resolved")).toBe(1); expect(eventCount(rt, "support_ticket_resolved")).toBe(1); expect(ticketRow(p.tk!).status).toBe("resolved"); expect(agentMessages(p.tk!)).toBe(1); expect(audits(p.cs)).toBe(1);
    await recoverChargebackFollowUps({ withinDays: 0.02, settleMs: 0 });
    expect(eventCount(rt, "chargeback_resolved")).toBe(1); expect(eventCount(rt, "support_ticket_resolved")).toBe(1); expect(agentMessages(p.tk!)).toBe(1);
    expect(bal(p.acct)).toBe(b); expect(refundTxs(p.cs)).toBe(1);
  });
  it("3 DUPLICATE DELIVERY: two recoveries at the same instant (real compare-and-swap on the ticket row) produce exactly ONE support_ticket_resolved event", async () => {
    const p = await dispute({ amount: 100, ticket: true }); expect(sqlTry(fn(p.cs)).ok).toBe(true); const rt = refundTxId(p.cs);
    const args = { caseId: p.cs, ticketId: p.tk, disputedTransactionId: p.tx, resolution: "refunded" as const, notes: "v2 test", adminId: admin, resolvedAt: new Date(Date.now() - 60_000).toISOString(), auditBefore: "open" };
    const [x, y] = await Promise.all([finishChargebackFollowUps(args), finishChargebackFollowUps(args)]);
    expect(eventCount(rt, "support_ticket_resolved")).toBe(1);
    expect([...x.pending, ...y.pending].filter((e) => e === "ticket_event_in_progress").length).toBeLessThanOrEqual(1);
    const later = await finishChargebackFollowUps({ ...args, now: () => Date.now() + 3 * FOLLOW_UP_LEASE_MS });
    expect(eventCount(rt, "support_ticket_resolved")).toBe(1); expect(eventCount(rt, "chargeback_resolved")).toBe(1); expect(later.pending.filter((e) => e !== "ticket_event_in_progress")).toEqual([]);
  });
  it("4 an INTERRUPTED CLAIMANT (ticket resolved a moment ago, no event): inside the lease nothing is emitted; after the lease the event is emitted ONCE", async () => {
    const p = await dispute({ amount: 100, ticket: true }); expect(sqlTry(fn(p.cs)).ok).toBe(true); const rt = refundTxId(p.cs);
    sql(`update support_tickets set status='resolved', updated_at=now() where id='${p.tk}'`);
    const args = { caseId: p.cs, ticketId: p.tk, disputedTransactionId: p.tx, resolution: "refunded" as const, notes: "v2 test", adminId: admin, resolvedAt: new Date(Date.now() - 60_000).toISOString(), auditBefore: "open" };
    const early = await finishChargebackFollowUps(args); expect(early.pending).toContain("ticket_event_in_progress"); expect(eventCount(rt, "support_ticket_resolved")).toBe(0);
    const later = await finishChargebackFollowUps({ ...args, now: () => Date.now() + FOLLOW_UP_LEASE_MS + 5_000 });
    expect(later.pending).toEqual([]); expect(eventCount(rt, "support_ticket_resolved")).toBe(1);
    await finishChargebackFollowUps({ ...args, now: () => Date.now() + 3 * FOLLOW_UP_LEASE_MS }); expect(eventCount(rt, "support_ticket_resolved")).toBe(1);
  });
});

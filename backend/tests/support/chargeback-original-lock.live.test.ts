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

// ───────────────────────── W-CB (Day 78): the original-row lock and the cross-path assertion in process_chargeback_refund v3 ─────────────────────────
// The helpers above (dispute, fn, sql, bal, refundTxs, claims, injected) are the Day 61 suite's. This file adds ONLY the cross-path cases. The v3 function (supabase/proposed/20261126110000_chargeback_refund_original_lock.sql) is installed by
// this file when the disposable database still has v2, and v2 is restored afterwards (the down file), so the database is left as it was found.
const MIG = path.resolve(__dirname, "../../../supabase/proposed/20261126110000_chargeback_refund_original_lock.sql");
const DOWN = path.resolve(__dirname, "../../../supabase/proposed/20261126110000_chargeback_refund_original_lock.down.sql");
const psqlFile = (f: string) => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-q", "-v", "ON_ERROR_STOP=1", "-f", f], { encoding: "utf8" });
const hasV3 = () => /_atomic_assert_single_reversal/.test(sql("select pg_get_functiondef('public.process_chargeback_refund(uuid,uuid,text)'::regprocedure)"));
let installedHere = false;
const revSql = (p: P, key = `outward-reversal-${p.tx}`) => `select outcome from public.post_reversal_credit('${p.acct}'::uuid, '${p.u}'::uuid, ${p.amount}, '${key}', '${p.tx}'::uuid, 'cb-lock probe', jsonb_build_object('originalTransactionId', '${p.tx}'))`;
const adminRevSql = (p: P) => `select outcome from public.post_operating_credit('reversal', '${opAccount()}'::uuid, '${p.acct}'::uuid, '${admin}'::uuid, ${p.amount}, 'outward-reversal-${p.tx}', 'cb-lock probe', jsonb_build_object('originalTransactionId', '${p.tx}'))`;
const runPsql = (q: string) => new Promise<{ code: number | null; out: string }>((resolve) => {
  const c = spawn(PSQL, args(q), { stdio: ["ignore", "pipe", "pipe"] }); let out = ""; c.stdout.on("data", (x) => (out += x)); c.stderr.on("data", (x) => (out += x)); c.on("close", (code) => resolve({ code, out }));
});

d("W-CB: chargeback refund and ordinary reversal paths share one lock and one single-compensation check", () => {
  beforeAll(() => { if (!hasV3() && !process.env.CB_LOCK_SKIP_INSTALL) { psqlFile(MIG); installedHere = true; } });   // CB_LOCK_SKIP_INSTALL=1 runs the same cases against v2 to REPRODUCE the gap
  afterAll(() => { if (installedHere) psqlFile(DOWN); });

  it("0 PRECONDITION: v3 is installed (locks the original, calls the shared assertion), still SECURITY DEFINER with a pinned search_path, executable by service_role only; v2's error codes are all still present", () => {
    const def = sql("select pg_get_functiondef('public.process_chargeback_refund(uuid,uuid,text)'::regprocedure)");
    expect(def).toMatch(/FROM public\.transactions WHERE id = v_case\.transaction_id FOR UPDATE/); expect(def).toMatch(/_atomic_assert_single_reversal/); expect(def).toMatch(/SECURITY DEFINER/); expect(def).toMatch(/search_path/);
    for (const c of ["CB001", "CB002", "CB003", "CB004", "CB005", "CB006", "CB007", "CB008", "CB009", "CB010", "CB011", "CB012", "CB013"]) expect(def, c).toMatch(new RegExp(c));
    expect(sql("select concat_ws(',', has_function_privilege('anon','public.process_chargeback_refund(uuid,uuid,text)','EXECUTE'), has_function_privilege('authenticated','public.process_chargeback_refund(uuid,uuid,text)','EXECUTE'), has_function_privilege('service_role','public.process_chargeback_refund(uuid,uuid,text)','EXECUTE'))")).toBe("f,f,t");
  });

  it("1 an ordinary reversal posted FIRST makes the chargeback refund refuse CB006: one credit in total, no refund row, no claim left behind, the case stays open", async () => {
    // R-01 (Day 106) test update for E5 (migration 20261126120000, applied after this test was written): a SUCCESSFUL outward payment can no longer be credited back through the customer path (CG042: it left Chiuba custody; use the operating-funded reversal or a chargeback). The ordinary reversal here is therefore the operating-funded administrator reversal; every balance, row and claim invariant below is unchanged.
    const p = await dispute({ amount: 100 }); const b = bal(p.acct);
    expect(sqlTry(adminRevSql(p)).ok).toBe(true); expect(bal(p.acct)).toBe(b + 100);
    const r = sqlTry(fn(p.cs)); expect(r.ok).toBe(false); expect(r.state).toBe("CB006");
    expect(bal(p.acct)).toBe(b + 100); expect(refundTxs(p.cs)).toBe(0); expect(claims(p.tx)).toBe(0); expect(caseStatus(p)).toBe("open"); expect(audits(p.cs)).toBe(0);
  });

  it("2 a chargeback refund posted FIRST makes every ordinary reversal path refuse CG043 (customer path and administrator path): one credit in total", async () => {
    const p = await dispute({ amount: 100 }); const b = bal(p.acct);
    expect(sqlTry(fn(p.cs)).ok).toBe(true); expect(bal(p.acct)).toBe(b + 100);
    // customer-path attempts are refused: by E5 (CG042, a successful outward payment cannot be credited from nothing) or by the single-compensation check (CG043)
    const a = sqlTry(revSql(p)); expect(a.ok).toBe(false); expect(["CG043", "CG042"]).toContain(a.state);
    const c = sqlTry(revSql(p, `recovery-reversal-${p.tx}`)); expect(c.ok).toBe(false); expect(["CG043", "CG042"]).toContain(c.state);
    const d2 = sqlTry(adminRevSql(p)); expect(d2.ok).toBe(false); expect(["CG043", "CG040"]).toContain(d2.state);
    expect(bal(p.acct)).toBe(b + 100); expect(refundTxs(p.cs)).toBe(1);
  });

  it("3 CONCURRENT: a chargeback refund and a customer reversal on one original at the same moment (four originals, alternating start order): each time exactly one posts, the customer is credited once, nobody deadlocks", async () => {
    for (let i = 0; i < 4; i++) {
      const p = await dispute({ amount: 100 }); const b = bal(p.acct);
      const jobs = i % 2 === 0 ? [runPsql(fn(p.cs)), runPsql(revSql(p))] : [runPsql(revSql(p)), runPsql(fn(p.cs))];
      const rs = await Promise.all(jobs);
      expect(rs.filter((x) => x.code === 0), `round ${i}: ${rs.map((x) => x.out.slice(0, 160)).join(" | ")}`).toHaveLength(1);
      expect(rs.some((x) => /deadlock/i.test(x.out))).toBe(false);
      expect(bal(p.acct)).toBe(b + 100);
      expect(refundTxs(p.cs) + Number(sql(`select count(*) from ledger_entries where reference_id='${p.tx}' and reference_type='reversal'`))).toBe(1);
      expect(claims(p.tx)).toBe(refundTxs(p.cs));
    }
  });

  it("4 CONCURRENT: a chargeback refund and an ADMINISTRATOR (operating-funded) reversal: exactly one posts, one credit, no deadlock", async () => {
    for (let i = 0; i < 2; i++) {
      const p = await dispute({ amount: 100 }); const b = bal(p.acct);
      const rs = await Promise.all([runPsql(fn(p.cs)), runPsql(adminRevSql(p))]);
      expect(rs.filter((x) => x.code === 0), rs.map((x) => x.out.slice(0, 160)).join(" | ")).toHaveLength(1);
      expect(rs.some((x) => /deadlock/i.test(x.out))).toBe(false); expect(bal(p.acct)).toBe(b + 100);
    }
  });

  it("5 TWO CONCURRENT chargeback cases on one original still give one refund (the Day 61 guarantee holds with the new lock)", async () => {
    const p = await dispute({ amount: 100 }); const cs2 = randomUUID(); sql(`insert into chargeback_cases (id, org_id, transaction_id, amount, status) values ('${cs2}', '${orgId}', '${p.tx}', 100, 'open')`);
    const rs = await Promise.all([runPsql(fn(p.cs)), runPsql(fn(cs2))]);
    expect(rs.filter((x) => x.code === 0)).toHaveLength(1); expect(refundTxs(p.cs) + refundTxs(cs2)).toBe(1); expect(claims(p.tx)).toBe(1); expect(bal(p.acct)).toBe(100);
  });

  it("6 FAILURE INJECTION: a failure at the customer credit (before any ledger entry) and a failure at the audit row (AFTER the ledger entries) each roll everything back; the retry then posts exactly once; a second retry is a REPLAY with no extra credit", async () => {
    const p = await dispute({ amount: 100 }); const b = bal(p.acct);
    const early = await injected("ledger_entries", `NEW.account_id = '${p.acct}'::uuid AND NEW.entry_type = 'credit'`, async () => sqlTry(fn(p.cs)));
    expect(early.ok).toBe(false); untouched(p, b);
    const late = await injected("admin_actions", `NEW.action_type = 'resolve_chargeback'`, async () => sqlTry(fn(p.cs)));
    expect(late.ok).toBe(false); untouched(p, b);                                    // the ledger entries, the claim, the refund row and the balance all rolled back
    expect(sql(`select count(*) from ledger_entries where reference_id='${p.tx}' or transaction_id in (select id from transactions where metadata->>'chargebackCaseId'='${p.cs}')`)).toBe("0");
    expect(sqlTry(fn(p.cs)).ok).toBe(true); expect(bal(p.acct)).toBe(b + 100);
    const again = sqlTry(`select replayed from public.process_chargeback_refund('${p.cs}'::uuid, '${admin}'::uuid, 'v2 test')`);
    expect(again.ok).toBe(false);                                                    // a refunded case is refused (CB005) rather than paid again
    expect(again.state).toBe("CB005"); expect(bal(p.acct)).toBe(b + 100); expect(refundTxs(p.cs)).toBe(1);
  });

  it("7 an older HALF-FINISHED refund (pending row, no ledger entries) is still completed once under v3, never re-priced", async () => {
    const p = await dispute({ amount: 100 }); const b = bal(p.acct);
    sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key, metadata) values (gen_random_uuid(), 'REF-HALF-${p.tx.slice(0, 6)}', 'refund', 'pending', 100, 'NGN', '${admin}', 'chargeback-refund-${p.cs}',
         jsonb_build_object('chargebackCaseId','${p.cs}','originalTransactionId','${p.tx}','beneficiary_user_id','${p.u}','account_id','${p.acct}','adminActorId','${admin}','principalAmount',100,'feeRefunded',0,'feeTransactionIds','[]'::jsonb))`);
    expect(sqlTry(fn(p.cs)).ok).toBe(true); expect(bal(p.acct)).toBe(b + 100); expect(refundTxs(p.cs)).toBe(1);
  });
});

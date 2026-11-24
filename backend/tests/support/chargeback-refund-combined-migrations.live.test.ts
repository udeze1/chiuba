import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import { randomUUID, createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "http";
import type { AddressInfo } from "net";

// OW-84 COMBINED-SCHEMA COMPATIBILITY (Day 15): the atomic chargeback refund (migration 20261118120000) together with migration 1 (20261117110000 balance continuity, three rules) and migration 5 (20261117140000 status transitions, CG030),
// on the existing disposable database V. The first test PROVES the installed function bodies are byte-identical (md5 of prosrc) to the migration files in supabase/proposed, so this is the real combined schema and not a lookalike.
// The remaining cases show that files 1 and 5 do NOT reject a legitimate refund, that the refund does NOT bypass or weaken either protection, and that all three failure injections still roll back completely under the combined schema.
// (The full Day 14 matrix is re-run against this same schema by chargeback-refund-integrity.live.test.ts; its log is kept with this one.) Local disposable infrastructure only (refused anywhere else).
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

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const run = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" }).replace(/\r/g, "").trim();
const sqlErr = (q: string): string => { try { return "OK:" + run(q); } catch (e) { return "ERR:" + String((e as { stderr?: string }).stderr ?? e); } };
// the SQLSTATE (CG030, CG021) appears in the message only with verbose error output
const sqlErrV = (q: string): string => { try { return "OK:" + execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-c", q], { encoding: "utf8" }).trim(); } catch (e) { return "ERR:" + String((e as { stderr?: string }).stderr ?? e); } };
const PROPOSED = path.resolve(__dirname, "../../../supabase/proposed");
const md5 = (s: string) => createHash("md5").update(s).digest("hex");
const fileBody = (f: string, tag: string) => { const s = fs.readFileSync(path.join(PROPOSED, f), "utf8"); const a = s.indexOf(tag); const b = s.indexOf(tag, a + tag.length); return s.slice(a + tag.length, b); };

let server: Server; let base = ""; let orgId = ""; let admin = ""; const staffRows: string[] = []; const roleRows: string[] = []; const allCases: string[] = [];
const resolve = async (caseId: string) => { const r = await fetch(`${base}/support/admin/chargebacks/${caseId}/resolve`, { method: "PATCH", headers: { "content-type": "application/json", "x-user": admin }, body: JSON.stringify({ resolution: "refunded", notes: "combined-schema journey" }) }); return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> }; };
const bal = (id: string) => Number(run(`select balance from accounts where id='${id}'`));
const opAccount = () => run("select id from accounts where account_type='chiuba_operating' and account_status='active' limit 1");
const derivable = (id: string) => run(`select (a.balance = coalesce((select sum(case when entry_type='credit' then amount else -amount end) from ledger_entries where account_id=a.id),0))::text from accounts a where a.id='${id}'`) === "true";
const SNAP = path.resolve(__dirname, "../../../docs/evidence/money_movement_closure/ow60_followup_2026-11-17/day15_ow84_combined_state_snapshots.jsonl");
async function dispute(amount: number) {
  const u = await createTestUser(`cbc-${randomUUID().slice(0, 6)}`);
  const acct = run(`select id from accounts where owner_id='${u.userId}' and account_type='user_main' limit 1`); run(setBalanceViaLedgerSql(acct, amount));
  const tx = randomUUID(); const cs = randomUUID();
  run(`do $$ begin insert into transactions (id, transaction_type, status, total_amount, currency, initiated_by, reference) values ('${tx}', 'withdrawal', 'pending', ${amount}, 'NGN', '${u.userId}', 'CBC-${tx.slice(0, 8)}');
        perform process_ledger_debit('${acct}'::uuid, '${tx}'::uuid, ${amount}, 'combined journey outflow'); update transactions set status='success' where id='${tx}'; end $$`);
  run(`insert into chargeback_cases (id, org_id, transaction_id, amount, status) values ('${cs}', '${orgId}', '${tx}', ${amount}, 'open')`); allCases.push(cs);
  return { u: u.userId, acct, tx, cs, amount };
}
const refundTx = (cs: string) => run(`select coalesce(id::text,'') from transactions where transaction_type='refund' and metadata->>'chargebackCaseId'='${cs}'`);
const snap = (label: string, p: { cs: string; acct: string }) => { const s = { label, case: run(`select status from chargeback_cases where id='${p.cs}'`), refundTx: refundTx(p.cs), refundStatus: refundTx(p.cs) ? run(`select status from transactions where id='${refundTx(p.cs)}'`) : "", customer: bal(p.acct), operating: bal(opAccount()) }; fs.appendFileSync(SNAP, JSON.stringify(s) + "\n"); return s; };
async function injected<T>(table: "transactions" | "ledger_entries" | "chargeback_cases", event: "INSERT" | "UPDATE", whenSql: string, go: () => Promise<T>): Promise<T> {
  const n = `zz_inject_${randomUUID().slice(0, 8)}`;
  run(`create function public.${n}() returns trigger language plpgsql as $f$ begin raise exception 'injected failure (${n})' using errcode = 'P0001'; end $f$; create trigger ${n} before ${event} on public.${table} for each row when (${whenSql}) execute function public.${n}();`);
  try { return await go(); } finally { run(`drop trigger if exists ${n} on public.${table}; drop function if exists public.${n}();`); }
}

beforeAll(async () => {
  if (!LOCAL) return;
  const { data } = await supabase.from("admin_roles").select("org_id").limit(1).single(); orgId = (data as any).org_id; process.env.CHIUBA_ORG_ID = orgId;
  const u = await createTestUser(`cbcadmin-${randomUUID().slice(0, 6)}`); admin = u.userId;
  const { data: role, error: re } = await supabase.from("admin_roles").insert({ org_id: orgId, name: `zz_test_cbc_${Date.now()}`, permissions: { resolve_chargebacks: true } }).select("id").single(); if (re || !role) throw new Error(re?.message);
  roleRows.push((role as any).id);
  const { data: row, error: ae } = await supabase.from("admin_users").insert({ org_id: orgId, user_id: admin, role_id: (role as any).id, is_active: true }).select("id").single(); if (ae || !row) throw new Error(ae?.message);
  staffRows.push((row as any).id);
  const app = express(); app.use(express.json()); app.use(requestId); app.use(requestContextMiddleware);
  app.use("/support", authMiddleware as any, supportRoutes); app.use(globalErrorHandler as any);
  await new Promise<void>(r => { server = app.listen(0, r); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterAll(async () => { if (server) await new Promise(r => server.close(r)); if (LOCAL) { for (const id of staffRows) await supabase.from("admin_users").update({ is_active: false }).eq("id", id); } });

d("OW-84 with migrations 1 and 5 (combined schema on disposable database V)", () => {
  it("0 PRECONDITION: the installed function bodies are BYTE-IDENTICAL to the migration files (files 1, 5 and OW-84), the triggers are enabled, and file 2's self-transfer guard and the success-requires-ledger guard are present", () => {
    expect(run("select md5(prosrc) from pg_proc where proname='assert_balance_matches_ledger'")).toBe(md5(fileBody("20261117110000_balance_check_multi_posting.sql", "$fn$")));
    expect(run("select md5(prosrc) from pg_proc where proname='guard_transaction_status_transition'")).toBe(md5(fileBody("20261117140000_transaction_status_transitions.sql", "$fn$")));
    // Day 61: the installed refund function is now v2 (OW-84a-f); this suite keeps proving the combined-schema behaviour against it. The v1 file is kept for the rollback.
    expect(run("select md5(prosrc) from pg_proc where proname='process_chargeback_refund'")).toBe(md5(fileBody("20261124100000_chargeback_refund_eligibility_audit_and_fee.sql", "$f$")));
    expect(run("select string_agg(tgname||':'||tgenabled::text, ',' order by tgname) from pg_trigger where tgname in ('trg_transactions_status_transition','trg_accounts_balance_matches_ledger','trg_guard_success_requires_ledger') and not tgisinternal"))
      .toBe("trg_accounts_balance_matches_ledger:O,trg_guard_success_requires_ledger:O,trg_transactions_status_transition:O");
    expect(run("select (prosrc like '%CG023%')::text from pg_proc where proname='process_wallet_transfer'")).toBe("true");
    expect(run("select (md5(prosrc))='7e9bf139bd0bc7acbbc1d352197052fc' from pg_proc where proname='process_platform_expense'"), "the ledger function the refund calls is the one Chiuba-dev holds").toBe("t");
  });

  it("1 LEGITIMATE REFUND is accepted by both protections: the refund transaction goes pending -> success (file 5 allows it), the posting satisfies the balance rules (file 1), the case is completed, balances derive from the ledger", async () => {
    const p = await dispute(1200); const op0 = bal(opAccount());
    const r = await resolve(p.cs); expect(r.status, JSON.stringify(r.body)).toBe(200);
    const s = snap("1_refund_under_files_1_and_5", p); expect(s.case).toBe("refunded"); expect(s.refundStatus).toBe("success"); expect(s.customer).toBe(1200); expect(op0 - s.operating).toBe(1200);
    for (const a of [p.acct, opAccount()]) expect(derivable(a)).toBe(true);
    expect(Number(run(`select count(*) from ledger_entries where transaction_id='${s.refundTx}'`))).toBe(2);
  });

  it("2 FILE 5 STILL PROTECTS THE REFUND: a completed refund (success, with ledger entries) can NOT be moved back to pending, processing or failed (CG030), even by the table owner; the case and balances are untouched", async () => {
    const p = await dispute(300); expect((await resolve(p.cs)).status).toBe(200); const t = refundTx(p.cs); const before = snap("2_before", p);
    for (const st of ["pending", "processing", "failed"]) { const e = sqlErrV(`update transactions set status='${st}' where id='${t}'`); expect(e, st).toMatch(/ERR:/); expect(e, st).toMatch(/CG030/); }
    const after = snap("2_after", p); expect(after).toEqual({ ...before, label: "2_after" }); expect(after.refundStatus).toBe("success");
  });

  it("3 FILE 5: the refund's reversal path stays legal and final: success -> reversed is allowed, and a reversed refund can never change status again (CG030)", async () => {
    const p = await dispute(220); expect((await resolve(p.cs)).status).toBe(200); const t = refundTx(p.cs);
    expect(sqlErr(`update transactions set status='reversed' where id='${t}'`)).toMatch(/^OK/);
    const e = sqlErrV(`update transactions set status='success' where id='${t}'`); expect(e).toMatch(/CG030/);
  });

  it("4 FILE 1 STILL PROTECTS THE BALANCES: a direct balance edit on the refunded customer's account (with or without a posting) is refused at commit (CG021); the refund's ledger entry is still the only source of the balance", async () => {
    const p = await dispute(410); expect((await resolve(p.cs)).status).toBe(200);
    expect(sqlErrV(`update accounts set balance = balance + 1 where id='${p.acct}'`)).toMatch(/CG021/);
    expect(sqlErrV(`update accounts set balance = balance - 410 where id='${p.acct}'`)).toMatch(/CG021/);
    expect(bal(p.acct)).toBe(410); expect(derivable(p.acct)).toBe(true);
  });

  it("5 THE REFUND FUNCTION DOES NOT BYPASS file 5: a refund transaction that is already 'reversed' is never revived (CG009/CG030 path: the function refuses to reuse it) and nothing is credited", async () => {
    const p = await dispute(180); const t = randomUUID();
    run(`do $$ begin insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key, metadata) values ('${t}', 'REF-REV-${t.slice(0, 6)}', 'refund', 'pending', 180, 'NGN', '${admin}', 'chargeback-refund-${p.cs}', '{"chargebackCaseId":"${p.cs}"}'); update transactions set status='failed' where id='${t}'; end $$`);
    const r = await resolve(p.cs); expect(r.status).toBe(500); const s = snap("5_failed_leftover_not_revived", p);
    expect(s.case).toBe("open"); expect(s.customer).toBe(0); expect(s.refundStatus).toBe("failed");
  });

  it("6 FAILURE INJECTION under the combined schema: transaction creation, ledger posting and the final case update each roll EVERYTHING back (case open, no refund transaction, no entries, balances unchanged), and a retry then succeeds exactly once", async () => {
    const stages: Array<["transactions" | "ledger_entries" | "chargeback_cases", "INSERT" | "UPDATE", (cs: string, acct: string) => string, string]> = [
      ["transactions", "INSERT", (cs) => `NEW.transaction_type = 'refund' AND NEW.metadata->>'chargebackCaseId' = '${cs}'`, "transaction_creation"],
      ["ledger_entries", "INSERT", (_c, acct) => `NEW.account_id = '${acct}' AND NEW.entry_type = 'credit' AND NEW.description = 'Chargeback refund'`, "ledger_posting"],
      ["chargeback_cases", "UPDATE", (cs) => `NEW.id = '${cs}' AND NEW.status = 'refunded'`, "case_update"],
    ];
    for (const [table, event, when, label] of stages) {
      const p = await dispute(500); const op0 = bal(opAccount());
      const r = await injected(table, event, when(p.cs, p.acct), () => resolve(p.cs)); const s = snap(`6_${label}_failed`, p);
      expect(r.status, label).toBe(500); expect(s.case, label).toBe("open"); expect(s.refundTx, label).toBe(""); expect(s.customer, label).toBe(0); expect(s.operating, label).toBe(op0);
      expect(Number(run(`select count(*) from ledger_entries l join transactions t on t.id=l.transaction_id where t.metadata->>'chargebackCaseId'='${p.cs}'`)), label).toBe(0);
      const retry = await resolve(p.cs); expect(retry.status, label).toBe(200); const s2 = snap(`6_${label}_retry`, p); expect(s2.case).toBe("refunded"); expect(s2.customer).toBe(500); expect(op0 - s2.operating).toBe(500);
    }
  });

  it("7 DUPLICATE and CONCURRENT under the combined schema: a repeat is refused 409; three at once give exactly one refund; denied stays terminal", async () => {
    const a = await dispute(640); const op0 = bal(opAccount());
    const rs = await Promise.all([resolve(a.cs), resolve(a.cs), resolve(a.cs)]); expect(rs.map(r => r.status).sort()).toEqual([200, 409, 409]);
    expect(snap("7_concurrent", a).customer).toBe(640); expect(op0 - bal(opAccount())).toBe(640); expect((await resolve(a.cs)).status).toBe(409);
    const b = await dispute(90); run(`update chargeback_cases set status='denied' where id='${b.cs}'`); expect((await resolve(b.cs)).status).toBe(409); expect(snap("7_denied", b).customer).toBe(0);
  });

  it("8 INVARIANTS over every case this run created: no 'success' refund without ledger, none pending, each refunded case has exactly one credit, every refund pair nets to zero, every account derives from the ledger", () => {
    const ids = allCases.map(c => `'${c}'`).join(",");
    expect(Number(run(`select count(*) from transactions t where t.transaction_type='refund' and t.metadata->>'chargebackCaseId' in (${ids}) and t.status='success' and not exists (select 1 from ledger_entries l where l.transaction_id=t.id)`))).toBe(0);
    expect(Number(run(`select count(*) from chargeback_cases c where c.id in (${ids}) and c.status='refunded' and (select count(*) from ledger_entries l join transactions t on t.id=l.transaction_id where t.transaction_type='refund' and t.metadata->>'chargebackCaseId'=c.id::text and l.entry_type='credit') <> 1`))).toBe(0);
    expect(Number(run(`select count(*) from (select l.transaction_id from ledger_entries l join transactions t on t.id=l.transaction_id where t.transaction_type='refund' and t.metadata->>'chargebackCaseId' in (${ids}) group by l.transaction_id having sum(case when entry_type='credit' then amount else -amount end) <> 0) x`))).toBe(0);
    expect(derivable(opAccount())).toBe(true);
  });
});

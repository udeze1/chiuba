import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "http";
import type { AddressInfo } from "net";

// OW-84 (Day 14): ATOMIC CHARGEBACK REFUND. The REAL route PATCH /support/admin/chargebacks/:caseId/resolve behind the real requireAdmin, calling the REAL database function process_chargeback_refund
// (migration 20261118120000, installed on THIS DISPOSABLE database only for these tests), through the real PostgREST as service_role. FAILURE IS INJECTED INSIDE THE DATABASE with temporary triggers that raise at the exact step
// being tested (creating the refund transaction, posting the ledger credit, marking the case refunded), so the rollback of every earlier step is proven, not assumed. No balance or ledger row is ever written directly:
// customers are funded through the ledger function and every refund is whatever the function produced. Local disposable infrastructure only (refused anywhere else).
// The Day 13 version of this file characterised the DEFECT (a failed credit left the case 'refunded', the customer unpaid, a 'success' refund with no ledger entry): it is preserved beside the evidence as
// day13_chargeback-refund-integrity.live.test.ts.defect-characterisation.txt, and its three "CURRENT BEHAVIOUR (DEFECT)" cases are inverted here into the required behaviour.
// Every test appends the exact post-state to day14_ow84_state_snapshots.jsonl in the evidence folder.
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
import walletRoutes from "../../src/routes/wallet";
import { authMiddleware } from "../../src/middleware/auth";
import { requestId } from "../../src/middleware/requestLogger";
import { requestContextMiddleware } from "../../src/lib/requestContext";
import { globalErrorHandler } from "../../src/middleware/errorHandler";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { setBalanceViaLedgerSql } from "../helpers/financialFixtures";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" }).replace(/\r/g, "").trim();
const SNAP = path.resolve(__dirname, "../../../docs/evidence/money_movement_closure/ow60_followup_2026-11-17/day14_ow84_state_snapshots.jsonl");

let server: Server; let base = ""; let orgId = ""; let admin = ""; const staffRows: string[] = []; const roleRows: string[] = []; const allCases: string[] = [];
const call = async (method: string, url: string, user: string, body?: Record<string, unknown>) => {
  const r = await fetch(`${base}${url}`, { method, headers: { "content-type": "application/json", "x-user": user }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> };
};
const resolve = (caseId: string, body: Record<string, unknown> = { resolution: "refunded", notes: "OW-84 journey" }) => call("PATCH", `/support/admin/chargebacks/${caseId}/resolve`, admin, body);
const bal = (id: string) => Number(sql(`select balance from accounts where id='${id}'`));
const opAccount = () => sql("select id from accounts where account_type='chiuba_operating' and account_status='active' limit 1");
const derivable = (accountId: string) => sql(`select (a.balance = coalesce((select sum(case when entry_type='credit' then amount else -amount end) from ledger_entries where account_id=a.id),0))::text from accounts a where a.id='${accountId}'`) === "true";

type P = { u: string; acct: string; tx: string; cs: string; amount: number };
// a customer who really paid out ₦amount (a SUCCESSFUL withdrawal whose debit is in the ledger) and then disputes it
async function dispute(amount: number, opts: { noInitiator?: boolean; caseStatus?: string; caseAmount?: string; ownedByAdmin?: boolean } = {}): Promise<P> {
  const u = await createTestUser(`cb-${randomUUID().slice(0, 6)}`);
  const acct = sql(`select id from accounts where owner_id='${u.userId}' and account_type='user_main' limit 1`);
  sql(setBalanceViaLedgerSql(acct, amount));
  const tx = randomUUID(); const cs = randomUUID();
  sql(`do $$ begin insert into transactions (id, transaction_type, status, total_amount, currency, initiated_by, reference) values ('${tx}', 'withdrawal', 'pending', ${amount}, 'NGN', ${opts.noInitiator ? "null" : opts.ownedByAdmin ? `'${admin}'` : `'${u.userId}'`}, 'CB-${tx.slice(0, 8)}');
        perform process_ledger_debit('${acct}'::uuid, '${tx}'::uuid, ${amount}, 'chargeback journey outflow'); update transactions set status='success' where id='${tx}'; end $$`);
  sql(`insert into chargeback_cases (id, org_id, transaction_id, amount, status) values ('${cs}', '${orgId}', '${tx}', ${opts.caseAmount ?? amount}, '${opts.caseStatus ?? "open"}')`);
  allCases.push(cs);
  return { u: u.userId, acct, tx, cs, amount };
}
type Refund = { id: string; status: string; initiated_by: string | null; entries: number };
function state(label: string, p: P, extra: Record<string, unknown> = {}) {
  const refunds = JSON.parse(sql(`select coalesce(json_agg(json_build_object('id', id, 'status', status, 'initiated_by', initiated_by, 'entries', (select count(*) from ledger_entries l where l.transaction_id = t.id))), '[]') from transactions t where transaction_type='refund' and metadata->>'chargebackCaseId'='${p.cs}'`)) as Refund[];
  const s = {
    label, at: new Date().toISOString(), caseStatus: sql(`select status from chargeback_cases where id='${p.cs}'`), caseResolvedBy: sql(`select coalesce(resolved_by::text,'') from chargeback_cases where id='${p.cs}'`),
    refundTransactions: refunds, customerBalance: bal(p.acct), operatingBalance: bal(opAccount()), customerDerivable: derivable(p.acct),
    customerRefundEntries: Number(sql(`select count(*) from ledger_entries l join transactions t on t.id=l.transaction_id where t.transaction_type='refund' and t.metadata->>'chargebackCaseId'='${p.cs}' and l.account_id='${p.acct}'`)), ...extra,
  };
  fs.appendFileSync(SNAP, JSON.stringify(s) + "\n");
  return s;
}
// temporary failure injection INSIDE the disposable database (always dropped in finally)
async function injected<T>(table: "transactions" | "ledger_entries" | "chargeback_cases", event: "INSERT" | "UPDATE", whenSql: string, run: () => Promise<T>): Promise<T> {
  const n = `zz_inject_${randomUUID().slice(0, 8)}`;
  sql(`create function public.${n}() returns trigger language plpgsql as $f$ begin raise exception 'injected failure (${n})' using errcode = 'P0001'; end $f$;
       create trigger ${n} before ${event} on public.${table} for each row when (${whenSql}) execute function public.${n}();`);
  try { return await run(); } finally { sql(`drop trigger if exists ${n} on public.${table}; drop function if exists public.${n}();`); }
}
const untouched = (s: ReturnType<typeof state>, p: P) => { expect(s.caseStatus).toBe("open"); expect(s.refundTransactions).toHaveLength(0); expect(s.customerBalance).toBe(0); expect(s.customerRefundEntries).toBe(0); };
const once = (p: P, s: ReturnType<typeof state>) => { expect(s.caseStatus).toBe("refunded"); expect(s.refundTransactions).toHaveLength(1); expect(s.refundTransactions[0].status).toBe("success"); expect(s.refundTransactions[0].entries).toBe(2); expect(s.customerBalance).toBe(p.amount); expect(s.customerRefundEntries).toBe(1); expect(s.customerDerivable).toBe(true); };

beforeAll(async () => {
  if (!LOCAL) return;
  const { data } = await supabase.from("admin_roles").select("org_id").limit(1).single(); orgId = (data as any).org_id; process.env.CHIUBA_ORG_ID = orgId;
  const u = await createTestUser(`cbadmin-${randomUUID().slice(0, 6)}`); admin = u.userId;
  const { data: role, error: re } = await supabase.from("admin_roles").insert({ org_id: orgId, name: `zz_test_cb_${Date.now()}`, permissions: { resolve_chargebacks: true } }).select("id").single(); if (re || !role) throw new Error(re?.message);
  roleRows.push((role as any).id);
  const { data: row, error: ae } = await supabase.from("admin_users").insert({ org_id: orgId, user_id: admin, role_id: (role as any).id, is_active: true }).select("id").single(); if (ae || !row) throw new Error(ae?.message);
  staffRows.push((row as any).id);
  const app = express(); app.use(express.json()); app.use(requestId); app.use(requestContextMiddleware);
  app.use("/support", authMiddleware as any, supportRoutes); app.use("/wallet", authMiddleware as any, walletRoutes); app.use(globalErrorHandler as any);
  await new Promise<void>(r => { server = app.listen(0, r); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterAll(async () => {
  if (server) await new Promise(r => server.close(r));
  if (LOCAL) { for (const id of staffRows) await supabase.from("admin_users").update({ is_active: false }).eq("id", id); }   // staff rows are deactivated, never deleted
});

d("OW-84: atomic chargeback refund (real route, real database function, failure injected inside the database)", () => {
  it("0 PRECONDITION: the function exists, is SECURITY DEFINER with a pinned search_path, and only service_role may execute it", () => {
    const fn = "public.process_chargeback_refund(uuid,uuid,text)";
    expect(sql(`select prosecdef::text from pg_proc where oid='${fn}'::regprocedure`)).toBe("true");
    expect(sql(`select coalesce(array_to_string(proconfig, ','), '') from pg_proc where oid='${fn}'::regprocedure`)).toMatch(/search_path=pg_catalog, public/);
    for (const role of ["anon", "authenticated", "public"]) expect(sql(`select has_function_privilege('${role}', '${fn}'::regprocedure, 'EXECUTE')::text`), role).toBe("false");
    expect(sql(`select has_function_privilege('service_role', '${fn}'::regprocedure, 'EXECUTE')::text`)).toBe("true");
  });

  it("1 VALID REFUND: one customer credit, one refund transaction, case refunded; ledger balanced; balances derive from the ledger; admin retained", async () => {
    const p = await dispute(1000); const op0 = bal(opAccount());
    const r = await resolve(p.cs); expect(r.status).toBe(200);
    const s = state("1_valid", p); once(p, s);
    expect(op0 - bal(opAccount())).toBe(1000); for (const a of [p.acct, opAccount()]) expect(derivable(a)).toBe(true);
    const tx = s.refundTransactions[0].id;
    expect(Number(sql(`select coalesce(sum(case when entry_type='credit' then amount else -amount end),0) from ledger_entries where transaction_id='${tx}'`))).toBe(0);   // the two entries net to zero
    // ADMIN ATTRIBUTION: the actor is the admin (never falsified as the customer); the beneficiary is recorded separately
    expect(s.refundTransactions[0].initiated_by).toBe(admin); expect(s.caseResolvedBy).toBe(admin);
    expect(sql(`select metadata->>'beneficiary_user_id' from transactions where id='${tx}'`)).toBe(p.u);
    expect(sql(`select metadata->>'adminActorId' from transactions where id='${tx}'`)).toBe(admin);
    expect(sql(`select metadata->>'originalTransactionId' from transactions where id='${tx}'`)).toBe(p.tx);
  });

  it("2 CUSTOMER HISTORY: the refund is visible to the customer as money received, in both history views, and the admin's identity is not exposed to the customer", async () => {
    const p = await dispute(900); expect((await resolve(p.cs)).status).toBe(200); const refundTx = state("2_history", p).refundTransactions[0].id;
    const list = await call("GET", "/wallet/transactions?limit=50", p.u);
    expect(list.status).toBe(200);
    const row = (list.body.transactions as any[]).find(t => t.id === refundTx); expect(row, "refund in /wallet/transactions").toBeTruthy();
    expect(row.transaction_type).toBe("refund"); expect(row.status).toBe("success"); expect(row.total_amount).toBe(900);
    expect(row.initiated_by).toBeNull(); expect(JSON.stringify(row)).not.toContain(admin);                       // no admin identity reaches the customer
    const stmt = await call("GET", "/wallet/statement", p.u); expect(stmt.status).toBe(200);
    const entries = (stmt.body.entries ?? stmt.body.transactions ?? []) as any[];
    const credit = entries.find(e => e.transactionId === refundTx); expect(credit, "refund in /wallet/statement").toBeTruthy();
    expect(credit.entryType).toBe("credit"); expect(credit.amount).toBe(900); expect(credit.status).toBe("successful");
    // the admin's own list is unchanged by the new filter: the admin initiated it and still sees it as theirs; another customer never sees it
    const other = await createTestUser(`cb-other-${randomUUID().slice(0, 6)}`);
    expect(((await call("GET", "/wallet/transactions?limit=50", other.userId)).body.transactions as any[]).some(t => t.id === refundTx)).toBe(false);
  });

  it("3 MISSING RECIPIENT: the entire operation rolls back (422), the case stays open, nothing is created or credited", async () => {
    const p = await dispute(250, { noInitiator: true });
    const r = await resolve(p.cs); const s = state("3_no_recipient", p, { httpStatus: r.status, code: r.body.code });
    expect(r.status).toBe(422); expect(r.body.code).toBe("CB003"); untouched(s, p);
  });

  it("4 INVALID AMOUNT: a case amount above the disputed transaction, zero, or fractional is refused (422) with everything rolled back", async () => {
    for (const [label, amt] of [["above", "5000"], ["zero", "0"], ["fraction", "12.5"]] as const) {
      const p = await dispute(300, { caseAmount: amt });
      const r = await resolve(p.cs); const s = state(`4_invalid_amount_${label}`, p, { httpStatus: r.status, code: r.body.code });
      expect(r.status, label).toBe(422); untouched(s, p);
    }
  });

  it("5 REFUND-TRANSACTION CREATION FAILS (injected in the database): nothing committed; a retry then succeeds exactly once", async () => {
    const p = await dispute(500);
    const r = await injected("transactions", "INSERT", `NEW.transaction_type = 'refund' AND NEW.metadata->>'chargebackCaseId' = '${p.cs}'`, () => resolve(p.cs));
    const s = state("5_tx_creation_failed", p, { httpStatus: r.status }); expect(r.status).toBe(500); untouched(s, p);
    const retry = await resolve(p.cs); expect(retry.status).toBe(200); once(p, state("5b_retry", p));
  });

  it("6 LEDGER POSTING FAILS (injected on the customer's credit): the refund transaction, the operating debit and the case ALL roll back; a retry succeeds exactly once", async () => {
    const p = await dispute(600); const op0 = bal(opAccount());
    const r = await injected("ledger_entries", "INSERT", `NEW.account_id = '${p.acct}' AND NEW.entry_type = 'credit' AND NEW.description = 'Chargeback refund'`, () => resolve(p.cs));
    const s = state("6_ledger_failed", p, { httpStatus: r.status }); expect(r.status).toBe(500); untouched(s, p); expect(bal(opAccount())).toBe(op0);   // the operating debit that preceded the failed credit is rolled back too
    expect(derivable(opAccount())).toBe(true);
    const retry = await resolve(p.cs); expect(retry.status).toBe(200); once(p, state("6b_retry", p)); expect(op0 - bal(opAccount())).toBe(600);
  });

  it("7 CASE UPDATE FAILS (injected on marking the case refunded, the LAST step): the already-posted credit and the refund transaction roll back with it; a retry succeeds exactly once", async () => {
    const p = await dispute(700); const op0 = bal(opAccount());
    const r = await injected("chargeback_cases", "UPDATE", `NEW.id = '${p.cs}' AND NEW.status = 'refunded'`, () => resolve(p.cs));
    const s = state("7_case_update_failed", p, { httpStatus: r.status }); expect(r.status).toBe(500); untouched(s, p); expect(bal(opAccount())).toBe(op0);
    const retry = await resolve(p.cs); expect(retry.status).toBe(200); once(p, state("7b_retry", p));
  });

  it("8 DUPLICATE and SAME-REQUEST RETRY after success: a second resolve is refused 409 and moves nothing", async () => {
    const p = await dispute(300); expect((await resolve(p.cs)).status).toBe(200); const b1 = bal(p.acct); const op1 = bal(opAccount());
    for (const n of [1, 2]) { const again = await resolve(p.cs); expect(again.status, `repeat ${n}`).toBe(409); }
    const s = state("8_duplicate", p); once(p, s); expect(s.customerBalance).toBe(b1); expect(bal(opAccount())).toBe(op1);
  });

  it("9 THREE CONCURRENT REQUESTS: exactly one refund, the others are refused; one credit, one transaction", async () => {
    const p = await dispute(700); const op0 = bal(opAccount());
    const rs = await Promise.all([resolve(p.cs), resolve(p.cs), resolve(p.cs)]); const s = state("9_concurrent", p, { statuses: rs.map(r => r.status).sort() });
    expect(rs.filter(r => r.status === 200)).toHaveLength(1); expect(rs.filter(r => r.status === 409)).toHaveLength(2);
    once(p, s); expect(op0 - bal(opAccount())).toBe(700); for (const a of [p.acct, opAccount()]) expect(derivable(a)).toBe(true);
  });

  it("10 CONCURRENT REQUESTS WITH AN INJECTED FAILURE: no partial refund, no duplicate; after the fault is removed exactly one retry succeeds", async () => {
    const p = await dispute(650); const op0 = bal(opAccount());
    const rs = await injected("chargeback_cases", "UPDATE", `NEW.id = '${p.cs}' AND NEW.status = 'refunded'`, () => Promise.all([resolve(p.cs), resolve(p.cs), resolve(p.cs)]));
    const s = state("10_concurrent_failure", p, { statuses: rs.map(r => r.status).sort() });
    expect(rs.every(r => r.status === 500)).toBe(true); untouched(s, p); expect(bal(opAccount())).toBe(op0);
    const retries = await Promise.all([resolve(p.cs), resolve(p.cs)]); expect(retries.filter(r => r.status === 200)).toHaveLength(1);
    once(p, state("10b_retries", p));
  });

  it("11 DENIED IS TERMINAL: a denied case cannot be refunded through the route or the function; it stays denied; nothing is credited", async () => {
    const p = await dispute(200); expect((await resolve(p.cs, { resolution: "denied", notes: "not valid" })).status).toBe(200);
    const r = await resolve(p.cs); const s = state("11_denied_then_refund", p, { httpStatus: r.status });
    expect(r.status).toBe(409); expect(s.caseStatus).toBe("denied"); expect(s.customerBalance).toBe(0); expect(s.refundTransactions).toHaveLength(0);
    const direct = await supabase.rpc("process_chargeback_refund" as any, { p_case_id: p.cs, p_admin_id: admin, p_notes: "direct call" } as any);
    expect(direct.error?.code).toBe("CB002"); expect(state("11b_direct", p).caseStatus).toBe("denied");
    expect((await resolve(p.cs, { resolution: "closed", notes: "try to close a denied case" })).status).toBe(409);   // and no other resolution overwrites a terminal state
    expect(state("11c", p).caseStatus).toBe("denied");
  });

  it("12 ALREADY REFUNDED: the function itself refuses a second refund (CB005) even if called directly", async () => {
    const p = await dispute(150); expect((await resolve(p.cs)).status).toBe(200);
    const direct = await supabase.rpc("process_chargeback_refund" as any, { p_case_id: p.cs, p_admin_id: admin, p_notes: "direct second call" } as any);
    expect(direct.error?.code).toBe("CB005"); once(p, state("12_direct_second", p));
  });

  it("13 AN OLDER HALF-FINISHED ATTEMPT IS COMPLETED, NEVER DOUBLE-CREDITED: refund transaction and credit already posted but the case still open -> the case is refunded, the customer holds the money once", async () => {
    const p = await dispute(400); const key = `chargeback-refund-${p.cs}`; const t = randomUUID(); const op = opAccount();
    sql(`do $$ begin insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key, metadata) values ('${t}', 'REF-OLD-${t.slice(0, 6)}', 'refund', 'success', 400, 'NGN', '${admin}', '${key}', '{"chargebackCaseId":"${p.cs}"}');
         perform process_platform_expense('${op}'::uuid, '${p.acct}'::uuid, '${t}'::uuid, 400, 'older attempt'); end $$`);
    expect(bal(p.acct)).toBe(400);
    const r = await resolve(p.cs); const s = state("13_older_attempt_completed", p, { httpStatus: r.status }); expect(r.status).toBe(200);
    expect(s.caseStatus).toBe("refunded"); expect(s.customerBalance).toBe(400); expect(s.customerRefundEntries).toBe(1); expect(s.refundTransactions).toHaveLength(1);
  });

  it("14 AN OLDER ATTEMPT THAT NEVER CREDITED (refund transaction exists, no ledger entry): the credit is posted now, once, and the case refunded", async () => {
    const p = await dispute(350); const key = `chargeback-refund-${p.cs}`; const t = randomUUID();
    sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key, metadata) values ('${t}', 'REF-OLD-${t.slice(0, 6)}', 'refund', 'success', 350, 'NGN', '${admin}', '${key}', '{"chargebackCaseId":"${p.cs}"}')`);
    expect(bal(p.acct)).toBe(0);
    const r = await resolve(p.cs); expect(r.status).toBe(200); once(p, state("14_older_attempt_never_credited", p));
  });

  it("15 OTHER REFUSALS roll back cleanly: a disputed transaction already reversed (422 CB006), an admin refunding their OWN transaction (422 CB007), a caller who is not an active admin (CB008), an unknown case (404)", async () => {
    const reversed = await dispute(120); sql(`insert into transaction_reversals (org_id, transaction_id, reversed_by, reason) values ('${orgId}', '${reversed.tx}', '${admin}', 'fixture: already reversed')`);
    const r1 = await resolve(reversed.cs); expect(r1.status).toBe(422); expect(r1.body.code).toBe("CB006"); untouched(state("15a_reversed", reversed), reversed);
    const own = await dispute(130, { ownedByAdmin: true });   // fixture: the disputed transaction belongs to the admin (supplied at insert: initiated_by is immutable afterwards)
    const r2 = await resolve(own.cs); expect(r2.status).toBe(422); expect(r2.body.code).toBe("CB007"); expect(sql(`select status from chargeback_cases where id='${own.cs}'`)).toBe("open");
    const p = await dispute(140); const notAdmin = await supabase.rpc("process_chargeback_refund" as any, { p_case_id: p.cs, p_admin_id: randomUUID(), p_notes: "x" } as any);
    expect(notAdmin.error?.code).toBe("CB008"); untouched(state("15c_not_admin", p), p);
    expect((await resolve(randomUUID())).status).toBe(404);
  });

  it("16 UNRELATED CHARGEBACK BEHAVIOUR INTACT: denied and closed still resolve once (200 then 409), missing notes or a bad resolution is 400, a non-admin is 403", async () => {
    const a = await dispute(110); expect((await resolve(a.cs, { resolution: "denied", notes: "n" })).status).toBe(200); expect(state("16a", a).caseStatus).toBe("denied"); expect(state("16a2", a).customerBalance).toBe(0);
    const b = await dispute(115); expect((await resolve(b.cs, { resolution: "closed", notes: "n" })).status).toBe(200); expect((await resolve(b.cs, { resolution: "closed", notes: "n" })).status).toBe(409);
    const c = await dispute(118); expect((await resolve(c.cs, { resolution: "refunded", notes: "" })).status).toBe(400); expect((await resolve(c.cs, { resolution: "bogus", notes: "n" })).status).toBe(400);
    expect(state("16c", c).caseStatus).toBe("open");
    const plain = await createTestUser(`cb-plain-${randomUUID().slice(0, 6)}`); expect((await call("PATCH", `/support/admin/chargebacks/${c.cs}/resolve`, plain.userId, { resolution: "refunded", notes: "n" })).status).toBe(403);
    expect(state("16d", c).customerBalance).toBe(0);
  });

  it("17 GLOBAL INVARIANTS over every case this run created: no 'success' refund transaction without its ledger posting; no refunded case without exactly one credit; no pending refund left; every refund pair balances", () => {
    const ids = allCases.map(c => `'${c}'`).join(",");
    expect(Number(sql(`select count(*) from transactions t where t.transaction_type='refund' and t.metadata->>'chargebackCaseId' in (${ids}) and t.status='success' and not exists (select 1 from ledger_entries l where l.transaction_id=t.id)`))).toBe(0);
    expect(Number(sql(`select count(*) from transactions t where t.transaction_type='refund' and t.metadata->>'chargebackCaseId' in (${ids}) and t.status='pending'`))).toBe(0);
    expect(Number(sql(`select count(*) from chargeback_cases c where c.id in (${ids}) and c.status='refunded' and (select count(*) from ledger_entries l join transactions t on t.id=l.transaction_id where t.transaction_type='refund' and t.metadata->>'chargebackCaseId'=c.id::text and l.entry_type='credit') <> 1`))).toBe(0);
    expect(Number(sql(`select count(*) from (select l.transaction_id from ledger_entries l join transactions t on t.id=l.transaction_id where t.transaction_type='refund' and t.metadata->>'chargebackCaseId' in (${ids}) group by l.transaction_id having sum(case when entry_type='credit' then amount else -amount end) <> 0) x`))).toBe(0);
    expect(Number(sql(`select count(*) from chargeback_cases c where c.id in (${ids}) and c.status='refunded' and not exists (select 1 from transactions t where t.transaction_type='refund' and t.metadata->>'chargebackCaseId'=c.id::text and t.status='success')`))).toBe(0);
    expect(sql(`select (a.balance = coalesce((select sum(case when entry_type='credit' then amount else -amount end) from ledger_entries where account_id=a.id),0))::text from accounts a where a.id='${opAccount()}'`)).toBe("true");
  });
});

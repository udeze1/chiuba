import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setBalanceViaLedgerSql } from "../helpers/financialFixtures";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { testDb, testDbIf } from "../helpers/targetDb";

// Real-PostgreSQL tests for the transaction-status guard (supabase/migrations/20261031130000_transaction_status_guard.sql; APPLIED to Chiuba-dev 2026-10-31 - header corrected 2026-11-17; here it is applied inside, and removed after, the local scratch copy of Chiuba-dev's pre-guard function layer, `evid_matrix`). Concurrency tests use separate psql sessions so row locks, waits and
// commits are real. Run with ~/chiuba-tools/s1verify/run_matrix.sh. LIVE (needs the local cluster).

const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.R053_MATRIX === "1";
const d = describe.skipIf(!LOCAL);
const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const BASE = ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDbIf(LOCAL, "evid_matrix"), "-v", "ON_ERROR_STOP=1", "-At"];
const tmp = path.join(os.tmpdir(), `guard-${process.pid}`); fs.mkdirSync(tmp, { recursive: true });
let n = 0;
const file = (sql: string) => { const f = path.join(tmp, `g${++n}.sql`); fs.writeFileSync(f, sql); return f; };
type R = { out: string; err: string; code: string };
function run(sql: string): R {
  try { return { out: execFileSync(PSQL, [...BASE, "-f", file(sql)], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim(), err: "", code: "" }; }
  catch (e: any) { const se = String(e.stderr ?? e.message).replace(/\r/g, ""); return { out: String(e.stdout ?? "").trim(), err: se, code: (se.match(/ERROR:\s+(\w{5}):/) ?? [])[1] ?? (se.match(/ERROR:[^\n]*/) ?? [""])[0] }; }
}
/** Runs the script in the background and resolves with the same shape plus wall-clock ms. */
function runAsync(sql: string): Promise<R & { ms: number }> {
  const t0 = Date.now();
  return new Promise(res => {
    const p = spawn(PSQL, [...BASE, "-f", file(sql)]); let out = "", err = "";
    p.stdout.on("data", x => out += x); p.stderr.on("data", x => err += x);
    p.on("close", () => res({ out: out.replace(/\r/g, "").trim(), err: err.replace(/\r/g, ""), code: (err.match(/ERROR:\s+(\w{5}):/) ?? [])[1] ?? "", ms: Date.now() - t0 }));
  });
}
const q = (sql: string) => { const r = run(sql); if (r.err) throw new Error(r.err); return r.out; };
const VERB = `\\set VERBOSITY verbose\n`;

const GUARD = fs.readFileSync(path.join(__dirname, "..", "..", "..", "supabase", "migrations", "20261031130000_transaction_status_guard.sql"), "utf8");
const GUARD_DOWN = fs.readFileSync(path.join(__dirname, "..", "..", "..", "supabase", "proposed", "20261031130000_transaction_status_guard.down.sql"), "utf8");

type World = { u1: string; u2: string; w1: string; w2: string; pool: string; ef: string; g: string };
function world(w1balance = 5000): World {
  const w: World = { u1: randomUUID(), u2: randomUUID(), w1: randomUUID(), w2: randomUUID(), pool: randomUUID(), ef: randomUUID(), g: randomUUID() };
  // accounts are created EMPTY and funded through the real ledger function (helpers/financialFixtures.ts; migration 20261116120000 forbids writing a balance directly)
  const acct = (id: string, owner: string, ot: string, at: string, bal: number) => `insert into accounts (id, account_number, owner_id, owner_type, account_type, account_status, balance) values ('${id}', 'ZZG' || substr(md5('${id}'),1,10), '${owner}', '${ot}', '${at}', 'active', 0);${bal > 0 ? " " + setBalanceViaLedgerSql(id, bal) : ""}`;
  q(`insert into auth.users(id) values ('${w.u1}'), ('${w.u2}');
     insert into public.users (id, phone_number) values ('${w.u1}', '+23470' || floor(random()*1e8)::text), ('${w.u2}', '+23471' || floor(random()*1e8)::text);
     insert into groups (id, name, created_by, contribution_amount, contribution_frequency, start_date, status, current_cycle, current_member_count, max_members, total_cycles_planned) values ('${w.g}', 'ZZ_GUARD_' || substr(md5('${w.g}'),1,6), '${w.u1}', 1000, 'weekly', '2026-12-01', 'active', 1, 2, 5, 5);
     ${acct(w.w1, w.u1, "user", "user_main", w1balance)} ${acct(w.w2, w.u2, "user", "user_main", 100)} ${acct(w.pool, w.g, "group", "group_pool", 5000)} ${acct(w.ef, w.g, "group", "group_emergency_fund", 1000)}`);
  return w;
}
const tx = (type: string, amount: number, by: string, status = "pending", meta = "{}") => { const id = randomUUID(); q(`insert into transactions (id, transaction_type, status, total_amount, initiated_by, metadata) values ('${id}', '${type}', '${status}', ${amount}, '${by}', '${meta}'::jsonb);`); return id; };
const bal = (a: string) => Number(q(`select balance from accounts where id = '${a}'`));
const entries = (t: string) => Number(q(`select count(*) from ledger_entries where transaction_id = '${t}'`));
const status = (t: string) => q(`select status from transactions where id = '${t}'`);
const contribute = (w: World, t: string, sleep = 0, guarded = true) =>
  `${VERB}begin; set local role service_role; select ${guarded ? "public.guarded_process_group_contribution_split" : "public.process_group_contribution_split"}('${w.w1}','${w.pool}','${w.ef}','${t}',1000,970,30,'guard test'); ${sleep ? `select pg_sleep(${sleep});` : ""} commit;`;

d("transaction-status guard (proposal) on real PostgreSQL", () => {
  beforeAll(() => { expect(q("select current_database()")).toBe("evid_matrix"); const r = run(GUARD); expect(r.err).toBe(""); });
  afterAll(() => { run(GUARD_DOWN); });

  it("valid flow is unchanged: guarded contribution on a pending transaction moves exactly what the frozen function moves", () => {
    const a = world(), b = world(); const ta = tx("contribution", 1000, a.u1), tb = tx("contribution", 1000, b.u1);
    expect(run(contribute(a, ta, 0, true)).err).toBe(""); expect(run(contribute(b, tb, 0, false)).err).toBe("");
    for (const [x, t] of [[a, ta], [b, tb]] as const) { expect(entries(t)).toBe(3); expect([bal(x.w1), bal(x.pool), bal(x.ef)]).toEqual([4000, 5970, 1030]); }
  });

  it("DELAYED REQUEST after the reconciler decided FAILED: refused (CG002), no ledger entry, no balance change", () => {
    const w = world(); const t = tx("contribution", 1000, w.u1);
    expect(q(`select public.reconcile_fail_transaction_if_no_ledger('${t}')`)).toBe("failed"); expect(status(t)).toBe("failed");
    const r = run(contribute(w, t)); expect(r.err).toMatch(/CG002|cannot start a money movement/);
    expect(entries(t)).toBe(0); expect([bal(w.w1), bal(w.pool), bal(w.ef)]).toEqual([5000, 5000, 1000]);
  });

  it("HELD FOR MANUAL REVIEW (the reconciliation-required marker) cannot start a movement (CG003)", () => {
    const w = world(); const t = tx("contribution", 1000, w.u1, "pending", '{"requiresManualReview":true,"manualReviewReason":"x"}');
    expect(run(contribute(w, t)).err).toMatch(/CG003|held for manual review/); expect(entries(t)).toBe(0); expect(bal(w.w1)).toBe(5000);
  });

  it("a SUCCESSFUL movement cannot execute again: replay refused (CG004 while still pending, CG002 once marked success), balances move once", () => {
    const w = world(); const t = tx("contribution", 1000, w.u1);
    expect(run(contribute(w, t)).err).toBe("");
    expect(run(contribute(w, t)).err).toMatch(/CG004|already moved/);
    q(`update transactions set status = 'success' where id = '${t}'`);
    expect(run(contribute(w, t)).err).toMatch(/CG002|cannot start a money movement|is a /);
    expect(entries(t)).toBe(3); expect([bal(w.w1), bal(w.pool), bal(w.ef)]).toEqual([4000, 5970, 1030]);
  });

  it("wrong type, missing transaction and 'processing' behave as specified", () => {
    const w = world(); const wrong = tx("transfer", 1000, w.u1);
    expect(run(contribute(w, wrong)).err).toMatch(/CG002|cannot start a money movement|is a /);
    expect(run(contribute(w, randomUUID())).err).toMatch(/CG001|not found/);
    const proc = tx("contribution", 1000, w.u1, "processing"); expect(run(contribute(w, proc)).err).toBe(""); expect(entries(proc)).toBe(3);
  });

  it("SIMULTANEOUS identical requests: exactly one executes, the other waits for the lock and is refused (CG004); money moved once", async () => {
    const w = world(); const t = tx("contribution", 1000, w.u1);
    const first = runAsync(contribute(w, t, 2));              // holds the transaction lock for 2 s after moving the money
    await new Promise(r => setTimeout(r, 700));
    const second = await runAsync(contribute(w, t));          // must BLOCK on the row lock, then see the ledger entries
    const f = await first;
    expect(f.err).toBe(""); expect(second.err).toMatch(/CG004|already moved/);
    expect(second.ms).toBeGreaterThan(1000);                   // it really waited behind the first (a check-then-act race would have returned at once)
    expect(entries(t)).toBe(3); expect([bal(w.w1), bal(w.pool), bal(w.ef)]).toEqual([4000, 5970, 1030]);
  }, 60_000);

  it("RECONCILER decides first, a delayed request arrives while the decision is still uncommitted: the request waits, then is refused", async () => {
    const w = world(); const t = tx("contribution", 1000, w.u1);
    const rec = runAsync(`begin; select public.reconcile_fail_transaction_if_no_ledger('${t}'); select pg_sleep(2); commit;`);
    await new Promise(r => setTimeout(r, 700));
    const late = await runAsync(contribute(w, t));
    expect((await rec).out).toContain("failed"); expect(late.err).toMatch(/CG002/); expect(late.ms).toBeGreaterThan(1000);
    expect(entries(t)).toBe(0); expect(status(t)).toBe("failed"); expect(bal(w.w1)).toBe(5000);
  }, 60_000);

  it("MOVEMENT first, reconciler arrives while it is in flight: the reconciler waits, re-reads the ledger under the lock and REFUSES to mark failed ('has_ledger')", async () => {
    const w = world(); const t = tx("contribution", 1000, w.u1);
    const mv = runAsync(contribute(w, t, 2));
    await new Promise(r => setTimeout(r, 700));
    const rec = await runAsync(`select public.reconcile_fail_transaction_if_no_ledger('${t}');`);
    expect((await mv).err).toBe(""); expect(rec.out).toBe("has_ledger"); expect(rec.ms).toBeGreaterThan(1000);
    expect(status(t)).toBe("pending"); expect(entries(t)).toBe(3);   // left for the ledger-decides settlement, which will mark it success
  }, 60_000);

  it("STATE CHANGE between request creation and execution (pending -> failed by an operator) is honoured", () => {
    const w = world(); const t = tx("contribution", 1000, w.u1); q(`update transactions set status = 'failed' where id = '${t}'`);
    expect(run(contribute(w, t)).err).toMatch(/CG002|cannot start a money movement|is a /); expect(entries(t)).toBe(0);
  });

  it("ROLLBACK: a movement refused by the frozen function (insufficient funds) leaves no entry and the transaction still open; a retry with funds succeeds exactly once", () => {
    const w = world(500); const t = tx("contribution", 1000, w.u1);
    expect(run(contribute(w, t)).err).toMatch(/Insufficient funds/); expect(entries(t)).toBe(0); expect(status(t)).toBe("pending"); expect(bal(w.w1)).toBe(500);
    q(setBalanceViaLedgerSql(w.w1, 5000));                 // scratch only: top-up for the retry (posted through the ledger)
    expect(run(contribute(w, t)).err).toBe(""); expect(entries(t)).toBe(3);
  });

  it("the other three guarded wrappers refuse failed/duplicate and accept a valid open transaction (transfer, payout, Emergency Fund repayment)", () => {
    const w = world();
    const tt = tx("transfer", 200, w.u1);
    expect(run(`begin; set local role service_role; select public.guarded_process_wallet_transfer('${w.w1}','${w.w2}','${tt}',200,'g'); commit;`).err).toBe("");
    expect(run(`begin; set local role service_role; select public.guarded_process_wallet_transfer('${w.w1}','${w.w2}','${tt}',200,'g'); commit;`).err).toMatch(/CG004|already moved/);
    // the transfer primitive also moves payouts without debts, Emergency Fund cover and suspense resolutions: any transaction type is allowed, the status rules still apply
    const tpay = tx("payout", 100, w.u1), tefd = tx("emergency_fund_disbursement", 100, w.u1);
    expect(run(`begin; set local role service_role; select public.guarded_process_wallet_transfer('${w.pool}','${w.w2}','${tpay}',100,'g'); commit;`).err).toBe("");
    expect(run(`begin; set local role service_role; select public.guarded_process_wallet_transfer('${w.ef}','${w.pool}','${tefd}',100,'g'); commit;`).err).toBe("");
    const tf = tx("transfer", 200, w.u1, "failed");
    expect(run(`begin; set local role service_role; select public.guarded_process_wallet_transfer('${w.w1}','${w.w2}','${tf}',200,'g'); commit;`).err).toMatch(/CG002|cannot start a money movement|is a /);
    const tp = tx("payout", 1500, w.u1, "failed");
    expect(run(`begin; set local role service_role; select public.guarded_process_group_payout_with_debt_repayment('${w.pool}','${w.w2}','${w.ef}','${tp}',1500,ARRAY[]::uuid[],'g'); commit;`).err).toMatch(/CG002|cannot start a money movement|is a /);
    const tp2 = tx("payout", 1500, w.u1);
    expect(run(`begin; set local role service_role; select public.guarded_process_group_payout_with_debt_repayment('${w.pool}','${w.w2}','${w.ef}','${tp2}',1500,ARRAY[]::uuid[],'g'); commit;`).err).toBe("");
    const te = tx("emergency_fund_repayment", 100, w.u2, "failed");
    expect(run(`begin; set local role service_role; select public.guarded_process_emergency_fund_debt_voluntary_repayment('${w.w2}','${w.ef}','${te}','${randomUUID()}',100,'g'); commit;`).err).toMatch(/CG002|cannot start a money movement|is a /);
  });

  it("API roles cannot call any guard function; service_role can", () => {
    const fns = ["guard_transaction_for_movement(uuid,text)", "guarded_process_group_contribution_split(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text)", "guarded_process_wallet_transfer(uuid,uuid,uuid,numeric,text)", "guarded_process_group_payout_with_debt_repayment(uuid,uuid,uuid,uuid,numeric,uuid[],text)", "guarded_process_emergency_fund_debt_voluntary_repayment(uuid,uuid,uuid,uuid,numeric,text)", "reconcile_fail_transaction_if_no_ledger(uuid)"];
    for (const f of fns) expect(q(`select has_function_privilege('anon','public.${f}','EXECUTE')::text || ',' || has_function_privilege('authenticated','public.${f}','EXECUTE')::text || ',' || has_function_privilege('service_role','public.${f}','EXECUTE')::text`)).toBe("false,false,true");
  });

  it("the frozen functions are untouched by the proposal (bodies identical before and after, rollback removes only the six new functions)", () => {
    const frozen = "'process_group_contribution_split','process_wallet_transfer','process_group_payout_with_debt_repayment','process_emergency_fund_debt_voluntary_repayment','process_ledger_credit','process_ledger_debit'";
    const digest = () => q(`select md5(string_agg(md5(prosrc) || coalesce(proacl::text,''), ',' order by proname)) from pg_proc where pronamespace='public'::regnamespace and proname in (${frozen})`);
    const before = digest(); expect(run(GUARD_DOWN).err).toBe(""); expect(digest()).toBe(before);
    expect(Number(q("select count(*) from pg_proc where proname like 'guarded_%' or proname in ('guard_transaction_for_movement','reconcile_fail_transaction_if_no_ledger')"))).toBe(0);
    expect(run(GUARD).err).toBe(""); expect(digest()).toBe(before);
  });
});

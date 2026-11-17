import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setBalanceViaLedgerSql } from "../helpers/financialFixtures";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { testDb, testDbIf } from "../helpers/targetDb";

// Real-PostgreSQL tests for the movement_key unique index and the report-only repeated-movement check
// (supabase/migrations/20261031140000_ledger_movement_key.sql) on the local copy of Chiuba-dev's function layer. Run with ~/chiuba-tools/s1verify/run_matrix.sh.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.R053_MATRIX === "1";
const d = describe.skipIf(!LOCAL);
const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const BASE = ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDbIf(LOCAL, "evid_matrix"), "-v", "ON_ERROR_STOP=1", "-At"];
const tmp = path.join(os.tmpdir(), `mk-${process.pid}`); fs.mkdirSync(tmp, { recursive: true });
let n = 0;
function run(sql: string): { out: string; err: string } {
  const f = path.join(tmp, `m${++n}.sql`); fs.writeFileSync(f, sql);
  try { return { out: execFileSync(PSQL, [...BASE, "-f", f], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim(), err: "" }; }
  catch (e: any) { return { out: String(e.stdout ?? "").trim(), err: String(e.stderr ?? e.message).replace(/\r/g, "") }; }
}
const q = (sql: string) => { const r = run(sql); if (r.err) throw new Error(r.err); return r.out; };
const MIG = fs.readFileSync(path.join(__dirname, "..", "..", "..", "supabase", "migrations", "20261031140000_ledger_movement_key.sql"), "utf8");
const DOWN = fs.readFileSync(path.join(__dirname, "..", "..", "..", "supabase", "proposed", "20261031140000_ledger_movement_key.down.sql"), "utf8");
const svc = (sql: string) => run(`begin; set local role service_role; ${sql} commit;`);

function world() {
  const w = { u1: randomUUID(), u2: randomUUID(), w1: randomUUID(), w2: randomUUID(), pool: randomUUID(), ef: randomUUID(), g: randomUUID(), op: randomUUID() };
  // accounts are created EMPTY and funded through the real ledger function (helpers/financialFixtures.ts; migration 20261116120000 forbids writing a balance directly)
  const acct = (id: string, owner: string | null, ot: string, at: string, bal: number) => `insert into accounts (id, account_number, owner_id, owner_type, account_type, account_status, balance) values ('${id}', 'ZZK' || substr(md5('${id}'),1,10), ${owner ? `'${owner}'` : "null"}, '${ot}', '${at}', 'active', 0);${bal > 0 ? " " + setBalanceViaLedgerSql(id, bal) : ""}`;
  q(`insert into auth.users(id) values ('${w.u1}'), ('${w.u2}');
     insert into public.users (id, phone_number) values ('${w.u1}', '+23460' || floor(random()*1e8)::text), ('${w.u2}', '+23461' || floor(random()*1e8)::text);
     insert into groups (id, name, created_by, contribution_amount, contribution_frequency, start_date, status, current_cycle, current_member_count, max_members, total_cycles_planned) values ('${w.g}', 'ZZ_KEY_' || substr(md5('${w.g}'),1,6), '${w.u1}', 1000, 'weekly', '2026-12-01', 'active', 1, 2, 5, 5);
     ${acct(w.w1, w.u1, "user", "user_main", 9000)} ${acct(w.w2, w.u2, "user", "user_main", 100)} ${acct(w.pool, w.g, "group", "group_pool", 5000)} ${acct(w.ef, w.g, "group", "group_emergency_fund", 1000)} ${acct(w.op, null, "system", "chiuba_operating", 0)}`);
  return w;
}
const tx = (type: string, amount: number, by: string) => { const id = randomUUID(); q(`insert into transactions (id, transaction_type, status, total_amount, initiated_by) values ('${id}', '${type}', 'pending', ${amount}, '${by}');`); return id; };
const bal = (a: string) => Number(q(`select balance from accounts where id='${a}'`));
const cnt = (t: string) => Number(q(`select count(*) from ledger_entries where transaction_id='${t}'`));
const credit = (acct: string, t: string, amt: number, meta: string) => svc(`select public.process_ledger_credit('${acct}','${t}',${amt},'k',null,null,'${meta}'::jsonb);`);

d("ledger movement_key and repeated-movement report (real PostgreSQL)", () => {
  beforeAll(() => { expect(run(MIG).err).toBe(""); });
  afterAll(() => { run(DOWN); });

  it("the same keyed movement twice: the second is refused atomically (unique violation), balance and entries unchanged", () => {
    const w = world(); const t = tx("deposit", 100, w.u1); const meta = '{"movement_key":"mfb_mirror:deposit_received:X"}';
    expect(credit(w.pool, t, 100, meta).err).toBe(""); const b1 = bal(w.pool), c1 = cnt(t);
    const r = credit(w.pool, t, 100, meta);
    expect(r.err).toMatch(/ledger_entries_movement_key_uniq|duplicate key/); expect(bal(w.pool)).toBe(b1); expect(cnt(t)).toBe(c1);
  });

  it("legitimate repeats are NOT blocked: no key (multi-step transaction), a different key, or the same key on another account / the other direction", () => {
    const w = world(); const t = tx("withdrawal", 100, w.u1);
    expect(credit(w.pool, t, 10, "{}").err).toBe(""); expect(credit(w.pool, t, 10, "{}").err).toBe("");
    expect(credit(w.pool, t, 10, '{"movement_key":"k1"}').err).toBe(""); expect(credit(w.pool, t, 10, '{"movement_key":"k2"}').err).toBe("");
    expect(credit(w.ef, t, 10, '{"movement_key":"k1"}').err).toBe("");
    expect(svc(`select public.process_ledger_debit('${w.pool}','${t}',10,'k',null,null,'{"movement_key":"k1"}'::jsonb);`).err).toBe("");
    expect(cnt(t)).toBe(6);
  });

  it("every existing money movement is unaffected (they write no key): contribution split, transfer, payout, fee charge, platform expense", () => {
    const w = world();
    const t1 = tx("contribution", 1000, w.u1); expect(svc(`select public.process_group_contribution_split('${w.w1}','${w.pool}','${w.ef}','${t1}',1000,970,30,'k');`).err).toBe(""); expect(cnt(t1)).toBe(3);
    const t2 = tx("transfer", 200, w.u1); expect(svc(`select public.process_wallet_transfer('${w.w1}','${w.w2}','${t2}',200,'k');`).err).toBe(""); expect(cnt(t2)).toBe(2);
    const t3 = tx("payout", 500, w.u1); expect(svc(`select * from public.process_group_payout_with_debt_repayment('${w.pool}','${w.w2}','${w.ef}','${t3}',500,ARRAY[]::uuid[],'k');`).err).toBe(""); expect(cnt(t3)).toBe(2);
    const t4 = tx("fee", 50, w.u1); expect(svc(`select * from public.process_platform_fee_charge('${w.w1}','${w.op}','${t4}',50,'k');`).err).toBe(""); expect(cnt(t4)).toBe(2);
    const t5 = tx("reward", 20, w.u1); expect(svc(`select * from public.process_platform_expense('${w.op}','${w.w2}','${t5}',20,'k');`).err).toBe(""); expect(cnt(t5)).toBe(2);
    expect(q(`select count(*) from ledger_entries where metadata ? 'movement_key' and transaction_id in ('${t1}','${t2}','${t3}','${t4}','${t5}')`)).toBe("0");
  });

  it("retries under concurrency: two simultaneous identical keyed requests produce exactly one entry", async () => {
    const w = world(); const t = tx("deposit", 100, w.u1); const meta = '{"movement_key":"race:1"}';
    const one = () => new Promise<string>(res => {
      const f = path.join(tmp, `c${++n}.sql`);
      fs.writeFileSync(f, `begin; set local role service_role; select public.process_ledger_credit('${w.pool}','${t}',100,'k',null,null,'${meta}'::jsonb); commit;`);
      const p = spawn(PSQL, [...BASE, "-f", f]); let e = ""; p.stderr.on("data", (x: Buffer) => { e += x; }); p.on("close", () => res(e));
    });
    const [a, b] = await Promise.all([one(), one()]);
    expect([a, b].filter(x => x === "").length).toBe(1); expect(cnt(t)).toBe(1); expect(bal(w.pool)).toBe(5100);
  }, 60_000);

  it("the report lists repeated groups, flags nothing known for new ones, is read-only and service_role-only", () => {
    const w = world(); const t = tx("withdrawal", 100, w.u1);
    credit(w.pool, t, 10, "{}"); credit(w.pool, t, 10, "{}");
    const before = q("select count(*) from ledger_entries");
    const r = svc(`select transaction_id, entries, known_historic_case from public.report_repeated_ledger_movements() where transaction_id = '${t}';`);
    expect(r.out).toContain(`${t}|2|f`); expect(q("select count(*) from ledger_entries")).toBe(before);
    expect(q("select has_function_privilege('anon','public.report_repeated_ledger_movements()','EXECUTE')::text || has_function_privilege('authenticated','public.report_repeated_ledger_movements()','EXECUTE')::text || has_function_privilege('service_role','public.report_repeated_ledger_movements()','EXECUTE')::text")).toBe("falsefalsetrue");
  });

  it("rollback removes only the index and the function; applying again works", () => {
    expect(run(DOWN).err).toBe("");
    expect(q("select count(*) from pg_indexes where indexname='ledger_entries_movement_key_uniq'")).toBe("0");
    expect(q("select count(*) from pg_proc where proname='report_repeated_ledger_movements'")).toBe("0");
    expect(run(MIG).err).toBe("");
    expect(q("select count(*) from pg_indexes where indexname='ledger_entries_movement_key_uniq'")).toBe("1");
  });
});

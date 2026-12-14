import { describe, it, expect, beforeAll } from "vitest";
import os from "node:os";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";

// D-S1-02 on a REAL local PostgreSQL with truly parallel sessions. A fresh database is built with the repository's own build script (prerequisites + baseline + later migrations, which includes
// 20261106110000), then many sessions race to make the FIRST debit of the SAME transaction, and a late debit races a closure. Local engine ONLY (127.0.0.1:54350); never Chiuba-dev.
const BIN = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin"); const EXE = process.platform === "win32" ? ".exe" : "";
const PSQL = path.join(BIN, "psql" + EXE);
const SCRIPT = path.join(__dirname, "..", "..", "scripts", "build-fresh-database.sh");
const DB = "fb_first_debit"; const BASE = ["-h", "127.0.0.1", "-p", "54350", "-U", "postgres", "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"];
const run = (sql: string, db = DB) => execFileSync(PSQL, [...BASE, "-d", db, "-c", sql], { encoding: "utf8" }).trim();
const session = (sql: string) => new Promise<{ ok: boolean; err: string }>(res => execFile(PSQL, [...BASE, "-v", "VERBOSITY=verbose", "-d", DB, "-c", sql], (e, _o, se) => res({ ok: !e, err: String(se) })));
const U = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", ACC = "cccccccc-cccc-4ccc-8ccc-00000000000a";
let n = 0; const tid = () => `22222222-2222-4222-8222-${String(++n + Date.now() % 100000).padStart(12, "0")}`;
const newTx = (type: string) => { const id = tid(); run(`insert into public.transactions(id,transaction_type,total_amount,status) values ('${id}','${type}',100000,'pending')`); return id; };
const debit = (tx: string, amount = 100000) => `set role service_role; select * from public.guarded_process_ledger_debit_first('${ACC}'::uuid,'${tx}'::uuid,${amount}::numeric,'race',null,'x','{}'::jsonb)`;
const bal = () => Number(run(`select balance from public.accounts where id='${ACC}'`));
const entries = (tx: string) => Number(run(`select count(*) from public.ledger_entries where transaction_id='${tx}'`));

beforeAll(() => {
  if (process.env.VFD_MOCK_MODE !== "true") throw new Error("VFD_MOCK_MODE must be true");
  const exists = execFileSync(PSQL, [...BASE, "-d", "postgres", "-c", `select count(*) from pg_database where datname='${DB}'`], { encoding: "utf8" }).trim();
  if (exists === "0") execFileSync("bash", [SCRIPT, DB, "54350"], { env: { ...process.env, PATH: `${BIN}${path.delimiter}${process.env.PATH}` }, stdio: "pipe" });
  if (run("select count(*) from pg_proc where proname='guarded_process_ledger_debit_first'") !== "1") throw new Error("the build did not install the guarded first-debit function");
  if (run(`select count(*) from public.accounts where id='${ACC}'`) === "0") {
    run(`insert into auth.users(id,email) values ('${U}','a@chiuba.test'); insert into public.users(id,phone_number,email) values ('${U}','+2340000000001','a@chiuba.test'); insert into public.accounts(id,owner_id,owner_type,account_type,account_number) values ('${ACC}','${U}','user','user_main','2300000001')`);
    const f = tid(); run(`insert into public.transactions(id,transaction_type,total_amount,status) values ('${f}','deposit',100000000,'success')`); run(`select * from public.process_ledger_credit('${ACC}'::uuid,'${f}'::uuid,100000000::numeric,'fund')`);
  }
}, 240_000);

describe("first-debit guard under real concurrency (native PostgreSQL)", () => {
  it("8 parallel sessions debiting the SAME withdrawal: exactly ONE debit commits, the others are refused (CG004), the customer is debited once", async () => {
    const tx = newTx("withdrawal"); const before = bal();
    const rs = await Promise.all(Array.from({ length: 8 }, () => session(debit(tx))));
    expect(rs.filter(r => r.ok)).toHaveLength(1);
    for (const r of rs.filter(x => !x.ok)) expect(r.err).toMatch(/CG004|already moved money/);
    expect(entries(tx)).toBe(1); expect(bal()).toBe(before - 100000);
  }, 120_000);

  it("a delayed debit racing the closure of the transaction cannot debit after the closure", async () => {
    const tx = newTx("bill"); const before = bal();
    const close = session(`update public.transactions set status='failed' where id='${tx}'`);
    const late = await Promise.all(Array.from({ length: 4 }, () => session(debit(tx))));
    await close;
    const status = run(`select status from public.transactions where id='${tx}'`); const moved = entries(tx);
    // either the debit won the lock first (then there is exactly one entry and the closure came after it) or the closure won (then there is none): never a debit on a closed transaction without having been first
    expect(["failed"]).toContain(status);
    expect(moved === 0 || moved === 1).toBe(true);
    expect(bal()).toBe(before - 100000 * moved);
    if (moved === 0) for (const r of late) expect(r.ok).toBe(false);
  }, 120_000);

  it("different transactions are not serialised against each other: 8 parallel withdrawals all succeed once each", async () => {
    const txs = Array.from({ length: 8 }, () => newTx("airtime")); const before = bal();
    const rs = await Promise.all(txs.map(t => session(debit(t, 10000))));
    expect(rs.every(r => r.ok)).toBe(true); expect(bal()).toBe(before - 80000);
    for (const t of txs) expect(entries(t)).toBe(1);
  }, 120_000);

  it("the ledger totals still agree with the balance after the races (no lost or double debit)", () => {
    const net = Number(run(`select coalesce(sum(case when entry_type::text='credit' then amount else -amount end),0) from public.ledger_entries where account_id='${ACC}'`));
    expect(net).toBe(bal());
  });
});

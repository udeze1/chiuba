import { describe, it, expect, afterAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";

// D-S1-02 / D-S1-06 launch protection: the FIRST debit of a withdrawal / airtime / data / bill must be refused by the database when its transaction is unknown, of another kind, closed, held for review,
// or has already moved money. Real PostgreSQL engine (PGlite) on a database built from the baseline plus the migration; the backend calls it as service_role only.
const ROOT = path.join(__dirname, "..", "..", "..", "supabase");
const BASELINE = fs.readdirSync(path.join(ROOT, "baseline")).filter(f => /^chiuba_schema_baseline_.*\.sql$/.test(f)).sort().pop()!;
const MIG = path.join(ROOT, "migrations", "20261106110000_guarded_first_debit.sql");
const U = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", ACC = "cccccccc-cccc-4ccc-8ccc-00000000000a";
let n = 0; const tid = () => `11111111-1111-4111-8111-${String(++n).padStart(12, "0")}`;

let db: PGlite;
afterAll(async () => { await db?.close(); });
const svc = async <T>(fn: () => Promise<T>) => { await db.exec("SET ROLE service_role"); try { return await fn(); } finally { await db.exec("RESET ROLE"); } };
const newTx = async (type: string, status = "pending", meta: object = {}) => { const id = tid(); await db.query("insert into public.transactions(id,transaction_type,total_amount,status,metadata) values ($1,$2,100000,$3::transaction_status,$4::jsonb)", [id, type, status, JSON.stringify(meta)]); return id; };
const debit = (txId: string, amount = 100000) => svc(async () => { try { return { ok: true as const, rows: (await db.query<any>("select * from public.guarded_process_ledger_debit_first($1::uuid,$2::uuid,$3::numeric,'test',null,'x','{}'::jsonb)", [ACC, txId, amount])).rows }; } catch (e) { const er = e as { code?: string; message: string }; return { ok: false as const, code: er.code, message: er.message }; } });
const balance = async () => Number((await db.query<any>("select balance from public.accounts where id=$1", [ACC])).rows[0].balance);
const entries = async (txId: string) => (await db.query<any>("select count(*)::int n from public.ledger_entries where transaction_id=$1", [txId])).rows[0].n;

describe("guarded_process_ledger_debit_first on a real engine", () => {
  it("builds from baseline + migration, with a funded wallet", async () => {
    db = new PGlite({ extensions: { pgcrypto, uuid_ossp } });
    await db.exec(fs.readFileSync(path.join(ROOT, "baseline", "fresh_database_prerequisites.sql"), "utf8"));
    await db.exec(fs.readFileSync(path.join(ROOT, "baseline", BASELINE), "utf8"));
    await db.exec(fs.readFileSync(MIG, "utf8"));
    await db.exec(`insert into auth.users(id,email) values ('${U}','a@chiuba.test'); insert into public.users(id,phone_number,email) values ('${U}','+2340000000001','a@chiuba.test');
      insert into public.accounts(id,owner_id,owner_type,account_type,account_number) values ('${ACC}','${U}','user','user_main','2300000001')`);
    const fund = await newTx("deposit", "success");
    await svc(() => db.query("select * from public.process_ledger_credit($1::uuid,$2::uuid,1000000::numeric,'fund')", [ACC, fund]));
    expect(await balance()).toBe(1_000_000);
  }, 120_000);

  it("the normal first debit works for each outward kind, exactly once, and the ledger and balance agree", async () => {
    for (const type of ["withdrawal", "airtime", "data", "bill"]) {
      const t = await newTx(type); const before = await balance();
      const r = await debit(t); expect(r.ok, type).toBe(true);
      expect(await balance(), type).toBe(before - 100000); expect(await entries(t), type).toBe(1);
    }
  });

  it("REPLAY / duplicate: a second first-debit on the same transaction is refused (CG004) and nothing is debited again", async () => {
    const t = await newTx("withdrawal"); expect((await debit(t)).ok).toBe(true);
    const before = await balance(); const again = await debit(t);
    expect(again).toMatchObject({ ok: false, code: "CG004" }); expect(await balance()).toBe(before); expect(await entries(t)).toBe(1);
  });

  it("LATE debit after the transaction was closed (failed or reversed) is refused (CG002): the customer is not debited", async () => {
    for (const status of ["failed", "reversed", "success"]) {
      const t = await newTx("bill", status); const before = await balance();
      expect(await debit(t), status).toMatchObject({ ok: false, code: "CG002" }); expect(await balance(), status).toBe(before); expect(await entries(t), status).toBe(0);
    }
  });

  it("the sequence 'request is closed as failed, then a delayed debit arrives' cannot debit", async () => {
    const t = await newTx("airtime"); await db.query("update public.transactions set status='failed' where id=$1", [t]);   // what closeAsFailedUnlessMoved does
    const before = await balance(); expect(await debit(t)).toMatchObject({ ok: false, code: "CG002" }); expect(await balance()).toBe(before);
  });

  it("a transaction held for manual review is refused (CG003)", async () => {
    const t = await newTx("withdrawal", "pending", { requiresManualReview: true }); const before = await balance();
    expect(await debit(t)).toMatchObject({ ok: false, code: "CG003" }); expect(await balance()).toBe(before);
  });

  it("only outward payments may start with this debit: a transfer, deposit or fee transaction is refused (CG002); an unknown id is CG001", async () => {
    for (const type of ["transfer", "deposit", "fee", "contribution", "payout", "reversal"]) { const t = await newTx(type); expect(await debit(t), type).toMatchObject({ ok: false, code: "CG002" }); expect(await entries(t), type).toBe(0); }
    expect(await debit("99999999-9999-4999-8999-999999999999")).toMatchObject({ ok: false, code: "CG001" });
  });

  it("insufficient funds is still refused with the database's own message, and the transaction stays untouched (no entry)", async () => {
    const t = await newTx("withdrawal"); const before = await balance();
    const r = await debit(t, before + 1); expect(r.ok).toBe(false); expect((r as any).message).toMatch(/Insufficient funds/);
    expect(await balance()).toBe(before); expect(await entries(t)).toBe(0);
    expect((await debit(t, 100000)).ok).toBe(true);   // a smaller debit on the same open transaction is still allowed (nothing moved before)
  });

  it("is executable by the backend only; the unguarded process_ledger_debit is unchanged and still works", async () => {
    const p = (await db.query<any>("select has_function_privilege('service_role',p.oid,'EXECUTE') s, has_function_privilege('anon',p.oid,'EXECUTE') a, has_function_privilege('authenticated',p.oid,'EXECUTE') u, p.prosecdef d, p.proconfig::text cfg from pg_proc p where p.proname='guarded_process_ledger_debit_first'")).rows[0];
    expect(p).toMatchObject({ s: true, a: false, u: false, d: true }); expect(p.cfg).toMatch(/search_path/);
    const t = await newTx("deposit", "success"); const before = await balance();
    await svc(() => db.query("select * from public.process_ledger_debit($1::uuid,$2::uuid,1000::numeric,'unguarded')", [ACC, t])); expect(await balance()).toBe(before - 1000);
  });
});

describe("the backend switches only the first-debit call sites (source guard)", () => {
  const src = (f: string) => fs.readFileSync(path.join(__dirname, "..", "..", "src", f), "utf8");
  it("withdrawal route, utilities (airtime / data / bill) and withdrawal release pass firstMovementGuard; the flag selects the guarded RPC", () => {
    for (const f of ["routes/wallet.ts", "routes/utilities.ts", "lib/withdrawalRelease.ts"]) expect(src(f), f).toMatch(/firstMovementGuard: true/);
    const ledger = src("lib/ledger.ts"); expect(ledger).toMatch(/firstMovementGuard \? "guarded_process_ledger_debit_first" : "process_ledger_debit"/);
    expect((src("routes/utilities.ts").match(/firstMovementGuard: true/g) ?? []).length).toBe(1);   // the single shared utilities debit
  });
  it("reversal credits and fees are not guarded (they legitimately follow existing entries): no other call site sets the flag", () => {
    const hits = ["lib/outwardPayments.ts", "lib/strandedTransactionRecovery.ts", "lib/treasury.ts", "routes/admin.ts", "lib/feeReversal.ts"].filter(f => /firstMovementGuard/.test(src(f)));
    expect(hits).toEqual([]);
  });
});

describe("debitAccount behaviour (unit, mocked database client)", () => {
  it("calls the guarded RPC only when asked, keeps 'Insufficient funds', and keeps the database code on other errors", async () => {
    vi.resetModules(); const calls: string[] = []; let reply: any = { data: [{ balance_before: 10, balance_after: 5, entry_id: "e" }], error: null };
    vi.doMock("../../src/lib/supabase", () => ({ supabase: { rpc: async (name: string) => { calls.push(name); return reply; } } }));
    const { debitAccount } = await import("../../src/lib/ledger");
    const base = { accountId: "a", transactionId: "t", amount: 5 };
    await debitAccount(base); await debitAccount({ ...base, firstMovementGuard: true });
    expect(calls).toEqual(["process_ledger_debit", "guarded_process_ledger_debit_first"]);
    reply = { data: null, error: { message: "Insufficient funds: balance 1", code: "P0001" } }; await expect(debitAccount({ ...base, firstMovementGuard: true })).rejects.toThrow(/^Insufficient funds$/);
    reply = { data: null, error: { message: "transaction t already moved money", code: "CG004" } };
    await expect(debitAccount({ ...base, firstMovementGuard: true })).rejects.toMatchObject({ message: expect.stringMatching(/^Ledger debit failed: .*already moved money/), dbCode: "CG004" });
    vi.doUnmock("../../src/lib/supabase");
  });
});

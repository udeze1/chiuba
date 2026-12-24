import { describe, it, expect, vi, beforeAll } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync, execFile } from "node:child_process";
import { promisify } from "node:util";
import os from "node:os";
import path from "node:path";

import { createTestUser } from "../helpers/testUser";
import { setBalanceViaLedgerSql } from "../helpers/financialFixtures";
import { testDb } from "../helpers/targetDb";

// SUPERSEDED BY atomic-posting-v2.live.test.ts (Day 73, W0-A). This file tests the v1 functions (migration 20261120120000, 62 cases, passed Day 20). It is kept as historical evidence. Do NOT run it against a database that carries v2
// (20261125100000): v2 deliberately refuses what this file's fixtures do (random original ids, keys not bound to the original, arbitrary account ids), so most of these cases would fail by design.
// OW-92 (Day 20): the atomic posting functions (migration 20261120120000) proved against a real disposable PostgreSQL by ACTUAL ledger entries and balances, never only by returned statuses.
// Every shape: success, posting failure, insufficient funds (debit shapes), failure AFTER posting but before the success transition (injected), rollback, retry, duplicate, concurrent identical, concurrent conflicting, invalid key.
// Plus: the referral reward reopen, the existing outward-payment key paths, and (guard describe) direct successful INSERT and status update without ledger evidence. NOT Chiuba-dev; no provider is ever called.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "");
const d = describe.skipIf(!LOCAL);
const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const ARGS = (q: string) => ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-c", q];
const sql = (q: string): string => execFileSync(PSQL, ARGS(q), { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim();
const sqlFails = (q: string): string => { try { sql(q); return ""; } catch (e) { return String((e as { stderr?: unknown }).stderr ?? e); } };
const pexec = promisify(execFile);
const sqlAsync = async (q: string): Promise<string> => (await pexec(PSQL, ARGS(q), { encoding: "utf8" })).stdout.replace(/\r/g, "").trim();
const proposed = (f: string) => path.resolve(process.cwd(), "..", "supabase", "proposed", f);
const runFile = (f: string) => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-q", "-v", "ON_ERROR_STOP=1", "-f", proposed(f)], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

let OP = ""; let SUSP = ""; const lit = (s: string) => `'${s}'`;
const bal = (a: string) => Number(sql(`select balance from accounts where id='${a}'`));
const rowsFor = (k: string) => Number(sql(`select count(*) from transactions where idempotency_key='${k}'`));
const txOf = (k: string) => sql(`select id from transactions where idempotency_key='${k}'`);
const entriesOf = (tx: string) => Number(sql(`select count(*) from ledger_entries where transaction_id='${tx}'`));
const statusOf = (k: string) => sql(`select status from transactions where idempotency_key='${k}'`);
const ledgerTotal = (accts: string[]) => Number(sql(`select count(*) from ledger_entries where account_id in (${accts.map(lit).join(",")})`));
const signed = (tx: string) => Number(sql(`select coalesce(sum(case when entry_type='credit' then amount else -amount end),0) from ledger_entries where transaction_id='${tx}'`));
async function funded(amount: number) { const u = await createTestUser(`ap-${randomUUID().slice(0, 6)}`); const acct = sql(`select id from accounts where owner_id='${u.userId}' and account_type='user_main' limit 1`); sql(setBalanceViaLedgerSql(acct, amount)); return { user: u.userId, acct }; }
async function injectFailOnSuccess(prefix: string, run: () => Promise<void>) {
  const n = `zz_inject_${randomUUID().slice(0, 8)}`;
  sql(`create function public.${n}() returns trigger language plpgsql as $f$ begin raise exception 'injected failure after posting (${n})' using errcode = 'P0001'; end $f$; create trigger ${n} before update on public.transactions for each row when (new.status = 'success' and old.status <> 'success' and new.idempotency_key like '${prefix}%') execute function public.${n}();`);
  try { await run(); } finally { sql(`drop trigger if exists ${n} on public.transactions; drop function if exists public.${n}();`); }
}

type F = { user: string; acct: string };
type Shape = {
  name: string; type: string; prefix: string; amount: number; entries: number;
  call: (key: string, amount: number, f: F, mainAcct?: string, user?: string) => string;
  delta: (a: number) => { acct: number; op: number; susp: number };
  insufficient?: (key: string, f: F) => string;                 // a call that must fail for lack of funds
};

const shapes: Shape[] = [
  { name: "post_fee_charge (sites 2, 4, 6: fee)", type: "fee", prefix: "outward-fee", amount: 100, entries: 2,
    call: (k, a, f, m) => `select transaction_id||'|'||outcome from post_fee_charge('${m ?? f.acct}','${OP}','${f.user}',${a},'${k}','test fee','{"reason":"test"}'::jsonb)`,
    delta: a => ({ acct: -a, op: a, susp: 0 }), insufficient: (k, f) => `select transaction_id||'|'||outcome from post_fee_charge('${f.acct}','${OP}','${f.user}',99999999,'${k}','test fee')` },
  { name: "post_reversal_credit (sites 1, 3, 5, 11: customer reversal)", type: "reversal", prefix: "outward-reversal", amount: 250, entries: 1,
    call: (k, a, f, m) => `select transaction_id||'|'||outcome from post_reversal_credit('${m ?? f.acct}','${f.user}',${a},'${k}','${randomUUID()}','test reversal','{"reason":"test"}'::jsonb)`,
    delta: a => ({ acct: a, op: 0, susp: 0 }) },
  { name: "post_operating_credit reversal (site 7: admin reversal)", type: "reversal", prefix: "outward-reversal", amount: 300, entries: 2,
    call: (k, a, f, m) => `select transaction_id||'|'||outcome from post_operating_credit('reversal','${OP}','${m ?? f.acct}','${f.user}',${a},'${k}','test admin reversal','{"reason":"test"}'::jsonb)`,
    delta: a => ({ acct: a, op: -a, susp: 0 }) },
  { name: "post_operating_credit reward (site 10: referral reward)", type: "reward", prefix: "referral-reward", amount: 400, entries: 2,
    call: (k, a, f, m) => `select transaction_id||'|'||outcome from post_operating_credit('reward','${OP}','${m ?? f.acct}','${f.user}',${a},'${k}','test reward','{"referralId":"x"}'::jsonb)`,
    delta: a => ({ acct: a, op: -a, susp: 0 }) },
  { name: "post_fee_reversal (site 9: fee reversal)", type: "fee_reversal", prefix: "fee-reversal", amount: 100, entries: 2,
    call: (k, a, f, m) => `select transaction_id||'|'||outcome from post_fee_reversal('${m ?? f.acct}','${OP}','${f.user}',${a},'${k}','test fee refund','{"reason":"test"}'::jsonb)`,
    delta: a => ({ acct: a, op: -a, susp: 0 }) },
  { name: "post_suspense_refund_out (site 8: database part, after confirmed provider outcome)", type: "refund", prefix: "suspense-refund", amount: 150, entries: 1,
    call: (k, a, f, m) => `select transaction_id||'|'||outcome from post_suspense_refund_out('${m ?? SUSP}','${f.user}',${a},'${k}','test suspense refund','{"reason":"test"}'::jsonb)`,
    delta: a => ({ acct: 0, op: 0, susp: -a }), insufficient: (k, f) => `select transaction_id||'|'||outcome from post_suspense_refund_out('${SUSP}','${f.user}',${Number(sql(`select balance from accounts where id='${SUSP}'`)) + 1000},'${k}','test')` },
];
const mkKey = (s: Shape) => `${s.prefix}-${randomUUID()}`;
const snap = (f: F) => ({ acct: bal(f.acct), op: bal(OP), susp: bal(SUSP) });
const near = (a: ReturnType<typeof snap>, b: ReturnType<typeof snap>) => ({ acct: b.acct - a.acct, op: b.op - a.op, susp: b.susp - a.susp });

beforeAll(async () => {
  if (!LOCAL) return; vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {});
  OP = sql("select id from accounts where account_type='chiuba_operating' limit 1"); SUSP = sql("select id from accounts where account_type='suspense' limit 1");
});

d("atomic posting functions: a transaction is successful only together with its ledger posting", () => {
  it("0 PRECONDITIONS: the six functions exist, only service_role can execute them, the internal claim helper is not executable by service_role", () => {
    expect(sql("select count(*) from pg_proc where proname in ('_atomic_claim','post_fee_charge','post_reversal_credit','post_operating_credit','post_fee_reversal','post_suspense_refund_out')")).toBe("6");
    for (const fn of ["post_fee_charge", "post_reversal_credit", "post_operating_credit", "post_fee_reversal", "post_suspense_refund_out"]) {
      expect(sql(`select has_function_privilege('service_role', (select oid from pg_proc where proname='${fn}'), 'EXECUTE')`), fn).toBe("t");
      expect(sql(`select has_function_privilege('anon', (select oid from pg_proc where proname='${fn}'), 'EXECUTE') or has_function_privilege('authenticated', (select oid from pg_proc where proname='${fn}'), 'EXECUTE')`), fn).toBe("f");
    }
    expect(sql("select has_function_privilege('service_role', (select oid from pg_proc where proname='_atomic_claim'), 'EXECUTE')")).toBe("f");
  });

  for (const s of shapes) {
    d(s.name, () => {
      it("SUCCESS: row success, the right ledger entries, balances moved once, entries balanced", async () => {
        const f = await funded(5000); const k = mkKey(s); const b0 = snap(f);
        const out = sql(s.call(k, s.amount, f)); const [tx, outcome] = out.split("|");
        expect(outcome).toBe("posted"); expect(statusOf(k)).toBe("success"); expect(txOf(k)).toBe(tx); expect(entriesOf(tx)).toBe(s.entries);
        expect(near(b0, snap(f))).toEqual(s.delta(s.amount)); if (s.entries === 2) expect(signed(tx)).toBe(0);
        expect(sql(`select transaction_type||'|'||total_amount||'|'||initiated_by from transactions where id='${tx}'`)).toBe(`${s.type}|${s.amount}|${f.user}`);
      }, 60000);

      it("POSTING FAILURE (account does not exist): raises, NO row, no ledger entry, no balance change", async () => {
        const f = await funded(5000); const k = mkKey(s); const b0 = snap(f); const n0 = ledgerTotal([f.acct, OP, SUSP]);
        expect(sqlFails(s.call(k, s.amount, f, randomUUID()))).toMatch(/ERROR/); expect(rowsFor(k)).toBe(0); expect(snap(f)).toEqual(b0); expect(ledgerTotal([f.acct, OP, SUSP])).toBe(n0);
      }, 60000);

      if (s.insufficient) it("INSUFFICIENT FUNDS: raises, NO row, no ledger entry, no balance change", async () => {
        const f = await funded(50); const k = mkKey(s); const b0 = snap(f); const n0 = ledgerTotal([f.acct, OP, SUSP]);
        expect(sqlFails(s.insufficient!(k, f))).toMatch(/ERROR/); expect(rowsFor(k)).toBe(0); expect(snap(f)).toEqual(b0); expect(ledgerTotal([f.acct, OP, SUSP])).toBe(n0);
      }, 60000);

      it("FAILURE AFTER POSTING but before the success transition (injected): everything rolls back together; RETRY then posts exactly once", async () => {
        const f = await funded(5000); const k = mkKey(s); const b0 = snap(f); const n0 = ledgerTotal([f.acct, OP, SUSP]);
        await injectFailOnSuccess(s.prefix, async () => { expect(sqlFails(s.call(k, s.amount, f))).toMatch(/injected failure after posting/); });
        expect(rowsFor(k)).toBe(0); expect(snap(f)).toEqual(b0); expect(ledgerTotal([f.acct, OP, SUSP])).toBe(n0);      // row, entries AND balances rolled back together
        const out = sql(s.call(k, s.amount, f)); expect(out.split("|")[1]).toBe("posted");                                 // retry after failure
        expect(rowsFor(k)).toBe(1); expect(entriesOf(txOf(k))).toBe(s.entries); expect(near(b0, snap(f))).toEqual(s.delta(s.amount));
      }, 60000);

      it("DUPLICATE request: replays, no second row, no second ledger entry, no second balance change", async () => {
        const f = await funded(5000); const k = mkKey(s); sql(s.call(k, s.amount, f)); const b1 = snap(f); const n1 = ledgerTotal([f.acct, OP, SUSP]);
        const again = sql(s.call(k, s.amount, f)); expect(again.split("|")[1]).toBe("replay"); expect(rowsFor(k)).toBe(1); expect(snap(f)).toEqual(b1); expect(ledgerTotal([f.acct, OP, SUSP])).toBe(n1);
      }, 60000);

      it("CONCURRENT IDENTICAL requests (six at once): exactly one posts, the rest replay, one row, one set of entries, balances moved once", async () => {
        const f = await funded(5000); const k = mkKey(s); const b0 = snap(f);
        const rs = await Promise.allSettled(Array.from({ length: 6 }, () => sqlAsync(s.call(k, s.amount, f))));
        const outcomes = rs.map(r => (r.status === "fulfilled" ? r.value.split("|")[1] : "ERR:" + String((r.reason as { stderr?: string }).stderr ?? r.reason).slice(0, 80)));
        expect(outcomes.filter(o => o === "posted")).toHaveLength(1); expect(outcomes.filter(o => o === "replay")).toHaveLength(5);
        expect(rowsFor(k)).toBe(1); expect(entriesOf(txOf(k))).toBe(s.entries); expect(near(b0, snap(f))).toEqual(s.delta(s.amount));
      }, 90000);

      it("CONCURRENT CONFLICTING requests (same key, four different amounts): exactly one wins, the others are refused (CG040), balances move once by the winner's amount", async () => {
        const f = await funded(5000); const k = mkKey(s); const b0 = snap(f); const amounts = [s.amount, s.amount + 1, s.amount + 2, s.amount + 3];
        const rs = await Promise.allSettled(amounts.map(a => sqlAsync(s.call(k, a, f))));
        const ok = rs.filter(r => r.status === "fulfilled"); const bad = rs.filter(r => r.status === "rejected");
        expect(ok.length).toBeGreaterThanOrEqual(1); expect(ok.filter(r => (r as PromiseFulfilledResult<string>).value.endsWith("|posted"))).toHaveLength(1);
        for (const r of bad) expect(String((r as PromiseRejectedResult).reason.stderr)).toMatch(/CG040/);
        const win = Number(sql(`select total_amount from transactions where idempotency_key='${k}'`)); expect(amounts).toContain(win);
        expect(rowsFor(k)).toBe(1); expect(entriesOf(txOf(k))).toBe(s.entries); expect(near(b0, snap(f))).toEqual(s.delta(win));
      }, 90000);

      it("INVALID KEY: a client-style key ('<userId>:<key>') or a wrong system prefix is refused (CG042) and nothing is created", async () => {
        const f = await funded(5000); const b0 = snap(f);
        for (const k of [`${f.user}:${s.prefix}-${randomUUID()}`, `bogus-${randomUUID()}`, `${s.prefix}-not-a-uuid`]) { expect(sqlFails(s.call(k, s.amount, f))).toMatch(/CG042/); expect(rowsFor(k)).toBe(0); }
        expect(snap(f)).toEqual(b0);
      }, 60000);

      it("KEY CONFLICT WITH ANOTHER TYPE OR INITIATOR: refused (CG040), nothing posted", async () => {
        const f = await funded(5000); const other = await funded(100); const k = mkKey(s);
        sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key) values (gen_random_uuid(), 'ZZ-SQUAT', 'deposit', 'pending', ${s.amount}, 'NGN', '${other.user}', '${k}')`);
        const b0 = snap(f); expect(sqlFails(s.call(k, s.amount, f))).toMatch(/CG040/); expect(snap(f)).toEqual(b0); expect(entriesOf(txOf(k))).toBe(0);
        const k2 = mkKey(s); sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key) values (gen_random_uuid(), 'ZZ-OTHER', '${s.type}', 'pending', ${s.amount}, 'NGN', '${other.user}', '${k2}')`);
        expect(sqlFails(s.call(k2, s.amount, f))).toMatch(/CG040/);                    // same type and amount, different initiator
      }, 60000);
    });
  }

  d("referral reward: the legitimate reopen (failed -> pending -> posting -> success) is preserved inside the atomic operation", () => {
    const reward = (k: string, f: F, amt = 400, user?: string) => `select transaction_id||'|'||outcome from post_operating_credit('reward','${OP}','${f.acct}','${user ?? f.user}',${amt},'${k}','Referral reward','{"referralId":"r"}'::jsonb)`;
    const failedRow = (k: string, f: F, amt = 400) => sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key, metadata) values (gen_random_uuid(), 'RWD-FAILED', 'reward', 'failed', ${amt}, 'NGN', '${f.user}', '${k}', '{"discretionaryBlocked":true}')`);
    it("a previously FAILED reward (no ledger entry) is reopened on the SAME row and key, posted once, and ends success", async () => {
      const f = await funded(1000); const k = `referral-reward-${randomUUID()}`; failedRow(k, f); const id0 = txOf(k); const b0 = snap(f);
      expect(sql(reward(k, f)).split("|")[1]).toBe("resumed"); expect(txOf(k)).toBe(id0); expect(rowsFor(k)).toBe(1); expect(statusOf(k)).toBe("success"); expect(entriesOf(id0)).toBe(2);
      expect(near(b0, snap(f))).toEqual({ acct: 400, op: -400, susp: 0 });
    }, 60000);
    it("FAILED posting while reopening rolls the status back to failed (nothing partial), and the retry then succeeds once", async () => {
      const f = await funded(1000); const k = `referral-reward-${randomUUID()}`; failedRow(k, f); const b0 = snap(f); const n0 = ledgerTotal([f.acct, OP]);
      expect(sqlFails(`select * from post_operating_credit('reward','${OP}','${randomUUID()}','${f.user}',400,'${k}','x')`)).toMatch(/ERROR/);
      expect(statusOf(k)).toBe("failed"); expect(snap(f)).toEqual(b0); expect(ledgerTotal([f.acct, OP])).toBe(n0);
      expect(sql(reward(k, f)).split("|")[1]).toBe("resumed"); expect(entriesOf(txOf(k))).toBe(2);
    }, 60000);
    it("DUPLICATE after success replays; CONCURRENT reopen of a failed reward (five at once) posts exactly once; no duplicate reward or ledger posting", async () => {
      const f = await funded(1000); const k = `referral-reward-${randomUUID()}`; failedRow(k, f); const b0 = snap(f);
      const rs = await Promise.allSettled(Array.from({ length: 5 }, () => sqlAsync(reward(k, f)))); const o = rs.map(r => (r.status === "fulfilled" ? r.value.split("|")[1] : "ERR"));
      expect(o.filter(x => x === "resumed")).toHaveLength(1); expect(o.filter(x => x === "replay")).toHaveLength(4);
      expect(rowsFor(k)).toBe(1); expect(entriesOf(txOf(k))).toBe(2); expect(near(b0, snap(f))).toEqual({ acct: 400, op: -400, susp: 0 });
      expect(sql(reward(k, f)).split("|")[1]).toBe("replay");
    }, 90000);
    it("EXISTING REWARD IDENTITY: the same key for a different referrer or amount is refused (CG040); one reward per referral", async () => {
      const f = await funded(1000); const g = await funded(1000); const k = `referral-reward-${randomUUID()}`; sql(reward(k, f));
      expect(sqlFails(reward(k, g, 400, g.user))).toMatch(/CG040/); expect(sqlFails(reward(k, f, 500))).toMatch(/CG040/); expect(rowsFor(k)).toBe(1); expect(bal(g.acct)).toBe(1000);
    }, 60000);
  });

  d("existing outward-payment paths: the SAME keys are shared, so a fee or reversal can never be posted twice across paths", () => {
    it("a PENDING fee row created the way lib/outwardPayments.ts does (key outward-fee-<id>, no entries) is RESUMED by post_fee_charge, posted once, success", async () => {
      const f = await funded(5000); const k = `outward-fee-${randomUUID()}`;
      sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key, metadata) values (gen_random_uuid(), 'FEE-OUTWARD', 'fee', 'pending', 100, 'NGN', '${f.user}', '${k}', '{"reason":"withdrawal_fee"}')`);
      const b0 = snap(f); expect(sql(`select transaction_id||'|'||outcome from post_fee_charge('${f.acct}','${OP}','${f.user}',100,'${k}','Transfer fee')`).split("|")[1]).toBe("resumed");
      expect(near(b0, snap(f))).toEqual({ acct: -100, op: 100, susp: 0 }); expect(statusOf(k)).toBe("success");
    }, 60000);
    it("a fee already posted by the outward path (pending -> direct posting -> success) is a REPLAY for the atomic function: no second fee", async () => {
      const f = await funded(5000); const k = `outward-fee-${randomUUID()}`; const tx = randomUUID();
      sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key) values ('${tx}', 'FEE-OUTWARD2', 'fee', 'pending', 100, 'NGN', '${f.user}', '${k}')`);
      sql(`select * from process_platform_fee_charge('${f.acct}','${OP}','${tx}',100,'outward fee')`); sql(`update transactions set status='success' where id='${tx}'`);
      const b1 = snap(f); expect(sql(`select transaction_id||'|'||outcome from post_fee_charge('${f.acct}','${OP}','${f.user}',100,'${k}','again')`).split("|")[1]).toBe("replay"); expect(snap(f)).toEqual(b1);
    }, 60000);
    it("one reversal per original across paths: post_reversal_credit then post_operating_credit('reversal') with the SAME outward-reversal key: the second is a replay (no double reversal)", async () => {
      const f = await funded(5000); const k = `outward-reversal-${randomUUID()}`; sql(`select * from post_reversal_credit('${f.acct}','${f.user}',250,'${k}','${randomUUID()}','auto reversal')`);
      const b1 = snap(f); expect(sql(`select transaction_id||'|'||outcome from post_operating_credit('reversal','${OP}','${f.acct}','${f.user}',250,'${k}','admin reversal')`).split("|")[1]).toBe("replay"); expect(snap(f)).toEqual(b1);
    }, 60000);
  });

  d("database guards (insert guard 20261120130000 installed for this block): direct successful INSERT and a status update without ledger evidence are refused", () => {
    let partAWas = false;
    beforeAll(() => { if (!LOCAL) return; partAWas = /'fee'/.test(sql("select prosrc from pg_proc where proname='guard_success_requires_ledger'")); runFile("20261120130000_fee_like_insert_guard.sql"); });
    it("DIRECT SUCCESSFUL INSERT of fee, fee_reversal, reversal, refund and reward is refused (CG006); a pending insert is allowed", async () => {
      const f = await funded(100);
      for (const t of ["fee", "fee_reversal", "reversal", "refund", "reward"]) {
        expect(sqlFails(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by) values (gen_random_uuid(), 'G-${t}', '${t}', 'success', 50, 'NGN', '${f.user}')`), t).toMatch(/CG006/);
        expect(sqlFails(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by) values (gen_random_uuid(), 'G-P-${t}', '${t}', 'pending', 50, 'NGN', '${f.user}')`), t).toBe("");
      }
    }, 60000);
    it("STATUS UPDATE TO SUCCESS WITHOUT LEDGER EVIDENCE is refused (CG005) for all five types, including reward; allowed once the ledger entry exists", async () => {
      const f = await funded(5000);
      for (const t of ["fee", "fee_reversal", "reversal", "refund", "reward"]) {
        const tx = randomUUID(); sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by) values ('${tx}', 'G-U-${t}', '${t}', 'pending', 50, 'NGN', '${f.user}')`);
        expect(sqlFails(`update transactions set status='success' where id='${tx}'`), t).toMatch(/CG005/); expect(sql(`select status from transactions where id='${tx}'`)).toBe("pending");
      }
      const tx = randomUUID(); sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by) values ('${tx}', 'G-OK', 'fee', 'pending', 50, 'NGN', '${f.user}')`);
      sql(`select * from process_platform_fee_charge('${f.acct}','${OP}','${tx}',50,'ok')`); expect(sqlFails(`update transactions set status='success' where id='${tx}'`)).toBe("");
    }, 60000);
    it("the atomic functions still work with both guards installed (success, replay, reward reopen)", async () => {
      const f = await funded(5000); const k = `outward-fee-${randomUUID()}`; expect(sql(`select transaction_id||'|'||outcome from post_fee_charge('${f.acct}','${OP}','${f.user}',100,'${k}','x')`).split("|")[1]).toBe("posted");
      const r = `referral-reward-${randomUUID()}`; sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key) values (gen_random_uuid(), 'RWD-F', 'reward', 'failed', 400, 'NGN', '${f.user}', '${r}')`);
      expect(sql(`select transaction_id||'|'||outcome from post_operating_credit('reward','${OP}','${f.acct}','${f.user}',400,'${r}','x')`).split("|")[1]).toBe("resumed");
    }, 60000);
    it("(cleanup) the insert guard is removed again and the update guard restored to its previous state", () => {
      runFile("20261120130000_fee_like_insert_guard.down.sql"); if (partAWas) runFile("20261119120000_success_requires_ledger_fee_like_types.sql");
      expect(sql("select count(*) from pg_trigger where tgname='trg_transactions_fee_like_insert'")).toBe("0");
    });
  });
});

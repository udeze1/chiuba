import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync, execFile } from "node:child_process";
import { promisify } from "node:util";
import os from "node:os";
import path from "node:path";

import { setBalanceViaLedgerSql } from "../helpers/financialFixtures";
import { testDb } from "../helpers/targetDb";

// R-01 Phase 1B (Day 107). Closes the four coverage gaps left when the first-generation atomic-posting suite (atomic-posting-functions.live, 62 cases, SUPERSEDED and not runnable against v2) was replaced by atomic-posting-v2.live,
// written against the CURRENT signatures (migrations 20261125100000 and 20261126120000), on a real DISPOSABLE PostgreSQL, proved by ACTUAL ledger entries and balances. Never Chiuba-dev. No provider is called.
//   G1 fee function concurrency: six identical concurrent requests post once; four conflicting amounts on one key admit exactly one winner (CG040 for the rest).
//   G2 fee failure AFTER posting but before the success transition (injected): everything rolls back together; the retry posts exactly once.
//   G3 failed referral reward: reopened on the SAME row and key, posted once; an injected failure while reopening leaves it failed with nothing partial; five concurrent reopens post once; replay after success.
//   G4 CG006 (direct successful insert) and CG005 (success without ledger evidence) for all five fee-like types, on the current schema with its tracked guards.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "");
const d = describe.skipIf(!LOCAL);
const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const ARGS = (q: string) => ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-c", q];
const sql = (q: string): string => execFileSync(PSQL, ARGS(q), { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim();
const pexec = promisify(execFile);
const sqlAsync = async (q: string): Promise<{ out: string; err: string }> => { try { const r = await pexec(PSQL, ARGS(q), { encoding: "utf8" }); return { out: r.stdout.replace(/\r/g, "").trim(), err: "" }; } catch (e) { return { out: "", err: String((e as { stderr?: unknown }).stderr ?? e) }; } };
const sqlFails = (q: string): string => { try { sql(q); return ""; } catch (e) { return String((e as { stderr?: unknown }).stderr ?? e); } };
const codeOf = (err: string): string => { const m = /ERROR:\s+([0-9A-Z]{5}):/.exec(err); return m ? m[1] : err ? "ERR" : "OK"; };

const OP = () => sql("select id from accounts where account_type='chiuba_operating' limit 1");
const bal = (a: string) => Number(sql(`select balance from accounts where id='${a}'`));
const entriesOf = (tx: string) => Number(sql(`select count(*) from ledger_entries where transaction_id='${tx}'`));
const rowsFor = (k: string) => Number(sql(`select count(*) from transactions where idempotency_key='${k}'`));
const txOf = (k: string) => sql(`select id from transactions where idempotency_key='${k}'`);
const statusOf = (k: string) => sql(`select status from transactions where idempotency_key='${k}'`);
const rand = () => randomUUID().replace(/-/g, "").slice(0, 8);

type U = { user: string; acct: string };
function mkUser(label: string): U {
  const id = randomUUID(); const n = rand(); const phone = `+234803${String(Math.floor(Math.random() * 9_000_000) + 1_000_000)}`;
  sql(`insert into auth.users (id, email, phone, email_confirmed_at, created_at, updated_at) values ('${id}', 'zz-gc-${label}-${n}@chiuba.test', '${phone}', now(), now(), now())`);
  sql(`select create_user_onboarding('${id}', '${phone}', 'zz-gc-${label}-${n}@chiuba.test', 'ZZ_TEST_FIXTURE (gc ${label})', '${String(Math.floor(Math.random() * 9e9) + 1e9)}', 'ZGC-${n.toUpperCase()}')`);
  const acct = sql(`select id from accounts where owner_id='${id}' and account_type='user_main' limit 1`);
  return { user: id, acct };
}
const fund = (a: string, amount: number) => sql(setBalanceViaLedgerSql(a, amount));
/** an original outward transaction with a REAL customer debit behind it (fixture funding then the debit: net balance effect zero) */
function mkOriginal(user: string, amount = 1000): string {
  const id = randomUUID();
  sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by) values ('${id}', 'GC-${rand()}', 'withdrawal', 'pending', ${amount}, 'NGN', '${user}')`);
  const acct = sql(`select id from accounts where owner_id='${user}' and account_type='user_main' limit 1`); const ft = randomUUID();
  sql(`do $fx$ begin insert into public.transactions (id, transaction_type, status, total_amount, currency) values ('${ft}', 'deposit', 'pending', ${amount}, 'NGN'); perform public.process_ledger_credit('${acct}'::uuid, '${ft}'::uuid, ${amount}, 'gc fixture funding'); update public.transactions set status = 'success' where id = '${ft}'; perform public.process_ledger_debit('${acct}'::uuid, '${id}'::uuid, ${amount}, 'gc original debit'); end $fx$`);
  return id;
}
const feeCall = (u: U, orig: string, amount: number, key: string) =>
  `select transaction_id||'|'||outcome||'|'||coalesce(balance_after::text,'NULL') from post_fee_charge('${u.acct}','${OP()}','${u.user}',${amount},'${key}','gc fee','{"originalTransactionId":"${orig}"}'::jsonb)`;
const rewardCall = (u: U, ref: string, amount: number) =>
  `select transaction_id||'|'||outcome||'|'||coalesce(balance_after::text,'NULL') from post_operating_credit('reward','${OP()}','${u.acct}','${u.user}',${amount},'referral-reward-${ref}','gc reward','{"referralId":"${ref}"}'::jsonb)`;
async function injectFailOnSuccess(run: () => Promise<void> | void) {
  const n = `zz_inject_${rand()}`;
  sql(`create function public.${n}() returns trigger language plpgsql as $f$ begin raise exception 'injected failure (${n})' using errcode = 'P0001'; end $f$; create trigger ${n} before update on public.transactions for each row when (new.status = 'success' and old.status is distinct from 'success') execute function public.${n}()`);
  try { await run(); } finally { sql(`drop trigger if exists ${n} on public.transactions; drop function if exists public.${n}();`); }
}
const mkReferral = (u: U) => { const ref = randomUUID(); sql(`insert into referrals (id, referrer_user_id, referred_phone, status) values ('${ref}','${u.user}','+23480${String(Math.floor(Math.random() * 90_000_000) + 10_000_000)}','joined')`); return ref; };

d("R-01 1B. atomic posting coverage gaps, on the current schema", () => {
  describe("G1 fee function concurrency", () => {
    it("six IDENTICAL concurrent requests: exactly one posts, five replay; one row, two entries, the payer is debited once and operating credited once", async () => {
      const u = mkUser("g1a"); fund(u.acct, 5000); const orig = mkOriginal(u.user); const key = `outward-fee-${orig}`; const op = OP();
      const b0 = bal(u.acct), o0 = bal(op);
      const rs = await Promise.all(Array.from({ length: 6 }, () => sqlAsync(feeCall(u, orig, 100, key))));
      const outs = rs.map(r => r.out.split("|")[1] ?? `ERR:${codeOf(r.err)}`).sort();
      expect(outs.filter(o => o === "posted").length, JSON.stringify(rs)).toBe(1);
      expect(outs.filter(o => o === "replay").length, JSON.stringify(rs)).toBe(5);
      expect(rowsFor(key)).toBe(1); expect(entriesOf(txOf(key))).toBe(2); expect(statusOf(key)).toBe("success");
      expect(bal(u.acct)).toBe(b0 - 100); expect(bal(op)).toBe(o0 + 100);
    }, 120000);

    it("FOUR concurrent requests, same key, four different amounts: exactly one wins; the others are refused CG040; balances move once, by the winner's amount", async () => {
      const u = mkUser("g1b"); fund(u.acct, 5000); const orig = mkOriginal(u.user); const key = `outward-fee-${orig}`; const op = OP();
      const b0 = bal(u.acct), o0 = bal(op); const amounts = [50, 60, 70, 80];
      const rs = await Promise.all(amounts.map(a => sqlAsync(feeCall(u, orig, a, key))));
      const won = rs.filter(r => r.out.split("|")[1] === "posted"); const lost = rs.filter(r => !r.out);
      expect(won.length, JSON.stringify(rs)).toBe(1); expect(lost.length).toBe(3);
      for (const r of lost) expect(codeOf(r.err)).toBe("CG040");
      const tx = txOf(key); const winner = Number(sql(`select total_amount from transactions where id='${tx}'`));
      expect(amounts).toContain(winner); expect(rowsFor(key)).toBe(1); expect(entriesOf(tx)).toBe(2);
      expect(bal(u.acct)).toBe(b0 - winner); expect(bal(op)).toBe(o0 + winner);
    }, 120000);
  });

  describe("G2 fee failure after posting, before the success transition", () => {
    it("injected failure: the whole call rolls back (no row, no entry, no balance change); the retry then posts exactly once", async () => {
      const u = mkUser("g2"); fund(u.acct, 5000); const orig = mkOriginal(u.user); const key = `outward-fee-${orig}`; const op = OP();
      const b0 = bal(u.acct), o0 = bal(op);
      await injectFailOnSuccess(async () => {
        const r = await sqlAsync(feeCall(u, orig, 100, key));
        expect(r.err, "the injected failure must surface").toMatch(/injected failure/);
      });
      expect(rowsFor(key)).toBe(0); expect(bal(u.acct)).toBe(b0); expect(bal(op)).toBe(o0);
      expect(Number(sql(`select count(*) from ledger_entries where account_id='${u.acct}' and created_at > now() - interval '1 minute' and description like '%gc fee%'`))).toBe(0);
      const r2 = await sqlAsync(feeCall(u, orig, 100, key));
      expect(r2.out.split("|")[1]).toBe("posted");
      expect(rowsFor(key)).toBe(1); expect(entriesOf(txOf(key))).toBe(2); expect(bal(u.acct)).toBe(b0 - 100); expect(bal(op)).toBe(o0 + 100);
      expect((await sqlAsync(feeCall(u, orig, 100, key))).out.split("|")[1]).toBe("replay");
      expect(bal(u.acct)).toBe(b0 - 100);
    }, 120000);
  });

  describe("G3 failed referral reward reopen", () => {
    const failedRow = (u: U, ref: string, amount: number) => sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key) values (gen_random_uuid(), 'RWD-GC-${rand()}', 'reward', 'failed', ${amount}, 'NGN', '${u.user}', 'referral-reward-${ref}') returning id`).split("\n")[0];

    it("a previously FAILED reward (no ledger entry) is reopened on the SAME row and key, posted once, and ends success", async () => {
      const u = mkUser("g3a"); const ref = mkReferral(u); const row = failedRow(u, ref, 400); const key = `referral-reward-${ref}`; const b0 = bal(u.acct), o0 = bal(OP());
      const r = await sqlAsync(rewardCall(u, ref, 400));
      expect(r.out.split("|")[1], JSON.stringify(r)).toBe("resumed"); expect(r.out.split("|")[0]).toBe(row);
      expect(rowsFor(key)).toBe(1); expect(statusOf(key)).toBe("success"); expect(entriesOf(row)).toBe(2);
      expect(bal(u.acct)).toBe(b0 + 400); expect(bal(OP())).toBe(o0 - 400);
    }, 60000);

    it("an injected failure WHILE reopening leaves the row failed with nothing partial; the retry then succeeds once", async () => {
      const u = mkUser("g3b"); const ref = mkReferral(u); const row = failedRow(u, ref, 400); const key = `referral-reward-${ref}`; const b0 = bal(u.acct), o0 = bal(OP());
      await injectFailOnSuccess(async () => { expect((await sqlAsync(rewardCall(u, ref, 400))).err).toMatch(/injected failure/); });
      expect(statusOf(key)).toBe("failed"); expect(entriesOf(row)).toBe(0); expect(bal(u.acct)).toBe(b0); expect(bal(OP())).toBe(o0);
      expect((await sqlAsync(rewardCall(u, ref, 400))).out.split("|")[1]).toBe("resumed");
      expect(entriesOf(row)).toBe(2); expect(bal(u.acct)).toBe(b0 + 400); expect(rowsFor(key)).toBe(1);
    }, 60000);

    it("FIVE concurrent reopens of a failed reward post exactly once; a later call replays; no duplicate reward or ledger posting", async () => {
      const u = mkUser("g3c"); const ref = mkReferral(u); const row = failedRow(u, ref, 400); const key = `referral-reward-${ref}`; const b0 = bal(u.acct), o0 = bal(OP());
      const rs = await Promise.all(Array.from({ length: 5 }, () => sqlAsync(rewardCall(u, ref, 400))));
      const outs = rs.map(r => r.out.split("|")[1] ?? `ERR:${codeOf(r.err)}`);
      expect(outs.filter(o => o === "resumed").length, JSON.stringify(rs)).toBe(1);
      expect(outs.filter(o => o === "replay").length, JSON.stringify(rs)).toBe(4);
      expect(rowsFor(key)).toBe(1); expect(entriesOf(row)).toBe(2); expect(bal(u.acct)).toBe(b0 + 400); expect(bal(OP())).toBe(o0 - 400);
      expect((await sqlAsync(rewardCall(u, ref, 400))).out.split("|")[1]).toBe("replay"); expect(bal(u.acct)).toBe(b0 + 400);
    }, 120000);

    it("the same key for a different amount is refused CG040 and nothing moves; only one reward exists per referral", async () => {
      const u = mkUser("g3d"); const ref = mkReferral(u); expect((await sqlAsync(rewardCall(u, ref, 400))).out.split("|")[1]).toBe("posted");
      const b0 = bal(u.acct); const r = await sqlAsync(rewardCall(u, ref, 500)); expect(codeOf(r.err)).toBe("CG040"); expect(bal(u.acct)).toBe(b0);
      expect(Number(sql(`select count(*) from transactions where transaction_type='reward' and idempotency_key='referral-reward-${ref}'`))).toBe(1);
    }, 60000);
  });

  describe("G4 database guards on the current schema (CG006 and CG005), five fee-like types", () => {
    it("the tracked guards are installed on this database", () => {
      expect(Number(sql("select count(*) from pg_trigger where tgname='trg_transactions_fee_like_insert' and not tgisinternal"))).toBe(1);
    });
    it("DIRECT SUCCESSFUL INSERT of fee, fee_reversal, reversal, refund and reward is refused CG006; a pending insert is allowed", () => {
      const u = mkUser("g4a");
      for (const t of ["fee", "fee_reversal", "reversal", "refund", "reward"]) {
        expect(sqlFails(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by) values (gen_random_uuid(), 'G4-${t}-${rand()}', '${t}', 'success', 50, 'NGN', '${u.user}')`), t).toMatch(/CG006/);
        expect(sqlFails(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by) values (gen_random_uuid(), 'G4P-${t}-${rand()}', '${t}', 'pending', 50, 'NGN', '${u.user}')`), t).toBe("");
      }
    });
    it("STATUS UPDATE TO SUCCESS WITHOUT LEDGER EVIDENCE is refused CG005 for all five types; allowed once the ledger entry exists", () => {
      const u = mkUser("g4b"); fund(u.acct, 5000);
      for (const t of ["fee", "fee_reversal", "reversal", "refund", "reward"]) {
        const tx = randomUUID(); sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by) values ('${tx}', 'G4U-${t}-${rand()}', '${t}', 'pending', 50, 'NGN', '${u.user}')`);
        expect(sqlFails(`update transactions set status='success' where id='${tx}'`), t).toMatch(/CG005/);
        expect(sql(`select status from transactions where id='${tx}'`)).toBe("pending");
      }
      const tx = randomUUID(); sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by) values ('${tx}', 'G4-OK-${rand()}', 'fee', 'pending', 50, 'NGN', '${u.user}')`);
      sql(`select * from process_platform_fee_charge('${u.acct}','${OP()}','${tx}',50,'gc ok')`);
      expect(sqlFails(`update transactions set status='success' where id='${tx}'`)).toBe("");
      expect(sql(`select status from transactions where id='${tx}'`)).toBe("success");
    });
  });
});

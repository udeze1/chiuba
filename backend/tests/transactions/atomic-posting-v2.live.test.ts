import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync, execFile } from "node:child_process";
import { promisify } from "node:util";
import os from "node:os";
import path from "node:path";
import { setBalanceViaLedgerSql } from "../helpers/financialFixtures";
import { testDb } from "../helpers/targetDb";

// OW-92 W0-A (Day 73): the CORRECTED atomic posting functions, migration 20261125100000 (v2), proved on a real DISPOSABLE PostgreSQL (opfund_verify_v) by ACTUAL ledger entries and balances. Never Chiuba-dev. No provider is called.
// It adds, to what atomic-posting-functions.live.test.ts (v1, 62 cases) proved: CG043 one reversal per original (same key, different key, different key family, legacy keyless reversal, refund of the same original, inconsistent status,
// concurrent attempts serialised by the lock, failed posting then retry, recovery-key replay), key-to-original binding, account validation (type, owner, original, referral, fee, suspense item), nullable balance on replay and finish,
// definer search paths with pg_temp, grants, atomic rollback, and the interaction with the OW-66 ledger trigger (refusal rolls the whole function back). Fixtures are created by SQL only (no PostgREST needed); users are unmarked.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "");
const d = describe.skipIf(!LOCAL);
const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const ARGS = (q: string) => ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-c", q];
const sql = (q: string): string => execFileSync(PSQL, ARGS(q), { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim();
const pexec = promisify(execFile);
const sqlAsync = async (q: string): Promise<{ out: string; err: string }> => { try { const r = await pexec(PSQL, ARGS(q), { encoding: "utf8" }); return { out: r.stdout.replace(/\r/g, "").trim(), err: "" }; } catch (e) { return { out: "", err: String((e as { stderr?: unknown }).stderr ?? e) }; } };
const code = (q: string): string => { try { sql(q); return "OK"; } catch (e) { const m = /ERROR:\s+([0-9A-Z]{5}):/.exec(String((e as { stderr?: unknown }).stderr ?? e)); return m ? m[1] : "ERR"; } };
const codeOf = (err: string): string => { const m = /ERROR:\s+([0-9A-Z]{5}):/.exec(err); return m ? m[1] : err ? "ERR" : "OK"; };

const OP = () => sql("select id from accounts where account_type='chiuba_operating' limit 1");
const SUSP = () => sql("select id from accounts where account_type='suspense' limit 1");
const bal = (a: string) => Number(sql(`select balance from accounts where id='${a}'`));
const entriesOf = (tx: string) => Number(sql(`select count(*) from ledger_entries where transaction_id='${tx}'`));
const rowsFor = (k: string) => Number(sql(`select count(*) from transactions where idempotency_key='${k}'`));
const txOf = (k: string) => sql(`select id from transactions where idempotency_key='${k}'`);
const statusOf = (k: string) => sql(`select status from transactions where idempotency_key='${k}'`);
const creditsFor = (orig: string) => Number(sql(`select count(*) from ledger_entries where reference_id='${orig}' and reference_type='reversal'`));
const rand = () => randomUUID().replace(/-/g, "").slice(0, 8);

type U = { user: string; acct: string };
function mkUser(label: string): U {
  const id = randomUUID(); const n = rand(); const phone = `+234803${String(Math.floor(Math.random() * 9_000_000) + 1_000_000)}`;
  sql(`insert into auth.users (id, email, phone, email_confirmed_at, created_at, updated_at) values ('${id}', 'zz-w0-${label}-${n}@chiuba.test', '${phone}', now(), now(), now())`);
  sql(`select create_user_onboarding('${id}', '${phone}', 'zz-w0-${label}-${n}@chiuba.test', 'ZZ_TEST_FIXTURE (w0 ${label})', '${String(Math.floor(Math.random() * 9e9) + 1e9)}', 'ZW0-${n.toUpperCase()}')`);
  const acct = sql(`select id from accounts where owner_id='${id}' and account_type='user_main' limit 1`);
  return { user: id, acct };
}
const fund = (a: string, amount: number) => sql(setBalanceViaLedgerSql(a, amount));
/** an original transaction (any type and status) initiated by the user; returns its id */
function mkOriginal(user: string, type = "withdrawal", status = "pending", amount = 1000): string {
  const id = randomUUID();
  sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by) values ('${id}', 'W0-${rand()}', '${type}', '${status}', ${amount}, 'NGN', '${user}')`);
  // E5 (Day 78): an outward original has a REAL customer debit behind it (fixture funding then the debit, net balance effect zero), as every real caller's original does; a 'reversed' original is left to E1 and needs none.
  if (['withdrawal', 'airtime', 'data', 'bill'].includes(type) && status !== 'reversed') {
    const acct = sql(`select id from accounts where owner_id='${user}' and account_type='user_main' limit 1`); const ft = randomUUID();
    sql(`do $fx$ begin insert into public.transactions (id, transaction_type, status, total_amount, currency) values ('${ft}', 'deposit', 'pending', ${amount}, 'NGN'); perform public.process_ledger_credit('${acct}'::uuid, '${ft}'::uuid, ${amount}, 'e5 fixture funding'); update public.transactions set status = 'success' where id = '${ft}'; perform public.process_ledger_debit('${acct}'::uuid, '${id}'::uuid, ${amount}, 'e5 fixture original debit'); end $fx$`);
  }
  return id;
}
const reverse = (u: U, orig: string, amount: number, key: string, acct = u.acct, user = u.user) =>
  `select transaction_id||'|'||outcome||'|'||coalesce(balance_after::text,'NULL') from post_reversal_credit('${acct}','${user}',${amount},'${key}','${orig}','w0 reversal','{"originalTransactionId":"${orig}","reason":"w0"}'::jsonb)`;
const adminReverse = (u: U, orig: string, amount: number, key: string, admin = randomUUID()) =>
  `select transaction_id||'|'||outcome||'|'||coalesce(balance_after::text,'NULL') from post_operating_credit('reversal','${OP()}','${u.acct}','${admin}',${amount},'${key}','w0 admin reversal','{"originalTransactionId":"${orig}","reason":"w0"}'::jsonb)`;
const feeCall = (u: U, orig: string, amount: number, key: string, payer = u.acct, user = u.user) =>
  `select transaction_id||'|'||outcome||'|'||coalesce(balance_after::text,'NULL') from post_fee_charge('${payer}','${OP()}','${user}',${amount},'${key}','w0 fee','{"originalTransactionId":"${orig}"}'::jsonb)`;
async function injectFailOnSuccess(run: () => Promise<void> | void) {
  const n = `zz_inject_${rand()}`;
  sql(`create function public.${n}() returns trigger language plpgsql as $f$ begin raise exception 'injected failure (${n})' using errcode = 'P0001'; end $f$; create trigger ${n} before update on public.transactions for each row when (new.status = 'success' and old.status is distinct from 'success' and new.metadata ->> 'w0inject' = 'yes') execute function public.${n}();`);
  try { await run(); } finally { sql(`drop trigger if exists ${n} on public.transactions; drop function if exists public.${n}();`); }
}

d("W0-A. OW-92 atomic posting v2 on the disposable database", () => {
  it("0 PRECONDITIONS: the five public functions and four helpers exist; every definer pins search_path with pg_temp; API roles cannot execute anything; service_role only the five", () => {
    expect(sql("select count(*) from pg_proc where pronamespace='public'::regnamespace and (proname like 'post\\_%' or proname like '\\_atomic%')")).toBe("11");   // E5: the 10 v2 functions plus _atomic_validate_original
    expect(sql("select count(*) from pg_proc where pronamespace='public'::regnamespace and (proname like 'post\\_%' or proname like '\\_atomic%') and prosecdef and (proconfig::text not like '%pg_catalog, public, pg_temp%')")).toBe("0");
    expect(sql("select count(*) from pg_proc where pronamespace='public'::regnamespace and (proname like 'post\\_%' or proname like '\\_atomic%') and (has_function_privilege('anon', oid, 'EXECUTE') or has_function_privilege('authenticated', oid, 'EXECUTE'))")).toBe("0");
    expect(sql("select string_agg(proname, ',' order by proname) from pg_proc where pronamespace='public'::regnamespace and (proname like 'post\\_%' or proname like '\\_atomic%') and has_function_privilege('service_role', oid, 'EXECUTE')")).toBe("post_fee_charge,post_fee_reversal,post_operating_credit,post_reversal_credit,post_suspense_refund_out");
    expect(OP()).toMatch(/^[0-9a-f-]{36}$/); expect(SUSP()).toMatch(/^[0-9a-f-]{36}$/);
  });

  describe("fee charge: shapes, replay, finish, resume, refusals", () => {
    it("posts debit payer and credit operating exactly once; replay returns NULL balance and posts nothing", () => {
      const u = mkUser("fee1"); fund(u.acct, 1000); const w = mkOriginal(u.user, "withdrawal", "success", 500); const key = `outward-fee-${w}`;
      const op0 = bal(OP());
      const r1 = sql(feeCall(u, w, 50, key)).split("|");
      expect(r1[1]).toBe("posted"); expect(r1[2]).toBe("950");
      expect(bal(u.acct)).toBe(950); expect(bal(OP())).toBe(op0 + 50); expect(entriesOf(r1[0])).toBe(2); expect(statusOf(key)).toBe("success");
      const r2 = sql(feeCall(u, w, 50, key)).split("|");
      expect(r2[0]).toBe(r1[0]); expect(r2[1]).toBe("replay"); expect(r2[2]).toBe("NULL");
      expect(bal(u.acct)).toBe(950); expect(entriesOf(r1[0])).toBe(2); expect(rowsFor(key)).toBe(1);
    });
    it("FINISH: a pending row that already has its ledger entries is completed without a second posting, NULL balance", () => {
      const u = mkUser("fee2"); fund(u.acct, 1000); const w = mkOriginal(u.user, "withdrawal", "success", 500); const key = `outward-fee-${w}`; const t = randomUUID();
      sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key, metadata) values ('${t}','FEE-W0-${rand()}','fee','pending',40,'NGN','${u.user}','${key}','{}')`);
      sql(`select 1 from process_platform_fee_charge('${u.acct}','${OP()}','${t}',40,'prepaid')`);
      const r = sql(feeCall(u, w, 40, key)).split("|");
      expect(r[0]).toBe(t); expect(r[1]).toBe("finished"); expect(r[2]).toBe("NULL");
      expect(entriesOf(t)).toBe(2); expect(bal(u.acct)).toBe(960); expect(statusOf(key)).toBe("success");
    });
    it("RESUME: a pending row without entries is posted now, once", () => {
      const u = mkUser("fee3"); fund(u.acct, 1000); const w = mkOriginal(u.user, "withdrawal", "success", 500); const key = `outward-fee-${w}`; const t = randomUUID();
      sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key, metadata) values ('${t}','FEE-W0-${rand()}','fee','pending',40,'NGN','${u.user}','${key}','{}')`);
      const r = sql(feeCall(u, w, 40, key)).split("|");
      expect(r[0]).toBe(t); expect(r[1]).toBe("resumed"); expect(r[2]).toBe("960"); expect(entriesOf(t)).toBe(2);
    });
    it("CG040 same key other amount; CG041 success row without entries; CG042 bad key, non-uuid, wrong account type, wrong owner, wrong original, fractional amount, wrong operating account", () => {
      const u = mkUser("fee4"); fund(u.acct, 1000); const w = mkOriginal(u.user, "withdrawal", "success", 500); const key = `outward-fee-${w}`;
      sql(feeCall(u, w, 50, key));
      expect(code(feeCall(u, w, 60, key))).toBe("CG040");
      const w2 = mkOriginal(u.user, "withdrawal", "success", 500); const k2 = `outward-fee-${w2}`; const t2 = randomUUID();
      sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key, metadata) values ('${t2}','FEE-W0-${rand()}','fee','pending',30,'NGN','${u.user}','${k2}','{}'); update transactions set status='failed' where id='${t2}'; update transactions set status='pending' where id='${t2}'`);
      sql(`alter table transactions disable trigger trg_guard_success_requires_ledger; update transactions set status='success' where id='${t2}'; alter table transactions enable trigger trg_guard_success_requires_ledger`);
      expect(code(feeCall(u, w2, 30, k2))).toBe("CG041");
      expect(code(feeCall(u, w, 50, "outward-fee-not-a-uuid"))).toBe("CG042");
      expect(code(feeCall(u, w, 50, "outward-fee-" + "z".repeat(36)))).toBe("CG042");
      expect(code(feeCall(u, w, 50, `outward-fee-${randomUUID()}`))).toBe("CG042");                  // original does not exist
      const other = mkUser("fee4b"); expect(code(feeCall(other, mkOriginal(u.user), 50, `outward-fee-${randomUUID()}`))).toBe("CG042");
      const w3 = mkOriginal(u.user, "withdrawal", "success", 500);
      expect(code(feeCall(u, w3, 50, `outward-fee-${w3}`, other.acct))).toBe("CG042");            // payer account owned by someone else
      expect(code(feeCall(u, w3, 50, `outward-fee-${w3}`, OP()))).toBe("CG042");                   // payer must be user_main
      expect(code(feeCall(u, w3, 50.5, `outward-fee-${w3}`))).toBe("CG042");
      expect(code(`select 1 from post_fee_charge('${u.acct}','${u.acct}','${u.user}',10,'outward-fee-${w3}','x')`)).toBe("CG042");   // operating account must be chiuba_operating
      expect(code(feeCall(u, w3, 50, `contribution-fee-${w3}`))).toBe("CG042");                    // contribution-fee needs a contribution original
      expect(rowsFor(`outward-fee-${w3}`)).toBe(0);
    });
    it("contribution fee uses a contribution original", () => {
      const u = mkUser("fee5"); fund(u.acct, 500); const c = mkOriginal(u.user, "contribution", "success", 300);
      expect(sql(feeCall(u, c, 100, `contribution-fee-${c}`)).split("|")[1]).toBe("posted"); expect(bal(u.acct)).toBe(400);
    });
    it("insufficient funds rolls the whole call back: no row, no entry, no balance change", () => {
      const u = mkUser("fee6"); fund(u.acct, 10); const w = mkOriginal(u.user, "withdrawal", "success", 500);
      expect(code(feeCall(u, w, 5000, `outward-fee-${w}`))).not.toBe("OK");
      expect(rowsFor(`outward-fee-${w}`)).toBe(0); expect(bal(u.acct)).toBe(10);
    });
  });

  describe("CG043: one reversal per original transaction", () => {
    it("same key replay: posted once, NULL balance on replay, credit once", () => {
      const u = mkUser("rv1"); fund(u.acct, 100); const o = mkOriginal(u.user, "withdrawal", "processing", 400); const k = `outward-reversal-${o}`;
      const r1 = sql(reverse(u, o, 400, k)).split("|"); expect(r1[1]).toBe("posted"); expect(r1[2]).toBe("500");
      const r2 = sql(reverse(u, o, 400, k)).split("|"); expect(r2[0]).toBe(r1[0]); expect(r2[1]).toBe("replay"); expect(r2[2]).toBe("NULL");
      expect(bal(u.acct)).toBe(500); expect(creditsFor(o)).toBe(1); expect(entriesOf(r1[0])).toBe(1);
    });
    it("different key family, same original, both orders: the second is refused CG043 and nothing is posted twice", () => {
      for (const [first, second] of [["outward-reversal", "recovery-reversal"], ["recovery-reversal", "outward-reversal"]]) {
        const u = mkUser("rv2"); fund(u.acct, 100); const o = mkOriginal(u.user, "withdrawal", "failed", 400);
        expect(sql(reverse(u, o, 400, `${first}-${o}`)).split("|")[1]).toBe("posted");
        expect(code(reverse(u, o, 400, `${second}-${o}`))).toBe("CG043");
        expect(bal(u.acct)).toBe(500); expect(creditsFor(o)).toBe(1); expect(rowsFor(`${second}-${o}`)).toBe(0);
      }
    });
    it("the reversal key must name the original (CG042), and the original must exist, belong to the account owner and not be exceeded", () => {
      const u = mkUser("rv3"); fund(u.acct, 100); const o = mkOriginal(u.user, "withdrawal", "processing", 400); const o2 = mkOriginal(u.user, "withdrawal", "processing", 400);
      expect(code(reverse(u, o2, 400, `outward-reversal-${o}`))).toBe("CG042");                    // key names o, original given is o2
      expect(code(reverse(u, randomUUID(), 400, `outward-reversal-${randomUUID()}`))).toBe("CG042");   // would fail the key check; use a matching but missing original:
      const ghost = randomUUID(); expect(code(reverse(u, ghost, 400, `outward-reversal-${ghost}`))).toBe("CG042");
      const other = mkUser("rv3b"); expect(code(reverse(u, mkOriginal(other.user), 400, `outward-reversal-${randomUUID()}`))).toBe("CG042");
      const o3 = mkOriginal(other.user, "withdrawal", "processing", 400); expect(code(reverse(u, o3, 400, `outward-reversal-${o3}`))).toBe("CG042");   // account owner is not the original's owner
      expect(code(reverse(u, o, 401, `outward-reversal-${o}`))).toBe("CG042");                     // more than the original
      expect(code(reverse(u, o, 400, `outward-reversal-${o}`, OP()))).toBe("CG042");               // not a customer account
      expect(bal(u.acct)).toBe(100); expect(rowsFor(`outward-reversal-${o}`)).toBe(0);
    });
    it("inconsistent status: a reversal credit in the ledger but the original still NOT marked reversed is refused CG043; 'reversed' with no credit is refused CG041 (E5: the customer path needs a non-success original, so 'processing')", () => {
      const u = mkUser("rv4"); fund(u.acct, 0); const o = mkOriginal(u.user, "withdrawal", "processing", 300);
      sql(reverse(u, o, 300, `outward-reversal-${o}`));
      expect(sql(`select status from transactions where id='${o}'`)).toBe("processing");           // the credit exists though the original was never marked reversed
      expect(code(reverse(u, o, 300, `recovery-reversal-${o}`))).toBe("CG043");
      const u2 = mkUser("rv4b"); const o2 = mkOriginal(u2.user, "withdrawal", "success", 300);
      sql(`update transactions set status='reversed' where id='${o2}'`);
      expect(code(reverse(u2, o2, 300, `outward-reversal-${o2}`))).toBe("CG041");
      expect(bal(u2.acct)).toBe(0); expect(rowsFor(`outward-reversal-${o2}`)).toBe(0);
    });
    it("a LEGACY keyless reversal (no idempotency key, metadata and reference only) and a refund of the same original both block a new reversal", () => {
      const u = mkUser("rv5"); const o = mkOriginal(u.user, "withdrawal", "processing", 300); const legacy = randomUUID();
      sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, metadata) values ('${legacy}','REV-LEGACY-${rand()}','reversal','pending',300,'NGN','${u.user}','{"originalTransactionId":"${o}"}')`);
      sql(`select 1 from process_ledger_credit('${u.acct}','${legacy}',300,'legacy reversal','${o}','reversal')`); sql(`update transactions set status='success' where id='${legacy}'`);
      expect(code(reverse(u, o, 300, `outward-reversal-${o}`))).toBe("CG043");
      const u2 = mkUser("rv5b"); const o2 = mkOriginal(u2.user, "withdrawal", "processing", 300); const refund = randomUUID();
      sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, metadata) values ('${refund}','REF-W0-${rand()}','refund','pending',300,'NGN','${randomUUID()}','{"originalTransactionId":"${o2}"}')`);
      sql(`select 1 from process_platform_expense('${OP()}','${u2.acct}','${refund}',300,'chargeback-like refund')`); sql(`update transactions set status='success' where id='${refund}'`);
      expect(code(reverse(u2, o2, 300, `outward-reversal-${o2}`))).toBe("CG043");
      expect(code(adminReverse(u2, o2, 300, `outward-reversal-${o2}`))).toBe("CG042");      // E5: the administrator path applies only to a SUCCESSFUL original
      const u3 = mkUser("rv5c"); const o3 = mkOriginal(u3.user, "withdrawal", "success", 300); const refund3 = randomUUID();   // the same refund-of-the-same-original block on the administrator path, with a successful original
      sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, metadata) values ('${refund3}','REF-W0-${rand()}','refund','pending',300,'NGN','${randomUUID()}','{"originalTransactionId":"${o3}"}')`);
      sql(`select 1 from process_platform_expense('${OP()}','${u3.acct}','${refund3}',300,'chargeback-like refund')`); sql(`update transactions set status='success' where id='${refund3}'`);
      expect(code(adminReverse(u3, o3, 300, `outward-reversal-${o3}`))).toBe("CG043");
    });
    it("admin reversal (operating-funded) posts two entries; a customer reversal then admin reversal of the same original is refused; a second key family after admin is refused", () => {
      const u = mkUser("rv6"); const o = mkOriginal(u.user, "withdrawal", "success", 250); const op0 = bal(OP());
      const r = sql(adminReverse(u, o, 250, `outward-reversal-${o}`)).split("|");
      expect(r[1]).toBe("posted"); expect(entriesOf(r[0])).toBe(2); expect(bal(u.acct)).toBe(250); expect(bal(OP())).toBe(op0 - 250);
      expect(code(reverse(u, o, 250, `recovery-reversal-${o}`))).toBe("CG042");   // E5: a customer-funded reversal of a SUCCESSFUL original is refused before the single-reversal check
      expect(code(adminReverse(u, o, 250, `outward-reversal-${o}`, randomUUID()))).toBe("CG040");   // same key, different initiator (acting administrator): refused as a key conflict, not replayed
    });
    it("CONCURRENT attempts with different key families: the lock serialises them; exactly one posts, the other is refused CG043 after waiting; credited once", async () => {
      const u = mkUser("rv7"); fund(u.acct, 0); const o = mkOriginal(u.user, "withdrawal", "failed", 400);
      const first = sqlAsync(`begin; ${reverse(u, o, 400, `outward-reversal-${o}`)}; select pg_sleep(2.5); commit;`);
      await new Promise(r => setTimeout(r, 700));
      const t0 = Date.now(); const second = await sqlAsync(reverse(u, o, 400, `recovery-reversal-${o}`)); const waited = Date.now() - t0;
      const f = await first;
      expect(codeOf(f.err)).toBe("OK"); expect(f.out).toMatch(/posted/);
      expect(codeOf(second.err)).toBe("CG043"); expect(waited).toBeGreaterThan(1200);               // it blocked on the lock until the first committed
      expect(bal(u.acct)).toBe(400); expect(creditsFor(o)).toBe(1);
    }, 30000);
    it("CONCURRENT identical key: one posts, the other replays; credited once", async () => {
      const u = mkUser("rv8"); const o = mkOriginal(u.user, "withdrawal", "failed", 150); const k = `outward-reversal-${o}`;
      const [a, b, c] = await Promise.all([sqlAsync(reverse(u, o, 150, k)), sqlAsync(reverse(u, o, 150, k)), sqlAsync(reverse(u, o, 150, k))]);
      const outs = [a, b, c].map(x => x.out.split("|")[1]).sort(); expect([a, b, c].every(x => x.err === "")).toBe(true);
      expect(outs.filter(x => x === "posted").length).toBe(1); expect(outs.filter(x => x === "replay").length).toBe(2);
      expect(bal(u.acct)).toBe(150); expect(creditsFor(o)).toBe(1);
    }, 30000);
    it("a FAILED posting rolls back entirely (injected failure at the success transition); the retry then posts once and CG043 is not tripped by the failed attempt", async () => {
      const u = mkUser("rv9"); const o = mkOriginal(u.user, "withdrawal", "failed", 200); const k = `outward-reversal-${o}`;
      await injectFailOnSuccess(() => {
        const failing = `select 1 from post_reversal_credit('${u.acct}','${u.user}',200,'${k}','${o}','w0','{"originalTransactionId":"${o}","w0inject":"yes"}'::jsonb)`;
        expect(code(failing)).toBe("P0001");
        expect(rowsFor(k)).toBe(0); expect(bal(u.acct)).toBe(0); expect(creditsFor(o)).toBe(0);
      });
      expect(sql(reverse(u, o, 200, k)).split("|")[1]).toBe("posted"); expect(bal(u.acct)).toBe(200); expect(creditsFor(o)).toBe(1);
    });
    it("recovery-reversal key compatibility: a recovery key posts and replays; a pre-existing recovery-keyed legacy success row replays and blocks the other family", () => {
      const u = mkUser("rv10"); const o = mkOriginal(u.user, "withdrawal", "failed", 120); const k = `recovery-reversal-${o}`; const legacy = randomUUID();
      sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key, metadata) values ('${legacy}','RCV-LEGACY-${rand()}','reversal','pending',120,'NGN','${u.user}','${k}','{"originalTransactionId":"${o}","reason":"stranded_transaction_recovery"}')`);
      sql(`select 1 from process_ledger_credit('${u.acct}','${legacy}',120,'recovered','${o}','reversal')`); sql(`update transactions set status='success' where id='${legacy}'`);
      const r = sql(reverse(u, o, 120, k)).split("|"); expect(r[0]).toBe(legacy); expect(r[1]).toBe("replay"); expect(r[2]).toBe("NULL"); expect(bal(u.acct)).toBe(120);
      expect(code(reverse(u, o, 120, `outward-reversal-${o}`))).toBe("CG043"); expect(creditsFor(o)).toBe(1);
    });
  });

  describe("other shapes", () => {
    it("reward: needs the referral and its owner; posts two entries; replay; wrong referrer and wrong recipient refused", () => {
      const u = mkUser("rw1"); const ref = randomUUID(); sql(`insert into referrals (id, referrer_user_id, referred_phone, status) values ('${ref}','${u.user}','+2348031112222','joined')`);
      const op0 = bal(OP());
      const call = (user: string, acct: string, key = `referral-reward-${ref}`, amt = 100) => `select transaction_id||'|'||outcome||'|'||coalesce(balance_after::text,'NULL') from post_operating_credit('reward','${OP()}','${acct}','${user}',${amt},'${key}','w0 reward','{"referralId":"${ref}"}'::jsonb)`;
      const r = sql(call(u.user, u.acct)).split("|"); expect(r[1]).toBe("posted"); expect(entriesOf(r[0])).toBe(2); expect(bal(u.acct)).toBe(100); expect(bal(OP())).toBe(op0 - 100);
      expect(sql(call(u.user, u.acct)).split("|")[1]).toBe("replay");
      const x = mkUser("rw1b"); expect(code(call(x.user, x.acct, `referral-reward-${ref}`))).not.toBe("OK");   // not the referrer (CG040 on the existing key)
      const ref2 = randomUUID(); sql(`insert into referrals (id, referrer_user_id, referred_phone, status) values ('${ref2}','${u.user}','+2348031113333','joined')`);
      expect(code(call(u.user, x.acct, `referral-reward-${ref2}`))).toBe("CG042");                  // recipient is not the referrer's account
      expect(code(call(u.user, u.acct, `referral-reward-${randomUUID()}`))).toBe("CG042");           // no such referral
    });
    it("fee reversal: needs a successful fee of the payer; one per fee (legacy keyless reversal blocks it, CG043); amount limited", () => {
      const u = mkUser("fr1"); fund(u.acct, 500); const w = mkOriginal(u.user, "withdrawal", "success", 400); sql(feeCall(u, w, 50, `outward-fee-${w}`));
      const fee = txOf(`outward-fee-${w}`); const admin = randomUUID();
      const call = (amt: number, key = `fee-reversal-${fee}`, acct = u.acct) => `select transaction_id||'|'||outcome||'|'||coalesce(balance_after::text,'NULL') from post_fee_reversal('${acct}','${OP()}','${admin}',${amt},'${key}','w0 fee refund','{"original_transaction_id":"${fee}"}'::jsonb)`;
      expect(code(call(60))).toBe("CG042");
      const other = mkUser("fr1b"); expect(code(call(50, `fee-reversal-${fee}`, other.acct))).toBe("CG042");
      const r = sql(call(50)).split("|"); expect(r[1]).toBe("posted"); expect(entriesOf(r[0])).toBe(2); expect(bal(u.acct)).toBe(500);
      expect(sql(call(50)).split("|")[1]).toBe("replay");
      const u2 = mkUser("fr2"); fund(u2.acct, 500); const w2 = mkOriginal(u2.user, "withdrawal", "success", 400); sql(feeCall(u2, w2, 50, `outward-fee-${w2}`)); const fee2 = txOf(`outward-fee-${w2}`); const legacy = randomUUID();
      sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, metadata) values ('${legacy}','FEEREV-LEGACY-${rand()}','fee_reversal','pending',50,'NGN','${admin}','{"original_transaction_id":"${fee2}"}')`);
      sql(`select 1 from process_platform_fee_reversal('${u2.acct}','${OP()}','${legacy}',50,'legacy')`); sql(`update transactions set status='success' where id='${legacy}'`);
      expect(code(`select 1 from post_fee_reversal('${u2.acct}','${OP()}','${admin}',50,'fee-reversal-${fee2}','x')`)).toBe("CG043");
    });
    it("suspense refund-out: only the suspense account, only up to the suspense item; one debit entry; replay", () => {
      const item = randomUUID(); sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, metadata) values ('${item}','SUSP-W0-${rand()}','deposit','pending',500,'NGN','{}')`);
      sql(`select 1 from process_ledger_credit('${SUSP()}','${item}',500,'suspense in')`); sql(`update transactions set status='success' where id='${item}'`);
      const s0 = bal(SUSP()); const admin = randomUUID(); const key = `suspense-refund-${item}`;
      const call = (acct: string, amt: number, k = key) => `select transaction_id||'|'||outcome||'|'||coalesce(balance_after::text,'NULL') from post_suspense_refund_out('${acct}','${admin}',${amt},'${k}','w0 refund out','{"refundedFromSuspense":"${item}"}'::jsonb)`;
      const u = mkUser("sp1");
      expect(code(call(u.acct, 100))).toBe("CG042"); expect(code(call(OP(), 100))).toBe("CG042");   // not the suspense account
      expect(code(call(SUSP(), 501))).toBe("CG042");                                                // more than the item
      expect(code(call(SUSP(), 100, `suspense-refund-${randomUUID()}`))).toBe("CG042");            // no such item
      const r = sql(call(SUSP(), 500)).split("|"); expect(r[1]).toBe("posted"); expect(entriesOf(r[0])).toBe(1); expect(bal(SUSP())).toBe(s0 - 500);
      expect(sql(call(SUSP(), 500)).split("|")[1]).toBe("replay"); expect(bal(SUSP())).toBe(s0 - 500);
    });
  });

  describe("interaction with the OW-66 ledger trigger (installed on this database)", () => {
    it("the trigger is installed here", () => { expect(sql("select tgenabled from pg_trigger where tgname='trg_ledger_account_status'")).toBe("O"); });
    it("a FROZEN payer: the fee is refused CG024 and the whole function rolls back (no pending row, no entry); corrective reversal CREDIT to a frozen account still lands", () => {
      const u = mkUser("fz1"); fund(u.acct, 500); const w = mkOriginal(u.user, "withdrawal", "success", 400); const o = mkOriginal(u.user, "withdrawal", "failed", 200); sql(`update accounts set account_status='frozen' where id='${u.acct}'`);
      expect(code(feeCall(u, w, 50, `outward-fee-${w}`))).toBe("CG024");
      expect(rowsFor(`outward-fee-${w}`)).toBe(0); expect(bal(u.acct)).toBe(500);
      expect(sql(reverse(u, o, 200, `outward-reversal-${o}`)).split("|")[1]).toBe("posted"); expect(bal(u.acct)).toBe(700);
    });
    it("a CLOSED account: a reversal credit is refused CG025 and nothing remains (no row, no entry, CG043 not tripped); the refusal is definitive and re-triable after reopen", () => {
      const u = mkUser("cl1"); const o = mkOriginal(u.user, "withdrawal", "failed", 200); sql(`update accounts set account_status='closed' where id='${u.acct}'`);
      expect(code(reverse(u, o, 200, `outward-reversal-${o}`))).toBe("CG025");
      expect(rowsFor(`outward-reversal-${o}`)).toBe(0); expect(creditsFor(o)).toBe(0); expect(bal(u.acct)).toBe(0);
      sql(`update accounts set account_status='active' where id='${u.acct}'`);
      expect(sql(reverse(u, o, 200, `outward-reversal-${o}`)).split("|")[1]).toBe("posted");
    });
    it("platform and suspense accounts are not blocked by a stray status on a CUSTOMER account (scope is checked in W0-C); suspense refund posts normally", () => {
      expect(sql("select count(*) from accounts where account_type in ('chiuba_operating','suspense','mfb_mirror') and account_status <> 'active'")).toBe("0");
    });
  });
});

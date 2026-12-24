import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync, execFile } from "node:child_process";
import { promisify } from "node:util";
import os from "node:os";
import path from "node:path";
import { setBalanceViaLedgerSql } from "../helpers/financialFixtures";
import { testDb } from "../helpers/targetDb";

// E5 (Day 78) tests appended to a COPY of the Day 75 v2 suite harness (the v2 suite itself is separate). Original header: OW-92 W0-A (Day 73): the CORRECTED atomic posting functions, migration 20261125100000 (v2), proved on a real DISPOSABLE PostgreSQL (opfund_verify_v) by ACTUAL ledger entries and balances. Never Chiuba-dev. No provider is called.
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


// ───────────────────────── E5 (Day 78): path-specific validation of the ORIGINAL transaction in the atomic reversal functions ─────────────────────────
// The helpers above (mkUser, fund, mkOriginal [which now creates the customer debit behind an outward original], reverse, adminReverse, code, sql, entriesOf, rowsFor, creditsFor, bal) come from the Day 75 v2 suite (copied).
// The E5 migration (supabase/proposed/20261126120000_atomic_reversal_original_validation.sql) is installed by this file when the disposable database does not have it, and removed afterwards by the down file only if this file installed it.
const E5_UP = path.resolve(__dirname, "../../../supabase/proposed/20261126120000_atomic_reversal_original_validation.sql");
const E5_DOWN = path.resolve(__dirname, "../../../supabase/proposed/20261126120000_atomic_reversal_original_validation.down.sql");
const psqlFile = (f: string) => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-q", "-v", "ON_ERROR_STOP=1", "-f", f], { encoding: "utf8" });
const hasE5 = () => Number(sql("select count(*) from pg_proc where proname='_atomic_validate_original' and pronamespace='public'::regnamespace")) === 1;
let e5InstalledHere = false;
/** an outward original WITHOUT any customer debit (raw insert only) */
function mkOriginalNoDebit(user: string, type = "withdrawal", status = "processing", amount = 500): string {
  const id = randomUUID();
  sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by) values ('${id}', 'E5-${rand()}', '${type}', '${status}', ${amount}, 'NGN', '${user}')`);
  return id;
}

d("E5: the database validates the original's type, status and customer debit, per path", () => {
  beforeAll(() => { if (!hasE5() && !process.env.E5_SKIP_INSTALL) { psqlFile(E5_UP); e5InstalledHere = true; } });
  afterAll(() => { if (e5InstalledHere) psqlFile(E5_DOWN); });

  it("0 PRECONDITION: the helper exists, is SECURITY DEFINER with a pinned search path, and nobody can execute it; the two public functions are still service_role-only", () => {
    expect(sql("select count(*) from pg_proc where proname='_atomic_validate_original' and pronamespace='public'::regnamespace and prosecdef and proconfig::text like '%pg_catalog, public, pg_temp%'")).toBe("1");
    expect(sql("select concat_ws(',', has_function_privilege('anon','public._atomic_validate_original(uuid,numeric,uuid,text)','EXECUTE'), has_function_privilege('authenticated','public._atomic_validate_original(uuid,numeric,uuid,text)','EXECUTE'), has_function_privilege('service_role','public._atomic_validate_original(uuid,numeric,uuid,text)','EXECUTE'))")).toBe("f,f,f");
    expect(sql("select concat_ws(',', has_function_privilege('service_role','public.post_reversal_credit(uuid,uuid,numeric,text,uuid,text,jsonb,text)','EXECUTE'), has_function_privilege('anon','public.post_reversal_credit(uuid,uuid,numeric,text,uuid,text,jsonb,text)','EXECUTE'), has_function_privilege('service_role','public.post_operating_credit(text,uuid,uuid,uuid,numeric,text,text,jsonb,text)','EXECUTE'), has_function_privilege('authenticated','public.post_operating_credit(text,uuid,uuid,uuid,numeric,text,text,jsonb,text)','EXECUTE'))")).toBe("t,f,t,f");
  });

  describe("negative: every refusal is CG042, definitive, and leaves nothing behind", () => {
    const nothing = (u: U, o: string, key: string, b = 0) => { expect(rowsFor(key)).toBe(0); expect(creditsFor(o)).toBe(0); expect(bal(u.acct)).toBe(b); };
    it("customer path: a non-outward original (deposit, transfer, contribution) is refused", () => {
      for (const type of ["deposit", "transfer", "contribution"]) {
        const u = mkUser("e5a"); const o = mkOriginalNoDebit(u.user, type, "processing", 300); const key = `outward-reversal-${o}`;
        expect(code(reverse(u, o, 300, key)), type).toBe("CG042"); nothing(u, o, key);
      }
    });
    it("customer path: a SUCCESSFUL outward original is refused (it left Chiuba custody: no credit from nothing), whatever the key family", () => {
      const u = mkUser("e5b"); const o = mkOriginal(u.user, "withdrawal", "success", 300);
      expect(code(reverse(u, o, 300, `outward-reversal-${o}`))).toBe("CG042"); expect(code(reverse(u, o, 300, `recovery-reversal-${o}`))).toBe("CG042"); nothing(u, o, `outward-reversal-${o}`);
    });
    it("customer path: a pending/processing/failed original with NO customer debit is refused (no money was taken, so none can be given back)", () => {
      for (const status of ["pending", "processing", "failed"]) {
        const u = mkUser("e5c"); const o = mkOriginalNoDebit(u.user, "withdrawal", status, 400); const key = `outward-reversal-${o}`;
        expect(code(reverse(u, o, 400, key)), status).toBe("CG042"); nothing(u, o, key);
      }
    });
    it("a debit that was already given back is not a debit any more: net debit below the amount is refused", () => {
      const u = mkUser("e5d"); const o = mkOriginal(u.user, "withdrawal", "processing", 300);
      sql(`select 1 from process_ledger_credit('${u.acct}','${o}',300,'earlier give-back tied to the original')`);       // a credit entry on the same transaction cancels the debit
      expect(code(reverse(u, o, 300, `outward-reversal-${o}`))).toBe("CG042"); expect(rowsFor(`outward-reversal-${o}`)).toBe(0);
    });
    it("the debit must be on the account being credited: a debit on another account of nobody's does not count", () => {
      const u = mkUser("e5e"); const other = mkUser("e5e2"); const o = mkOriginalNoDebit(u.user, "withdrawal", "processing", 300);
      sql(`do $fx$ declare ft uuid := gen_random_uuid(); begin insert into public.transactions (id, transaction_type, status, total_amount, currency) values (ft, 'deposit', 'pending', 300, 'NGN'); perform public.process_ledger_credit('${other.acct}'::uuid, ft, 300, 'x'); update public.transactions set status = 'success' where id = ft; perform public.process_ledger_debit('${other.acct}'::uuid, '${o}'::uuid, 300, 'debit on someone else'); end $fx$`);
      expect(code(reverse(u, o, 300, `outward-reversal-${o}`))).toBe("CG042"); expect(rowsFor(`outward-reversal-${o}`)).toBe(0);
    });
    it("administrator path: only a SUCCESSFUL outward original with a customer debit; processing, failed, deposit, transfer and success-without-debit are all refused", () => {
      const op0 = bal(OP());
      for (const [type, status, debit] of [["withdrawal", "processing", true], ["withdrawal", "failed", true], ["deposit", "success", false], ["transfer", "success", false], ["withdrawal", "success", false]] as const) {
        const u = mkUser("e5f"); const o = debit ? mkOriginal(u.user, type, status, 200) : mkOriginalNoDebit(u.user, type, status, 200); const key = `outward-reversal-${o}`;
        expect(code(adminReverse(u, o, 200, key)), `${type}/${status}/${debit}`).toBe("CG042"); nothing(u, o, key);
      }
      expect(bal(OP())).toBe(op0);
    });
  });

  describe("positive: legitimate originals still post exactly once", () => {
    it.each([["withdrawal", "pending"], ["withdrawal", "processing"], ["withdrawal", "failed"], ["airtime", "processing"], ["data", "failed"], ["bill", "pending"]])("customer path: a %s original in status %s with its customer debit is reversed once, replay returns NULL, the other key family is then CG043", (type, status) => {
      const u = mkUser("e5g"); const o = mkOriginal(u.user, type, status, 350); const key = `outward-reversal-${o}`;
      const r = sql(reverse(u, o, 350, key)).split("|"); expect(r[1]).toBe("posted"); expect(bal(u.acct)).toBe(350);
      const again = sql(reverse(u, o, 350, key)).split("|"); expect(again[1]).toBe("replay"); expect(again[2]).toBe("NULL"); expect(bal(u.acct)).toBe(350);
      expect(code(reverse(u, o, 350, `recovery-reversal-${o}`))).toBe("CG043"); expect(creditsFor(o)).toBe(1);
    });
    it("customer path: a partial amount (below the debit) is allowed once; the remainder is then CG043 (E4 unchanged)", () => {
      const u = mkUser("e5h"); const o = mkOriginal(u.user, "withdrawal", "failed", 500);
      expect(sql(reverse(u, o, 200, `outward-reversal-${o}`)).split("|")[1]).toBe("posted"); expect(code(reverse(u, o, 300, `recovery-reversal-${o}`))).toBe("CG043"); expect(bal(u.acct)).toBe(200);
    });
    it("administrator path: a successful outward original with its debit is credited from the operating account once", () => {
      const u = mkUser("e5i"); const o = mkOriginal(u.user, "bill", "success", 250); const op0 = bal(OP());
      const r = sql(adminReverse(u, o, 250, `outward-reversal-${o}`)).split("|"); expect(r[1]).toBe("posted"); expect(entriesOf(r[0])).toBe(2); expect(bal(u.acct)).toBe(250); expect(bal(OP())).toBe(op0 - 250);
    });
    it("E1 is untouched: an original marked 'reversed' with no credit is still CG041 (not CG042), even with no debit", () => {
      const u = mkUser("e5j"); const o = mkOriginalNoDebit(u.user, "withdrawal", "reversed", 300);
      expect(code(reverse(u, o, 300, `outward-reversal-${o}`))).toBe("CG041"); expect(code(adminReverse(u, o, 300, `outward-reversal-${o}`))).toBe("CG041");
    });
    it("E2 and E3 order is unchanged: more than the original is CG042 and another customer's account is CG042 (both before any posting)", () => {
      const u = mkUser("e5k"); const other = mkUser("e5k2"); const o = mkOriginal(u.user, "withdrawal", "processing", 300);
      expect(code(reverse(u, o, 301, `outward-reversal-${o}`))).toBe("CG042"); expect(code(reverse(other, o, 300, `outward-reversal-${o}`))).toBe("CG042"); expect(creditsFor(o)).toBe(0);
    });
  });

  it("CONCURRENT: two different key families on one valid original at the same moment: exactly one posts, the other is CG043 after waiting, credited once", async () => {
    const u = mkUser("e5l"); const o = mkOriginal(u.user, "withdrawal", "failed", 400);
    const [a, b] = await Promise.all([sqlAsync(reverse(u, o, 400, `outward-reversal-${o}`)), sqlAsync(reverse(u, o, 400, `recovery-reversal-${o}`))]);
    const codes = [codeOf(a.err), codeOf(b.err)].sort(); expect(codes).toEqual(["CG043", "OK"]); expect(bal(u.acct)).toBe(400); expect(creditsFor(o)).toBe(1);
  });
});

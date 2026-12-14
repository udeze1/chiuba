import { describe, it, expect, vi, beforeAll } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync, execFile } from "node:child_process";
import { promisify } from "node:util";
import os from "node:os";
import path from "node:path";
import { createTestUser } from "../helpers/testUser";
import { setBalanceViaLedgerSql } from "../helpers/financialFixtures";
import { testDb } from "../helpers/targetDb";
import { ensureA3AndW7, psqlFileOnTestDb, authoriseAcl } from "../helpers/frozenDebitW7";

// Day 20 review of two proposals, proved on a real DISPOSABLE PostgreSQL (never Chiuba-dev):
//   A. 20261117160000 frozen/closed-account ledger guard (account status enforced on every ledger entry, single-use authorisations)
//   B. 20261117100000 OW-58 file 4 transactions privilege boundary (service_role keeps SELECT, INSERT, UPDATE of five columns only)
// Both must already be installed on the database under test. Assertions use real balances and ledger entries.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "");
const d = describe.skipIf(!LOCAL);
const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const ARGS = (q: string) => ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-c", q];
const sql = (q: string): string => execFileSync(PSQL, ARGS(q), { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim();
const sqlFails = (q: string): string => { try { sql(q); return ""; } catch (e) { return String((e as { stderr?: unknown }).stderr ?? e); } };
const pexec = promisify(execFile);
const sqlAsync = async (q: string): Promise<string> => (await pexec(PSQL, ARGS(q), { encoding: "utf8" })).stdout.replace(/\r/g, "").trim();
const bal = (a: string) => Number(sql(`select balance from accounts where id='${a}'`));
const entries = (a: string) => Number(sql(`select count(*) from ledger_entries where account_id='${a}'`));
const derivable = (a: string) => sql(`select (balance = coalesce((select sum(case when entry_type='credit' then amount else -amount end) from ledger_entries where account_id=a.id),0)) from accounts a where id='${a}'`);
const status = (a: string) => sql(`select account_status from accounts where id='${a}'`);
async function acct(amount: number, st: "active" | "frozen" | "closed" = "active") {
  const u = await createTestUser(`fg-${randomUUID().slice(0, 6)}`); const id = sql(`select id from accounts where owner_id='${u.userId}' and account_type='user_main' limit 1`);
  sql(setBalanceViaLedgerSql(id, amount)); if (st !== "active") sql(`update accounts set account_status='${st}' where id='${id}'`); return { user: u.userId, id };
}
const mkTx = (user: string, type = "withdrawal", st = "pending", amount = 100) => { const id = randomUUID(); sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by) values ('${id}','FG-${id.slice(0, 8)}','${type}','${st}',${amount},'NGN','${user}')`); return id; };
const debit = (a: string, tx: string, amt: number) => `select balance_after from process_ledger_debit('${a}','${tx}',${amt},'frozen guard test')`;
const credit = (a: string, tx: string, amt: number) => `select balance_after from process_ledger_credit('${a}','${tx}',${amt},'frozen guard test')`;
// W0-C (Day 73): the amended proposal records a REQUESTER as well as the approver (the database refuses requester = approver). The positional arguments existing cases use are unchanged; the requester is a fresh person unless given.
const authorise = (tx: string, a: string, max: number, approver = randomUUID(), reason = "court order ref 12345", ev = "EV-1", mins = 60, requester = randomUUID()) => `select authorise_restricted_account_debit('${tx}','${a}',${max},'${requester}','${approver}','${reason}','${ev}',${mins})`;
const overrideRow = (tx: string, a: string) => sql(`select coalesce(consumed_at is not null,false)::text||'|'||max_amount from account_restriction_overrides where transaction_id='${tx}' and account_id='${a}'`);
beforeAll(() => { if (!LOCAL) return; vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {}); });

d("A. frozen/closed-account ledger guard (20261117160000)", () => {
  it("0 PRECONDITIONS: trigger enabled on ledger_entries, trigger functions SECURITY DEFINER with a pinned search_path, authorise function executable by NO API role once the W7 request migration is installed, overrides table has RLS", () => {
    expect(sql("select tgenabled from pg_trigger where tgname='trg_ledger_account_status'")).toBe("O");
    expect(sql("select prosecdef::text||'|'||array_to_string(proconfig,',') from pg_proc where proname='enforce_account_status_on_ledger_entry'")).toBe("true|search_path=pg_catalog, public, pg_temp");
    expect(sql("select prosecdef::text||'|'||array_to_string(proconfig,',') from pg_proc where proname='authorise_restricted_account_debit'")).toBe("true|search_path=pg_catalog, public, pg_temp");
    for (const r of ["anon", "authenticated", "public"]) expect(sql(`select has_function_privilege('${r}', (select oid from pg_proc where proname='authorise_restricted_account_debit'), 'EXECUTE')`), r).toBe("f");
    // Day 90: the intended model is that NO API role can execute the authorisation function (after the W7 request migration only the gated decide function reaches it); the migrations are installed for this check and removed again
    const undo = ensureA3AndW7(sql, psqlFileOnTestDb); try { expect(authoriseAcl(sql)).toBe("f,f,f,f"); } finally { undo(); }
    expect(sql("select relrowsecurity::text from pg_class where relname='account_restriction_overrides'")).toBe("true");
  });

  it("ACTIVE account: debit and credit work (no restriction)", async () => {
    const a = await acct(1000); expect(sqlFails(debit(a.id, mkTx(a.user), 100))).toBe(""); expect(sqlFails(credit(a.id, mkTx(a.user, "deposit"), 50))).toBe(""); expect(bal(a.id)).toBe(950); expect(derivable(a.id)).toBe("t");
  }, 60000);

  it("FROZEN: a debit is refused (CG024) through the ledger debit AND through the fee charge; nothing changes", async () => {
    const a = await acct(1000, "frozen"); const op = sql("select id from accounts where account_type='chiuba_operating'"); const n0 = entries(a.id);
    expect(sqlFails(debit(a.id, mkTx(a.user), 100))).toMatch(/CG024/);
    const feeTx = mkTx(a.user, "fee"); expect(sqlFails(`select * from process_platform_fee_charge('${a.id}','${op}','${feeTx}',10,'fee')`)).toMatch(/CG024/);
    expect(bal(a.id)).toBe(1000); expect(entries(a.id)).toBe(n0);
  }, 60000);

  it("FROZEN: money may still ARRIVE (deposit credit, reversal credit): refunds of the customer's own money are never trapped", async () => {
    const a = await acct(1000, "frozen"); expect(sqlFails(credit(a.id, mkTx(a.user, "deposit"), 200))).toBe(""); expect(sqlFails(credit(a.id, mkTx(a.user, "reversal"), 100))).toBe(""); expect(bal(a.id)).toBe(1300); expect(derivable(a.id)).toBe("t");
  }, 60000);

  it("CLOSED: a credit is refused (CG025) and a debit is refused (CG024); nothing changes", async () => {
    const a = await acct(1000, "closed"); const n0 = entries(a.id);
    expect(sqlFails(credit(a.id, mkTx(a.user, "deposit"), 100))).toMatch(/CG025/); expect(sqlFails(debit(a.id, mkTx(a.user), 100))).toMatch(/CG024/); expect(bal(a.id)).toBe(1000); expect(entries(a.id)).toBe(n0);
  }, 60000);

  it("AUTHORISED recovery: a frozen account is debited once, the authorisation is consumed, the balance equals its ledger", async () => {
    const a = await acct(1000, "frozen"); const tx = mkTx(a.user); sql(authorise(tx, a.id, 400));
    expect(overrideRow(tx, a.id)).toBe("false|400"); expect(sqlFails(debit(a.id, tx, 400))).toBe(""); expect(bal(a.id)).toBe(600); expect(overrideRow(tx, a.id)).toBe("true|400"); expect(derivable(a.id)).toBe("t");
  }, 60000);

  it("REUSE: the same authorisation cannot be used twice (a second debit in the same transaction is refused CG024); a second authorisation for the same (transaction, account) is refused by the unique constraint", async () => {
    const a = await acct(1000, "frozen"); const tx = mkTx(a.user); sql(authorise(tx, a.id, 400)); sql(debit(a.id, tx, 100));
    expect(sqlFails(debit(a.id, tx, 100))).toMatch(/CG024/); expect(bal(a.id)).toBe(900); expect(entries(a.id)).toBe(Number(sql(`select count(*) from ledger_entries where account_id='${a.id}'`)));
    expect(sqlFails(authorise(tx, a.id, 400))).toMatch(/unique|23505/i);
  }, 60000);

  it("AMOUNT: above the limit is refused; exactly the limit is allowed (and consumes the whole authorisation)", async () => {
    const a = await acct(1000, "frozen"); const t1 = mkTx(a.user); sql(authorise(t1, a.id, 300)); expect(sqlFails(debit(a.id, t1, 301))).toMatch(/CG024/); expect(bal(a.id)).toBe(1000);
    expect(sqlFails(debit(a.id, t1, 300))).toBe(""); expect(bal(a.id)).toBe(700);
  }, 60000);

  it("WRONG ACCOUNT and WRONG TRANSACTION: an authorisation for (T, X) does not allow account Y in T, nor account X in another transaction", async () => {
    const x = await acct(1000, "frozen"); const y = await acct(1000, "frozen"); const T = mkTx(x.user); const T2 = mkTx(x.user); sql(authorise(T, x.id, 500));
    expect(sqlFails(debit(y.id, T, 100))).toMatch(/CG024/); expect(sqlFails(debit(x.id, T2, 100))).toMatch(/CG024/); expect(bal(x.id)).toBe(1000); expect(bal(y.id)).toBe(1000); expect(overrideRow(T, x.id)).toBe("false|500");
    expect(sqlFails(debit(x.id, T, 100))).toBe("");
  }, 60000);

  it("EXPIRY: an expired authorisation is refused (inserted already expired by the owner, as the function cannot create one); an authorisation about to expire works until it does (real clock)", async () => {
    const a = await acct(1000, "frozen"); const T = mkTx(a.user);
    sql(`insert into account_restriction_overrides (transaction_id, account_id, max_amount, requester_id, approver_id, reason, evidence_reference, created_at, expires_at) values ('${T}','${a.id}',500,'${randomUUID()}','${randomUUID()}','expired test authorisation','EV-EXP', now() - interval '2 hours', now() - interval '1 hour')`);
    expect(sqlFails(debit(a.id, T, 100))).toMatch(/CG024/); expect(bal(a.id)).toBe(1000);
    const T2 = mkTx(a.user); sql(`insert into account_restriction_overrides (transaction_id, account_id, max_amount, requester_id, approver_id, reason, evidence_reference, created_at, expires_at) values ('${T2}','${a.id}',500,'${randomUUID()}','${randomUUID()}','short lived authorisation','EV-EXP2', now(), now() + interval '3 seconds')`);
    await new Promise(r => setTimeout(r, 4500)); expect(sqlFails(debit(a.id, T2, 100))).toMatch(/CG024/); expect(overrideRow(T2, a.id)).toBe("false|500");   // not consumed by the refused debit
    const T3 = mkTx(a.user); sql(authorise(T3, a.id, 500, randomUUID(), "valid authorisation 60 min", "EV-OK", 60)); expect(sqlFails(debit(a.id, T3, 100))).toBe("");
  }, 60000);

  it("SIMULTANEOUS debit attempts (six connections) against ONE authorisation: exactly one succeeds, the balance falls once, one ledger entry, the authorisation is consumed once", async () => {
    const a = await acct(5000, "frozen"); const T = mkTx(a.user); sql(authorise(T, a.id, 1000)); const n0 = entries(a.id);
    const rs = await Promise.allSettled(Array.from({ length: 6 }, () => sqlAsync(debit(a.id, T, 1000))));
    expect(rs.filter(r => r.status === "fulfilled")).toHaveLength(1); for (const r of rs.filter(r => r.status === "rejected")) expect(String((r as PromiseRejectedResult).reason.stderr)).toMatch(/CG024/);
    expect(bal(a.id)).toBe(4000); expect(entries(a.id)).toBe(n0 + 1); expect(overrideRow(T, a.id)).toBe("true|1000"); expect(derivable(a.id)).toBe("t");
  }, 90000);

  it("TWO DEBIT ENTRIES in one transaction against one authorisation (for example principal and a fee): the second is refused: an authorisation covers ONE ledger entry (documented behaviour)", async () => {
    const a = await acct(1000, "frozen"); const T = mkTx(a.user); sql(authorise(T, a.id, 500)); sql(debit(a.id, T, 100)); expect(sqlFails(debit(a.id, T, 50))).toMatch(/CG024/);
  }, 60000);

  it("CLOSED account, FINAL LAWFUL RELEASE: an authorised debit of a closed account's balance succeeds (stranded funds can be released with evidence); a credit is still refused", async () => {
    const a = await acct(2000, "closed"); const T = mkTx(a.user); sql(authorise(T, a.id, 2000, randomUUID(), "release of stranded balance", "EV-RELEASE"));
    expect(sqlFails(debit(a.id, T, 2000))).toBe(""); expect(bal(a.id)).toBe(0); expect(derivable(a.id)).toBe("t"); expect(sqlFails(credit(a.id, mkTx(a.user, "deposit"), 10))).toMatch(/CG025/);
  }, 60000);

  it("UNFREEZE: after the status returns to active the debit works without any authorisation; freezing again blocks it again", async () => {
    const a = await acct(1000, "frozen"); expect(sqlFails(debit(a.id, mkTx(a.user), 10))).toMatch(/CG024/); sql(`update accounts set account_status='active' where id='${a.id}'`);
    expect(sqlFails(debit(a.id, mkTx(a.user), 10))).toBe(""); sql(`update accounts set account_status='frozen' where id='${a.id}'`); expect(sqlFails(debit(a.id, mkTx(a.user), 10))).toMatch(/CG024/);
  }, 60000);

  it("AUTHORISATION CREATION RULES: refused for an active account, for a non-pending transaction, for a short reason, an empty evidence reference, a bad validity, a non-whole or zero amount; nothing is stored", async () => {
    const act = await acct(100); const fr = await acct(100, "frozen"); const T = mkTx(fr.user); const done = mkTx(fr.user, "withdrawal", "failed"); const before = Number(sql("select count(*) from account_restriction_overrides"));
    expect(sqlFails(authorise(mkTx(act.user), act.id, 100))).toMatch(/active/); expect(sqlFails(authorise(done, fr.id, 100))).toMatch(/pending or processing/); expect(sqlFails(authorise(T, fr.id, 100, randomUUID(), "short"))).toMatch(/reason|check/i);
    expect(sqlFails(authorise(T, fr.id, 100, randomUUID(), "long enough reason", " "))).toMatch(/evidence|check/i); expect(sqlFails(authorise(T, fr.id, 100, randomUUID(), "long enough reason", "EV", 0))).toMatch(/validity/); expect(sqlFails(authorise(T, fr.id, 100, randomUUID(), "long enough reason", "EV", 1441))).toMatch(/validity/);
    expect(sqlFails(authorise(T, fr.id, 0))).toMatch(/whole number/); expect(sqlFails(authorise(T, fr.id, 10.5))).toMatch(/whole number/); expect(sqlFails(`select authorise_restricted_account_debit('${T}','${fr.id}',100,'${randomUUID()}',NULL,'long enough reason','EV',60)`)).toMatch(/approver/);
    expect(Number(sql("select count(*) from account_restriction_overrides"))).toBe(before);
  }, 60000);

  it("ROLES on the authorisation table and function: anon/authenticated nothing; service_role SELECT only (no INSERT/UPDATE/DELETE/TRUNCATE); owner cannot delete or rewrite (CG026); consumed row immutable", async () => {
    const a = await acct(1000, "frozen"); const T = mkTx(a.user); sql(authorise(T, a.id, 300)); const id = sql(`select id from account_restriction_overrides where transaction_id='${T}'`);
    for (const r of ["anon", "authenticated"]) { for (const q of ["select 1 from account_restriction_overrides limit 1", `update account_restriction_overrides set max_amount=1 where id='${id}'`, `delete from account_restriction_overrides where id='${id}'`, "truncate account_restriction_overrides", `select authorise_restricted_account_debit('${T}','${a.id}',1,'${randomUUID()}','${randomUUID()}','long enough reason','EV',5)`]) expect(sqlFails(`set role ${r}; ${q}`), `${r}: ${q}`).toMatch(/permission denied/); }
    expect(sqlFails(`set role service_role; select count(*) from account_restriction_overrides`)).toBe("");
    for (const q of [`insert into account_restriction_overrides (transaction_id, account_id, max_amount, requester_id, approver_id, reason, evidence_reference, expires_at) values ('${T}','${a.id}',1,'${randomUUID()}','${randomUUID()}','long enough reason','EV', now())`, `update account_restriction_overrides set max_amount=999999 where id='${id}'`, `update account_restriction_overrides set consumed_at=now() where id='${id}'`, `delete from account_restriction_overrides where id='${id}'`, "truncate account_restriction_overrides"]) expect(sqlFails(`set role service_role; ${q}`), q).toMatch(/permission denied/);
    expect(sqlFails(`update account_restriction_overrides set max_amount=999999 where id='${id}'`)).toMatch(/CG026/); expect(sqlFails(`delete from account_restriction_overrides where id='${id}'`)).toMatch(/CG026/);
    sql(debit(a.id, T, 300)); expect(sqlFails(`update account_restriction_overrides set consumed_at=null where id='${id}'`)).toMatch(/CG026/); expect(sqlFails(`update account_restriction_overrides set consumed_at=now() where id='${id}'`)).toMatch(/CG026/);
  }, 60000);

  it("DOCUMENTED GAP (not a defect of the trigger): service_role CAN change accounts.account_status directly (UPDATE of account_status is granted: admin freeze/unfreeze uses it), including closed -> active and frozen -> active, with no database-level authorisation or history", async () => {
    const a = await acct(100, "closed"); expect(sql("select string_agg(a.attname, ',') from pg_attribute a where a.attrelid='public.accounts'::regclass and a.attnum>0 and has_column_privilege('service_role','public.accounts', a.attnum, 'UPDATE')")).toMatch(/account_status/);
    expect(sqlFails(`set role service_role; update accounts set account_status='active' where id='${a.id}'`)).toBe(""); expect(status(a.id)).toBe("active");
    expect(sqlFails(`set role service_role; update accounts set balance=balance+1 where id='${a.id}'`)).toMatch(/permission denied/);   // balance cannot be changed directly
  }, 60000);

  it("LEDGER TRUTH after every test above: the immutable ledger rejects mutation and the guard did not weaken existing integrity triggers", () => {
    expect(sql("select count(*) from pg_trigger where tgrelid='public.ledger_entries'::regclass and not tgisinternal and tgenabled='O'")).toBe("5");
    const x = sqlFails("update ledger_entries set amount=amount where id=(select id from ledger_entries limit 1)"); expect(x).toMatch(/ERROR/);
  });
});

d("B. transactions privilege boundary (file 4, 20261117100000)", () => {
  const user = async () => (await createTestUser(`tb-${randomUUID().slice(0, 6)}`)).userId;
  const asSvc = (q: string) => `set role service_role; ${q}`;
  const fresh = async (st = "pending") => { const u = await user(); const id = randomUUID(); sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key) values ('${id}','TB-${id.slice(0, 8)}','withdrawal','${st}',100,'NGN','${u}','tb-${id}')`); return { u, id }; };
  it("0 PRECONDITIONS: service_role holds exactly SELECT, INSERT at table level and UPDATE on five columns; anon/authenticated/PUBLIC nothing; truncate trigger enabled", () => {
    expect(sql("select string_agg(p, ',' order by p) from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p where has_table_privilege('service_role','public.transactions',p)")).toBe("INSERT,SELECT");
    expect(sql("select string_agg(a.attname, ',' order by a.attname) from pg_attribute a where a.attrelid='public.transactions'::regclass and a.attnum>0 and not a.attisdropped and has_column_privilege('service_role','public.transactions',a.attnum,'UPDATE')")).toBe("metadata,reference,settlement_batch_id,status,updated_at");
    for (const r of ["anon", "authenticated", "public"]) expect(sql(`select count(*) from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p where has_table_privilege('${r}','public.transactions',p)`), r).toBe("0");
    expect(sql("select tgenabled from pg_trigger where tgname='trg_transactions_no_truncate'")).toBe("O");
  });
  it("SERVICE_ROLE operations the application performs still work: SELECT, INSERT (claim), UPDATE of status / metadata / reference / updated_at / settlement_batch_id (also together)", async () => {
    const t = await fresh(); expect(sqlFails(asSvc(`select id from transactions where id='${t.id}'`))).toBe("");
    expect(sqlFails(asSvc(`update transactions set metadata='{"a":1}', reference='TB-NEW-${t.id.slice(0, 6)}', updated_at=now(), settlement_batch_id=NULL, status='failed' where id='${t.id}'`))).toBe("");
    expect(sqlFails(asSvc(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key) values (gen_random_uuid(),'TB-INS','withdrawal','pending',5,'NGN','${t.u}','tb-ins-${randomUUID()}')`))).toBe("");
  }, 60000);
  it("SERVICE_ROLE updates of every other column are refused (permission denied); DELETE and TRUNCATE refused; REFERENCES and TRIGGER refused", async () => {
    const t = await fresh(); for (const col of ["id", "transaction_type", "total_amount", "currency", "initiated_by", "created_at", "idempotency_key", "is_test_origin"]) {
      const v = col === "id" ? "gen_random_uuid()" : col === "created_at" ? "now()" : col === "is_test_origin" ? "true" : col === "total_amount" ? "1" : col === "initiated_by" ? `'${t.u}'` : "'x'";
      expect(sqlFails(asSvc(`update transactions set ${col}=${v} where id='${t.id}'`)), col).toMatch(/permission denied/); }
    expect(sqlFails(asSvc(`delete from transactions where id='${t.id}'`))).toMatch(/permission denied/); expect(sqlFails(asSvc("truncate transactions"))).toMatch(/permission denied/);
    expect(sqlFails(asSvc("create trigger zz_t before update on transactions for each row execute function public.guard_transaction_status_transition()"))).toMatch(/permission denied|must be owner/);
    expect(sql(`select total_amount||'|'||transaction_type from transactions where id='${t.id}'`)).toBe("100|withdrawal");
  }, 60000);
  it("ANON and AUTHENTICATED: no SELECT, INSERT, UPDATE, DELETE or TRUNCATE", async () => {
    const t = await fresh(); for (const r of ["anon", "authenticated"]) for (const q of ["select 1 from transactions limit 1", `insert into transactions (id, reference, transaction_type, status, total_amount, currency) values (gen_random_uuid(),'X','withdrawal','pending',1,'NGN')`, `update transactions set status='failed' where id='${t.id}'`, `delete from transactions where id='${t.id}'`, "truncate transactions"]) expect(sqlFails(`set role ${r}; ${q}`), `${r}: ${q}`).toMatch(/permission denied/);
  }, 60000);
  it("TRUNCATE guard: the table OWNER's plain TRUNCATE is refused by the ledger foreign key, and TRUNCATE ... CASCADE (from transactions or accounts) is stopped by the guard itself (CG020), not only by privileges; the rows survive", async () => {
    const t = await fresh(); expect(sqlFails("truncate transactions")).toMatch(/cannot truncate a table referenced in a foreign key|CG020/);   /* a plain TRUNCATE is refused earlier by the ledger foreign key */ expect(sqlFails("truncate transactions cascade")).toMatch(/CG020/); expect(sqlFails("truncate accounts cascade")).toMatch(/CG020/);
    expect(sql(`select count(*) from transactions where id='${t.id}'`)).toBe("1");
  }, 60000);
  it("STATUS LIFECYCLE as service_role stays possible and guarded: pending -> failed -> pending allowed; success WITHOUT a ledger entry refused (CG005); success WITH one allowed; success -> reversed allowed; reversed is final (CG030)", async () => {
    const t = await fresh(); expect(sqlFails(asSvc(`update transactions set status='failed' where id='${t.id}'`))).toBe(""); expect(sqlFails(asSvc(`update transactions set status='pending' where id='${t.id}'`))).toBe("");
    expect(sqlFails(asSvc(`update transactions set status='success' where id='${t.id}'`))).toMatch(/CG005/);
    const a = await acct(1000); const tx = mkTx(a.user); sql(debit(a.id, tx, 100)); expect(sqlFails(asSvc(`update transactions set status='success' where id='${tx}'`))).toBe(""); expect(sqlFails(asSvc(`update transactions set status='reversed' where id='${tx}'`))).toBe("");
    expect(sqlFails(asSvc(`update transactions set status='success' where id='${tx}'`))).toMatch(/CG030/);
  }, 60000);
  it("SECURITY DEFINER database workflows that write transactions are unaffected (they run as the owner): the two functions that write the table are SECURITY DEFINER and executable by service_role", () => {
    expect(sql("select string_agg(proname||':'||prosecdef::text, ',' order by proname) from pg_proc where pronamespace='public'::regnamespace and prokind='f' and prosrc ~* '(insert\\s+into\\s+(public\\.)?transactions\\M|update\\s+(public\\.)?transactions\\M|delete\\s+from\\s+(public\\.)?transactions\\M)' and proname not like 'post_%' and proname not in ('_atomic_claim')")).toMatch(/process_chargeback_refund:true,reconcile_fail_transaction_if_no_ledger:true/);
  });
  it("DELETE by the table OWNER (and any SECURITY DEFINER function): file 4 ALONE left it possible for a transaction without a ledger entry (its documented limit); with the consolidated OW-58 trigger 20261119110000 installed, as in the proposed set, it is refused (CG032). W0-B (Day 73) adapted this case to the full proposed set", async () => {
    const t = await fresh(); const guarded = sql("select count(*) from pg_trigger where tgname='trg_transactions_no_delete'") === "1";
    if (guarded) { expect(sqlFails(`delete from transactions where id='${t.id}'`)).toMatch(/CG032/); expect(sql(`select count(*) from transactions where id='${t.id}'`)).toBe("1"); }
    else { expect(sqlFails(`delete from transactions where id='${t.id}'`)).toBe(""); expect(sql(`select count(*) from transactions where id='${t.id}'`)).toBe("0"); }
  }, 60000);
});

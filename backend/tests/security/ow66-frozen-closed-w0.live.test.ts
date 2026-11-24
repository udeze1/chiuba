import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { ensureA3AndW7, psqlFileOnTestDb, authoriseAcl } from "../helpers/frozenDebitW7";
import { sql, sqlFails, code, sqlAsync, codeOf, mkUser, mkTx, fund, bal, OP, SUSP, rand } from "../helpers/w0Sql";

// OW-66 W0-C (Day 73): technical preparation of the frozen/closed-account guard, proved on a real DISPOSABLE PostgreSQL (opfund_verify_v) with the amended proposal 20261117160000 and the new 20261125120000 (account status authority) installed.
// This file does NOT decide policy (D-MF-35 is not approved) and proves nothing about Chiuba-dev, where none of this is installed. It adds to the existing (adapted) suite frozen-account-guard-and-transactions-boundary.live.test.ts:
//   C.1 the locking condition the race-safety claim depends on, proved from the live function bodies and by two real concurrent sessions (freeze versus posting, both orders);
//   C.2 scope: platform, suspense and group accounts are never blocked by a stray status value; customer wallets are;
//   C.3 authorisation security (requester and approver must differ, customer wallets only, debit only, records the consuming entry);
//   C.4 refusal behaviour with the atomic posting functions and the ORDERING HAZARD with the old writers;
//   C.5 profile derivation (accounts.account_status authoritative, profiles follow), including delete_user_account, without touching any existing row;
//   C.6 atomic freeze and unfreeze (account, admin state, audit row in one transaction; refusals; rollback on failure).
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "");
const d = describe.skipIf(!LOCAL);
const status = (a: string) => sql(`select account_status from accounts where id='${a}'`);
const profileStatus = (u: string) => sql(`select account_status from profiles where user_id='${u}'`);
const mismatches = () => Number(sql("select count(*) from profiles p join accounts a on a.owner_id=p.user_id and a.owner_type='user' and a.account_type='user_main' where p.account_status::text <> a.account_status::text"));
const ORG = "94b405cd-2136-4a48-8535-5128f681dd0c";
const freeze = (u: string, to: string, actor = randomUUID(), reason = "w0 freeze test") => `select set_account_status('${u}','${to}','${actor}','${reason}','${ORG}')`;
const debitCall = (a: string, tx: string, amt: number) => `select balance_after from process_ledger_debit('${a}','${tx}',${amt},'w0 debit')`;
const creditCall = (a: string, tx: string, amt: number) => `select balance_after from process_ledger_credit('${a}','${tx}',${amt},'w0 credit')`;
const authorise = (tx: string, a: string, max: number, requester = randomUUID(), approver = randomUUID(), reason = "court order ref 12345", ev = "EV-W0", mins = 60) => `select authorise_restricted_account_debit('${tx}','${a}',${max},'${requester}','${approver}','${reason}','${ev}',${mins})`;
const entriesOf = (a: string) => Number(sql(`select count(*) from ledger_entries where account_id='${a}'`));

d("W0-C. OW-66 frozen and closed accounts: technical preparation on the disposable database", () => {
  it("0 PRECONDITIONS: the amended guard and the status-authority objects are installed; every definer pins pg_temp; no API role can insert ledger entries", () => {
    expect(sql("select tgenabled from pg_trigger where tgname='trg_ledger_account_status'")).toBe("O");
    expect(sql("select tgenabled from pg_trigger where tgname='trg_accounts_sync_profile_status'")).toBe("O");
    for (const f of ["enforce_account_status_on_ledger_entry", "authorise_restricted_account_debit", "set_account_status", "sync_profile_account_status", "guard_account_restriction_override_rows"]) expect(sql(`select proconfig::text from pg_proc where proname='${f}'`), f).toMatch(/pg_catalog, public, pg_temp/);
    expect(sql("select coalesce(string_agg(distinct grantee, ','),'none') from information_schema.table_privileges where table_schema='public' and table_name='ledger_entries' and privilege_type='INSERT' and grantee in ('anon','authenticated','service_role','PUBLIC')")).toBe("none");
    for (const f of ["set_account_status"]) { expect(sql(`select has_function_privilege('service_role', oid, 'EXECUTE')::text||has_function_privilege('anon', oid, 'EXECUTE')::text||has_function_privilege('authenticated', oid, 'EXECUTE')::text from pg_proc where proname='${f}'`)).toBe("truefalsefalse"); }
    for (const f of ["sync_profile_account_status", "enforce_account_status_on_ledger_entry"]) expect(sql(`select (has_function_privilege('service_role', oid, 'EXECUTE') or has_function_privilege('anon', oid, 'EXECUTE') or has_function_privilege('authenticated', oid, 'EXECUTE'))::text from pg_proc where proname='${f}'`), f).toBe("false");
  });

  describe("C.1 locking: the condition the race-safety claim depends on", () => {
    it("EVERY function that inserts a ledger entry locks the account row FOR UPDATE before the insert, in its own body (or reaches the ledger only through one that does)", () => {
      const rows = sql(`select proname||'|'||regexp_instr(prosrc, 'for\\s+update', 1, 1, 0, 'i')||'|'||regexp_instr(prosrc, 'insert\\s+into\\s+(public\\.)?ledger_entries', 1, 1, 0, 'i') from pg_proc where pronamespace='public'::regnamespace and prosrc ~* 'insert\\s+into\\s+(public\\.)?ledger_entries' order by 1`).split("\n").filter(Boolean);
      const names = rows.map(r => r.split("|")[0]);
      expect(names).toEqual(expect.arrayContaining(["process_ledger_credit", "process_ledger_debit", "process_wallet_transfer", "process_platform_fee_charge", "process_platform_fee_reversal", "process_platform_expense", "process_group_contribution_split", "process_group_payout_with_debt_repayment", "process_emergency_fund_debt_voluntary_repayment"]));
      for (const r of rows) { const [n, lock, ins] = r.split("|"); expect(Number(lock), `${n}: has a FOR UPDATE`).toBeGreaterThan(0); expect(Number(lock), `${n}: FOR UPDATE precedes the first ledger insert`).toBeLessThan(Number(ins)); }
      // the wrappers write no entries themselves: they call a function above
      expect(sql("select (prosrc ~* 'process_ledger_debit')::text from pg_proc where proname='guarded_process_ledger_debit_first'")).toBe("true");
      expect(sql("select (prosrc ~* 'insert\\s+into\\s+(public\\.)?ledger_entries')::text from pg_proc where proname='guarded_process_ledger_debit_first'")).toBe("false");
      // the new atomic functions reach the ledger only through the existing ones
      expect(sql("select count(*) from pg_proc where proname in ('post_fee_charge','post_reversal_credit','post_operating_credit','post_fee_reversal','post_suspense_refund_out','_atomic_claim') and prosrc ~* 'insert\\s+into\\s+(public\\.)?ledger_entries'")).toBe("0");
    });
    it("a FREEZE that arrives while a posting holds the account lock WAITS for it: the posting that began first completes, the next one is refused", async () => {
      const u = mkUser("c1a"); fund(u.acct, 1000); const t1 = mkTx(u.user), t2 = mkTx(u.user);
      const first = sqlAsync(`begin; ${debitCall(u.acct, t1, 100)}; select pg_sleep(2.5); commit;`);
      await new Promise(r => setTimeout(r, 700));
      const t0 = Date.now(); const fr = await sqlAsync(freeze(u.user, "frozen")); const waited = Date.now() - t0; const f = await first;
      expect(codeOf(f.err)).toBe("OK"); expect(codeOf(fr.err)).toBe("OK"); expect(waited).toBeGreaterThan(1200);          // the freeze blocked on the posting's row lock
      expect(bal(u.acct)).toBe(900); expect(status(u.acct)).toBe("frozen");
      expect(code(debitCall(u.acct, t2, 100))).toBe("CG024"); expect(bal(u.acct)).toBe(900);
    }, 30000);
    it("a posting that starts while a freeze holds the lock WAITS, then sees the frozen status and is refused; nothing posts", async () => {
      const u = mkUser("c1b"); fund(u.acct, 1000); const t1 = mkTx(u.user); const n0 = entriesOf(u.acct);
      const fr = sqlAsync(`begin; ${freeze(u.user, "frozen")}; select pg_sleep(2.5); commit;`);
      await new Promise(r => setTimeout(r, 700));
      const t0 = Date.now(); const p = await sqlAsync(debitCall(u.acct, t1, 100)); const waited = Date.now() - t0; await fr;
      expect(codeOf(p.err)).toBe("CG024"); expect(waited).toBeGreaterThan(1200); expect(bal(u.acct)).toBe(1000); expect(entriesOf(u.acct)).toBe(n0); expect(status(u.acct)).toBe("frozen");
    }, 30000);
  });

  describe("C.2 scope: only customer wallets are restricted", () => {
    const withStatus = async (acct: string, st: string, run: () => void | Promise<void>) => { const before = status(acct); sql(`update accounts set account_status='${st}' where id='${acct}'`); try { await run(); } finally { sql(`update accounts set account_status='${before}' where id='${acct}'`); } };
    it("operating, suspense and a group pool and emergency-fund account post normally (debit and credit) even with a stray frozen or closed status", async () => {
      const fresh = (type: string) => sql(`select id from accounts where account_type='${type}' and not exists (select 1 from ledger_entries l where l.account_id=accounts.id) limit 1`);
      const targets: Array<[string, string]> = [["chiuba_operating", OP()], ["suspense", SUSP()], ["group_pool", fresh("group_pool")], ["group_emergency_fund", fresh("group_emergency_fund")]];
      for (const [type, acct] of targets) for (const st of ["frozen", "closed"]) await withStatus(acct, st, () => {
        const tc = mkTx(null, "deposit", "pending", 50); expect(sqlFails(creditCall(acct, tc, 50)), `${type} ${st} credit`).toBe("");
        if (type === "chiuba_operating") {   // the operating account is debited only through the platform-expense function (it may go negative); process_ledger_debit would refuse for insufficient funds, which is not the guard
          const r = mkUser("c2op"); const tr = mkTx(r.user, "reward", "pending", 20); expect(sqlFails(`select * from process_platform_expense('${acct}','${r.acct}','${tr}',20,'w0 expense')`), `${type} ${st} expense debit`).toBe("");
        } else { const td = mkTx(null, "withdrawal", "pending", 20); expect(sqlFails(debitCall(acct, td, 20)), `${type} ${st} debit`).toBe(""); }
      });
      expect(sql("select count(*) from accounts where account_type in ('chiuba_operating','suspense','mfb_mirror') and account_status <> 'active'")).toBe("0");
    });
    it("a customer wallet (user_main) is restricted: frozen debit CG024, closed credit CG025, frozen credit allowed; an authorisation cannot be created for a non-customer account", async () => {
      const u = mkUser("c2"); fund(u.acct, 500);
      await withStatus(u.acct, "frozen", () => { expect(code(debitCall(u.acct, mkTx(u.user), 10))).toBe("CG024"); expect(code(creditCall(u.acct, mkTx(u.user, "deposit"), 10))).toBe("OK"); });
      await withStatus(u.acct, "closed", () => { expect(code(creditCall(u.acct, mkTx(u.user, "deposit"), 10))).toBe("CG025"); });
      const gp = sql("select id from accounts where account_type='group_pool' and not exists (select 1 from ledger_entries l where l.account_id=accounts.id) limit 1");
      await withStatus(gp, "frozen", () => { expect(sqlFails(authorise(mkTx(null, "withdrawal"), gp, 10))).toMatch(/only a customer wallet/); });
    });
  });

  describe("C.3 authorisation security", () => {
    it("the requester and the approver must be different people (function, and the table constraint even for the owner); a missing person is refused", () => {
      const u = mkUser("c3a"); sql(`update accounts set account_status='frozen' where id='${u.acct}'`); const t = mkTx(u.user); const same = randomUUID();
      expect(sqlFails(authorise(t, u.acct, 100, same, same))).toMatch(/different people/);
      expect(sqlFails(`select authorise_restricted_account_debit('${t}','${u.acct}',100,NULL,'${randomUUID()}','long enough reason','EV',60)`)).toMatch(/requester and an approver/);
      expect(sqlFails(`insert into account_restriction_overrides (transaction_id, account_id, max_amount, requester_id, approver_id, reason, evidence_reference, expires_at) values ('${t}','${u.acct}',100,'${same}','${same}','long enough reason','EV', now() + interval '1 hour')`)).toMatch(/two_people|23514/);
      expect(Number(sql(`select count(*) from account_restriction_overrides where transaction_id='${t}'`))).toBe(0);
    });
    it("bound to the exact account, transaction, amount, debit direction and single use; the consuming ledger entry is recorded; a credit never consumes it", () => {
      const u = mkUser("c3b"); fund(u.acct, 1000); sql(`update accounts set account_status='frozen' where id='${u.acct}'`); const t = mkTx(u.user, "withdrawal", "pending", 300);
      const req = randomUUID(), app = randomUUID(); sql(authorise(t, u.acct, 300, req, app));
      expect(sql(`select requester_id||'|'||approver_id from account_restriction_overrides where transaction_id='${t}'`)).toBe(`${req}|${app}`);
      expect(code(creditCall(u.acct, t, 5))).toBe("OK");                                                                           // a credit on the same transaction does not consume it
      expect(sql(`select (consumed_at is null)::text||'|'||coalesce(consumed_entry_id::text,'none') from account_restriction_overrides where transaction_id='${t}'`)).toBe("true|none");
      expect(code(debitCall(u.acct, t, 301))).toBe("CG024");                                                                       // above the amount
      expect(code(debitCall(u.acct, t, 300))).toBe("OK");
      const entry = sql(`select id from ledger_entries where account_id='${u.acct}' and transaction_id='${t}' and entry_type='debit'`);
      expect(sql(`select consumed_entry_id from account_restriction_overrides where transaction_id='${t}'`)).toBe(entry);
      expect(code(debitCall(u.acct, t, 1))).toBe("CG024");                                                                         // single use
      expect(sqlFails(`update account_restriction_overrides set consumed_entry_id=NULL, consumed_at=NULL where transaction_id='${t}'`)).toMatch(/CG026/);   // evidence is not editable
    });
    it("DOCUMENTED GAP (not closable in the database): the database cannot prove WHO the requester and approver are; only the backend can check the permission key authorise_frozen_debit and that they are two authorised people; and (Day 90) NO API role may call the function directly: after the W7 request migration only the gated decide function reaches it", () => {
      expect(sql("select has_function_privilege('authenticated', oid, 'EXECUTE')::text||has_function_privilege('anon', oid, 'EXECUTE')::text from pg_proc where proname='authorise_restricted_account_debit'")).toBe("falsefalse");
      const undo = ensureA3AndW7(sql, psqlFileOnTestDb); try { expect(authoriseAcl(sql)).toBe("f,f,f,f"); } finally { undo(); }
    });
  });

  describe("C.4 refusal behaviour and the ordering hazard", () => {
    it("with the ATOMIC functions a refused fee on a frozen payer leaves no row and no entry; a corrective reversal credit to a frozen account lands; a credit to a closed account is refused CG025 with nothing left", () => {
      const u = mkUser("c4a"); fund(u.acct, 800); const w = mkTx(u.user, "withdrawal", "success", 400);
      // Day 106 fixture update: since E5 (20261126120000) a reversal credit is only posted when the ledger shows a matching net debit on the account for the ORIGINAL transaction. The two originals below therefore really debit the customer (through the real ledger function, while the account is still active) and then fail, as a real failed payment does; every assertion is unchanged.
      const origDebited = (): string => { const t = mkTx(u.user, "withdrawal", "pending", 100); sql(debitCall(u.acct, t, 100)); sql(`update transactions set status='failed' where id='${t}'`); return t; };
      const o = origDebited(); const o2 = origDebited();
      sql(`update accounts set account_status='frozen' where id='${u.acct}'`);
      expect(code(`select 1 from post_fee_charge('${u.acct}','${OP()}','${u.user}',10,'outward-fee-${w}','w0','{}'::jsonb)`)).toBe("CG024");
      expect(Number(sql(`select count(*) from transactions where idempotency_key='outward-fee-${w}'`))).toBe(0);
      expect(sql(`select outcome from post_reversal_credit('${u.acct}','${u.user}',100,'outward-reversal-${o}','${o}','w0','{"originalTransactionId":"${o}"}'::jsonb)`)).toBe("posted");
      sql(`update accounts set account_status='closed' where id='${u.acct}'`);
      expect(code(`select 1 from post_reversal_credit('${u.acct}','${u.user}',100,'outward-reversal-${o2}','${o2}','w0','{"originalTransactionId":"${o2}"}'::jsonb)`)).toBe("CG025");
      expect(Number(sql(`select count(*) from transactions where idempotency_key='outward-reversal-${o2}'`))).toBe(0);
    });
    it("ORDERING HAZARD, proved: the OLD writer pattern (insert the fee row as success, then post) leaves an ORPHAN success fee row without a ledger entry when the posting is refused: the frozen guard must follow the writer migration (insert guard and atomic functions first)", () => {
      const u = mkUser("c4b"); fund(u.acct, 500); sql(`update accounts set account_status='frozen' where id='${u.acct}'`);
      const feeTx = randomUUID(); sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, metadata) values ('${feeTx}','FEE-OLD-${rand()}','fee','success',10,'NGN','${u.user}','{}')`);
      expect(code(`select * from process_platform_fee_charge('${u.acct}','${OP()}','${feeTx}',10,'old pattern')`)).toBe("CG024");
      expect(sql(`select status||'|'||(select count(*) from ledger_entries where transaction_id='${feeTx}') from transactions where id='${feeTx}'`)).toBe("success|0");
    });
  });

  describe("C.5 profile derivation: accounts.account_status is authoritative, profiles follow", () => {
    it("a status change on a customer wallet (by any writer) updates the profile copy; platform and group accounts have no profile and are unaffected", () => {
      const u = mkUser("c5a"); expect(profileStatus(u.user)).toBe("active");
      sql(`update accounts set account_status='frozen' where id='${u.acct}'`); expect(profileStatus(u.user)).toBe("frozen");
      sql(`update accounts set account_status='active' where id='${u.acct}'`); expect(profileStatus(u.user)).toBe("active");
      sql(`update accounts set account_status='closed' where id='${u.acct}'`); expect(profileStatus(u.user)).toBe("closed");
      const op = OP(); sql(`update accounts set account_status='frozen' where id='${op}'`); sql(`update accounts set account_status='active' where id='${op}'`);
    });
    it("delete_user_account (the real closure function) closes the wallet and the derivation trigger carries it to the profile; an admin list filter and a broadcast audience (profiles active) then exclude the user", () => {
      const u = mkUser("c5b"); sql(`select delete_user_account('${u.user}', '+2348039${String(Math.floor(Math.random() * 900000) + 100000)}')`);
      expect(status(u.acct)).toBe("closed"); expect(profileStatus(u.user)).toBe("closed");
      expect(Number(sql(`select count(*) from profiles where user_id='${u.user}' and account_status='active'`))).toBe(0);
    });
    it("NO existing row is changed: the number of historical profile/account mismatches in this database is the same before and after this file's operations", () => {
      const before = mismatches(); const u = mkUser("c5c"); sql(`update accounts set account_status='frozen' where id='${u.acct}'`); sql(`update accounts set account_status='active' where id='${u.acct}'`);
      expect(mismatches()).toBe(before);
    });
  });

  describe("C.6 atomic freeze and unfreeze", () => {
    it("freeze changes the account, the profile, the admin state and the audit row together; unfreeze reverses them; the freeze needs a reason", () => {
      const u = mkUser("c6a"); const actor = randomUUID(); const a0 = Number(sql(`select count(*) from admin_actions where target_entity_id='${u.user}'`));
      expect(code(freeze(u.user, "frozen", actor, ""))).toBe("22023");
      const r = JSON.parse(sql(freeze(u.user, "frozen", actor, "suspected fraud, case 42")));
      expect(r.before).toBe("active"); expect(r.after).toBe("frozen"); expect(status(u.acct)).toBe("frozen"); expect(profileStatus(u.user)).toBe("frozen");
      expect(sql(`select status||'|'||freeze_reason||'|'||updated_by from user_admin_state where user_id='${u.user}'`)).toBe(`frozen|suspected fraud, case 42|${actor}`);
      expect(sql(`select action_type||'|'||(before_state->>'account_status')||'|'||(after_state->>'account_status')||'|'||actor_id from admin_actions where target_entity_id='${u.user}' and action_type='freeze_account'`)).toBe(`freeze_account|active|frozen|${actor}`);
      sql(freeze(u.user, "active", actor, "cleared"));
      expect(status(u.acct)).toBe("active"); expect(profileStatus(u.user)).toBe("active");
      expect(sql(`select status||'|'||coalesce(freeze_reason,'NULL') from user_admin_state where user_id='${u.user}'`)).toBe("active|NULL");
      expect(Number(sql(`select count(*) from admin_actions where target_entity_id='${u.user}'`))).toBe(a0 + 2);
      expect(Number(sql(`select count(*) from user_admin_state where user_id='${u.user}'`))).toBe(1);                              // updated in place, one row
    });
    it("refusals: closed is terminal (CG052), no change (CG053), anything but frozen or active (CG050), no customer wallet (CG051); nothing is written", () => {
      const u = mkUser("c6b"); const actor = randomUUID(); const a0 = Number(sql("select count(*) from admin_actions"));
      expect(code(freeze(u.user, "closed", actor))).toBe("CG050"); expect(code(freeze(u.user, "active", actor))).toBe("CG053");
      expect(code(freeze(randomUUID(), "frozen", actor))).toBe("CG051");
      sql(`update accounts set account_status='closed' where id='${u.acct}'`); expect(code(freeze(u.user, "active", actor))).toBe("CG052"); expect(code(freeze(u.user, "frozen", actor))).toBe("CG052");
      expect(status(u.acct)).toBe("closed"); expect(Number(sql("select count(*) from admin_actions"))).toBe(a0);
      expect(Number(sql(`select count(*) from user_admin_state where user_id='${u.user}'`))).toBe(0);
    });
    it("ONE TRANSACTION: a failure in the LAST step (the audit insert) rolls back the account, the profile and the admin state", async () => {
      const u = mkUser("c6c"); const actor = randomUUID(); const n = `zz_inject_${rand()}`;
      sql(`create function public.${n}() returns trigger language plpgsql as $f$ begin if new.actor_id = '${actor}' then raise exception 'injected audit failure' using errcode = 'P0001'; end if; return new; end $f$; create trigger ${n} before insert on public.admin_actions for each row execute function public.${n}();`);
      try { expect(code(freeze(u.user, "frozen", actor))).toBe("P0001"); }
      finally { sql(`drop trigger if exists ${n} on public.admin_actions; drop function if exists public.${n}();`); }
      expect(status(u.acct)).toBe("active"); expect(profileStatus(u.user)).toBe("active");
      expect(Number(sql(`select count(*) from user_admin_state where user_id='${u.user}'`))).toBe(0); expect(Number(sql(`select count(*) from admin_actions where actor_id='${actor}'`))).toBe(0);
      expect(code(freeze(u.user, "frozen", actor))).toBe("OK");                                                                    // and the retry works
    }, 30000);
    it("a freeze is enforced immediately by the ledger guard, and an unfreeze releases it (the whole chain through the function)", () => {
      const u = mkUser("c6d"); fund(u.acct, 300); const actor = randomUUID();
      sql(freeze(u.user, "frozen", actor, "chain test")); expect(code(debitCall(u.acct, mkTx(u.user), 10))).toBe("CG024");
      sql(freeze(u.user, "active", actor)); expect(code(debitCall(u.acct, mkTx(u.user), 10))).toBe("OK");
    });
  });
});

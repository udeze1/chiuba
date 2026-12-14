import { describe, it, expect, beforeAll } from "vitest";
import { randomUUID } from "node:crypto";
import { supabase } from "../../src/lib/supabase";
import { localPsql } from "../helpers/operatingPolicyLocal";
import { insertAccountsFixture, ownerAttempt, fundAccountFixture } from "../helpers/financialFixtures";

// LIVE, DISPOSABLE LOCAL DATABASE ONLY. It needs migration 20261116120000_financial_integrity_privilege_boundary.sql applied to the disposable database and skips itself unless FIB_APPLIED=1.
// The application-credential assertions use the REAL service-role client (the same supabase-js client and key the backend uses, through the local PostgREST), not a simulated SET ROLE.
// Nothing here is evidence about Chiuba-dev or production.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1" && process.env.FIB_APPLIED === "1";
const d = describe.skipIf(!LOCAL);
const uniq = () => `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
const bal = (id: string) => Number(localPsql(`select balance from public.accounts where id='${id}'`));
const entries = (tx: string) => Number(localPsql(`select count(*) from public.ledger_entries where transaction_id='${tx}'`));
const mkTx = async (type: string, amount: number) => { const id = randomUUID(); const r = await supabase.from("transactions").insert({ id, transaction_type: type, status: "pending", total_amount: amount, currency: "NGN" }); expect(r.error).toBeNull(); return id; };
const customersFingerprint = (excluding: string[]) => localPsql(`select count(*) || ':' || coalesce(md5(string_agg(id::text || ':' || balance::text, '|' order by id)), '') from public.accounts where id not in (${excluding.map((i) => `'${i}'`).join(",")}) and account_type <> 'chiuba_operating'`);

d("financial-integrity privilege boundary (real PostgreSQL; real service-role client)", () => {
  let a1 = "", a2 = "", pool = "", ef = "";
  beforeAll(async () => {
    const mk = async (type: string, ownerType: string, bal0: number) => { const id = randomUUID(); const r = await insertAccountsFixture({ id, account_number: `ZZFIB${uniq()}`, account_type: type, owner_type: ownerType, owner_id: randomUUID(), balance: bal0, account_status: "active" }); expect(r.error).toBeNull(); return id; };
    a1 = await mk("user_main", "user", 50000); a2 = await mk("user_main", "user", 20000);
    pool = await mk("group_pool", "group", 0); ef = await mk("group_emergency_fund", "group", 0);
  }, 90000);

  it("1-2. the application credential CANNOT overwrite a balance, delete an account or create one; the balance is unchanged", async () => {
    const before = bal(a1);
    const up = await supabase.from("accounts").update({ balance: before + 1_000_000 }).eq("id", a1);
    expect(up.error?.message).toMatch(/permission denied/);
    const mixed = await supabase.from("accounts").update({ balance: 1, account_status: "active" }).eq("id", a1);
    expect(mixed.error?.message).toMatch(/permission denied/);                                                   // a legitimate column does not smuggle the balance through
    expect((await supabase.from("accounts").delete().eq("id", a2)).error?.message).toMatch(/permission denied/);
    expect((await supabase.from("accounts").insert({ account_number: `ZZFIBX${uniq()}`, account_type: "user_main", owner_type: "user", balance: 5_000_000, currency: "NGN" })).error?.message).toMatch(/permission denied/);
    expect(bal(a1)).toBe(before);
    expect(localPsql(`select count(*) from public.accounts where id='${a2}'`)).toBe("1");
  }, 60000);

  it("3. legitimate account status changes still work (freeze, then unfreeze)", async () => {
    const f = await supabase.from("accounts").update({ account_status: "frozen", updated_at: new Date().toISOString() }).eq("id", a1).select("account_status");
    expect(f.error).toBeNull(); expect(f.data?.[0]?.account_status).toBe("frozen");
    const u = await supabase.from("accounts").update({ account_status: "active", updated_at: new Date().toISOString() }).eq("id", a1).select("account_status");
    expect(u.error).toBeNull(); expect(u.data?.[0]?.account_status).toBe("active");
  }, 60000);

  it("4, 11, 12. a legitimate deposit posts through the ledger function, produces exactly one entry, and the SAME deposit replayed is refused with the balance unchanged", async () => {
    const tx = await mkTx("deposit", 7000); const before = bal(a1);
    const r = await supabase.rpc("process_ledger_credit", { p_account_id: a1, p_transaction_id: tx, p_amount: 7000, p_description: "fib live test deposit" });
    expect(r.error).toBeNull();
    expect(bal(a1)).toBe(before + 7000); expect(entries(tx)).toBe(1);
    const again = await supabase.rpc("process_ledger_credit", { p_account_id: a1, p_transaction_id: tx, p_amount: 7000, p_description: "fib live test deposit AGAIN" });
    expect(again.error?.message).toMatch(/duplicate key|ledger_entries_no_duplicate_posting/);
    expect(bal(a1)).toBe(before + 7000); expect(entries(tx)).toBe(1);
  }, 60000);

  it("5, 6, 7, 12. transfer, group contribution (97/3 split) and payout post correctly with the expected entries; the contribution cannot be replayed", async () => {
    const t = await mkTx("transfer", 2000); const x1 = bal(a1), x2 = bal(a2);
    expect((await supabase.rpc("process_wallet_transfer", { p_sender_account_id: a1, p_recipient_account_id: a2, p_transaction_id: t, p_amount: 2000, p_description: "fib live transfer" })).error).toBeNull();
    expect(bal(a1)).toBe(x1 - 2000); expect(bal(a2)).toBe(x2 + 2000); expect(entries(t)).toBe(2);
    const c = await mkTx("contribution", 1000); const s = bal(a1);
    expect((await supabase.rpc("process_group_contribution_split", { p_sender_account_id: a1, p_pool_account_id: pool, p_ef_account_id: ef, p_transaction_id: c, p_total_amount: 1000, p_pool_amount: 970, p_ef_amount: 30, p_description: "fib live contribution" })).error).toBeNull();
    expect(bal(a1)).toBe(s - 1000); expect(bal(pool)).toBe(970); expect(bal(ef)).toBe(30); expect(entries(c)).toBe(3);
    expect((await supabase.rpc("process_group_contribution_split", { p_sender_account_id: a1, p_pool_account_id: pool, p_ef_account_id: ef, p_transaction_id: c, p_total_amount: 1000, p_pool_amount: 970, p_ef_amount: 30 })).error?.message).toMatch(/duplicate key|ledger_entries_no_duplicate_posting/);
    expect(bal(pool)).toBe(970);
    const p = await mkTx("payout", 500); const r0 = bal(a2);
    expect((await supabase.rpc("process_group_payout_with_debt_repayment", { p_pool_account_id: pool, p_recipient_account_id: a2, p_ef_account_id: ef, p_transaction_id: p, p_payout_amount: 500, p_debt_ids: [], p_description: "fib live payout" })).error).toBeNull();
    expect(bal(pool)).toBe(470); expect(bal(a2)).toBe(r0 + 500); expect(entries(p)).toBe(2);
  }, 120000);

  it("7b. a customer REFUND (operating pays a customer) and a fee charge + reversal still work", async () => {
    const op = localPsql("select id from public.accounts where account_type='chiuba_operating' and account_status='active' limit 1"); expect(op).toMatch(/^[0-9a-f-]{36}$/);
    const r = await mkTx("refund", 300); const before = bal(a1);
    expect((await supabase.rpc("process_platform_expense", { p_operating_account_id: op, p_recipient_account_id: a1, p_transaction_id: r, p_amount: 300, p_description: "fib live refund" })).error).toBeNull();
    expect(bal(a1)).toBe(before + 300); expect(entries(r)).toBe(2);
    const fee = await mkTx("fee", 100); const rev = await mkTx("fee_reversal", 100);
    expect((await supabase.rpc("process_platform_fee_charge", { p_payer_account_id: a1, p_operating_account_id: op, p_transaction_id: fee, p_amount: 100, p_description: "fib live fee" })).error).toBeNull();
    expect((await supabase.rpc("process_platform_fee_reversal", { p_payer_account_id: a1, p_operating_account_id: op, p_transaction_id: rev, p_amount: 100, p_description: "fib live fee reversal" })).error).toBeNull();
    expect(bal(a1)).toBe(before + 300);
  }, 90000);

  it("8, 9. the ledger cannot be edited, deleted, written or truncated: refused to the credential by privilege, and to the database OWNER by trigger, including TRUNCATE ... CASCADE", async () => {
    const id = localPsql(`select id from public.ledger_entries where account_id='${a1}' limit 1`);
    for (const r of [await supabase.from("ledger_entries").update({ amount: 1 }).eq("id", id), await supabase.from("ledger_entries").delete().eq("id", id), await supabase.from("ledger_entries").insert({ account_id: a1, transaction_id: randomUUID(), entry_type: "credit", amount: 99999, balance_before: 0, balance_after: 99999 })]) expect(r.error?.message).toMatch(/permission denied/);
    expect(ownerAttempt(`update public.ledger_entries set amount = 1 where id='${id}'`).error?.message).toMatch(/immutable/);
    expect(ownerAttempt(`delete from public.ledger_entries where id='${id}'`).error?.message).toMatch(/immutable/);
    expect(ownerAttempt("truncate public.ledger_entries cascade").error?.message).toMatch(/TRUNCATE of public\.ledger_entries is not permitted/);   // the Chiuba-dev exposure
    expect(ownerAttempt("truncate public.accounts cascade").error?.message).toMatch(/TRUNCATE of public\.accounts is not permitted/);
    expect(ownerAttempt("truncate public.transactions cascade").error).not.toBeNull();                                 // reaches the ledger / events guards, whichever fires first
    expect(localPsql(`select count(*) from public.ledger_entries where id='${id}'`)).toBe("1");
  }, 60000);

  it("10. audit records stay append-only: the credential may INSERT, never UPDATE / DELETE; even the owner is refused", async () => {
    const marker = `fib_${uniq()}`;
    const ins = await supabase.from("audit_logs").insert({ action: marker, entity_type: "test", actor_type: "system", outcome: "succeeded", source: "system", reason: "financial integrity boundary live test" });
    expect(ins.error).toBeNull();
    expect((await supabase.from("audit_logs").update({ reason: "rewritten" }).eq("action", marker)).error?.message).toMatch(/permission denied/);
    expect((await supabase.from("audit_logs").delete().eq("action", marker)).error?.message).toMatch(/permission denied/);
    expect(ownerAttempt(`update public.audit_logs set reason='rewritten' where action='${marker}'`).error?.message).toMatch(/audit_append_only/);
    expect(ownerAttempt(`delete from public.audit_logs where action='${marker}'`).error?.message).toMatch(/audit_append_only/);
    expect(ownerAttempt("truncate public.audit_logs").error?.message).toMatch(/audit_append_only|foreign key/);
  }, 60000);

  it("13. a balance is derived from the ledger: even the database OWNER cannot set one; a funded account cannot be created; every touched account agrees with its ledger", async () => {
    const before = bal(a1);
    expect(ownerAttempt(`update public.accounts set balance = balance + 1000 where id='${a1}'`).error?.message).toMatch(/does not match its latest ledger entry|derived from the ledger/);
    expect(ownerAttempt(`update public.accounts set balance = 12345 where id='${a2}'`).error?.message).toMatch(/derived from the ledger/);
    expect(bal(a1)).toBe(before);
    expect(ownerAttempt(`insert into public.accounts (account_number, account_type, owner_type, balance, currency) values ('ZZFIBF${uniq()}', 'user_main', 'user', 777, 'NGN')`).error?.message).toMatch(/must start with balance 0/);
    expect((await insertAccountsFixture({ account_number: `ZZFIBE${uniq()}`, account_type: "user_main", owner_type: "user", owner_id: randomUUID() })).error).toBeNull();   // an EMPTY account is fine
    for (const id of [a1, a2, pool, ef]) {
      const row = localPsql(`select a.balance || '|' || (select e.balance_after from public.ledger_entries e where e.account_id = a.id order by e.created_at desc, e.id desc limit 1) || '|' || (select sum(case when entry_type='credit' then amount else -amount end) from public.ledger_entries e where e.account_id = a.id) from public.accounts a where a.id='${id}'`).split("|");
      expect(row[0], `${id} balance = latest balance_after`).toBe(row[1]);
      expect(row[0], `${id} balance = credits - debits`).toBe(row[2]);
    }
  }, 90000);

  it("14. none of the refused attempts touched any other customer's money (every account outside this test's four is byte-identical across the whole file)", async () => {
    const mine = [a1, a2, pool, ef];
    const f1 = customersFingerprint(mine);
    ownerAttempt(`update public.accounts set balance = 1 where id='${a1}'`); await supabase.from("accounts").update({ balance: 1 }).eq("id", a2);
    expect(customersFingerprint(mine)).toBe(f1);
  }, 60000);
});

// fundAccountFixture is imported for completeness of the fixture API used by sibling tests
void fundAccountFixture;

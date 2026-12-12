import { describe, it, expect, vi, beforeAll } from "vitest";
import { randomUUID } from "node:crypto";
import { sql, code, mkUser, fund, bal, rand } from "../helpers/w0Sql";
import { recoverStrandedTransactions } from "../../src/lib/strandedTransactionRecovery";

// W3 Family 1 (Day 75): the stranded-transaction recovery job against a REAL DISPOSABLE PostgreSQL (opfund_verify_v) with the v2 atomic functions, OW-58 and the amended OW-66 installed. Never Chiuba-dev.
// The job calls post_reversal_credit through PostgREST (the application's own client). Proved here with actual ledger entries and balances: one credit, concurrency, a legacy keyless reversal, a partial earlier refund
// (blocked, CG043), a closed account (CG025, blocked), a lost answer replay, and that nothing is posted twice. The job scans ALL stranded rows of the database; every assertion is about the fixtures this file creates.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "");
const d = describe.skipIf(!LOCAL);
const REASON = "reversal_failed_after_provider_failure";
beforeAll(() => { if (LOCAL) { vi.spyOn(console, "error").mockImplementation(() => undefined); vi.spyOn(console, "warn").mockImplementation(() => undefined); vi.spyOn(console, "log").mockImplementation(() => undefined); } });

/** A customer whose withdrawal debit stands and whose automatic reversal failed: debited, status failed, flagged for the job. */
function stranded(amount = 500) {
  const u = mkUser("rc"); fund(u.acct, 2000); const tx = randomUUID();
  sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, metadata) values ('${tx}','WDR-W3-${rand()}','withdrawal','pending',${amount},'NGN','${u.user}','{"account_id":"${u.acct}","requiresManualReview":true,"manualReviewReason":"${REASON}"}')`);
  sql(`select 1 from process_ledger_debit('${u.acct}','${tx}',${amount},'w3 withdrawal',NULL,'withdrawal')`);
  sql(`update transactions set status='failed' where id='${tx}'`);
  return { ...u, tx, amount };
}
const credits = (tx: string) => Number(sql(`select count(*) from ledger_entries where reference_id='${tx}' and reference_type='reversal' and entry_type='credit'`));
const status = (tx: string) => sql(`select status from transactions where id='${tx}'`);
const keyRows = (tx: string) => Number(sql(`select count(*) from transactions where idempotency_key='recovery-reversal-${tx}'`));
const blocked = (tx: string) => sql(`select coalesce(metadata->'recoveryBlocked'->>'reason','') from transactions where id='${tx}'`);

d("W3 Family 1: stranded recovery through post_reversal_credit on the disposable database", () => {
  it("0 PRECONDITIONS: v2 functions, OW-58 facts guard and the amended OW-66 guard are installed on the target", () => {
    expect(sql("select count(*) from pg_proc where proname in ('post_reversal_credit','_atomic_lock_original','_atomic_assert_single_reversal')")).toBe("3");
    expect(sql("select count(*) from pg_trigger where tgname in ('trg_transactions_facts_immutable','trg_ledger_account_status')")).toBe("2");
  });
  it("a verified stranded debit is refunded exactly once with the recovery key; the original is reversed; the customer balance is restored; a second run posts nothing", async () => {
    const s = stranded(500); const before = bal(s.acct);
    const r1 = await recoverStrandedTransactions(); expect(r1.recovered).toBeGreaterThanOrEqual(1);
    expect(credits(s.tx)).toBe(1); expect(bal(s.acct)).toBe(before + 500); expect(status(s.tx)).toBe("reversed"); expect(keyRows(s.tx)).toBe(1);
    expect(sql(`select status||'|'||total_amount from transactions where idempotency_key='recovery-reversal-${s.tx}'`)).toBe("success|500");
    await recoverStrandedTransactions(); expect(credits(s.tx)).toBe(1); expect(bal(s.acct)).toBe(before + 500);
  }, 60000);
  it("THREE overlapping runs produce exactly one credit (the database lock on the original is the referee)", async () => {
    const s = stranded(300); const before = bal(s.acct);
    await Promise.all([recoverStrandedTransactions(), recoverStrandedTransactions(), recoverStrandedTransactions()]);
    expect(credits(s.tx)).toBe(1); expect(bal(s.acct)).toBe(before + 300); expect(keyRows(s.tx)).toBe(1); expect(status(s.tx)).toBe("reversed");
  }, 90000);
  it("a LEGACY keyless reversal that already credited the whole debit: no second credit, the original is closed from the ledger", async () => {
    const s = stranded(400); const legacy = randomUUID();
    sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, metadata) values ('${legacy}','REV-LEGACY-${rand()}','reversal','pending',400,'NGN','${s.user}','{"originalTransactionId":"${s.tx}"}')`);
    sql(`select 1 from process_ledger_credit('${s.acct}','${legacy}',400,'legacy reversal','${s.tx}','reversal')`); sql(`update transactions set status='success' where id='${legacy}'`);
    const before = bal(s.acct); await recoverStrandedTransactions();
    expect(credits(s.tx)).toBe(1); expect(bal(s.acct)).toBe(before); expect(status(s.tx)).toBe("reversed"); expect(keyRows(s.tx)).toBe(0);
  }, 60000);
  it("an EARLIER PARTIAL refund: the remainder is NOT credited automatically (one reversal per original, CG043); the row is blocked with the reason and reported, nothing posted", async () => {
    const s = stranded(500); const legacy = randomUUID();
    sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, metadata) values ('${legacy}','REV-PART-${rand()}','reversal','pending',200,'NGN','${s.user}','{"originalTransactionId":"${s.tx}"}')`);
    sql(`select 1 from process_ledger_credit('${s.acct}','${legacy}',200,'partial reversal','${s.tx}','reversal')`); sql(`update transactions set status='success' where id='${legacy}'`);
    const before = bal(s.acct); const r = await recoverStrandedTransactions();
    expect(bal(s.acct)).toBe(before); expect(credits(s.tx)).toBe(1); expect(status(s.tx)).toBe("failed"); expect(blocked(s.tx)).toMatch(/CG043/); expect(r.success).toBe(false);
  }, 60000);
  it("a CLOSED customer account: the OW-66 guard refuses the credit (CG025) as a definitive outcome; the row is blocked with the code and nothing is left behind; reopening then lets the next run credit once", async () => {
    const s = stranded(250); sql(`update accounts set account_status='closed' where id='${s.acct}'`); const before = bal(s.acct);
    await recoverStrandedTransactions();
    expect(bal(s.acct)).toBe(before); expect(credits(s.tx)).toBe(0); expect(status(s.tx)).toBe("failed"); expect(keyRows(s.tx)).toBe(0); expect(blocked(s.tx)).toMatch(/CG025/);
    sql(`update accounts set account_status='active' where id='${s.acct}'`);
    await recoverStrandedTransactions(); expect(credits(s.tx)).toBe(1); expect(bal(s.acct)).toBe(before + 250); expect(status(s.tx)).toBe("reversed");
  }, 90000);
  it("a FROZEN customer account still receives the corrective credit (credits are never trapped)", async () => {
    const s = stranded(150); sql(`update accounts set account_status='frozen' where id='${s.acct}'`); const before = bal(s.acct);
    await recoverStrandedTransactions(); expect(credits(s.tx)).toBe(1); expect(bal(s.acct)).toBe(before + 150); expect(status(s.tx)).toBe("reversed");
  }, 60000);
  it("a failure injected at the success transition rolls the whole credit back (no row, no entry); the next run then credits exactly once", async () => {
    const s = stranded(120); const n = `zz_inject_${rand()}`; const before = bal(s.acct);
    sql(`create function public.${n}() returns trigger language plpgsql as $f$ begin raise exception 'injected failure (${n})' using errcode = 'P0001'; end $f$; create trigger ${n} before update on public.transactions for each row when (new.status = 'success' and old.status is distinct from 'success' and new.metadata ->> 'reason' = 'stranded_transaction_recovery') execute function public.${n}();`);
    try { await recoverStrandedTransactions(); } finally { sql(`drop trigger if exists ${n} on public.transactions; drop function if exists public.${n}();`); }
    expect(credits(s.tx)).toBe(0); expect(keyRows(s.tx)).toBe(0); expect(bal(s.acct)).toBe(before); expect(status(s.tx)).toBe("failed");
    await recoverStrandedTransactions(); expect(credits(s.tx)).toBe(1); expect(bal(s.acct)).toBe(before + 120); expect(status(s.tx)).toBe("reversed");
  }, 90000);
  it("the database refuses a direct second credit under the other key family, even though the job is not involved (CG043)", () => {
    const s = stranded(90);
    sql(`select 1 from post_reversal_credit('${s.acct}','${s.user}',90,'recovery-reversal-${s.tx}','${s.tx}','w3','{"originalTransactionId":"${s.tx}"}'::jsonb)`);
    expect(code(`select 1 from post_reversal_credit('${s.acct}','${s.user}',90,'outward-reversal-${s.tx}','${s.tx}','w3','{"originalTransactionId":"${s.tx}"}'::jsonb)`)).toBe("CG043");
    expect(credits(s.tx)).toBe(1);
  });
});

import { describe, it, expect, vi, beforeAll } from "vitest";
import { randomUUID } from "node:crypto";
import { sql, mkUser, mkTx, fund, bal, OP, rand } from "../helpers/w0Sql";
import { reverseFee } from "../../src/lib/feeReversal";

// W3 Family 3 (Day 75): the fee-reversal writer (lib/feeReversal.ts) through post_fee_reversal on the DISPOSABLE database opfund_verify_v (v2 functions, OW-58 and the amended OW-66 installed). Never Chiuba-dev.
// With actual ledger entries and balances: one refund, the payer credited and chiuba_operating debited, a repeat refused, three concurrent clicks give one refund, a legacy keyless reversal blocks a new one (CG043 mapped to the
// existing message), and a frozen payer still receives the refund (credits are never trapped).
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "");
const d = describe.skipIf(!LOCAL);
beforeAll(() => { if (LOCAL) { vi.spyOn(console, "error").mockImplementation(() => undefined); vi.spyOn(console, "warn").mockImplementation(() => undefined); vi.spyOn(console, "log").mockImplementation(() => undefined); } });

/** a customer who paid a fee of `fee` for a successful withdrawal: returns the fee transaction and its debit ledger entry */
function paidFee(fee = 50) {
  const u = mkUser("fr"); fund(u.acct, 1000); const w = mkTx(u.user, "withdrawal", "success", 400);
  sql(`select 1 from post_fee_charge('${u.acct}','${OP()}','${u.user}',${fee},'outward-fee-${w}','w3 fee','{"originalTransactionId":"${w}"}'::jsonb)`);
  const feeTx = sql(`select id from transactions where idempotency_key='outward-fee-${w}'`);
  const entry = sql(`select id from ledger_entries where transaction_id='${feeTx}' and entry_type='debit'`);
  return { ...u, feeTx, entry, fee, admin: mkUser("fra").user };
}
const reversals = (feeTx: string) => Number(sql(`select count(*) from transactions where transaction_type='fee_reversal' and (metadata->>'original_transaction_id'='${feeTx}' or metadata->>'originalTransactionId'='${feeTx}') and exists (select 1 from ledger_entries l where l.transaction_id=transactions.id)`));

d("W3 Family 3: reverseFee through post_fee_reversal on the disposable database", () => {
  it("refunds the fee once: payer credited, chiuba_operating debited, one fee_reversal row with its entries, keyed by the fee", async () => {
    const f = paidFee(50); const payer0 = bal(f.acct); const op0 = bal(OP());
    const r = await reverseFee({ ledgerEntryId: f.entry, reason: "w3 test refund", actorId: f.admin });
    expect(r.amountRefunded).toBe(50); expect(bal(f.acct)).toBe(payer0 + 50); expect(bal(OP())).toBe(op0 - 50);
    expect(reversals(f.feeTx)).toBe(1); expect(sql(`select count(*) from transactions where idempotency_key='fee-reversal-${f.feeTx}' and status='success'`)).toBe("1");
    expect(sql(`select count(*) from ledger_entries where transaction_id='${r.reversalTransactionId}'`)).toBe("2");
  }, 60000);
  it("a repeat is refused with the existing message and posts nothing", async () => {
    const f = paidFee(40); await reverseFee({ ledgerEntryId: f.entry, reason: "first", actorId: f.admin }); const payer0 = bal(f.acct);
    await expect(reverseFee({ ledgerEntryId: f.entry, reason: "second", actorId: f.admin })).rejects.toThrow(/already been reversed/);
    expect(bal(f.acct)).toBe(payer0); expect(reversals(f.feeTx)).toBe(1);
  }, 60000);
  it("THREE concurrent clicks give exactly one refund", async () => {
    const f = paidFee(30); const payer0 = bal(f.acct);
    const rs = await Promise.allSettled([1, 2, 3].map(() => reverseFee({ ledgerEntryId: f.entry, reason: "race", actorId: f.admin })));
    expect(rs.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(bal(f.acct)).toBe(payer0 + 30); expect(reversals(f.feeTx)).toBe(1);
  }, 90000);
  it("a LEGACY keyless reversal of the same fee blocks a new one (the ledger decides, CG043 mapped to the existing message); nothing is posted", async () => {
    const f = paidFee(25); const legacy = randomUUID();
    sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, metadata) values ('${legacy}','FEEREV-LEGACY-${rand()}','fee_reversal','pending',25,'NGN','${f.admin}','{"original_transaction_id":"${f.feeTx}"}')`);
    sql(`select 1 from process_platform_fee_reversal('${f.acct}','${OP()}','${legacy}',25,'legacy')`); sql(`update transactions set status='success' where id='${legacy}'`);
    const payer0 = bal(f.acct);
    await expect(reverseFee({ ledgerEntryId: f.entry, reason: "after legacy", actorId: f.admin })).rejects.toThrow(/already been reversed/);
    expect(bal(f.acct)).toBe(payer0); expect(reversals(f.feeTx)).toBe(1);
  }, 60000);
  it("a FROZEN payer still receives the refund (a credit); a CLOSED payer is refused by the account guard (CG025) with nothing left behind", async () => {
    const f = paidFee(20); sql(`update accounts set account_status='frozen' where id='${f.acct}'`); const p0 = bal(f.acct);
    await reverseFee({ ledgerEntryId: f.entry, reason: "frozen payer", actorId: f.admin }); expect(bal(f.acct)).toBe(p0 + 20);
    const g = paidFee(20); sql(`update accounts set account_status='closed' where id='${g.acct}'`); const p1 = bal(g.acct);
    await expect(reverseFee({ ledgerEntryId: g.entry, reason: "closed payer", actorId: g.admin })).rejects.toThrow();
    expect(bal(g.acct)).toBe(p1); expect(Number(sql(`select count(*) from transactions where idempotency_key='fee-reversal-${g.feeTx}'`))).toBe(0);
  }, 60000);
});

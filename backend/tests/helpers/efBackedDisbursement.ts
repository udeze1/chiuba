import { v4 as uuidv4 } from "uuid";
import { supabase } from "../../src/lib/supabase";
import { creditAccount, transferBetweenAccounts } from "../../src/lib/ledger";
import { insertAccountsFixture } from "./financialFixtures";

// Emergency Fund debt integrity (20261111120000): a debt may only exist for a SUCCESSFUL emergency_fund_disbursement whose ledger entries
// prove the movement (debit on the group's EF account and credit on its pool account, both equal to the transaction's total).
// Fixtures that used to insert a bare "success" transaction must now post the real movement. The ledger is immutable, so the
// transactions and accounts created here are permanent on the disposable test database (as every other ledger-backed fixture already is).

export async function ensureGroupAccounts(groupId: string): Promise<{ poolAccountId: string; efAccountId: string }> {
  const { data } = await supabase.from("accounts").select("id, account_type").eq("owner_id", groupId).in("account_type", ["group_pool", "group_emergency_fund"]);
  const existing = new Map((data ?? []).map(a => [a.account_type as string, a.id as string]));
  const poolAccountId = existing.get("group_pool") ?? uuidv4();
  const efAccountId = existing.get("group_emergency_fund") ?? uuidv4();
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const rows = [
    ...(existing.has("group_pool") ? [] : [{ id: poolAccountId, account_number: `ZZE${stamp}1`, account_type: "group_pool", owner_type: "group", owner_id: groupId, balance: 0, account_status: "active" }]),
    ...(existing.has("group_emergency_fund") ? [] : [{ id: efAccountId, account_number: `ZZE${stamp}2`, account_type: "group_emergency_fund", owner_type: "group", owner_id: groupId, balance: 0, account_status: "active" }]),
  ];
  if (rows.length > 0) {
    const { error } = await insertAccountsFixture(rows);   // owner-created, empty (the application credential can no longer insert accounts)
    if (error) throw new Error(`Failed to create group accounts: ${error.message}`);
  }
  return { poolAccountId, efAccountId };
}

/**
 * Posts a real, ledger-backed emergency_fund_disbursement of `amount` for the group: first puts `amount` into the EF account (so the
 * EF balance after the disbursement is exactly what it was before), then moves it EF -> pool under the disbursement transaction.
 * Returns the disbursement transaction id.
 */
export async function postBackedDisbursement(params: { groupId: string; amount: number; efAccountId?: string; poolAccountId?: string; metadata?: Record<string, unknown> }): Promise<string> {
  const accounts = params.efAccountId && params.poolAccountId
    ? { efAccountId: params.efAccountId, poolAccountId: params.poolAccountId }
    : await ensureGroupAccounts(params.groupId);

  const fundingTxId = uuidv4();
  const funding = await supabase.from("transactions").insert({ id: fundingTxId, transaction_type: "deposit", status: "success", total_amount: params.amount, metadata: { test: "ef-backed-disbursement-fixture" } });
  if (funding.error) throw new Error(`Failed to insert funding transaction: ${funding.error.message}`);
  await creditAccount({ accountId: accounts.efAccountId, transactionId: fundingTxId, amount: params.amount, description: "TEST EF funding for a backed disbursement" });

  const disbursementTxId = uuidv4();
  const tx = await supabase.from("transactions").insert({
    id: disbursementTxId, transaction_type: "emergency_fund_disbursement", status: "pending", total_amount: params.amount,
    metadata: { group_id: params.groupId, test: "ef-backed-disbursement-fixture", ...(params.metadata ?? {}) },
  });
  if (tx.error) throw new Error(`Failed to insert disbursement transaction: ${tx.error.message}`);
  await transferBetweenAccounts({ senderAccountId: accounts.efAccountId, recipientAccountId: accounts.poolAccountId, transactionId: disbursementTxId, amount: params.amount, description: "TEST EF disbursement" });
  // Marked successful only after the movement is posted (the first-debit guard refuses to start a movement under an already-successful transaction).
  const done = await supabase.from("transactions").update({ status: "success", updated_at: new Date().toISOString() }).eq("id", disbursementTxId).eq("status", "pending");
  if (done.error) throw new Error(`Failed to mark the disbursement successful: ${done.error.message}`);
  return disbursementTxId;
}

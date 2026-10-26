// PROPOSED, ADDITIVE new module (adopt as src/lib/efDisbursementEvidence.ts; change the import prefix "../src/lib/" to "./").
// A debt may only be attributed to, enforced for, or repaid against an Emergency Fund shortfall cover that PROVABLY happened:
// the transaction is 'success' AND the ledger holds the matching pair (a debit on the group's Emergency Fund account and a credit
// on its pool account, each for the transaction's full amount). Status alone is not proof money moved. This mirrors the SQL function
// ef_disbursement_is_backed() in supabase/proposed/20261028000000_ef_debt_integrity.sql, which is the hard guarantee; this module
// keeps the application from handing the database something it will refuse (a refused payout would block a member's rotation).

import { supabase } from "../src/lib/supabase";

export type BackedDisbursement = { id: string; total_amount: number; created_at: string };
type Ref = { disbursement_transaction_id: string; group_id: string };

/**
 * Which of these (disbursement, group) pairs are proven. Returns the set of "<transactionId>|<groupId>" keys that are.
 * Throws when the evidence cannot be read: the caller must not decide a debt's fate on a guess.
 */
export async function provenDisbursements(refs: Ref[]): Promise<Set<string>> {
  const proven = new Set<string>();
  const txIds = [...new Set(refs.map(r => r.disbursement_transaction_id).filter(Boolean))];
  if (txIds.length === 0) return proven;

  const txs = await supabase.from("transactions").select("id, status, transaction_type, total_amount").in("id", txIds);
  if (txs.error) throw new Error(`could not read the disbursement transactions: ${txs.error.message}`);
  const okTx = new Map((txs.data ?? []).filter(t => t.status === "success" && t.transaction_type === "emergency_fund_disbursement" && Number(t.total_amount) > 0).map(t => [t.id as string, Number(t.total_amount)]));
  if (okTx.size === 0) return proven;

  const entries = await supabase.from("ledger_entries").select("transaction_id, account_id, entry_type, amount").in("transaction_id", [...okTx.keys()]);
  if (entries.error) throw new Error(`could not read the ledger for the disbursements: ${entries.error.message}`);
  const accountIds = [...new Set((entries.data ?? []).map(e => e.account_id as string))];
  const accts = accountIds.length === 0 ? { data: [], error: null } : await supabase.from("accounts").select("id, owner_id, account_type").in("id", accountIds);
  if (accts.error) throw new Error(`could not read the accounts of the disbursements: ${accts.error.message}`);
  const acct = new Map((accts.data ?? []).map(a => [a.id as string, a as { id: string; owner_id: string; account_type: string }]));

  for (const r of refs) {
    const total = okTx.get(r.disbursement_transaction_id);
    if (total === undefined) continue;
    const mine = (entries.data ?? []).filter(e => e.transaction_id === r.disbursement_transaction_id);
    const out = mine.filter(e => e.entry_type === "debit" && acct.get(e.account_id as string)?.account_type === "group_emergency_fund" && acct.get(e.account_id as string)?.owner_id === r.group_id).reduce((s, e) => s + Number(e.amount), 0);
    const into = mine.filter(e => e.entry_type === "credit" && acct.get(e.account_id as string)?.account_type === "group_pool" && acct.get(e.account_id as string)?.owner_id === r.group_id).reduce((s, e) => s + Number(e.amount), 0);
    if (out === total && into === total) proven.add(`${r.disbursement_transaction_id}|${r.group_id}`);
  }
  return proven;
}

/** Keeps only the rows whose disbursement is proven. Throws if the evidence is unreadable (callers fail closed or open as they decide). */
export async function keepProvenDebts<T extends Ref>(rows: T[]): Promise<T[]> {
  if (rows.length === 0) return rows;
  const proven = await provenDisbursements(rows);
  return rows.filter(r => proven.has(`${r.disbursement_transaction_id}|${r.group_id}`));
}

/**
 * The disbursements for one group cycle that are successful AND ledger-backed, oldest first.
 * The debt reconcile runs again on every payout attempt, so a debt that is not created now (including because the evidence could
 * not be read) is created on a later attempt once the evidence is readable.
 */
export async function loadBackedDisbursements(groupId: string, cycleNumber: number): Promise<BackedDisbursement[]> {
  const { data: rows, error } = await supabase
    .from("transactions")
    .select("id, total_amount, created_at")
    .eq("transaction_type", "emergency_fund_disbursement")
    .eq("status", "success")
    .contains("metadata", { group_id: groupId, cycle: cycleNumber, reason: "payout_shortfall_cover" })
    .order("created_at", { ascending: true });
  if (error) throw new Error(`could not read the cycle's disbursements: ${error.message}`);
  if (!rows || rows.length === 0) return [];
  const proven = await provenDisbursements(rows.map(r => ({ disbursement_transaction_id: r.id as string, group_id: groupId })));
  return rows.filter(r => proven.has(`${r.id}|${groupId}`)) as BackedDisbursement[];
}

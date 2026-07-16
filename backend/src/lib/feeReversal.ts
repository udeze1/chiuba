import { v4 as uuidv4 } from "uuid";
import { supabase } from "./supabase";
import { creditAccount } from "./ledger";
import { writeAuditLog } from "./compliance";
import { emitEvent } from "./events";

// Deliberately distinct from a full reversal (wallet.ts's withdraw-failure
// path: a compensating credit for the ENTIRE amount, original transaction
// marked 'reversed'). fee_reversal refunds ONLY fee_amount on a specific
// ledger entry — the original transaction, its status, and its principal
// ledger entries are never touched. No feature charges a real fee yet
// (fee_amount is 0/unset everywhere today), so this has no live data to act
// on — built so the engine handles it correctly the moment fees exist,
// same reasoning as the other forward-compatible transaction types added
// in this pass.

export async function reverseFee(params: {
  ledgerEntryId: string;
  reason: string;
  actorId: string;
}): Promise<{ reversalTransactionId: string; amountRefunded: number }> {
  const { ledgerEntryId, reason, actorId } = params;

  const { data: entry, error } = await supabase
    .from("ledger_entries")
    .select("id, account_id, transaction_id, fee_amount, description")
    .eq("id", ledgerEntryId)
    .maybeSingle();

  if (error || !entry) throw new Error("Ledger entry not found");
  if (!entry.fee_amount || entry.fee_amount <= 0) throw new Error("This ledger entry has no fee to reverse");

  const { data: account } = await supabase.from("accounts").select("owner_id").eq("id", entry.account_id).single();
  const affectedUserId = account?.owner_id ?? actorId;

  const reversalTransactionId = uuidv4();
  const reference = `FEEREV-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;

  const { error: txError } = await supabase.from("transactions").insert({
    id: reversalTransactionId,
    reference,
    transaction_type: "fee_reversal",
    status: "success",
    total_amount: entry.fee_amount,
    currency: "NGN",
    initiated_by: actorId,
    metadata: { original_transaction_id: entry.transaction_id, original_ledger_entry_id: entry.id, reason },
  });
  if (txError) throw new Error(`Failed to create fee_reversal transaction: ${txError.message}`);

  // Credits only the fee — the original debit/credit entries for the
  // principal transaction are never modified, per CLAUDE.md's immutable
  // ledger rule (corrections are compensating entries, never edits).
  const ledgerResult = await creditAccount({
    accountId: entry.account_id,
    transactionId: reversalTransactionId,
    amount: entry.fee_amount,
    description: `Fee refund: ${reason}`,
    referenceId: entry.transaction_id,
    referenceType: "fee_reversal",
    metadata: { original_ledger_entry_id: entry.id },
  });

  await writeAuditLog({
    action: "fee_reversed",
    userId: actorId,
    entityId: reversalTransactionId,
    entityType: "transaction",
    metadata: { original_transaction_id: entry.transaction_id, amount: entry.fee_amount, reason },
  });

  await emitEvent({
    eventType: "fee_reversed",
    aggregateId: affectedUserId,
    aggregateType: "user",
    payload: { originalTransactionId: entry.transaction_id, amount: entry.fee_amount, reason },
    amount: entry.fee_amount,
    transactionId: reversalTransactionId,
    initiatedBy: actorId,
    source: "admin",
  });

  return { reversalTransactionId, amountRefunded: ledgerResult.balanceAfter - ledgerResult.balanceBefore };
}

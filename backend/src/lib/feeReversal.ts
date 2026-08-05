import { v4 as uuidv4 } from "uuid";
import { supabase } from "./supabase";
import { reversePlatformFeeCharge } from "./ledger";
import { getChiubaOperatingAccount } from "./platformAccounts";
import { writeAuditLog } from "./compliance";
import { emitEvent } from "./events";
import { insertIdempotentTransaction, findIdempotentReplay } from "./idempotency";

// Reverses a real fee. Rebuilt (2026-08-04) against the model fees actually
// use today — a fee posts as its own separate `fee`-type transaction, with
// its own single-entry `debit` ledger row (see ledger.ts's
// chargePlatformFee, and wallet.ts/withdrawalRelease.ts/groups.ts's real
// call sites). The original version of this function looked up
// ledger_entries.fee_amount instead — a column no real fee-charging code
// path has ever populated, which made it permanently unreachable against
// real data (confirmed during the account architecture audit). ledgerEntryId
// still means what the admin route's name says: the fee's own debit ledger
// entry, one admin click away from a transaction's detail view.

export async function reverseFee(params: {
  ledgerEntryId: string;
  reason: string;
  actorId: string;
}): Promise<{ reversalTransactionId: string; amountRefunded: number }> {
  const { ledgerEntryId, reason, actorId } = params;

  const { data: entry, error } = await supabase
    .from("ledger_entries")
    .select("id, account_id, transaction_id, entry_type, amount")
    .eq("id", ledgerEntryId)
    .maybeSingle();

  if (error || !entry) throw new Error("Ledger entry not found");
  if (entry.entry_type !== "debit" || !entry.transaction_id) {
    throw new Error("This ledger entry is not a fee debit — nothing to reverse");
  }

  const { data: feeTx } = await supabase
    .from("transactions")
    .select("id, transaction_type, status, initiated_by")
    .eq("id", entry.transaction_id)
    .maybeSingle();

  if (!feeTx || feeTx.transaction_type !== "fee") {
    throw new Error("This ledger entry does not belong to a fee transaction");
  }
  if (feeTx.status !== "success") {
    throw new Error(`Cannot reverse a fee with status "${feeTx.status}"`);
  }

  // Guard against double-reversal. Real defect found on re-audit
  // (2026-08-05): this was previously a plain read-then-check against
  // transactions.metadata, with the reversal's own transaction row inserted
  // as status:'success' BEFORE reversePlatformFeeCharge actually ran below
  // — two concurrent admin clicks could both pass the check before either
  // inserted (a genuine double-refund), and a reversal that failed
  // partway (row created, charge never posted) left this check permanently
  // reporting "already reversed" with zero recovery path, silently losing
  // the refund forever. Reusing the same claim-first idempotency-key
  // pattern already proven everywhere else in this codebase: the row
  // insert is now the single atomic referee (real UNIQUE constraint on
  // idempotency_key), and a replay verifies the real ledger entry exists
  // before trusting the row, completing an interrupted reversal instead of
  // just refusing to retry it.
  const idempotencyKey = `fee-reversal-${feeTx.id}`;
  const replay = await findIdempotentReplay(idempotencyKey);
  let reversalTransactionId: string;
  if (replay) {
    const { data: existingEntry } = await supabase
      .from("ledger_entries")
      .select("id")
      .eq("transaction_id", replay.transactionId)
      .limit(1)
      .maybeSingle();
    if (existingEntry) throw new Error("This fee has already been reversed");
    reversalTransactionId = replay.transactionId;
  } else {
    reversalTransactionId = uuidv4();
    const reference = `FEEREV-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
    const txInsert = await insertIdempotentTransaction({
      id: reversalTransactionId,
      reference,
      transaction_type: "fee_reversal",
      status: "success",
      total_amount: entry.amount,
      currency: "NGN",
      initiated_by: actorId,
      idempotency_key: idempotencyKey,
      metadata: { original_transaction_id: feeTx.id, original_ledger_entry_id: entry.id, reason },
    });
    if (txInsert.isReplay) {
      const { data: existingEntry } = await supabase
        .from("ledger_entries")
        .select("id")
        .eq("transaction_id", txInsert.transaction.transactionId)
        .limit(1)
        .maybeSingle();
      if (existingEntry) throw new Error("This fee has already been reversed");
      reversalTransactionId = txInsert.transaction.transactionId;
    }
  }

  const operatingAccount = await getChiubaOperatingAccount();
  if (!operatingAccount) throw new Error("chiuba_operating account not found");

  const affectedUserId = feeTx.initiated_by ?? actorId;

  // Credits the payer back, debits chiuba_operating back — the exact mirror
  // of the original charge, atomically. The original fee transaction/ledger
  // entries are never modified, per CLAUDE.md's immutable ledger rule
  // (corrections are compensating entries, never edits).
  const result = await reversePlatformFeeCharge({
    payerAccountId: entry.account_id,
    operatingAccountId: operatingAccount.id,
    transactionId: reversalTransactionId,
    amount: entry.amount,
    description: `Fee refund: ${reason}`,
  });

  await writeAuditLog({
    action: "fee_reversed",
    userId: actorId,
    entityId: reversalTransactionId,
    entityType: "transaction",
    metadata: { original_transaction_id: feeTx.id, amount: entry.amount, reason },
  });

  await emitEvent({
    eventType: "fee_reversed",
    aggregateId: affectedUserId,
    aggregateType: "user",
    payload: { originalTransactionId: feeTx.id, amount: entry.amount, reason },
    amount: entry.amount,
    transactionId: reversalTransactionId,
    initiatedBy: actorId,
    source: "admin",
  });

  return { reversalTransactionId, amountRefunded: result.payerBalanceAfter - result.payerBalanceBefore };
}

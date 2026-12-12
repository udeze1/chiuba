import { supabase } from "./supabase";
import { atomicKeys, postFeeReversalResilient, AtomicPostingError } from "./atomicPosting";
import { getChiubaOperatingAccount } from "./platformAccounts";
import { writeAuditLog } from "./compliance";
import { emitEvent } from "./events";

import { adminOrigin, postingOriginMetadata } from "./transactionOrigin";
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

  // W3 Family 3 (OW-92): the fee-reversal row and its posting are ONE database transaction (post_fee_reversal), keyed by the fee transaction (one fee can be reversed once). The database function validates that the fee exists and
  // is successful, that the account belongs to the customer who paid it and that the amount does not exceed the fee, replays a completed reversal (nothing is posted twice), resumes an interrupted one with the same key,
  // refuses a second reversal found by the LEDGER (CG043, including a legacy keyless one), and leaves no row behind when the posting fails. This replaces the earlier application claim and ledger-existence checks:
  // one mechanism, not two.
  const operatingAccount = await getChiubaOperatingAccount();
  if (!operatingAccount) throw new Error("chiuba_operating account not found");

  const affectedUserId = feeTx.initiated_by ?? actorId;

  let reversal;
  try {
    reversal = await postFeeReversalResilient({
      payerAccountId: entry.account_id,
      operatingAccountId: operatingAccount.id,
      userId: actorId,
      amount: entry.amount,
      key: atomicKeys.feeReversal(feeTx.id),
      description: `Fee refund: ${reason}`,
      metadata: { original_transaction_id: feeTx.id, original_ledger_entry_id: entry.id, reason, ...postingOriginMetadata(adminOrigin(actorId)) },
    });
  } catch (e) {
    if (e instanceof AtomicPostingError && e.atomicCode === "CG043") throw new Error("This fee has already been reversed");
    throw e;
  }
  // A replay means this fee was already reversed (the earlier call completed or this is a repeat click): never a second refund.
  if (reversal.outcome === "replay") throw new Error("This fee has already been reversed");
  const reversalTransactionId = reversal.transactionId;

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

  return { reversalTransactionId, amountRefunded: entry.amount };
}

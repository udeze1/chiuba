import { v4 as uuidv4 } from "uuid";
import { supabase } from "./supabase";
import { creditAccount } from "./ledger";
import { insertIdempotentTransaction, findIdempotentReplay } from "./idempotency";
import { emitEvent } from "./events";
import { emitSignal, RULES } from "./signals";
import { recordOutcome, type OperationType } from "./outcomes";

// Financial Integrity Audit finding (2026-08-05), §6: withdrawal (wallet.ts)
// and executeUtilityPayment (airtime/data/bill's shared function) both debit
// the user, then call the external provider; if the provider fails, both
// issue a real compensating credit — but if THAT credit itself also fails
// (a transient DB error at exactly the wrong moment), both already-existing
// code paths mark the transaction `status='failed'` with
// `metadata.requiresManualReview=true, manualReviewReason='reversal_failed_after_provider_failure'`
// and log "CRITICAL: ... debit succeeded but reversal failed" — but no
// evidenced tool could ever act on that flag: admin's generic
// POST /admin/transactions/:txId/reverse explicitly rejects any transaction
// whose status isn't 'success', and this one is 'failed'. The user's money
// was debited, never reached the provider, and had no path back.
//
// This is that path — deterministic, idempotent, safe to run as many times
// as needed until it succeeds. Reuses the exact same "insert a reversal
// transaction + creditAccount()" shape the original (frozen, untouched)
// code paths already use — deliberately not refactored into those existing
// call sites, since they already work correctly for the normal case and
// "change only what is necessary" argues against touching working code to
// add a recovery path for a failure IT doesn't hit.

const RECOVERABLE_REASON = "reversal_failed_after_provider_failure";

export type RecoveryResult = { recovered: number; stillFailing: number; errors: string[] };

export async function recoverStrandedTransactions(): Promise<RecoveryResult> {
  const { data: stuck, error } = await supabase
    .from("transactions")
    .select("id, transaction_type, total_amount, initiated_by, metadata")
    .eq("status", "failed")
    .contains("metadata", { requiresManualReview: true, manualReviewReason: RECOVERABLE_REASON });

  if (error) {
    console.error("[STRANDED_RECOVERY] failed to fetch stranded transactions:", error.message);
    return { recovered: 0, stillFailing: 0, errors: [error.message] };
  }

  let recovered = 0;
  let stillFailing = 0;
  const errors: string[] = [];

  for (const tx of stuck ?? []) {
    const meta = (tx.metadata ?? {}) as Record<string, unknown>;
    const accountId = meta.account_id as string | undefined;
    if (!accountId || !tx.initiated_by) {
      // Missing what we need to safely recover this one — leave it for a
      // human, don't guess at an account to credit.
      stillFailing++;
      continue;
    }

    // Deterministic key on the ORIGINAL transaction id — this job can run
    // as many times as needed; once a recovery succeeds, insertIdempotentTransaction's
    // replay protection guarantees it can never credit the user twice, even
    // if this same stuck row is picked up again before its status is updated.
    const idempotencyKey = `recovery-reversal-${tx.id}`;
    const replay = await findIdempotentReplay(idempotencyKey);
    if (replay) {
      // The reversal transaction row already exists — but that alone doesn't
      // prove the credit posted: insertIdempotentTransaction() and
      // creditAccount() are two separate calls below, and a run that created
      // the row then failed on the credit (transient error) would otherwise
      // have this branch mark the original 'reversed' with no money ever
      // having moved. Verify the real ledger entry exists before trusting it;
      // if it doesn't, finish the credit now — safe exactly once, since no
      // entry for this transactionId exists yet.
      const { data: existingEntry } = await supabase
        .from("ledger_entries")
        .select("id")
        .eq("transaction_id", replay.transactionId)
        .limit(1)
        .maybeSingle();

      if (!existingEntry) {
        try {
          await creditAccount({
            accountId,
            transactionId: replay.transactionId,
            amount: tx.total_amount,
            description: `Recovered reversal for ${tx.transaction_type} ${tx.id}`,
            referenceId: tx.id,
            referenceType: "reversal",
            metadata: { originalTransactionId: tx.id, reason: "stranded_transaction_recovery" },
          });
        } catch (err) {
          stillFailing++;
          errors.push(`${tx.id}: ${(err as Error).message}`);
          console.error("[STRANDED_RECOVERY] replay found but credit still missing, retry failed:", { transactionId: tx.id, error: (err as Error).message });
          continue;
        }
      }

      // Already recovered by an earlier run — this row's own status update
      // must have failed too (an unlikely second failure) — finish closing
      // it out now rather than leaving it permanently stuck at 'failed'.
      await supabase.from("transactions").update({
        status: "reversed",
        metadata: { ...meta, requiresManualReview: false, recoveredAt: new Date().toISOString(), recoveryTransactionId: replay.transactionId },
      }).eq("id", tx.id);
      recovered++;
      continue;
    }

    const reversalTxId = uuidv4();
    try {
      await insertIdempotentTransaction({
        id: reversalTxId,
        reference: `RCV-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`,
        transaction_type: "reversal",
        status: "success",
        total_amount: tx.total_amount,
        currency: "NGN",
        initiated_by: tx.initiated_by,
        idempotency_key: idempotencyKey,
        metadata: { originalTransactionId: tx.id, reason: "stranded_transaction_recovery" },
      });
      await creditAccount({
        accountId,
        transactionId: reversalTxId,
        amount: tx.total_amount,
        description: `Recovered reversal for ${tx.transaction_type} ${tx.id}`,
        referenceId: tx.id,
        referenceType: "reversal",
        metadata: { originalTransactionId: tx.id, reason: "stranded_transaction_recovery" },
      });

      await supabase.from("transactions").update({
        status: "reversed",
        updated_at: new Date().toISOString(),
        metadata: { ...meta, requiresManualReview: false, recoveredAt: new Date().toISOString(), recoveryTransactionId: reversalTxId },
      }).eq("id", tx.id);

      // Same event/outcome shape the original (working) reversal path
      // already emits for withdrawal/utility failures — a late recovery
      // should be just as observable as an immediate one. Deliberately NOT
      // inventing new signal coverage: the original utility_reversed path
      // (utilities.ts's executeUtilityPayment) never calls emitSignal at
      // all, only withdrawal_reversed (wallet.ts) does — matched exactly,
      // not "improved," to avoid a behavior change beyond the recovery itself.
      const isWithdrawal = tx.transaction_type === "withdrawal";
      const eventType = isWithdrawal ? "withdrawal_reversed" : "utility_reversed";
      const billerLabel = (meta.network as string | undefined) ?? (meta.billType as string | undefined) ?? tx.transaction_type;
      const reversedEvent = await emitEvent({
        eventType,
        aggregateId: tx.initiated_by,
        aggregateType: "user",
        payload: isWithdrawal
          ? { transactionId: tx.id, reversalId: reversalTxId, amount: tx.total_amount, reason: "stranded_transaction_recovery" }
          : { biller_name: billerLabel },
        amount: tx.total_amount,
        transactionId: tx.id,
        source: "scheduler",
      }).catch(err => { console.error("[STRANDED_RECOVERY] event emit failed:", (err as Error).message); return null; });

      if (reversedEvent && isWithdrawal) {
        emitSignal({
          userId: tx.initiated_by,
          eventId: reversedEvent.id,
          eventType,
          ruleId: RULES.WITHDRAWAL_REVERSED,
          signalCore: "recovery",
          rawSignal: -0.3,
          signalDirection: "negative",
          intentClass: "neutral",
          productType: "daily_utilities",
          transactionId: tx.id,
        }).catch(err => console.error("[STRANDED_RECOVERY] signal emit failed:", (err as Error).message));
      }
      if (reversedEvent) {
        await recordOutcome({ transactionId: tx.id, eventId: reversedEvent.id, operationType: tx.transaction_type as OperationType, product: "daily_utilities", status: "reversed", amount: tx.total_amount, happyPath: false, frictionType: "reversal" });
      }

      recovered++;
    } catch (err) {
      stillFailing++;
      errors.push(`${tx.id}: ${(err as Error).message}`);
      console.error("[STRANDED_RECOVERY] recovery attempt failed, will retry next run:", { transactionId: tx.id, error: (err as Error).message });
    }
  }

  if (recovered > 0 || stillFailing > 0) {
    console.log(`[STRANDED_RECOVERY] recovered=${recovered} stillFailing=${stillFailing}`);
  }

  return { recovered, stillFailing, errors };
}

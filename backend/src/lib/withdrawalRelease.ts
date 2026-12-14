import { supabase } from "./supabase";
import { debitAccount } from "./ledger";
import { atomicKeys, postReversalCreditResilient, postFeeChargeResilient } from "./atomicPosting";
import { getChiubaOperatingAccount } from "./platformAccounts";
import { emitEvent } from "./events";
import { emitSignal, RULES } from "./signals";
import { emitSignalIfMemberCaused, classifyFailureCause } from "./failureAttribution";
import { recordOutcome } from "./outcomes";
import { paymentProvider } from "./payments";
import { callOutwardProvider, markOutwardPaymentUnknown } from "./outwardPayments";
import { calculateFee } from "./fees";
import { triggerLiquidityEvent, lockSettlementReserve, releaseSettlementReserve } from "./treasury";
import { writeAuditLog } from "./compliance";
import { findReleaseHardStop, RELEASE_REFUSAL_TEXT } from "./withdrawalReleaseChecks";

// ── Manual-review resolution — Intelligence Layer coverage audit ────────────
//
// POST /wallet/withdraw's requiresManualReview branch (rules.ts's risk-policy
// hold) creates a transaction and stops — pending, no debit, no VFD call —
// with no code path anywhere that ever resolves it. Found during this audit:
// that's a real money path with no way to ever reach a completion event, not
// just an unbuilt admin convenience. These two functions are that missing
// resolution, mirroring /wallet/withdraw's own debit → VFD → success/failure
// shape exactly (including the reversal-on-provider-failure pattern) so a
// released withdrawal is indistinguishable, event- and signal-wise, from one
// that was never held.

type HeldTransaction = {
  id: string;
  status: string;
  total_amount: number;
  initiated_by: string;
  metadata: Record<string, unknown>;
};

async function getHeldWithdrawal(transactionId: string): Promise<HeldTransaction> {
  const { data: tx, error } = await supabase
    .from("transactions")
    .select("id, status, transaction_type, total_amount, initiated_by, metadata")
    .eq("id", transactionId)
    .maybeSingle();

  if (error || !tx) throw new Error("Transaction not found");
  if (tx.transaction_type !== "withdrawal") throw new Error("Not a withdrawal");
  if (tx.status !== "pending" || !(tx.metadata as Record<string, unknown>)?.requiresManualReview) {
    throw new Error("This transaction is not currently held for manual review");
  }
  // A payment that was ALREADY debited and sent, and whose outcome is unknown, is not a held withdrawal. Releasing it
  // would debit and send a second time. It is settled only by the provider's own answer (lib/outwardPayments.ts).
  if ((tx.metadata as Record<string, unknown>)?.providerOutcome) {
    throw new Error("This withdrawal has already been sent to the provider and is waiting for its result. It cannot be released again.");
  }
  return tx as HeldTransaction;
}

export async function releaseHeldWithdrawal(transactionId: string, adminId: string): Promise<{ success: boolean; message: string }> {
  const tx = await getHeldWithdrawal(transactionId);
  const meta = tx.metadata as { account_id: string; bank_code: string; bank_account_number: string; description?: string | null };
  const amount = tx.total_amount;

  // FG-01 / FG-06 (founder-approved 10 December 2026): re-check every CURRENT hard stop BEFORE the reserve, the claim and any debit. A refusal leaves the withdrawal held, records why, and moves no money.
  // Unreadable checks refuse. This is NOT the ledger-level frozen-account guard (a separate, unapplied migration).
  const hardStop = await findReleaseHardStop(tx.initiated_by, meta.account_id);
  if (hardStop) {
    await writeAuditLog({ action: "withdrawal_release_refused", userId: adminId, entityId: transactionId, entityType: "transaction", metadata: { hardStop, customerId: tx.initiated_by } })
      .catch(err => console.error("[RELEASE] refusal could not be audited (the release is still refused):", err instanceof Error ? err.message : err));
    throw new Error(`This withdrawal cannot be released: ${RELEASE_REFUSAL_TEXT[hardStop]}. It stays held and nothing was debited.`);
  }

  const { data: account } = await supabase.from("accounts").select("id, balance").eq("id", meta.account_id).maybeSingle();
  if (!account) throw new Error("Account not found");

  const { feeAmount, ruleId: feeRuleId } = await calculateFee("external_transfer", amount);
  if (account.balance < amount + feeAmount) {
    throw new Error(`Insufficient funds — balance ₦${account.balance.toLocaleString()} is below the ₦${(amount + feeAmount).toLocaleString()} required (including fee)`);
  }

  const nameEnquiry = await paymentProvider.nameEnquiry(meta.bank_account_number, meta.bank_code);
  if (!nameEnquiry.success) throw new Error("Could not verify bank account details");

  const narration = meta.description ?? `Withdrawal to ${nameEnquiry.accountName}`;
  const reference = `WDR-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;

  const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
  const reserveId = await lockSettlementReserve({ purpose: "withdrawal_pending", amount, expiresAt });

  // G-24 / D-MF-12: clear the hold with an atomic compare-and-set BEFORE debiting. The first-debit guard (CG003) refuses to start a
  // movement while the hold is set, and two simultaneous releases must not both proceed: only the request that actually flips the
  // flag (still pending, hold still set) continues. The staff decision is preserved in metadata and in the audit record.
  const claim = await supabase.from("transactions")
    .update({ reference, metadata: { ...(tx.metadata as Record<string, unknown>), requiresManualReview: false, releasedBy: adminId, releasedAt: new Date().toISOString() }, updated_at: new Date().toISOString() })
    .eq("id", transactionId).eq("status", "pending").eq("metadata->>requiresManualReview", "true")
    .select("id");
  if (claim.error || !claim.data || claim.data.length === 0) {
    if (reserveId) await releaseSettlementReserve(reserveId, "release_not_claimed");
    throw new Error("This withdrawal has already been released or is no longer held for review");
  }

  let ledgerResult;
  try {
    ledgerResult = await debitAccount({ accountId: account.id, transactionId, amount, description: narration, referenceType: "withdrawal", firstMovementGuard: true });   // D-S1-02
  } catch (ledgerErr) {
    if (reserveId) await releaseSettlementReserve(reserveId, "ledger_debit_failed");
    // Fail the withdrawal only if the ledger proves nothing moved AND it is still pending. If the check itself cannot be made, or a
    // movement exists, leave it as it is for investigation: marking a paid withdrawal failed would hide real money.
    const { data: posted, error: postedErr } = await supabase.from("ledger_entries").select("id").eq("transaction_id", transactionId).limit(1);
    if (!postedErr && (posted ?? []).length === 0) {
      await supabase.from("transactions").update({ status: "failed", updated_at: new Date().toISOString() }).eq("id", transactionId).eq("status", "pending");
    } else {
      console.error("CRITICAL: released withdrawal debit raised an error but the ledger shows a movement (or could not be read); left unchanged for investigation", { transactionId });
    }
    throw new Error(ledgerErr instanceof Error ? ledgerErr.message : "Ledger error");
  }

  // Paid / definitely not paid / UNKNOWN (D2): an unknown outcome keeps the debit and the payment pending; it is
  // never refunded or resent here. See lib/outwardPayments.ts.
  const providerOutcome = await callOutwardProvider(transactionId, () =>
    paymentProvider.transfer({ reference, amount, destinationAccountNumber: meta.bank_account_number, destinationBankCode: meta.bank_code, narration })
  );
  if (providerOutcome.kind === "unknown") {
    await markOutwardPaymentUnknown({
      transactionId, userId: tx.initiated_by, operationType: "withdrawal", amount, reason: providerOutcome.reason,
      providerReference: providerOutcome.providerReference,
      extraMetadata: { reserveId, feeAmount, feeRuleId, narration, account_id: account.id, releasedBy: adminId, requiresManualReview: false },
    });
    await writeAuditLog({ action: "withdrawal_manual_review_released", userId: adminId, entityId: transactionId, entityType: "transaction", metadata: { outcome: "provider_outcome_unknown" } });
    return { success: true, message: "Withdrawal released. The bank's result is not known yet; it will be confirmed automatically. Do not release it again." };
  }
  const vfdResult = providerOutcome.kind === "success"
    ? providerOutcome.result
    : { success: false, reference: null as string | null, providerReference: null as string | null, message: providerOutcome.message };

  if (!vfdResult.success) {
    if (reserveId) await releaseSettlementReserve(reserveId, "provider_transfer_failed");
    try {
      // W3 Family 1 (OW-92): one database transaction for the reversal row and the credit, the SAME key on every retry, CG043 when another path already credited this original;
      // any other database refusal goes to the catch below (original failed + manual review).
      const reversal = await postReversalCreditResilient({
        accountId: account.id, originalId: transactionId, userId: tx.initiated_by, amount,
        key: atomicKeys.outwardReversal(transactionId),
        description: `Reversal: ${narration}`,
        metadata: { originalTransactionId: transactionId, reason: "provider_failure" },
      });
      await supabase.from("transactions").update({ status: "reversed", updated_at: new Date().toISOString() }).eq("id", transactionId);
      if (reversal.kind === "already_reversed") {
        // CG043: the original already has its credit (another path); nothing posted now, marked reversed above; that path emitted its own events.
        console.warn("[withdrawalRelease] reversal skipped: the original already has its credit", { transactionId });
      } else {
      const reversalId = reversal.transactionId;
      // No initiatedBy — see wallet.ts's own withdrawal-reversal comment: the
      // literal string "system" always failed against events.initiated_by's
      // real uuid type, silently, since before this pass.
      const reversedEvent = await emitEvent({
        eventType: "withdrawal_reversed", aggregateId: tx.initiated_by, aggregateType: "user",
        payload: { transactionId, reversalId, amount, reason: "provider_failure" },
        amount, transactionId, source: "admin",
      });
      // Stage 3 / Phase 3: A reversal after a provider failure. Not member behaviour (settled decision 2), so no behavioural signal is emitted here; the event and outcome are still recorded.
      await recordOutcome({ transactionId, eventId: reversedEvent.id, operationType: "withdrawal", product: "daily_utilities", status: "reversed", amount, happyPath: false, frictionType: "reversal", resolvedBy: adminId });
      // No triggerLiquidityEvent here — same reasoning as /wallet/withdraw's
      // own failure branch: withdrawal_processed never fired for this
      // attempt (it only fires on success, below), so there's no prior float
      // debit to reverse. See that route's comment for the full explanation.
      }
    } catch (reversalErr) {
      console.error("CRITICAL: released withdrawal debit succeeded but reversal failed", { transactionId, userId: tx.initiated_by, amount, error: reversalErr });
      // Real defect found on re-audit (2026-08-05), approved fix: this
      // already correctly preserves the original metadata (...meta), but
      // never wrote manualReviewReason — strandedTransactionRecovery.ts's
      // scheduled job queries transactions.metadata for exactly that key,
      // so it could never find a stranded row this branch produces.
      await supabase.from("transactions").update({ status: "failed", metadata: { ...meta, releasedBy: adminId, requiresManualReview: true, reversalFailed: true, manualReviewReason: "reversal_failed_after_provider_failure" } }).eq("id", transactionId);
    }
    await writeAuditLog({ action: "withdrawal_manual_review_released", userId: adminId, entityId: transactionId, entityType: "transaction", metadata: { outcome: "provider_failed" } });
    return { success: false, message: "Bank transfer failed after release. Funds have been reversed." };
  }

  if (reserveId) await releaseSettlementReserve(reserveId, "withdrawal_completed");
  await Promise.all([
    supabase.from("transactions").update({ status: "success", updated_at: new Date().toISOString() }).eq("id", transactionId),
    supabase.from("payment_references").insert({
      transaction_id: transactionId, provider: paymentProvider.name, provider_reference: vfdResult.providerReference,
      status: "success", response_payload: { reference: vfdResult.reference, message: vfdResult.message },
    }),
  ]);

  let feeBalanceAfter = ledgerResult.balanceAfter;
  if (feeAmount > 0) {
    try {
      const operatingAccount = await getChiubaOperatingAccount();
      if (!operatingAccount) throw new Error("chiuba_operating account not found");
      // W3 Family 2 (OW-92): one database transaction for the fee row and its posting, keyed by the withdrawal (shared with the outward-payment resolver), retried with the SAME key on a lost answer;
      // a refusal leaves no fee row (no orphan "success" fee).
      const feeResult = await postFeeChargeResilient({
        payerAccountId: account.id, operatingAccountId: operatingAccount.id, userId: tx.initiated_by, amount: feeAmount,
        key: atomicKeys.outwardFee(transactionId),
        description: `Transfer fee for ${narration}`,
        metadata: { originalTransactionId: transactionId, feeRuleId, reason: "withdrawal_fee" },
      });
      if (feeResult.balanceAfter !== null) feeBalanceAfter = feeResult.balanceAfter;
    } catch (feeErr) {
      console.error("[withdrawalRelease] fee charge failed after successful release", { transactionId, feeAmount, error: feeErr });
    }
  }

  const withdrawEvent = await emitEvent({
    eventType: "withdrawal_completed", aggregateId: tx.initiated_by, aggregateType: "user",
    payload: { transactionId, amount, feeAmount, bankCode: meta.bank_code, bankAccountNumber: meta.bank_account_number, balanceBefore: ledgerResult.balanceBefore, balanceAfter: feeBalanceAfter, releasedBy: adminId },
    amount, transactionId, initiatedBy: tx.initiated_by, source: "admin",
  });
  await Promise.all([
    recordOutcome({ transactionId, eventId: withdrawEvent.id, operationType: "withdrawal", product: "daily_utilities", status: "success", amount, resolvedBy: adminId }),
    emitSignal({ userId: tx.initiated_by, eventId: withdrawEvent.id, eventType: "withdrawal_completed", ruleId: RULES.WITHDRAWAL_SUCCESS, signalCore: "engagement", rawSignal: 0.2, signalDirection: "positive", intentClass: "good_intent", productType: "daily_utilities", transactionId }),
  ]);
  triggerLiquidityEvent({ eventType: "withdrawal_processed", amount, referenceId: transactionId, referenceType: "transaction" });

  await writeAuditLog({ action: "withdrawal_manual_review_released", userId: adminId, entityId: transactionId, entityType: "transaction", metadata: { outcome: "success", amount, feeAmount } });

  return { success: true, message: "Withdrawal released and completed." };
}

export async function rejectHeldWithdrawal(transactionId: string, adminId: string, reason: string): Promise<void> {
  const tx = await getHeldWithdrawal(transactionId);

  // No debit ever happened for a held withdrawal — nothing to reverse, just close it out.
  // FG-42: claim it exactly as release does (still pending AND still held). Whoever claims first decides; the loser changes nothing and is told so. A write that fails is an error, never a success.
  const claim = await supabase.from("transactions")
    .update({ status: "failed", updated_at: new Date().toISOString(), metadata: { ...(tx.metadata as Record<string, unknown>), rejectedBy: adminId, rejectionReason: reason, rejectedAt: new Date().toISOString() } })
    .eq("id", transactionId).eq("status", "pending").eq("metadata->>requiresManualReview", "true")
    .select("id");
  if (claim.error) throw new Error("The rejection could not be saved. Nothing was changed; please check the withdrawal and try again.");
  if (!claim.data || claim.data.length === 0) {
    await writeAuditLog({ action: "withdrawal_manual_review_decision_refused", userId: adminId, entityId: transactionId, entityType: "transaction", metadata: { attempted: "reject", reason } });
    throw new Error("This withdrawal has already been released or rejected. Nothing was changed.");
  }
  await writeAuditLog({ action: "withdrawal_manual_review_rejected", userId: adminId, entityId: transactionId, entityType: "transaction", metadata: { reason } });      // recorded as soon as the decision is committed

  const failedEvent = await emitEvent({
    eventType: "transfer_failed", aggregateId: tx.initiated_by, aggregateType: "user",
    payload: { transactionId, amount: tx.total_amount, type: "withdrawal", reason, attribution: classifyFailureCause({ source: "admin_decision" }) },
    amount: tx.total_amount, transactionId, initiatedBy: adminId, source: "admin",
  });
  await Promise.all([
    recordOutcome({ transactionId, eventId: failedEvent.id, operationType: "withdrawal", product: "daily_utilities", status: "failed", amount: tx.total_amount, happyPath: false, frictionType: "manual_review", requiresManualReview: false, manualReviewReason: reason, resolvedBy: adminId, failureReason: "manual_review_rejected" }),
    emitSignalIfMemberCaused({ source: "admin_decision" }, { userId: tx.initiated_by, eventId: failedEvent.id, eventType: "transfer_failed", ruleId: RULES.TRANSFER_FAILED, signalCore: "engagement", rawSignal: -0.1, signalDirection: "negative", intentClass: "neutral", productType: "daily_utilities", transactionId }).catch(err => console.error("[SIGNAL] withdrawal reject failed:", (err as Error).message)),
  ]);

}

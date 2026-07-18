import { Router } from "express";
import { supabase } from "../lib/supabase";

declare global {
  namespace Express {
    interface Request {
      rawBody?: Buffer;
    }
  }
}
import { getProviderByName } from "../lib/payments";
import { creditAccount } from "../lib/ledger";
import { emitEvent } from "../lib/events";
import { emitSignal, RULES } from "../lib/signals";
import { recordOutcome } from "../lib/outcomes";
import { writeAuditLog } from "../lib/compliance";

// ── Provider webhooks — async settlement notifications ─────────────────────
//
// Public route (no user JWT — the caller is the payment provider, not a
// CHiUBA user), authenticated instead by verifying the provider's own
// request signature against the raw request body. This is why
// express.json()'s `verify` callback in index.ts stashes req.rawBody:
// signature verification needs the exact bytes the provider signed, not the
// parsed-and-reserialized object (which can differ byte-for-byte from the
// original and would make every signature check fail).
//
// This is intentionally generic plumbing, not a reimplementation of every
// money-movement flow's business logic: it updates payment_references and
// transactions status idempotently, and — for the one flow explicitly
// designed to be webhook-confirmed (deposit; see wallet.ts's own comment)
// — posts the ledger credit if it hasn't been posted yet. Any other
// transaction type receiving a webhook that disagrees with its
// already-recorded status is a genuine settlement dispute, not something
// this handler silently resolves; it's logged for reconciliation's
// checkProviderSettlement to catch on its next run, exactly as designed.

const router = Router();

router.post("/:provider", async (req, res) => {
  const provider = getProviderByName(req.params.provider);
  if (!provider) {
    res.status(404).json({ error: "Unknown payment provider" });
    return;
  }

  const rawBody = req.rawBody;
  if (!rawBody) {
    res.status(400).json({ error: "Raw body unavailable" });
    return;
  }

  const signatureHeader = req.headers["x-webhook-signature"] as string | undefined;
  if (!provider.verifyWebhookSignature(rawBody, signatureHeader)) {
    console.error(`[WEBHOOK] ${provider.name}: signature verification failed`);
    res.status(401).json({ error: "Invalid signature" });
    return;
  }

  const event = provider.parseWebhookEvent(rawBody);
  if (!event) {
    res.status(400).json({ error: "Unrecognized webhook payload" });
    return;
  }

  await writeAuditLog({
    action: "provider_webhook_received",
    entityId: event.providerReference,
    entityType: "payment_reference",
    metadata: { provider: provider.name, eventType: event.eventType, status: event.status },
  });

  try {
    const { data: paymentRef } = await supabase
      .from("payment_references")
      .select("id, transaction_id, status")
      .eq("provider_reference", event.providerReference)
      .maybeSingle();

    if (!paymentRef) {
      // Ack anyway — an unmatched reference isn't a client error the
      // provider should retry over, just nothing for us to act on (a test
      // webhook, a reference we never issued, a delivery for another
      // environment sharing the same provider account).
      console.warn(`[WEBHOOK] ${provider.name}: no payment_reference for ${event.providerReference}`);
      res.status(200).json({ received: true, matched: false });
      return;
    }

    const { data: transaction } = await supabase
      .from("transactions")
      .select("id, status, transaction_type, total_amount, metadata")
      .eq("id", paymentRef.transaction_id)
      .maybeSingle();

    if (!transaction) {
      res.status(200).json({ received: true, matched: false });
      return;
    }

    // Idempotent no-op: this exact verdict was already recorded.
    if (paymentRef.status === event.status && transaction.status !== "pending") {
      res.status(200).json({ received: true, matched: true, alreadyProcessed: true });
      return;
    }

    await supabase
      .from("payment_references")
      .update({ status: event.status, response_payload: event.raw })
      .eq("id", paymentRef.id);

    if (transaction.status !== "pending") {
      // Transaction already resolved (synchronously, or by an earlier
      // webhook) with a DIFFERENT verdict than this one — a genuine
      // settlement dispute. Never auto-mutate the ledger from a webhook;
      // record it and let reconciliation's checkProviderSettlement flag it.
      if (
        (transaction.status === "success" && event.status === "failed") ||
        (transaction.status === "failed" && event.status === "success")
      ) {
        await writeAuditLog({
          action: "provider_webhook_status_conflict",
          entityId: transaction.id,
          entityType: "transaction",
          metadata: { provider: provider.name, internalStatus: transaction.status, webhookStatus: event.status },
        });
        console.error(`[WEBHOOK] ${provider.name}: status conflict on transaction ${transaction.id} — internal=${transaction.status}, webhook=${event.status}`);
      }
      res.status(200).json({ received: true, matched: true });
      return;
    }

    // Transaction still pending — this webhook is the confirmation.
    if (event.status === "failed") {
      await supabase.from("transactions").update({ status: "failed", updated_at: new Date().toISOString() }).eq("id", transaction.id);
      res.status(200).json({ received: true, matched: true, resolved: "failed" });
      return;
    }

    if (event.status !== "success") {
      // Still pending on the provider's side too — nothing to resolve yet.
      res.status(200).json({ received: true, matched: true, resolved: "pending" });
      return;
    }

    // event.status === "success" and transaction is still pending.
    if (transaction.transaction_type !== "deposit") {
      // Every other flow posts its ledger entry synchronously before
      // marking success/failure — a still-pending non-deposit transaction
      // receiving a success webhook means the synchronous path never
      // completed (crash, timeout). Mark it resolved at the transaction
      // level only; it has no ledger entry to reconcile with because none
      // was ever posted, so there's nothing unsafe about this status flip.
      await supabase.from("transactions").update({ status: "success", updated_at: new Date().toISOString() }).eq("id", transaction.id);
      res.status(200).json({ received: true, matched: true, resolved: "success" });
      return;
    }

    const { data: existingEntry } = await supabase
      .from("ledger_entries")
      .select("id")
      .eq("transaction_id", transaction.id)
      .limit(1)
      .maybeSingle();

    if (existingEntry) {
      // Already credited (synchronous path won the race) — just close out the status.
      await supabase.from("transactions").update({ status: "success", updated_at: new Date().toISOString() }).eq("id", transaction.id);
      res.status(200).json({ received: true, matched: true, resolved: "success", alreadyCredited: true });
      return;
    }

    const accountId = (transaction.metadata as { account_id?: string } | null)?.account_id;
    if (!accountId) {
      console.error(`[WEBHOOK] ${provider.name}: deposit transaction ${transaction.id} has no account_id in metadata — cannot credit`);
      await writeAuditLog({
        action: "provider_webhook_credit_failed",
        entityId: transaction.id,
        entityType: "transaction",
        metadata: { reason: "missing_account_id" },
      });
      res.status(200).json({ received: true, matched: true, resolved: "error" });
      return;
    }

    const ledgerResult = await creditAccount({
      accountId,
      transactionId: transaction.id,
      amount: transaction.total_amount,
      description: `Deposit confirmed via ${provider.name} webhook`,
      referenceType: "deposit",
    });

    await supabase.from("transactions").update({ status: "success", updated_at: new Date().toISOString() }).eq("id", transaction.id);

    const { data: account } = await supabase.from("accounts").select("owner_id").eq("id", accountId).maybeSingle();
    const userId = account?.owner_id;

    if (userId) {
      const depositEvent = await emitEvent({
        eventType: "transfer_completed",
        aggregateId: userId,
        aggregateType: "user",
        payload: { transactionId: transaction.id, account_id: accountId, amount: transaction.total_amount, type: "deposit", balanceBefore: ledgerResult.balanceBefore, balanceAfter: ledgerResult.balanceAfter, source: "webhook" },
        amount: transaction.total_amount,
        transactionId: transaction.id,
        initiatedBy: userId,
        source: "webhook",
      });

      await Promise.all([
        recordOutcome({ transactionId: transaction.id, operationType: "deposit", product: "daily_utilities", status: "success", amount: transaction.total_amount }),
        emitSignal({ userId, eventId: depositEvent.id, eventType: "transfer_completed", ruleId: RULES.DEPOSIT_SUCCESS, signalCore: "stability", rawSignal: 0.3, signalDirection: "positive", intentClass: "good_intent", productType: "daily_utilities", transactionId: transaction.id }),
      ]);
    }

    res.status(200).json({ received: true, matched: true, resolved: "success", credited: true });
  } catch (err: unknown) {
    console.error(`[WEBHOOK] ${provider.name}: processing error:`, (err as Error).message);
    // Still ack with 200 — the event was received and logged (audit log
    // above already happened); a 5xx here would make the provider retry
    // indefinitely for what's usually a downstream bug, not a delivery
    // problem. The failure is visible in logs/audit_logs for investigation.
    res.status(200).json({ received: true, error: "processing_failed" });
  }
});

export default router;

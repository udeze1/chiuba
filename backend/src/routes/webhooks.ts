import { Router, type Response } from "express";
import { webhookContextMiddleware } from "../lib/requestContext";
import { supabase } from "../lib/supabase";

declare global {
  namespace Express {
    interface Request {
      rawBody?: Buffer;
    }
  }
}
import { v4 as uuidv4 } from "uuid";
import { getProviderByName } from "../lib/payments";
import { creditAccount } from "../lib/ledger";
import { emitEvent } from "../lib/events";
import { emitSignal, RULES } from "../lib/signals";
import { emitSignalIfMemberCaused, classifyFailureCause } from "../lib/failureAttribution";
import { recordOutcome } from "../lib/outcomes";
import { writeAuditLog } from "../lib/compliance";
import { isUuid } from "../lib/opsSearch";
import { enforceRules } from "../lib/rules";
import { triggerLiquidityEvent, fulfillSettlementForecastByTransaction, markForecastFailedByTransaction } from "../lib/treasury";
import type { WebhookEvent, PaymentProvider } from "../lib/payments/PaymentProvider";
import { ingestSystemEvent } from "../lib/systemIntelligence";
import { findIdempotentReplay, insertIdempotentTransaction } from "../lib/idempotency";
import { getSuspenseAccount } from "../lib/platformAccounts";
import { isOutwardPaymentType, resolveOutwardPayment } from "../lib/outwardPayments";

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

// ── Credit claims (D1, 2026-10-25) ─────────────────────────────────────────────
// A provider can deliver the same webhook more than once, sometimes at nearly the same moment, and a delivery
// can die half-way. Whoever credits a customer must therefore first WIN A CLAIM on the deposit transaction.
// The claim is an atomic compare-and-set on transactions.updated_at (WHERE status = 'pending' AND updated_at =
// the value just read): of any number of overlapping callers exactly one matches, the rest match zero rows.
// A claim is a lease: while it is fresh (CLAIM_LEASE_MS) nobody else may take over, so a slow first attempt is
// never credited twice; once it is stale the row can be taken over, which is how a crashed attempt is finished.
// Whoever takes over still checks the ledger first, so money that already moved is never posted again.
const CLAIM_LEASE_MS = 5 * 60 * 1000;

type ClaimResult = "claimed" | "busy" | "resolved";

async function claimDepositCredit(transactionId: string, opts: { recovery: boolean }): Promise<ClaimResult> {
  const { data: row, error: readError } = await supabase
    .from("transactions")
    .select("status, created_at, updated_at")
    .eq("id", transactionId)
    .maybeSingle();
  if (readError) throw new Error(`Could not read deposit ${transactionId} to claim it: ${readError.message}`);
  if (!row || row.status !== "pending") return "resolved";

  // A row nobody has touched since it was inserted has updated_at = created_at. Anything else has been claimed.
  const untouched = row.updated_at === row.created_at;
  const leaseExpired = Date.now() - new Date(row.updated_at as string).getTime() >= CLAIM_LEASE_MS;
  // Recovery (finishing someone else's attempt) is only allowed once their lease has run out.
  if (opts.recovery ? !leaseExpired : !untouched && !leaseExpired) return "busy";

  const { data: won, error } = await supabase
    .from("transactions")
    .update({ updated_at: new Date().toISOString() })
    .eq("id", transactionId)
    .eq("status", "pending")
    .eq("updated_at", row.updated_at as string)
    .select("id");
  if (error) throw new Error(`Could not claim deposit ${transactionId}: ${error.message}`);
  return won && won.length === 1 ? "claimed" : "busy";
}

// Staging an unresolved credit into Suspense. The delivery that CREATED the staging row is the only one entitled to post
// it. A later delivery that finds the row without a ledger entry may finish it only if the row is stale (the creator is
// provably dead), and only by winning this compare-and-set on updated_at; otherwise it must not post anything, because
// the creator may be about to. (Without this, two overlapping deliveries both saw "no ledger entry yet" and both staged.)
async function claimStaleStaging(transactionId: string): Promise<boolean> {
  const { data: row, error } = await supabase.from("transactions").select("updated_at").eq("id", transactionId).maybeSingle();
  if (error) throw new Error(`Could not read staging row ${transactionId}: ${error.message}`);
  if (!row) return false;
  if (Date.now() - new Date(row.updated_at as string).getTime() < CLAIM_LEASE_MS) return false;
  const { data: won, error: casError } = await supabase
    .from("transactions").update({ updated_at: new Date().toISOString() })
    .eq("id", transactionId).eq("updated_at", row.updated_at as string).select("id");
  if (casError) throw new Error(`Could not claim staging row ${transactionId}: ${casError.message}`);
  return !!won && won.length === 1;
}

// 409, not 200: another delivery holds the claim. A provider that retries on non-200 will come back, find the
// deposit finished (alreadyProcessed) or, if the first attempt died, take it over after the lease.
function respondInProgress(res: Response): void {
  res.set("Retry-After", "60");
  res.status(409).json({ received: true, matched: true, inProgress: true });
}

router.use(webhookContextMiddleware);          // everything a provider callback causes is attributed to the webhook, under its own correlation id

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

  if (!provider.verifyWebhookSignature(rawBody, req.headers)) {
    console.error(`[WEBHOOK] ${provider.name}: signature verification failed`);
    ingestSystemEvent({
      event_type:   "webhook_signature_verification_failed",
      source_layer: 19,
      source_table: "payment_references",
      entity_type:  "webhook",
      severity:     "high",
      metadata:     { provider: provider.name },
    }).catch(err => console.error("[SYSTEM_INTELLIGENCE] webhook_signature_verification_failed failed:", (err as Error).message));
    res.status(401).json({ error: "Invalid signature" });
    return;
  }

  const event = provider.parseWebhookEvent(rawBody);
  if (!event) {
    res.status(400).json({ error: "Unrecognized webhook payload" });
    return;
  }

  // audit_logs.entity_id is a uuid column. A provider reference is a
  // provider-issued string, usually NOT uuid-shaped, and the insert used to be
  // rejected and silently dropped, so webhook receipts were never recorded and
  // webhook health could not be seen. Keep the reference in metadata and set
  // entity_id only when it is a real uuid.
  await writeAuditLog({
    action: "provider_webhook_received",
    entityId: isUuid(event.providerReference) ? event.providerReference : undefined,
    entityType: "payment_reference",
    metadata: { provider: provider.name, eventType: event.eventType, status: event.status, providerReference: event.providerReference },
  });

  try {
    const { data: paymentRef } = await supabase
      .from("payment_references")
      .select("id, transaction_id, status")
      .eq("provider_reference", event.providerReference)
      .maybeSingle();

    if (!paymentRef) {
      // No pre-existing payment_reference — either a test webhook / stray
      // delivery, or a genuine unprompted inbound external credit: money
      // landing on a user's own VFD virtual account number that CHiUBA
      // never initiated a transaction for (the whole point of a customer
      // having a real, permanent bank-facing account number). Only the
      // latter has a destinationAccountNumber the provider actually owns.
      if (event.status === "success" && event.destinationAccountNumber) {
        await handleInboundCredit(provider, event, res);
        return;
      }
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
      .select("id, status, transaction_type, total_amount, metadata, initiated_by")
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

    // An outward payment (withdrawal/airtime/data/bill) that was debited and whose provider outcome was left unknown:
    // this VERIFIED webhook is an authoritative answer. Finish it or reverse it exactly once (lib/outwardPayments.ts).
    // Anything else (a withdrawal held for review has no debit) falls through to the generic handling below, unchanged.
    if (isOutwardPaymentType(transaction.transaction_type)) {
      if (event.status === "pending") {
        res.status(200).json({ received: true, matched: true, resolved: "pending" });
        return;
      }
      const outward = await resolveOutwardPayment({
        transactionId: transaction.id, verdict: event.status === "success" ? "success" : "failed",
        source: "webhook", providerReference: event.providerReference,
      });
      if (outward.result === "busy") { respondInProgress(res); return; }
      if (outward.result !== "not_applicable") {
        res.status(200).json({ received: true, matched: true, resolved: outward.result === "completed" ? "success" : outward.result === "reversed" ? "failed" : "already_resolved" });
        return;
      }
    }

    // Transaction still pending — this webhook is the confirmation.
    if (event.status === "failed") {
      await supabase.from("transactions").update({ status: "failed", updated_at: new Date().toISOString() }).eq("id", transaction.id);
      if (transaction.transaction_type === "deposit") {
        await markForecastFailedByTransaction(transaction.id);
      }

      // Found during Intelligence Layer coverage audit: this branch updated
      // the transaction row and stopped — no event, no notification, no
      // signal. In practice only ever reached by a deposit (the one type
      // designed to sit pending awaiting webhook confirmation — withdrawal/
      // utility payment_references rows are only ever written already-
      // resolved), so this reuses the same transfer_failed/type=deposit
      // shape /wallet/deposit's own synchronous failure path emits.
      if (transaction.initiated_by) {
        const failedEvent = await emitEvent({
          eventType: "transfer_failed",
          aggregateId: transaction.initiated_by,
          aggregateType: "user",
          payload: { transactionId: transaction.id, amount: transaction.total_amount, type: transaction.transaction_type === "deposit" ? "deposit" : transaction.transaction_type, reason: "provider_webhook_failed", attribution: classifyFailureCause({ source: "provider_webhook" }) },
          amount: transaction.total_amount,
          transactionId: transaction.id,
          initiatedBy: transaction.initiated_by,
          source: "webhook",
        });
        await Promise.all([
          recordOutcome({ transactionId: transaction.id, eventId: failedEvent.id, operationType: transaction.transaction_type, product: "daily_utilities", status: "failed", amount: transaction.total_amount, happyPath: false, frictionType: "reversal", failureReason: "mfb_rejected" }),
          emitSignalIfMemberCaused({ source: "provider_webhook" }, { userId: transaction.initiated_by, eventId: failedEvent.id, eventType: "transfer_failed", ruleId: RULES.DEPOSIT_FAILED, signalCore: "stability", rawSignal: -0.2, signalDirection: "negative", intentClass: "neutral", productType: "daily_utilities", transactionId: transaction.id }).catch(err => console.error("[SIGNAL] webhook transfer_failed failed:", (err as Error).message)),
        ]);
      }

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

    // Win the claim before looking at the ledger or posting anything: two overlapping deliveries can both see
    // "pending, no ledger entry" and would otherwise both credit the customer.
    const depositClaim = await claimDepositCredit(transaction.id, { recovery: false });
    if (depositClaim === "resolved") {
      res.status(200).json({ received: true, matched: true, alreadyProcessed: true });
      return;
    }
    if (depositClaim === "busy") {
      respondInProgress(res);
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
    await fulfillSettlementForecastByTransaction(transaction.id);
    triggerLiquidityEvent({ eventType: "deposit_received", amount: transaction.total_amount, referenceId: transaction.id, referenceType: "transaction" });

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
        recordOutcome({ transactionId: transaction.id, eventId: depositEvent.id, operationType: "deposit", product: "daily_utilities", status: "success", amount: transaction.total_amount }),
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

// ── Unprompted inbound external credit ───────────────────────────────────────
// Money landing on a user's real, permanent VFD virtual account number from
// an external bank transfer CHiUBA never initiated a transaction for — the
// core reason a customer has a real bank-facing account number at all.
// Distinct from the rest of this file's flow (which only ever updates a
// pre-existing payment_reference): this creates a brand-new transaction.
//
// Compliance ordering follows the same principle used everywhere real money
// has already moved before a check can run (e.g. reconciliation's disputed-
// settlement handling): the credit is posted first — funds already left the
// sender's bank and are already in CHiUBA's custody, so they must be
// recorded, never silently dropped — and enforceRules() runs after, purely
// to flag/log via its own rule_execution_log audit trail (Rule 0's
// risk_state=restricted path, Rule 1's CBN balance ceiling). Neither can
// reject a credit that already landed; only outbound/future actions are
// still gated normally.
async function handleInboundCredit(provider: PaymentProvider, event: WebhookEvent, res: Response): Promise<void> {
  const destinationAccountNumber = event.destinationAccountNumber!;
  const amount = event.amount ?? 0;

  if (amount <= 0) {
    console.warn(`[WEBHOOK] ${provider.name}: inbound credit for ${destinationAccountNumber} has no usable amount — ignoring`);
    res.status(200).json({ received: true, matched: false });
    return;
  }

  // D8: the ledger holds whole naira only. A transfer that includes kobo cannot be credited to a customer without
  // rounding (which would create or destroy money), and it cannot be dropped (the bank really received it). The
  // ENTIRE transfer is therefore staged in Suspense with its exact amount and provider reference preserved, and
  // nothing is credited to the customer until an operator resolves it. Before this, the deposit insert failed on
  // the whole-naira column, nothing was recorded, and the provider was told 200.
  if (!Number.isInteger(amount)) {
    await handleUnresolvedInboundCredit(provider, event, destinationAccountNumber, amount, res);
    return;
  }

  const { data: account } = await supabase
    .from("accounts")
    .select("id, owner_id, account_status")
    .eq("account_number", destinationAccountNumber)
    .eq("provider", provider.name)
    .eq("account_status", "active")
    .maybeSingle();

  if (!account || !account.owner_id) {
    // Real, provider-confirmed money with no resolvable CHiUBA destination
    // (unknown account number, or a real one that's since been closed).
    // Financial Integrity Audit finding (2026-08-05): this branch used to
    // just log and acknowledge — real external money VFD confirms receiving
    // had zero footprint anywhere in CHiUBA's own books. Staged into
    // Suspense instead: a real transaction + ledger entry, so it's
    // auditable and resolvable, instead of invisible. See
    // admin.ts's /admin/suspense endpoints for resolution.
    await handleUnresolvedInboundCredit(provider, event, destinationAccountNumber, amount, res);
    return;
  }

  const userId = account.owner_id;
  const transactionId = uuidv4();
  const reference = `DEP-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
  // Deterministic claim on the provider's own reference (same idea as the Suspense path's
  // suspense-credit-<ref>): however many times, and however concurrently, the provider delivers this
  // transfer, only one deposit row can ever exist for it.
  const idempotencyKey = `inbound-credit-${provider.name}-${event.providerReference}`;

  // First-ever-transaction (MM-15) detection, checked before this one is recorded.
  const { count: priorTransactionCount } = await supabase
    .from("transactions")
    .select("id", { count: "exact", head: true })
    .eq("initiated_by", userId)
    .eq("status", "success");
  const isFirstTransaction = (priorTransactionCount ?? 0) === 0;

  // Large/unusual deposit (MM-16): trailing-30-day average inbound deposit
  // for this account, or a flat ₦500,000 floor for a new account with no
  // history yet — a tunable default, not a fixed product commitment.
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { data: recentDeposits } = await supabase
    .from("transactions")
    .select("total_amount")
    .eq("initiated_by", userId)
    .eq("transaction_type", "deposit")
    .eq("status", "success")
    .gte("created_at", thirtyDaysAgo);
  const avgDeposit = recentDeposits && recentDeposits.length > 0
    ? recentDeposits.reduce((s, t) => s + (t.total_amount ?? 0), 0) / recentDeposits.length
    : 0;
  const isLargeDeposit = amount > 500_000 || (avgDeposit > 0 && amount > avgDeposit * 5);

  try {
    const txInsert = await insertIdempotentTransaction({
      id: transactionId,
      reference,
      transaction_type: "deposit",
      status: "pending",
      total_amount: amount,
      currency: "NGN",
      initiated_by: userId,
      idempotency_key: idempotencyKey,
      metadata: { account_id: account.id, source: "inbound_webhook", providerReference: event.providerReference },
    });

    if (txInsert.isReplay) {
      // This transfer already has a deposit row (an earlier or overlapping delivery created it). Never credit
      // from here unless that attempt is finished or provably dead; see resumeInboundCredit.
      await resumeInboundCredit(provider, event, res, {
        transactionId: txInsert.transaction.transactionId, status: txInsert.transaction.status,
        userId, accountId: account.id, amount,
      });
      return;
    }

    // We created the row, so we are the one delivery that may credit it: take the claim immediately, before
    // the payment reference exists, so no other delivery can start crediting it in the meantime.
    const ownClaim = await claimDepositCredit(transactionId, { recovery: false });
    if (ownClaim !== "claimed") {
      respondInProgress(res);
      return;
    }

    await supabase.from("payment_references").insert({
      transaction_id: transactionId,
      provider: provider.name,
      provider_reference: event.providerReference,
      status: "success",
      response_payload: event.raw as Record<string, unknown>,
    });

    const ledgerResult = await creditAccount({
      accountId: account.id,
      transactionId,
      amount,
      description: `Inbound transfer confirmed via ${provider.name} webhook`,
      referenceType: "deposit",
    });

    await finishInboundCredit(provider, { userId, accountId: account.id, transactionId, amount, ledgerResult, isFirstTransaction, isLargeDeposit });
    res.status(200).json({ received: true, matched: true, resolved: "success", credited: true, inbound: true });
  } catch (err: unknown) {
    console.error(`[WEBHOOK] ${provider.name}: inbound credit processing error:`, (err as Error).message);
    await writeAuditLog({
      action: "inbound_credit_processing_failed",
      userId,
      entityId: transactionId,
      entityType: "transaction",
      metadata: { error: (err as Error).message, amount, destinationAccountNumber },
    });
    // Still ack 200 — same reasoning as the main handler's catch: the event
    // was received and logged, a 5xx would just make the provider retry a
    // downstream bug indefinitely. Reconciliation's checkTransactionStates
    // will catch a transaction left pending here on its next run.
    res.status(200).json({ received: true, error: "processing_failed" });
  }
}

type InboundCreditContext = {
  userId: string; accountId: string; transactionId: string; amount: number;
  ledgerResult: { balanceBefore: number; balanceAfter: number };
  isFirstTransaction: boolean; isLargeDeposit: boolean;
};

// Everything that follows a successful ledger credit for an inbound deposit. Shared by the delivery that created
// the deposit and by a later delivery that finishes it, so both end in exactly the same state.
async function finishInboundCredit(provider: PaymentProvider, c: InboundCreditContext): Promise<void> {
  const { userId, accountId, transactionId, amount, ledgerResult } = c;
  await supabase.from("transactions").update({ status: "success", updated_at: new Date().toISOString() }).eq("id", transactionId);
  // Unprompted credit — no prior forecast exists to fulfill (CHiUBA never
  // initiated this deposit), just record the real external inflow.
  triggerLiquidityEvent({ eventType: "deposit_received", amount, referenceId: transactionId, referenceType: "transaction" });

  // Compliance check AFTER the credit — see the function comment above for why.
  const depositRule = await enforceRules(userId, "deposit", { amount });
  if (!depositRule.allowed) {
    console.warn(`[WEBHOOK] ${provider.name}: inbound credit ${transactionId} for user ${userId} flagged by enforceRules (${depositRule.reason}) — credited anyway, flagged for compliance review`);
    await writeAuditLog({
      action: "inbound_credit_compliance_flag",
      userId,
      entityId: transactionId,
      entityType: "transaction",
      metadata: { reason: depositRule.reason, decision: depositRule.decision, amount },
    });
  }

  const depositEvent = await emitEvent({
    eventType: "transfer_completed",
    aggregateId: userId,
    aggregateType: "user",
    payload: { transactionId, account_id: accountId, amount, type: "deposit", balanceBefore: ledgerResult.balanceBefore, balanceAfter: ledgerResult.balanceAfter, source: "inbound_webhook" },
    amount,
    transactionId,
    initiatedBy: userId,
    source: "webhook",
  });

  await Promise.all([
    recordOutcome({ transactionId, eventId: depositEvent.id, operationType: "deposit", product: "daily_utilities", status: "success", amount }),
    emitSignal({ userId, eventId: depositEvent.id, eventType: "transfer_completed", ruleId: RULES.DEPOSIT_SUCCESS, signalCore: "stability", rawSignal: 0.3, signalDirection: "positive", intentClass: "good_intent", productType: "daily_utilities", transactionId }),
  ]);

  if (c.isFirstTransaction) {
    await emitEvent({
      eventType: "first_transaction_completed",
      aggregateId: userId,
      aggregateType: "user",
      payload: { transactionId, amount },
      amount,
      transactionId,
      initiatedBy: userId,
      source: "webhook",
    }).catch(err => console.error("[EVENTS] first_transaction_completed failed:", (err as Error).message));
  }
  if (c.isLargeDeposit) {
    await emitEvent({
      eventType: "large_deposit_received",
      aggregateId: userId,
      aggregateType: "user",
      payload: { transactionId, amount },
      amount,
      transactionId,
      initiatedBy: userId,
      source: "webhook",
    }).catch(err => console.error("[EVENTS] large_deposit_received failed:", (err as Error).message));
  }
}

// A delivery for a transfer that already has a deposit row. Credits only if the earlier attempt is provably dead
// (its claim lease ran out), never while it may still be running, and never if the money already moved.
async function resumeInboundCredit(
  provider: PaymentProvider,
  event: WebhookEvent,
  res: Response,
  ctx: { transactionId: string; status: string; userId: string; accountId: string; amount: number },
): Promise<void> {
  if (ctx.status !== "pending") {
    res.status(200).json({ received: true, matched: true, resolved: ctx.status, alreadyProcessed: true, inbound: true });
    return;
  }

  const claim = await claimDepositCredit(ctx.transactionId, { recovery: true });
  if (claim === "resolved") {
    res.status(200).json({ received: true, matched: true, alreadyProcessed: true, inbound: true });
    return;
  }
  if (claim === "busy") {
    respondInProgress(res);
    return;
  }

  // We hold the claim on a deposit an earlier attempt never finished. Complete whatever is missing.
  const { data: existingRef } = await supabase.from("payment_references").select("id").eq("transaction_id", ctx.transactionId).limit(1).maybeSingle();
  if (!existingRef) {
    await supabase.from("payment_references").insert({
      transaction_id: ctx.transactionId,
      provider: provider.name,
      provider_reference: event.providerReference,
      status: "success",
      response_payload: event.raw as Record<string, unknown>,
    });
  }

  const { data: existingEntry } = await supabase.from("ledger_entries").select("id").eq("transaction_id", ctx.transactionId).limit(1).maybeSingle();
  if (existingEntry) {
    // The money already moved; only the status was never closed out.
    await supabase.from("transactions").update({ status: "success", updated_at: new Date().toISOString() }).eq("id", ctx.transactionId);
    res.status(200).json({ received: true, matched: true, resolved: "success", alreadyCredited: true, inbound: true });
    return;
  }

  const ledgerResult = await creditAccount({
    accountId: ctx.accountId,
    transactionId: ctx.transactionId,
    amount: ctx.amount,
    description: `Inbound transfer confirmed via ${provider.name} webhook`,
    referenceType: "deposit",
  });
  await finishInboundCredit(provider, { userId: ctx.userId, accountId: ctx.accountId, transactionId: ctx.transactionId, amount: ctx.amount, ledgerResult, isFirstTransaction: false, isLargeDeposit: false });
  res.status(200).json({ received: true, matched: true, resolved: "success", credited: true, inbound: true, recovered: true });
}

// ── Suspense staging for unresolvable inbound credits ──────────────────────
// Financial Integrity Audit finding (2026-08-05), §3: real provider-confirmed
// money with no resolvable CHiUBA destination previously vanished from this
// system's own books entirely — acknowledged to the provider, never
// recorded anywhere. This stages it into the pre-existing (previously
// dormant) suspense account instead, as a real transaction + ledger entry,
// so it's auditable and resolvable by an admin later (see admin.ts's
// /admin/suspense endpoints) rather than untracked.
//
// Deliberately does NOT call emitEvent/emitSignal/recordOutcome — no
// Trust/Financial Identity/Behavioral signal fires here, because the money
// has not reached any user yet; there is no "who" to attribute a signal to,
// and per explicit instruction a payment must only contribute to
// intelligence once resolved to its final destination. triggerLiquidityEvent
// DOES still fire — mfb_mirror and the treasury float counter track real
// external cash CHiUBA now holds, which is true the moment VFD confirms it,
// independent of whether it's been internally matched yet.
async function handleUnresolvedInboundCredit(
  provider: PaymentProvider,
  event: WebhookEvent,
  destinationAccountNumber: string,
  amount: number,
  res: Response
): Promise<void> {
  try {
    const suspense = await getSuspenseAccount();
    if (!suspense) {
      console.error(`[WEBHOOK] ${provider.name}: suspense account not found — cannot stage unresolved inbound credit`);
      res.status(200).json({ received: true, matched: false, staged: false });
      return;
    }

    // The ledger holds whole naira. For a fractional transfer the whole-naira part is staged in the ledger and the
    // exact amount (a string, as the provider sent it) and the kobo that the integer ledger cannot hold are kept on
    // the transaction, so nothing about the transfer is lost. The sub-naira remainder is NOT revenue and is not
    // credited to anyone; what to do with it is an open policy decision.
    const fractional = !Number.isInteger(amount);
    const ledgerAmount = Math.floor(amount);
    const rawAmount = (event.raw as Record<string, unknown> | null | undefined)?.amount;
    const exactAmount = rawAmount !== undefined && rawAmount !== null ? String(rawAmount) : String(amount);
    const unledgeredKobo = fractional ? Math.round((amount - ledgerAmount) * 100) : 0;
    const fractionalMeta = fractional ? { fractional: true, exactAmount, ledgerAmount, unledgeredKobo } : {};

    if (ledgerAmount < 1) {
      // Less than one naira: there is nothing the ledger can hold (a ledger entry must be at least 1). Record the
      // transfer (pending, no ledger entry) so it is visible and unmissable, but do not claim it was staged.
      const subTxId = uuidv4();
      const sub = await insertIdempotentTransaction({
        id: subTxId, reference: `SUS-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`,
        transaction_type: "suspense_credit", status: "pending", total_amount: 0, currency: "NGN", initiated_by: null,
        idempotency_key: `suspense-credit-${event.providerReference}`,
        metadata: { destinationAccountNumber, provider: provider.name, providerReference: event.providerReference, resolutionStatus: "pending", reason: "amount_below_one_naira", ...fractionalMeta },
      });
      await writeAuditLog({
        action: "inbound_credit_below_one_naira_recorded", entityId: sub.transaction.transactionId, entityType: "transaction",
        metadata: { provider: provider.name, destinationAccountNumber, exactAmount, providerReference: event.providerReference },
      });
      ingestSystemEvent({
        event_type: "inbound_credit_fractional_unledgered", source_layer: 5, source_table: "transactions", entity_type: "transaction",
        entity_id: sub.transaction.transactionId, severity: "high", metadata: { provider: provider.name, destinationAccountNumber, exactAmount },
      }).catch(err => console.error("[SYSTEM_INTELLIGENCE] inbound_credit_fractional_unledgered failed:", (err as Error).message));
      res.status(200).json({ received: true, matched: false, staged: false, recorded: true, reason: "amount_below_one_naira", transactionId: sub.transaction.transactionId });
      return;
    }

    // Deterministic key on the provider's own reference — a webhook retry
    // for the same real-world event must never stage the same money twice.
    const idempotencyKey = `suspense-credit-${event.providerReference}`;
    let transactionId = uuidv4();
    const reference = `SUS-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
    let alreadyStaged = false;

    const replay = await findIdempotentReplay(idempotencyKey);
    if (replay) {
      // Real defect found on re-audit (2026-08-05): this row is inserted
      // with status:'success' BEFORE creditAccount() actually stages the
      // money below — if that (or the payment_references insert just
      // before it) throws, the outer catch responds staged:false honestly
      // for THIS attempt, but never rolls the row back, so a webhook retry
      // (VFD retries on anything but a clean 200) would hit this branch and
      // report staged:true regardless — meaning real cash VFD confirms
      // receiving could end up with no internal ledger record at all,
      // permanently, the exact gap Suspense exists to prevent. Verify the
      // real ledger entry exists before trusting the row.
      const { data: existingEntry } = await supabase
        .from("ledger_entries")
        .select("id")
        .eq("transaction_id", replay.transactionId)
        .limit(1)
        .maybeSingle();
      if (existingEntry) {
        res.status(200).json({ received: true, matched: false, staged: true, idempotentReplay: true });
        return;
      }
      // Prior attempt created the transaction row but never finished
      // staging it. Finish it ONLY if that attempt is provably dead (its row is stale and we win the claim); if it may
      // still be running, post nothing. Reuses the same transaction id rather than inserting a second row.
      if (!(await claimStaleStaging(replay.transactionId))) {
        respondInProgress(res);
        return;
      }
      transactionId = replay.transactionId;
      alreadyStaged = true;
    }

    if (!alreadyStaged) {
      const txInsert = await insertIdempotentTransaction({
        id: transactionId,
        reference,
        transaction_type: "suspense_credit",
        status: "success",
        total_amount: ledgerAmount,
        currency: "NGN",
        initiated_by: null,
        idempotency_key: idempotencyKey,
        metadata: {
          destinationAccountNumber,
          provider: provider.name,
          providerReference: event.providerReference,
          resolutionStatus: "pending",
          ...fractionalMeta,
        },
      });
      if (txInsert.isReplay) {
        const { data: existingEntry } = await supabase
          .from("ledger_entries")
          .select("id")
          .eq("transaction_id", txInsert.transaction.transactionId)
          .limit(1)
          .maybeSingle();
        if (existingEntry) {
          res.status(200).json({ received: true, matched: false, staged: true, idempotentReplay: true });
          return;
        }
        if (!(await claimStaleStaging(txInsert.transaction.transactionId))) {
          respondInProgress(res);
          return;
        }
        transactionId = txInsert.transaction.transactionId;
      }
    }

    // Independent of whether the transaction row is fresh or a resumed
    // partial retry — this insert has its own, separate failure mode (it
    // could have thrown on a prior attempt even if the row above landed
    // fine), so it's checked and completed on its own rather than being
    // skipped whenever the transaction row already existed.
    const { data: existingPaymentRef } = await supabase
      .from("payment_references")
      .select("id")
      .eq("transaction_id", transactionId)
      .limit(1)
      .maybeSingle();
    if (!existingPaymentRef) {
      await supabase.from("payment_references").insert({
        transaction_id: transactionId,
        provider: provider.name,
        provider_reference: event.providerReference,
        status: "success",
        response_payload: event.raw as Record<string, unknown>,
      });
    }

    await creditAccount({
      accountId: suspense.id,
      transactionId,
      amount: ledgerAmount,
      description: `Unresolved inbound credit staged to suspense: ${destinationAccountNumber}`,
      referenceType: "suspense",
    });

    triggerLiquidityEvent({ eventType: "deposit_received", amount: ledgerAmount, referenceId: transactionId, referenceType: "transaction" });

    await writeAuditLog({
      action: "inbound_credit_staged_to_suspense",
      entityId: transactionId,
      entityType: "transaction",
      metadata: { provider: provider.name, destinationAccountNumber, amount: ledgerAmount, providerReference: event.providerReference, ...fractionalMeta },
    });

    ingestSystemEvent({
      event_type:   "inbound_credit_staged_to_suspense",
      source_layer: 19,
      source_table: "transactions",
      entity_type:  "transaction",
      entity_id:    transactionId,
      severity:     fractional ? "high" : "medium",
      metadata:     { provider: provider.name, destinationAccountNumber, amount: ledgerAmount, ...fractionalMeta },
    }).catch(err => console.error("[SYSTEM_INTELLIGENCE] inbound_credit_staged_to_suspense failed:", (err as Error).message));

    console.warn(`[WEBHOOK] ${provider.name}: inbound credit to unresolvable account ${destinationAccountNumber} staged to suspense (${transactionId})`);
    res.status(200).json({ received: true, matched: false, staged: true, transactionId, ...(fractional ? { fractional: true, ledgerAmount, unledgeredKobo } : {}) });
  } catch (err: unknown) {
    console.error(`[WEBHOOK] ${provider.name}: suspense staging failed:`, (err as Error).message);
    // entity_id is a real uuid column — event.providerReference is a
    // provider-issued string, not necessarily UUID-shaped (confirmed live:
    // this exact mismatch already exists in this file's pre-existing
    // provider_webhook_received audit log call too, silently swallowed by
    // writeAuditLog's own try/catch — out of scope to touch here, this only
    // fixes the new call site this pass added). providerReference still
    // goes in metadata, so nothing is lost.
    await writeAuditLog({
      action: "inbound_credit_staging_failed",
      entityType: "payment_reference",
      metadata: { error: (err as Error).message, amount, destinationAccountNumber, providerReference: event.providerReference },
    });
    // Still ack 200 — same reasoning as every other catch in this file: the
    // event was received and logged; a 5xx just makes the provider retry a
    // downstream bug indefinitely. Real money that failed to stage here is
    // logged clearly enough for an operator to find and stage manually.
    res.status(200).json({ received: true, matched: false, staged: false, error: "staging_failed" });
  }
}

export default router;

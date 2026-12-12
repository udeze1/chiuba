import { Router } from "express";
import { v4 as uuidv4 } from "uuid";
import { supabase } from "../lib/supabase";
import { emitEvent } from "../lib/events";
import { debitAccount } from "../lib/ledger";
import { atomicKeys, postReversalCreditResilient } from "../lib/atomicPosting";
import { recordOutcome, type OperationType } from "../lib/outcomes";
import { emitSignal, RULES } from "../lib/signals";
import { enforceRules } from "../lib/rules";
import { authMiddleware } from "../middleware/auth";
import { requireRecoveryContact } from "../middleware/requireRecoveryContact";
import { paymentProvider } from "../lib/payments";
import { callProviderWithAttempts } from "../lib/transactionAttempts";
import { findIdempotentReplay, insertIdempotentTransaction, resolveIdempotencyKey, describeIdempotentReplay } from "../lib/idempotency";
import { callOutwardProvider, markOutwardPaymentUnknown } from "../lib/outwardPayments";
import type { LedgerResult } from "../lib/ledger";
import { triggerLiquidityEvent } from "../lib/treasury";
import { blockDuringMaintenance } from "../middleware/maintenanceGate";
import { requireBoundDevice } from "../middleware/requireBoundDevice";
import { requireBoundPhoneForReads } from "../middleware/requireBoundPhoneForReads";
import { requirePinVerified } from "../middleware/requirePinVerified";
import { auditMoneyMovement } from "../middleware/auditMoneyMovement";
import { requireTransactionAuthorisation } from "../middleware/requireTransactionAuthorisation";
import { requireDeviceSignature } from "../middleware/requireDeviceSignature";
import { isNewDeviceCapExceeded } from "../lib/deviceBinding";
import { isDailyLimitExceeded } from "../lib/dailyLimit";
import { ingestSystemEvent } from "../lib/systemIntelligence";
import { createScheduledPayment, cancelScheduledPayment } from "../lib/scheduledPayments";
import { normalizeNigerianMobile } from "../lib/phoneNumber";
import type { Response } from "express";
import { safeClientMessage } from "../lib/customerErrors";

import { customerOrigin } from "../lib/transactionOrigin";
const router = Router();
router.use(authMiddleware);

async function getUserAccount(userId: string) {
  const { data } = await supabase
    .from("accounts")
    .select("id, balance, account_number, account_status")
    .eq("owner_id", userId)
    .eq("owner_type", "user")
    .eq("account_status", "active")
    .single();
  return data ?? null;
}

async function currentMetadata(transactionId: string): Promise<Record<string, unknown>> {
  const { data } = await supabase.from("transactions").select("metadata").eq("id", transactionId).maybeSingle();
  return (data?.metadata as Record<string, unknown> | null) ?? {};
}

async function markDebitStateUnknown(transactionId: string, userId: string, operationType: OperationType, amount: number): Promise<void> {
  await supabase.from("transactions").update({
    metadata: { ...(await currentMetadata(transactionId)), requiresManualReview: true, manualReviewReason: "debit_state_unknown" },
  }).eq("id", transactionId);
  await recordOutcome({ transactionId, operationType, product: "daily_utilities", status: "pending_review", amount, happyPath: false, frictionType: "manual_review", requiresManualReview: true, manualReviewReason: "debit_state_unknown" });
}

// Shared utility: debit wallet → call provider → reversal on failure → record outcome
// Exported for scheduledPayments.ts (MM-25/MM-26, Roadmap continuation
// Feature 6/9) — the scheduled-airtime job reuses this exact function,
// never a parallel payment path. No other behavior change.
export async function executeUtilityPayment(params: {
  userId: string;
  accountId: string;
  transactionId: string;
  reference: string;
  amount: number;
  description: string;
  operationType: OperationType;
  // MM-12 template needs a short, natural label ("airtime", "data bundle",
  // "Electricity") — distinct from `description`, which is a verbose,
  // phone-number-bearing string not fit for "Your {biller_name} payment...".
  billerLabel: string;
  providerCall: () => Promise<{ success: boolean; providerReference: string; message: string; status?: string }>;
  /** Extra facts the resolver needs if the provider's answer is unknown (e.g. scheduled_payment_id). */
  pendingMetadata?: Record<string, unknown>;
}): Promise<LedgerResult & { pending?: boolean }> {
  const { userId, accountId, transactionId, reference, amount, description, operationType, billerLabel, providerCall } = params;

  // 1. Debit wallet FIRST — prevents double spend
  let ledgerResult: LedgerResult;
  try {
    ledgerResult = await debitAccount({
      accountId,
      transactionId,
      amount,
      description,
      referenceType: "utility",
      firstMovementGuard: true,   // D-S1-02: a late or replayed first debit on a closed / already-moved transaction is refused by the database
    });
  } catch (debitErr) {
    // The debit call threw. That does not tell us whether money moved (the database may have committed before the
    // answer was lost), so the ledger decides, never the error:
    //   - no debit entry for this transaction: nothing moved. Close the transaction as 'failed' so it is not left
    //     'pending' for ever (history would show Pending and reconciliation would flag it stuck). Nothing is sent.
    //   - a debit entry exists: the money DID move. Carry on exactly as if the call had succeeded (send, settle).
    //   - the ledger cannot be read: unknown. Leave it pending and flag it for manual review. Never refund or resend.
    const { data: posted, error: lookupError } = await supabase
      .from("ledger_entries")
      .select("balance_before, balance_after")
      .eq("transaction_id", transactionId)
      .eq("account_id", accountId)
      .eq("entry_type", "debit")
      .limit(1)
      .maybeSingle();
    if (lookupError) {
      await markDebitStateUnknown(transactionId, userId, operationType, amount);
      throw debitErr;
    }
    if (!posted) {
      await supabase.from("transactions").update({
        status: "failed", updated_at: new Date().toISOString(),
        metadata: { ...(await currentMetadata(transactionId)), failureReason: "debit_failed_nothing_moved" },
      }).eq("id", transactionId).eq("status", "pending");
      throw debitErr;
    }
    console.error("[utilities] debit call errored but the ledger shows it posted; continuing as debited", { transactionId });
    ledgerResult = { balanceBefore: Number(posted.balance_before), balanceAfter: Number(posted.balance_after) } as LedgerResult;
  }

  // 2. Call provider (attempt-tracked). Paid / definitely not paid / UNKNOWN (D2). An unknown outcome (timeout,
  // dropped connection, 5xx, "pending") is NOT a failure: the provider may have delivered, so the debit stands, the
  // payment stays pending, nothing is refunded and nothing is resent. lib/outwardPayments.ts settles it later from
  // the provider's own status check or a verified webhook.
  const providerOutcome = await callOutwardProvider(transactionId, providerCall);
  if (providerOutcome.kind === "unknown") {
    await markOutwardPaymentUnknown({
      transactionId, userId, operationType, amount, reason: providerOutcome.reason, providerReference: providerOutcome.providerReference,
      extraMetadata: { account_id: accountId, billerLabel, narration: description, ...(params.pendingMetadata ?? {}) },
    });
    return { ...ledgerResult, pending: true };
  }
  const providerResult = providerOutcome.kind === "success"
    ? providerOutcome.result
    : { success: false, providerReference: null as unknown as string, message: providerOutcome.message };

  if (!providerResult.success) {
    try {
      // W3 Family 1 (OW-92): the reversal row and the credit are ONE database transaction (post_reversal_credit), a lost answer is retried with the SAME key,
      // and a second reversal of this original by any other path is refused (CG043). Any other database refusal goes to the catch below (original failed + manual review).
      const reversal = await postReversalCreditResilient({
        accountId,
        originalId: transactionId,
        userId,
        amount,
        key: atomicKeys.outwardReversal(transactionId),
        description: `Reversal: ${description}`,
        metadata: { originalTransactionId: transactionId, reason: "provider_failure" },
      });
      await supabase.from("transactions").update({ status: "reversed", updated_at: new Date().toISOString() }).eq("id", transactionId);
      if (reversal.kind === "already_reversed") {
        // CG043: another path already credited this original; nothing was posted now, the original is marked reversed above and that path emitted its own events.
        console.warn("[utilities] reversal skipped: the original already has its credit", { transactionId });
      } else {

      // MM-12 — utility payment reversed. This is the only real failure
      // path in this shared function: provider rejects after the debit
      // already happened, so the debit is reversed — semantically a
      // reversal, not an outright failure. MM-27 ("utility payment failed")
      // is deliberately left unwired: verified there is no distinct code
      // path representing a payment that failed without ever debiting or
      // reversing anything — only this one real branch and the generic
      // preflight 400s (insufficient funds, invalid params) earlier in each
      // route, which — same as wallet.ts's transfer preflight checks — don't
      // carry the same "a real attempt was made" semantics MM-27 implies.
      // Wiring MM-27 to this same occurrence would double-emit for one event.
      await emitEvent({
        eventType: "utility_reversed",
        aggregateId: userId,
        aggregateType: "user",
        payload: { biller_name: billerLabel },
        amount,
        transactionId,
        initiatedBy: userId,
        source: "utilities",
      }).catch(err => console.error("[EVENTS] utility_reversed failed:", (err as Error).message));

      await recordOutcome({ transactionId, operationType, product: "daily_utilities", status: "reversed", amount, happyPath: false, frictionType: "reversal" });
      }
    } catch (reversalErr) {
      console.error("CRITICAL: utility debit succeeded but reversal failed", { transactionId, userId, amount, error: reversalErr });
      // Real defect found on re-audit (2026-08-05), approved fix: two issues
      // in this single update. (1) It omitted manualReviewReason from
      // transactions.metadata — recordOutcome below carries it into
      // operational_outcomes, but strandedTransactionRecovery.ts's own
      // scheduled job queries transactions.metadata for exactly this key,
      // so it could never actually find a stranded row this branch
      // produces. (2) A jsonb column update replaces the whole value, not a
      // merge — writing a bare {requiresManualReview:true} object wiped out
      // this transaction's original metadata (account_id among it), and
      // strandedTransactionRecovery.ts needs account_id to know which
      // account to credit. Both fixed by fetching and spreading the
      // existing metadata first.
      const { data: strandedTx } = await supabase.from("transactions").select("metadata").eq("id", transactionId).maybeSingle();
      await supabase.from("transactions").update({
        status: "failed",
        metadata: { ...(strandedTx?.metadata as Record<string, unknown> ?? {}), requiresManualReview: true, manualReviewReason: "reversal_failed_after_provider_failure" },
      }).eq("id", transactionId);
      await recordOutcome({ transactionId, operationType, product: "daily_utilities", status: "pending_review", amount, happyPath: false, frictionType: "manual_review", requiresManualReview: true, manualReviewReason: "reversal_failed_after_provider_failure" });
    }
    throw new Error("Payment provider failed. Your funds have been reversed.");
  }

  // 3. Provider succeeded — record and mark complete
  await Promise.all([
    supabase.from("transactions").update({ status: "success", updated_at: new Date().toISOString() }).eq("id", transactionId),
    supabase.from("payment_references").insert({
      transaction_id: transactionId,
      provider: paymentProvider.name,
      provider_reference: providerResult.providerReference,
      status: "success",
      response_payload: { reference, message: providerResult.message },
    }),
  ]);

  // No eventId here either — the caller (airtime/data/bill route) emits its
  // own success event AFTER this shared function returns, so it doesn't
  // exist yet at this point. Restructuring so the caller records the outcome
  // post-event would thread eventId through cleanly, but changes this
  // function's contract across all 3 callers for one field — left as a
  // recommendation (docs/RECOMMENDATIONS.md), not done here.
  await recordOutcome({ transactionId, operationType, product: "daily_utilities", status: "success", amount });

  // Real external outflow — CHiUBA pays the provider for airtime/data/bills,
  // same accounting effect as a withdrawal. Found missing entirely during
  // the Treasury & Liquidity review: airtime/data/bill had zero treasury
  // integration despite being real money leaving the business via VFD.
  triggerLiquidityEvent({ eventType: "utility_payment_processed", amount, referenceId: transactionId, referenceType: "transaction" });

  return ledgerResult;
}

// MM-13 manual-review hold — shared by all 3 utility routes, same shape as
// wallet.ts's withdrawal hold (rules.ts's Rule 1.6, evaluateRiskPolicy's
// 'utility_manual_review' policy). Allowed=true but held: no debit, no
// provider call, transaction sits 'pending' until an admin resolves it via
// the existing transaction-flag admin surface — same scope boundary as
// withdrawal's hold (a full approve-and-resume workflow is separate,
// later work, not built here).
async function holdUtilityPaymentForReview(params: {
  res: Response;
  userId: string;
  amount: number;
  operationType: OperationType;
  billerLabel: string;
  reason: string;
  idempotencyKey?: string;
  metadata: Record<string, unknown>;
}): Promise<void> {
  const { res, userId, amount, operationType, billerLabel, reason, idempotencyKey, metadata } = params;
  const holdTransactionId = uuidv4();
  const holdReference = `UTR-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;

  try {
    await insertIdempotentTransaction({
      id: holdTransactionId,
      reference: holdReference,
      transaction_type: operationType, ...customerOrigin(userId),
      status: "pending",
      total_amount: amount,
      currency: "NGN",
      idempotency_key: idempotencyKey ?? null,
      initiated_by: userId,
      metadata: { ...metadata, requiresManualReview: true, manualReviewReason: reason },
    });
  } catch (err) {
    if (isNewDeviceCapExceeded(err)) {
      res.status(403).json({ error: err.message, code: "NEW_DEVICE_CAP_EXCEEDED" });
      return;
    }
    if (isDailyLimitExceeded(err)) {          // the database reservation trigger refused this insert: a concurrent request used the remaining daily budget
      res.status(403).json({ error: err.message, code: "DAILY_LIMIT_EXCEEDED" });
      return;
    }
    console.error("[utilities] hold tx insert error:", (err as Error).message);
    res.status(500).json({ error: "Failed to create transaction record" });
    return;
  }

  const reviewEvent = await emitEvent({
    eventType: "utility_manual_review_required",
    aggregateId: userId,
    aggregateType: "user",
    payload: { transactionId: holdTransactionId, biller_name: billerLabel, reason },
    amount,
    transactionId: holdTransactionId,
    initiatedBy: userId,
    source: "utilities",
  });
  await recordOutcome({ transactionId: holdTransactionId, eventId: reviewEvent.id, operationType, product: "daily_utilities", status: "pending_review", amount, happyPath: false, frictionType: "manual_review", requiresManualReview: true, manualReviewReason: reason });
  ingestSystemEvent({
    event_type:   "utility_manual_review_required",
    source_layer: 5,
    source_table: "transactions",
    entity_type:  "transaction",
    entity_id:    holdTransactionId,
    severity:     "medium",
    metadata:     { amount, reason, userId },
  }).catch(err => console.error("[SYSTEM_INTELLIGENCE] utility_manual_review_required failed:", (err as Error).message));

  res.status(202).json({
    success: true,
    transactionId: holdTransactionId,
    reference: holdReference,
    amount,
    requiresManualReview: true,
    message: reason,
  });
}

const RECENT_NUMBERS_LOOKBACK = 200; // recent successful transactions scanned to derive distinct numbers
const RECENT_NUMBERS_LIMIT = 8;

// GET /utilities/recent-numbers — real past airtime/data recipient phone
// numbers, most recent first, deduped. Same technique as wallet.ts's
// GET /wallet/recent-recipients: derived directly from the user's own
// successful transaction history (metadata.phone, already stored on every
// airtime/data purchase) — no new table. Empty until the user has actually
// completed a purchase — never seeded or fabricated.
router.get("/recent-numbers", requireBoundPhoneForReads, async (req, res) => {
  try {
    const { data: txs, error } = await supabase
      .from("transactions")
      .select("metadata, created_at")
      .eq("initiated_by", req.userId)
      .in("transaction_type", ["airtime", "data"])
      .eq("status", "success")
      .order("created_at", { ascending: false })
      .limit(RECENT_NUMBERS_LOOKBACK);
    if (error) throw error;

    const seen = new Set<string>();
    const numbers: { phone: string; network: string | null }[] = [];
    for (const tx of txs ?? []) {
      const meta = tx.metadata as Record<string, unknown> | null;
      const phone = meta?.phone as string | undefined;
      if (phone && !seen.has(phone)) {
        seen.add(phone);
        numbers.push({ phone, network: (meta?.network as string | undefined) ?? null });
        if (numbers.length >= RECENT_NUMBERS_LIMIT) break;
      }
    }

    res.json({ success: true, numbers });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch recent numbers") });
  }
});

// ─── POST /utilities/airtime ──────────────────────────────────────────────────
// Body: { phone, amount, network }
// network: "MTN" | "AIRTEL" | "GLO" | "9MOBILE"
router.post("/airtime", auditMoneyMovement("airtime"), blockDuringMaintenance, requireRecoveryContact, requireBoundDevice, requirePinVerified, requireDeviceSignature, requireTransactionAuthorisation("airtime"), async (req, res) => {
  const { phone: rawPhone, amount, network, idempotencyKey: clientIdempotencyKey } = req.body;

  if (!rawPhone || !amount || !network) {
    res.status(400).json({ error: "phone, amount, and network are required" });
    return;
  }
  const phone = normalizeNigerianMobile(rawPhone);
  if (!phone) {
    res.status(400).json({ error: "Enter a valid Nigerian mobile number (e.g. 08012345678)" });
    return;
  }
  if (typeof amount !== "number" || amount < 50 || amount > 50_000) {
    res.status(400).json({ error: "Airtime amount must be between ₦50 and ₦50,000" });
    return;
  }
  if (!["MTN", "AIRTEL", "GLO", "9MOBILE"].includes(network.toUpperCase())) {
    res.status(400).json({ error: "network must be MTN, AIRTEL, GLO, or 9MOBILE" });
    return;
  }

  const idempotencyKey = resolveIdempotencyKey({ clientKey: clientIdempotencyKey, route: "utilities.airtime", userId: req.userId });

  try {
    const replay = await findIdempotentReplay(idempotencyKey);
    if (replay) {
      const { statusCode, body } = describeIdempotentReplay(replay, "purchase");
      res.status(statusCode).json(body);
      return;
    }

    const account = await getUserAccount(req.userId);
    if (!account) {
      res.status(404).json({ error: "Active account not found" });
      return;
    }
    const airtimeRule = await enforceRules(req.userId, "airtime", { amount });
    if (!airtimeRule.allowed) {
      res.status(403).json({ error: airtimeRule.reason, decision: airtimeRule.decision });
      return;
    }
    if (airtimeRule.requiresManualReview) {
      await holdUtilityPaymentForReview({
        res, userId: req.userId, amount, operationType: "airtime", billerLabel: "airtime",
        reason: airtimeRule.reason, idempotencyKey,
        metadata: { phone, network: network.toUpperCase(), account_id: account.id },
      });
      return;
    }

    if (account.balance < amount) {
      res.status(400).json({ error: "Insufficient funds" });
      return;
    }

    const transactionId = uuidv4();
    const reference = `AIR-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
    const description = `Airtime ₦${amount} → ${phone} (${network.toUpperCase()})`;

    let txInsert;
    try {
      txInsert = await insertIdempotentTransaction({
        id: transactionId,
        reference,
        transaction_type: "airtime", ...customerOrigin(req.userId),
        status: "pending",
        total_amount: amount,
        currency: "NGN",
        initiated_by: req.userId,
        idempotency_key: idempotencyKey ?? null,
        metadata: { phone, network: network.toUpperCase(), account_id: account.id },
      });
    } catch (err) {
      if (isNewDeviceCapExceeded(err)) {
        res.status(403).json({ error: err.message, code: "NEW_DEVICE_CAP_EXCEEDED" });
        return;
      }
      if (isDailyLimitExceeded(err)) {          // the database reservation trigger refused this insert: a concurrent request used the remaining daily budget
        res.status(403).json({ error: err.message, code: "DAILY_LIMIT_EXCEEDED" });
        return;
      }
      console.error("[utilities/airtime] tx insert error:", (err as Error).message);
      res.status(500).json({ error: "Failed to create transaction record" });
      return;
    }
    if (txInsert.isReplay) {
      const { statusCode, body } = describeIdempotentReplay(txInsert.transaction, "purchase");
      res.status(statusCode).json(body);
      return;
    }

    const ledgerResult = await executeUtilityPayment({
      userId: req.userId,
      accountId: account.id,
      transactionId,
      reference,
      amount,
      description,
      operationType: "airtime",
      billerLabel: "airtime",
      providerCall: () => paymentProvider.buyAirtime(phone, amount, network.toUpperCase(), reference),
    });

    if (ledgerResult.pending) {
      res.status(202).json({
        success: true,
        status: "processing",
        transactionId,
        reference,
        amount,
        message: "Your airtime purchase is being processed. Please do not try again. Check History for the result; if it did not go through your money will be returned.",
      });
      return;
    }

    const airtimeEvent = await emitEvent({
      eventType: "utility_confirmed",
      aggregateId: req.userId,
      aggregateType: "user",
      payload: { transactionId, phone, amount, network: network.toUpperCase(), reference, utilityType: "airtime", balanceBefore: ledgerResult.balanceBefore, balanceAfter: ledgerResult.balanceAfter },
      amount,
      transactionId,
      initiatedBy: req.userId,
      source: "utilities",
    });

    await emitSignal({ userId: req.userId, eventId: airtimeEvent.id, eventType: "utility_confirmed", ruleId: RULES.AIRTIME_PURCHASE, signalCore: "engagement", rawSignal: 0.2, signalDirection: "positive", intentClass: "good_intent", productType: "daily_utilities", transactionId });

    res.status(201).json({
      success: true,
      transactionId,
      reference,
      phone,
      amount,
      network: network.toUpperCase(),
      newBalance: ledgerResult.balanceAfter,
      message: `₦${amount} airtime sent to ${phone}`,
    });
  } catch (err: unknown) {
    const message = safeClientMessage(err, "Airtime purchase failed");
    const status = message === "Insufficient funds" ? 400 : 500;
    res.status(status).json({ error: message });
  }
});

// ─── Scheduled Airtime Top-ups (MM-25/MM-26, Roadmap continuation Feature
// 6/9) ───────────────────────────────────────────────────────────────────────
// Real execution happens in scheduledPayments.ts's runScheduledPayments()
// (scheduler.ts job) — these are just the create/list/cancel endpoints.
// Creating a schedule authorises a FUTURE debit that the system job later runs without the customer present, so it needs the same proof as paying now: bound device, server-verified
// PIN for this session, device signature. (It used to need only a signed-in session: a stolen session could queue airtime, timed after the new-device window, with no PIN.)
router.post("/airtime/schedule", auditMoneyMovement("airtime_schedule"), blockDuringMaintenance, requireRecoveryContact, requireBoundDevice, requirePinVerified, requireDeviceSignature, requireTransactionAuthorisation("airtime_schedule"), async (req, res) => {
  const { phone, amount, network, scheduledFor } = req.body as { phone?: string; amount?: number; network?: string; scheduledFor?: string };
  if (!phone || !amount || !network || !scheduledFor) {
    res.status(400).json({ error: "phone, amount, network, and scheduledFor are required" });
    return;
  }

  try {
    const payment = await createScheduledPayment({ userId: req.userId!, phone, amount, network, scheduledFor, authorisation: res.locals.transactionAuthorisation });
    res.status(201).json({ success: true, scheduledPayment: payment });
  } catch (err: unknown) {
    res.status(400).json({ error: safeClientMessage(err, "Failed to schedule payment") });
  }
});

router.get("/airtime/schedule", requireBoundPhoneForReads, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from("scheduled_payments")
      .select("id, phone, network, amount, scheduled_for, status, failure_reason, transaction_id, created_at, executed_at")
      .eq("user_id", req.userId)
      .order("scheduled_for", { ascending: false });
    if (error) throw error;
    res.json({ success: true, scheduledPayments: data ?? [] });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch scheduled payments") });
  }
});

router.delete("/airtime/schedule/:id", async (req, res) => {
  try {
    const result = await cancelScheduledPayment(req.userId!, req.params.id);
    if (!result.success) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ success: true });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to cancel scheduled payment") });
  }
});

// ─── POST /utilities/data ─────────────────────────────────────────────────────
// Body: { phone, planCode, planName, amount, network }
router.post("/data", auditMoneyMovement("data"), blockDuringMaintenance, requireRecoveryContact, requireBoundDevice, requirePinVerified, requireDeviceSignature, requireTransactionAuthorisation("data"), async (req, res) => {
  const { phone: rawPhone, planCode, planName, amount, network, idempotencyKey: clientIdempotencyKey } = req.body;

  if (!rawPhone || !planCode || !amount || !network) {
    res.status(400).json({ error: "phone, planCode, amount, and network are required" });
    return;
  }
  const phone = normalizeNigerianMobile(rawPhone);
  if (!phone) {
    res.status(400).json({ error: "Enter a valid Nigerian mobile number (e.g. 08012345678)" });
    return;
  }
  if (typeof amount !== "number" || amount < 100) {
    res.status(400).json({ error: "Data amount must be at least ₦100" });
    return;
  }
  if (!["MTN", "AIRTEL", "GLO", "9MOBILE"].includes(network.toUpperCase())) {
    res.status(400).json({ error: "network must be MTN, AIRTEL, GLO, or 9MOBILE" });
    return;
  }

  const idempotencyKey = resolveIdempotencyKey({ clientKey: clientIdempotencyKey, route: "utilities.data", userId: req.userId });

  try {
    const replay = await findIdempotentReplay(idempotencyKey);
    if (replay) {
      const { statusCode, body } = describeIdempotentReplay(replay, "purchase");
      res.status(statusCode).json(body);
      return;
    }

    const account = await getUserAccount(req.userId);
    if (!account) {
      res.status(404).json({ error: "Active account not found" });
      return;
    }
    const dataRule = await enforceRules(req.userId, "data", { amount });
    if (!dataRule.allowed) {
      res.status(403).json({ error: dataRule.reason, decision: dataRule.decision });
      return;
    }
    if (dataRule.requiresManualReview) {
      await holdUtilityPaymentForReview({
        res, userId: req.userId, amount, operationType: "data", billerLabel: "data bundle",
        reason: dataRule.reason, idempotencyKey,
        metadata: { phone, network: network.toUpperCase(), planCode, planName: planName ?? planCode, account_id: account.id },
      });
      return;
    }

    if (account.balance < amount) {
      res.status(400).json({ error: "Insufficient funds" });
      return;
    }

    const transactionId = uuidv4();
    const reference = `DAT-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
    const label = planName ?? planCode;
    const description = `Data ${label} → ${phone} (${network.toUpperCase()})`;

    let txInsert;
    try {
      txInsert = await insertIdempotentTransaction({
        id: transactionId,
        reference,
        transaction_type: "data", ...customerOrigin(req.userId),
        status: "pending",
        total_amount: amount,
        currency: "NGN",
        initiated_by: req.userId,
        idempotency_key: idempotencyKey ?? null,
        metadata: { phone, network: network.toUpperCase(), planCode, planName: label, account_id: account.id },
      });
    } catch (err) {
      if (isNewDeviceCapExceeded(err)) {
        res.status(403).json({ error: err.message, code: "NEW_DEVICE_CAP_EXCEEDED" });
        return;
      }
      if (isDailyLimitExceeded(err)) {          // the database reservation trigger refused this insert: a concurrent request used the remaining daily budget
        res.status(403).json({ error: err.message, code: "DAILY_LIMIT_EXCEEDED" });
        return;
      }
      console.error("[utilities/data] tx insert error:", (err as Error).message);
      res.status(500).json({ error: "Failed to create transaction record" });
      return;
    }
    if (txInsert.isReplay) {
      const { statusCode, body } = describeIdempotentReplay(txInsert.transaction, "purchase");
      res.status(statusCode).json(body);
      return;
    }

    const ledgerResult = await executeUtilityPayment({
      userId: req.userId,
      accountId: account.id,
      transactionId,
      reference,
      amount,
      description,
      operationType: "data",
      billerLabel: "data bundle",
      providerCall: () => paymentProvider.buyData(phone, planCode, network.toUpperCase(), reference),
    });

    if (ledgerResult.pending) {
      res.status(202).json({
        success: true,
        status: "processing",
        transactionId,
        reference,
        amount,
        message: "Your data purchase is being processed. Please do not try again. Check History for the result; if it did not go through your money will be returned.",
      });
      return;
    }

    const dataEvent = await emitEvent({
      eventType: "utility_confirmed",
      aggregateId: req.userId,
      aggregateType: "user",
      payload: { transactionId, phone, amount, network: network.toUpperCase(), planCode, planName: label, reference, utilityType: "data", balanceBefore: ledgerResult.balanceBefore, balanceAfter: ledgerResult.balanceAfter },
      amount,
      transactionId,
      initiatedBy: req.userId,
      source: "utilities",
    });

    await emitSignal({ userId: req.userId, eventId: dataEvent.id, eventType: "utility_confirmed", ruleId: RULES.DATA_PURCHASE, signalCore: "engagement", rawSignal: 0.2, signalDirection: "positive", intentClass: "good_intent", productType: "daily_utilities", transactionId });

    res.status(201).json({
      success: true,
      transactionId,
      reference,
      phone,
      amount,
      network: network.toUpperCase(),
      plan: label,
      newBalance: ledgerResult.balanceAfter,
      message: `${label} data sent to ${phone}`,
    });
  } catch (err: unknown) {
    const message = safeClientMessage(err, "Data purchase failed");
    const status = message === "Insufficient funds" ? 400 : 500;
    res.status(status).json({ error: message });
  }
});

// ─── POST /utilities/bill ─────────────────────────────────────────────────────
// Body: { billType, customerId, amount, customerName? }
// billType: "electricity" | "cable_tv" | "internet" | "betting"
router.post("/bill", auditMoneyMovement("bill"), blockDuringMaintenance, requireRecoveryContact, requireBoundDevice, requirePinVerified, requireDeviceSignature, requireTransactionAuthorisation("bill"), async (req, res) => {
  const { billType, customerId, amount, customerName, idempotencyKey: clientIdempotencyKey } = req.body;

  const validBillTypes = ["electricity", "cable_tv", "internet", "betting"];
  if (!billType || !customerId || !amount) {
    res.status(400).json({ error: "billType, customerId, and amount are required" });
    return;
  }
  if (!validBillTypes.includes(billType)) {
    res.status(400).json({ error: `billType must be one of: ${validBillTypes.join(", ")}` });
    return;
  }
  if (typeof amount !== "number" || amount < 100) {
    res.status(400).json({ error: "Bill amount must be at least ₦100" });
    return;
  }

  const idempotencyKey = resolveIdempotencyKey({ clientKey: clientIdempotencyKey, route: "utilities.bill", userId: req.userId });

  try {
    const replay = await findIdempotentReplay(idempotencyKey);
    if (replay) {
      const { statusCode, body } = describeIdempotentReplay(replay, "payment");
      res.status(statusCode).json(body);
      return;
    }

    const account = await getUserAccount(req.userId);
    if (!account) {
      res.status(404).json({ error: "Active account not found" });
      return;
    }
    const billRule = await enforceRules(req.userId, "bill", { amount });
    if (!billRule.allowed) {
      res.status(403).json({ error: billRule.reason, decision: billRule.decision });
      return;
    }
    if (billRule.requiresManualReview) {
      const holdBillLabel = billType.replace("_", " ").replace(/\b\w/g, (l: string) => l.toUpperCase());
      await holdUtilityPaymentForReview({
        res, userId: req.userId, amount, operationType: "bill", billerLabel: holdBillLabel,
        reason: billRule.reason, idempotencyKey,
        metadata: { billType, customerId, customerName: customerName ?? null, account_id: account.id },
      });
      return;
    }

    if (account.balance < amount) {
      res.status(400).json({ error: "Insufficient funds" });
      return;
    }

    const transactionId = uuidv4();
    const reference = `BIL-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
    const billLabel = billType.replace("_", " ").replace(/\b\w/g, (l: string) => l.toUpperCase());
    const description = `${billLabel} payment for ${customerName ?? customerId}`;

    let txInsert;
    try {
      txInsert = await insertIdempotentTransaction({
        id: transactionId,
        reference,
        transaction_type: "bill", ...customerOrigin(req.userId),
        status: "pending",
        total_amount: amount,
        currency: "NGN",
        initiated_by: req.userId,
        idempotency_key: idempotencyKey ?? null,
        metadata: { billType, customerId, customerName: customerName ?? null, account_id: account.id },
      });
    } catch (err) {
      if (isNewDeviceCapExceeded(err)) {
        res.status(403).json({ error: err.message, code: "NEW_DEVICE_CAP_EXCEEDED" });
        return;
      }
      if (isDailyLimitExceeded(err)) {          // the database reservation trigger refused this insert: a concurrent request used the remaining daily budget
        res.status(403).json({ error: err.message, code: "DAILY_LIMIT_EXCEEDED" });
        return;
      }
      console.error("[utilities/bill] tx insert error:", (err as Error).message);
      res.status(500).json({ error: "Failed to create transaction record" });
      return;
    }
    if (txInsert.isReplay) {
      const { statusCode, body } = describeIdempotentReplay(txInsert.transaction, "payment");
      res.status(statusCode).json(body);
      return;
    }

    const ledgerResult = await executeUtilityPayment({
      userId: req.userId,
      accountId: account.id,
      transactionId,
      reference,
      amount,
      description,
      operationType: "bill",
      billerLabel: billLabel,
      providerCall: () => paymentProvider.payBill(billType, customerId, amount, reference),
    });

    if (ledgerResult.pending) {
      res.status(202).json({
        success: true,
        status: "processing",
        transactionId,
        reference,
        amount,
        message: "Your payment is being processed. Please do not try again. Check History for the result; if it did not go through your money will be returned.",
      });
      return;
    }

    const billEvent = await emitEvent({
      eventType: "utility_confirmed",
      aggregateId: req.userId,
      aggregateType: "user",
      payload: { transactionId, billType, customerId, customerName: customerName ?? null, amount, reference, utilityType: "bill", balanceBefore: ledgerResult.balanceBefore, balanceAfter: ledgerResult.balanceAfter },
      amount,
      transactionId,
      initiatedBy: req.userId,
      source: "utilities",
    });

    await emitSignal({ userId: req.userId, eventId: billEvent.id, eventType: "utility_confirmed", ruleId: RULES.BILL_PAYMENT, signalCore: "stability", rawSignal: 0.4, signalDirection: "positive", intentClass: "good_intent", productType: "daily_utilities", transactionId });

    res.status(201).json({
      success: true,
      transactionId,
      reference,
      billType,
      customerId,
      amount,
      newBalance: ledgerResult.balanceAfter,
      message: `${billLabel} payment of ₦${amount} successful`,
    });
  } catch (err: unknown) {
    const message = safeClientMessage(err, "Bill payment failed");
    const status = message === "Insufficient funds" ? 400 : 500;
    res.status(status).json({ error: message });
  }
});

export default router;

import { Router } from "express";
import { v4 as uuidv4 } from "uuid";
import { supabase } from "../lib/supabase";
import { emitEvent } from "../lib/events";
import { debitAccount, creditAccount } from "../lib/ledger";
import { recordOutcome, type OperationType } from "../lib/outcomes";
import { emitSignal, RULES } from "../lib/signals";
import { enforceRules } from "../lib/rules";
import { authMiddleware } from "../middleware/auth";
import { paymentProvider } from "../lib/payments";
import { callProviderWithAttempts } from "../lib/transactionAttempts";
import { findIdempotentReplay, insertIdempotentTransaction } from "../lib/idempotency";
import { triggerLiquidityEvent } from "../lib/treasury";
import { blockDuringMaintenance } from "../middleware/maintenanceGate";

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

// Shared utility: debit wallet → call provider → reversal on failure → record outcome
async function executeUtilityPayment(params: {
  userId: string;
  accountId: string;
  transactionId: string;
  reference: string;
  amount: number;
  description: string;
  operationType: OperationType;
  providerCall: () => Promise<{ success: boolean; providerReference: string; message: string }>;
}) {
  const { userId, accountId, transactionId, reference, amount, description, operationType, providerCall } = params;

  // 1. Debit wallet FIRST — prevents double spend
  const ledgerResult = await debitAccount({
    accountId,
    transactionId,
    amount,
    description,
    referenceType: "utility",
  });

  // 2. Call provider (attempt-tracked, retried on transient failure)
  let providerResult;
  try {
    providerResult = await callProviderWithAttempts(transactionId, providerCall);
  } catch {
    providerResult = { success: false, providerReference: null as unknown as string, message: "provider_error" };
  }

  if (!providerResult.success) {
    const reversalId = uuidv4();
    try {
      // The ledger entry's transaction_id points at reversalId, not the
      // original transactionId — it needs its own transactions row or it's
      // an orphaned ledger entry with no matching transaction (unreconcilable).
      await supabase.from("transactions").insert({
        id: reversalId,
        reference: `REV-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`,
        transaction_type: "reversal",
        status: "success",
        total_amount: amount,
        currency: "NGN",
        initiated_by: userId,
        metadata: { originalTransactionId: transactionId, reason: "provider_failure" },
      });
      await creditAccount({
        accountId,
        transactionId: reversalId,
        amount,
        description: `Reversal: ${description}`,
        referenceId: transactionId,
        referenceType: "reversal",
        metadata: { originalTransactionId: transactionId, reason: "provider_failure" },
      });
      await supabase.from("transactions").update({ status: "reversed", updated_at: new Date().toISOString() }).eq("id", transactionId);
      // No eventId: airtime/data/bill failures don't emit an event at all
      // yet (tracked separately — MM-27, utilities failure notifications —
      // deliberately not built here; this shared function has no event to
      // reference either way, on top of that).
      await recordOutcome({ transactionId, operationType, product: "daily_utilities", status: "reversed", amount, happyPath: false, frictionType: "reversal" });
    } catch (reversalErr) {
      console.error("CRITICAL: utility debit succeeded but reversal failed", { transactionId, userId, amount, error: reversalErr });
      await supabase.from("transactions").update({ status: "failed", metadata: { requiresManualReview: true } }).eq("id", transactionId);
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

// ─── POST /utilities/airtime ──────────────────────────────────────────────────
// Body: { phone, amount, network }
// network: "MTN" | "AIRTEL" | "GLO" | "9MOBILE"
router.post("/airtime", blockDuringMaintenance, async (req, res) => {
  const { phone, amount, network, idempotencyKey } = req.body;

  if (!phone || !amount || !network) {
    res.status(400).json({ error: "phone, amount, and network are required" });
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

  try {
    const replay = await findIdempotentReplay(idempotencyKey);
    if (replay) {
      res.status(200).json({ success: true, transactionId: replay.transactionId, reference: replay.reference, message: "This purchase was already processed.", idempotentReplay: true });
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
        transaction_type: "airtime",
        status: "pending",
        total_amount: amount,
        currency: "NGN",
        initiated_by: req.userId,
        idempotency_key: idempotencyKey ?? null,
        metadata: { phone, network: network.toUpperCase(), account_id: account.id },
      });
    } catch (err) {
      console.error("[utilities/airtime] tx insert error:", (err as Error).message);
      res.status(500).json({ error: "Failed to create transaction record" });
      return;
    }
    if (txInsert.isReplay) {
      res.status(200).json({ success: true, transactionId: txInsert.transaction.transactionId, reference: txInsert.transaction.reference, message: "This purchase was already processed.", idempotentReplay: true });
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
      providerCall: () => paymentProvider.buyAirtime(phone, amount, network.toUpperCase(), reference),
    });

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
    const message = err instanceof Error ? err.message : "Airtime purchase failed";
    const status = message === "Insufficient funds" ? 400 : 500;
    res.status(status).json({ error: message });
  }
});

// ─── POST /utilities/data ─────────────────────────────────────────────────────
// Body: { phone, planCode, planName, amount, network }
router.post("/data", blockDuringMaintenance, async (req, res) => {
  const { phone, planCode, planName, amount, network, idempotencyKey } = req.body;

  if (!phone || !planCode || !amount || !network) {
    res.status(400).json({ error: "phone, planCode, amount, and network are required" });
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

  try {
    const replay = await findIdempotentReplay(idempotencyKey);
    if (replay) {
      res.status(200).json({ success: true, transactionId: replay.transactionId, reference: replay.reference, message: "This purchase was already processed.", idempotentReplay: true });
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
        transaction_type: "data",
        status: "pending",
        total_amount: amount,
        currency: "NGN",
        initiated_by: req.userId,
        idempotency_key: idempotencyKey ?? null,
        metadata: { phone, network: network.toUpperCase(), planCode, planName: label, account_id: account.id },
      });
    } catch (err) {
      console.error("[utilities/data] tx insert error:", (err as Error).message);
      res.status(500).json({ error: "Failed to create transaction record" });
      return;
    }
    if (txInsert.isReplay) {
      res.status(200).json({ success: true, transactionId: txInsert.transaction.transactionId, reference: txInsert.transaction.reference, message: "This purchase was already processed.", idempotentReplay: true });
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
      providerCall: () => paymentProvider.buyData(phone, planCode, network.toUpperCase(), reference),
    });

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
    const message = err instanceof Error ? err.message : "Data purchase failed";
    const status = message === "Insufficient funds" ? 400 : 500;
    res.status(status).json({ error: message });
  }
});

// ─── POST /utilities/bill ─────────────────────────────────────────────────────
// Body: { billType, customerId, amount, customerName? }
// billType: "electricity" | "cable_tv" | "water" | "internet"
router.post("/bill", blockDuringMaintenance, async (req, res) => {
  const { billType, customerId, amount, customerName, idempotencyKey } = req.body;

  const validBillTypes = ["electricity", "cable_tv", "water", "internet", "betting"];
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

  try {
    const replay = await findIdempotentReplay(idempotencyKey);
    if (replay) {
      res.status(200).json({ success: true, transactionId: replay.transactionId, reference: replay.reference, message: "This payment was already processed.", idempotentReplay: true });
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
        transaction_type: "bill",
        status: "pending",
        total_amount: amount,
        currency: "NGN",
        initiated_by: req.userId,
        idempotency_key: idempotencyKey ?? null,
        metadata: { billType, customerId, customerName: customerName ?? null, account_id: account.id },
      });
    } catch (err) {
      console.error("[utilities/bill] tx insert error:", (err as Error).message);
      res.status(500).json({ error: "Failed to create transaction record" });
      return;
    }
    if (txInsert.isReplay) {
      res.status(200).json({ success: true, transactionId: txInsert.transaction.transactionId, reference: txInsert.transaction.reference, message: "This payment was already processed.", idempotentReplay: true });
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
      providerCall: () => paymentProvider.payBill(billType, customerId, amount, reference),
    });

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
    const message = err instanceof Error ? err.message : "Bill payment failed";
    const status = message === "Insufficient funds" ? 400 : 500;
    res.status(status).json({ error: message });
  }
});

export default router;

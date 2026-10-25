import { v4 as uuidv4 } from "uuid";
import { supabase } from "./supabase";
import { emitEvent } from "./events";
import { enforceRules } from "./rules";
import { findIdempotentReplay, insertIdempotentTransaction } from "./idempotency";
import { getUserAccount } from "./groupAccounts";
import { paymentProvider } from "./payments";
import { executeUtilityPayment } from "../routes/utilities";

// ── Scheduled Payments (MM-25/MM-26, Roadmap continuation Feature 6/9) ──────
//
// MVP scope: scheduled airtime top-ups only (payment_type is a single-value
// CHECK today). Pivoted from an initial wallet-transfer design the moment
// the frozen MM-25/MM-26 template copy itself ("payment to {biller_name}")
// made clear this vocabulary means airtime/data/bill, not a P2P transfer —
// see 20260827_scheduled_payments_airtime_pivot.sql. Pairs naturally with
// MM-17 (already live), which predicts a user is about to run low.
//
// Executes exclusively through utilities.ts's own executeUtilityPayment()
// and paymentProvider.buyAirtime() — the exact same primitives
// POST /utilities/airtime already calls — never a parallel payment path.

export type CreateScheduledAirtimeParams = {
  userId: string;
  phone: string;
  amount: number;
  network: string;
  scheduledFor: string; // ISO timestamp, must be in the future
};

export async function createScheduledPayment(params: CreateScheduledAirtimeParams) {
  const { userId, phone, amount, network, scheduledFor } = params;

  if (new Date(scheduledFor).getTime() <= Date.now()) {
    throw new Error("scheduledFor must be in the future");
  }
  if (amount < 50 || amount > 50_000) {
    throw new Error("Airtime amount must be between ₦50 and ₦50,000");
  }
  const normalizedNetwork = network.toUpperCase();
  if (!["MTN", "AIRTEL", "GLO", "9MOBILE"].includes(normalizedNetwork)) {
    throw new Error("network must be MTN, AIRTEL, GLO, or 9MOBILE");
  }

  const { data, error } = await supabase
    .from("scheduled_payments")
    .insert({
      user_id: userId,
      payment_type: "airtime",
      phone,
      network: normalizedNetwork,
      amount,
      scheduled_for: scheduledFor,
    })
    .select("id, payment_type, phone, network, amount, scheduled_for, status, created_at")
    .single();

  if (error) throw new Error(error.message);
  return data;
}

export async function cancelScheduledPayment(userId: string, id: string): Promise<{ success: boolean; error?: string }> {
  const { data: existing } = await supabase
    .from("scheduled_payments")
    .select("id, status")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();

  if (!existing) return { success: false, error: "Scheduled payment not found" };
  if (existing.status !== "pending") return { success: false, error: `Cannot cancel a payment that is already ${existing.status}` };

  const { error } = await supabase.from("scheduled_payments").update({ status: "cancelled" }).eq("id", id);
  if (error) return { success: false, error: error.message };
  return { success: true };
}

// One row's real execution — same shape as POST /utilities/airtime's own
// try/catch, minus the HTTP response, and minus the manual-review hold path
// (a scheduled job can't interactively hand a user a 202-pending response —
// treated as a clean failure instead; the user can always retry manually).
async function executeOne(payment: {
  id: string; user_id: string; phone: string; network: string; amount: number;
}): Promise<void> {
  const idempotencyKey = `scheduled-payment-${payment.id}`;

  const failScheduled = async (reason: string) => {
    await supabase.from("scheduled_payments").update({ status: "failed", failure_reason: reason }).eq("id", payment.id);
    await emitEvent({
      eventType: "scheduled_payment_failed",
      aggregateId: payment.user_id,
      aggregateType: "user",
      payload: { scheduledPaymentId: payment.id, amount: payment.amount, biller_name: "airtime", reason },
      amount: payment.amount,
      initiatedBy: payment.user_id,
      source: "scheduledPayments",
    }).catch(err => console.error("[EVENTS] scheduled_payment_failed failed:", (err as Error).message));
  };

  const replay = await findIdempotentReplay(idempotencyKey);
  if (replay) {
    // Already executed by a prior run of this same job (crash/retry) —
    // reconcile this row to match, don't attempt a second purchase.
    await supabase.from("scheduled_payments").update({
      status: replay.status === "success" ? "executed" : "failed",
      transaction_id: replay.transactionId,
      executed_at: new Date().toISOString(),
    }).eq("id", payment.id);
    return;
  }

  const account = await getUserAccount(payment.user_id);
  if (!account) return failScheduled("Active wallet not found");

  const rule = await enforceRules(payment.user_id, "airtime", { amount: payment.amount });
  if (!rule.allowed) return failScheduled(rule.reason ?? "Blocked by rule engine");
  if (rule.requiresManualReview) return failScheduled("Requires manual review — please purchase airtime manually this once");

  if (account.balance < payment.amount) return failScheduled("Insufficient funds");

  const transactionId = uuidv4();
  const reference = `SCH-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
  const description = `Scheduled airtime ₦${payment.amount} → ${payment.phone} (${payment.network})`;

  let txInsert;
  try {
    txInsert = await insertIdempotentTransaction({
      id: transactionId,
      reference,
      transaction_type: "airtime",
      status: "pending",
      total_amount: payment.amount,
      currency: "NGN",
      initiated_by: payment.user_id,
      idempotency_key: idempotencyKey,
      metadata: { phone: payment.phone, network: payment.network, account_id: account.id, scheduled_payment_id: payment.id },
    });
  } catch (err) {
    return failScheduled((err as Error).message);
  }
  if (txInsert.isReplay) {
    // Same status-aware reconciliation as the early replay branch above —
    // this row existing doesn't mean the purchase succeeded.
    await supabase.from("scheduled_payments").update({
      status: txInsert.transaction.status === "success" ? "executed" : "failed",
      transaction_id: txInsert.transaction.transactionId,
      executed_at: new Date().toISOString(),
    }).eq("id", payment.id);
    return;
  }

  let ledgerResult;
  try {
    ledgerResult = await executeUtilityPayment({
      userId: payment.user_id,
      accountId: account.id,
      transactionId,
      reference,
      amount: payment.amount,
      description,
      operationType: "airtime",
      billerLabel: "airtime",
      providerCall: () => paymentProvider.buyAirtime(payment.phone, payment.amount, payment.network, reference),
      pendingMetadata: { scheduled_payment_id: payment.id },
    });
  } catch (err) {
    // executeUtilityPayment already reverses the debit and emits
    // utility_reversed on a provider failure — this is that same real
    // occurrence, just also recorded as a failed scheduled payment.
    return failScheduled(err instanceof Error ? err.message : "Airtime purchase failed");
  }

  await supabase.from("scheduled_payments").update({
    status: "executed", transaction_id: transactionId, executed_at: new Date().toISOString(),
  }).eq("id", payment.id);

  // The provider's answer is not known yet (D2): the purchase is debited and pending. The schedule is marked done
  // so it can never run again (a second run would buy twice); lib/outwardPayments.ts settles the purchase and, if the
  // provider confirms it failed, marks this schedule failed. No success event until it is confirmed.
  if (ledgerResult.pending) return;

  // Same "additional event alongside the regular confirmation" shape as
  // MM-15/MM-28/GS-41 — utility_confirmed is the real record of what
  // happened (shows up in transaction history exactly like a manual
  // purchase); scheduled_payment_executed is the fact this was automatic.
  await Promise.all([
    emitEvent({
      eventType: "utility_confirmed",
      aggregateId: payment.user_id,
      aggregateType: "user",
      payload: {
        transactionId, phone: payment.phone, amount: payment.amount, network: payment.network, reference,
        utilityType: "airtime", balanceBefore: ledgerResult.balanceBefore, balanceAfter: ledgerResult.balanceAfter,
      },
      amount: payment.amount, transactionId, initiatedBy: payment.user_id, source: "scheduledPayments",
    }),
    emitEvent({
      eventType: "scheduled_payment_executed",
      aggregateId: payment.user_id,
      aggregateType: "user",
      payload: { scheduledPaymentId: payment.id, amount: payment.amount, biller_name: "airtime" },
      amount: payment.amount, transactionId, initiatedBy: payment.user_id, source: "scheduledPayments",
    }),
  ]).catch(err => console.error("[EVENTS] scheduled payment success events failed:", (err as Error).message));
}

export async function runScheduledPayments(): Promise<{ success: boolean; errors: string[] }> {
  const errors: string[] = [];
  const { data: due } = await supabase
    .from("scheduled_payments")
    .select("id, user_id, phone, network, amount")
    .eq("status", "pending")
    .lte("scheduled_for", new Date().toISOString());

  for (const payment of due ?? []) {
    try {
      await executeOne(payment);
    } catch (err) {
      errors.push(`${payment.id}: ${(err as Error).message}`);
    }
  }

  return { success: errors.length === 0, errors };
}

import crypto from "node:crypto";
import { auditSystemMovement } from "./systemAudit";
import { v4 as uuidv4 } from "uuid";
import { supabase } from "./supabase";
import { emitEvent } from "./events";
import { enforceRules } from "./rules";
import { findIdempotentReplay, insertIdempotentTransaction } from "./idempotency";
import { getUserAccount } from "./groupAccounts";
import { paymentProvider } from "./payments";
import { executeUtilityPayment } from "../routes/utilities";

import { customerOrigin } from "./transactionOrigin";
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

// ── Authorisation of a recurring/future instruction (founder decision 4) ─────────────────────────────────────────────────────────────────────────────
// The customer approves the INSTRUCTION once, when it is created (Transaction PIN / biometric, via requireTransactionAuthorisation("airtime_schedule"), bound to phone, network, amount and date).
// The scheduler later runs it with nobody present and must NOT ask again, but it must be able to show that exactly this instruction was approved. So creation writes an audit_logs record
// ("scheduled_airtime_authorised") holding the approval id, how it was proved and a fingerprint of the schedule's essential fields; execution runs only if that record exists AND the stored
// schedule still matches the fingerprint. A schedule whose recipient, amount, network or date was altered after approval (or one that was never approved) is failed, never run.
// There is deliberately no "edit" operation: changing a schedule means cancelling it and creating a new one, which needs a fresh approval.
export const SCHEDULE_AUTHORISED_ACTION = "scheduled_airtime_authorised";

export type ScheduleAuthorisation = { authId: string; method: "pin" | "biometric" | null; idempotencyKey: string; replay: boolean };

type ScheduleFields = { id: string; user_id: string; phone: string; network: string; amount: number | string; scheduled_for: string };
export function scheduleFingerprint(p: ScheduleFields): string {
  return crypto.createHash("sha256").update(JSON.stringify({ v: 1, id: p.id, user: p.user_id, phone: String(p.phone), network: String(p.network).toUpperCase(), amount: Number(p.amount).toFixed(2), at: new Date(p.scheduled_for).toISOString() })).digest("hex");
}

export type CreateScheduledAirtimeParams = {
  userId: string;
  phone: string;
  amount: number;
  network: string;
  scheduledFor: string; // ISO timestamp, must be in the future
  /** The approval that allowed this creation. Required unless TRANSACTION_AUTH_ENFORCED=false (development only). */
  authorisation?: ScheduleAuthorisation;
};

const authEnforced = (): boolean => process.env.TRANSACTION_AUTH_ENFORCED !== "false";

export async function createScheduledPayment(params: CreateScheduledAirtimeParams) {
  const { userId, phone, amount, network, scheduledFor, authorisation } = params;
  if (authEnforced() && !authorisation) throw new Error("A scheduled payment needs the customer's approval");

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

  // A network retry of the SAME approved request (the approval is let through once more) must return the schedule it already created, not create a second one.
  if (authorisation?.replay) {
    const { data: prior } = await supabase.from("audit_logs").select("entity_id").eq("action", SCHEDULE_AUTHORISED_ACTION).eq("user_id", userId).eq("metadata->>authorisation_id", authorisation.authId).limit(1).maybeSingle();
    if (prior?.entity_id) {
      const { data: existing } = await supabase.from("scheduled_payments").select("id, payment_type, phone, network, amount, scheduled_for, status, created_at").eq("id", prior.entity_id).eq("user_id", userId).maybeSingle();
      if (existing) return existing;
    }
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

  if (authorisation) {
    const { error: evidenceError } = await supabase.from("audit_logs").insert({
      action: SCHEDULE_AUTHORISED_ACTION, user_id: userId, entity_id: data.id, entity_type: "scheduled_payment",
      metadata: { authorisation_id: authorisation.authId, method: authorisation.method, fingerprint: scheduleFingerprint({ id: data.id, user_id: userId, phone, network: normalizedNetwork, amount, scheduled_for: data.scheduled_for }), amount, network: normalizedNetwork, scheduled_for: data.scheduled_for, phone_last4: String(phone).slice(-4) },
      created_at: new Date().toISOString(),
    });
    if (evidenceError) {
      // No evidence of the approval = a schedule that must never run. Close it (never delete) and tell the customer it was not created.
      await supabase.from("scheduled_payments").update({ status: "cancelled", failure_reason: "Approval could not be recorded" }).eq("id", data.id).eq("status", "pending");
      throw new Error("We couldn't save your approval for this schedule. Please try again.");
    }
  }
  return data;
}

/** True only if this schedule was approved by its owner and is still exactly what was approved. */
async function hasValidScheduleApproval(payment: ScheduleFields): Promise<boolean> {
  if (!authEnforced()) return true;
  const { data } = await supabase.from("audit_logs").select("metadata").eq("action", SCHEDULE_AUTHORISED_ACTION).eq("entity_id", payment.id).eq("user_id", payment.user_id).limit(1).maybeSingle();
  const fp = (data?.metadata as { fingerprint?: string } | null)?.fingerprint;
  return !!fp && fp === scheduleFingerprint(payment);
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

  // Founder-approved 10 December 2026: cancellation is conditional on the purchase STILL being pending, and a row that changed in the meantime (a run executed or failed it) is reported, never silently overwritten.
  const { data: changed, error } = await supabase.from("scheduled_payments").update({ status: "cancelled" }).eq("id", id).eq("user_id", userId).eq("status", "pending").select("id");
  if (error) return { success: false, error: error.message };
  if (!changed || changed.length !== 1) return { success: false, error: "This scheduled payment could not be cancelled because it has just been processed. Please check your payment history." };
  return { success: true };
}

const SCHEDULE_REPLAY_LEASE_MS = 15 * 60 * 1000;

/**
 * MAXIMUM LATENESS of a scheduled airtime top-up, measured from its ORIGINAL scheduled time (a deferral does not reset it). THE VALUE IS A FOUNDER DECISION AND HAS NOT BEEN MADE: this reads
 * SCHEDULED_AIRTIME_MAX_LATENESS_MINUTES and, while it is unset, empty, not a positive whole number or not finite, there is NO expiry (today's behaviour). No default is built in on purpose.
 */
export function scheduledAirtimeMaxLatenessMs(env: Record<string, string | undefined> = process.env): number | null {
  const raw = env.SCHEDULED_AIRTIME_MAX_LATENESS_MINUTES;
  if (raw === undefined || !/^[0-9]+$/.test(raw.trim())) return null;
  const minutes = Number(raw.trim());
  return Number.isSafeInteger(minutes) && minutes > 0 ? minutes * 60_000 : null;
}

/**
 * F-C1. A schedule whose purchase was already attempted. What the schedule says must follow what the LEDGER proves:
 *   success                              -> executed
 *   failed / reversed (any other final)   -> failed
 *   pending or processing:
 *     a debit exists  -> the customer was charged and the provider outcome is not recorded: the schedule is "executed" (it can never run again), NOT failed. The purchase itself is settled by the
 *                       outward-payment resolver (lib/interruptedUtilityRecovery.ts then the provider's own answer); if the provider is confirmed to have failed, the resolver refunds and marks this schedule failed.
 *     no debit, younger than the lease -> another run may still be in flight: leave everything as it is.
 *     no debit, older than the lease   -> nothing moved and nothing can still move: close the transaction as failed (atomic, refuses if a ledger entry has appeared) and mark the schedule failed.
 */
async function settleScheduleFromExistingTransaction(scheduleId: string, tx: { transactionId: string; status: string }): Promise<void> {
  const mark = (status: "executed" | "failed", reason?: string) => supabase.from("scheduled_payments").update({
    status, transaction_id: tx.transactionId, executed_at: new Date().toISOString(), ...(reason ? { failure_reason: reason } : {}),
  }).eq("id", scheduleId).eq("status", "pending");
  if (tx.status === "success") { await mark("executed"); return; }
  if (tx.status !== "pending" && tx.status !== "processing") { await mark("failed"); return; }
  const { data: debit, error } = await supabase.from("ledger_entries").select("id").eq("transaction_id", tx.transactionId).eq("entry_type", "debit").limit(1).maybeSingle();
  if (error) { console.error("[scheduledPayments] could not read the ledger for", tx.transactionId, error.message); return; }   // unknown: change nothing
  if (debit) { await mark("executed"); return; }
  const { data: row } = await supabase.from("transactions").select("created_at").eq("id", tx.transactionId).maybeSingle();
  if (!row || Date.now() - new Date(row.created_at as string).getTime() < SCHEDULE_REPLAY_LEASE_MS) return;
  const { data: closed } = await supabase.rpc("reconcile_fail_transaction_if_no_ledger", { p_transaction_id: tx.transactionId });
  if (closed === "failed" || closed === "not_pending") await mark("failed", "The purchase was interrupted before your wallet was charged. Nothing was taken.");
}

// One row's real execution — same shape as POST /utilities/airtime's own
// try/catch, minus the HTTP response, and minus the manual-review hold path
// (a scheduled job can't interactively hand a user a 202-pending response —
// treated as a clean failure instead; the user can always retry manually).
async function executeOne(payment: {
  id: string; user_id: string; phone: string; network: string; amount: number; scheduled_for: string;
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
    // Already attempted by a prior run of this same job (crash/retry): reconcile this row to what the LEDGER shows, never attempt a second purchase.
    await settleScheduleFromExistingTransaction(payment.id, { transactionId: replay.transactionId, status: replay.status });
    return;
  }

  // Founder-approved 10 December 2026. (a) Cancellation must take effect before the next run: if the customer cancelled (or anything else closed it) after this run selected the row, do nothing. Only an explicit non-pending status stops the run; an unreadable status does not (the row was pending when selected). A run that selected the row an instant before a cancel can still proceed: the window is narrowed, not closed (an atomic claim would need a new status value).
  const current = await supabase.from("scheduled_payments").select("status").eq("id", payment.id).maybeSingle();
  if (!current.error && current.data && (current.data as { status?: string }).status !== "pending") return;
  // (b) Maximum lateness from the ORIGINAL scheduled time, only when the founder has set the value (none is built in). An expired schedule is closed with the existing failure event and a plain reason; nothing was taken.
  const maxLate = scheduledAirtimeMaxLatenessMs();
  if (maxLate !== null && Date.now() - new Date(payment.scheduled_for).getTime() > maxLate) return failScheduled("This top-up could not be made in time, so it was not made. Nothing was taken from your wallet.");

  // The customer approved this instruction when they created it; it runs automatically, with no new prompt, but only if it is still exactly what they approved.
  if (!(await hasValidScheduleApproval(payment))) return failScheduled("This schedule has no valid approval on record (or was changed after it). Please create it again.");

  const account = await getUserAccount(payment.user_id);
  if (!account) return failScheduled("Active wallet not found");

  const rule = await enforceRules(payment.user_id, "airtime", { amount: payment.amount });
  // FG-07 option B (founder-approved 10 December 2026): a refusal caused only by a TEMPORARY failure to read the risk state or policy must not permanently fail the schedule. The row stays pending for the next run; nothing was debited and no transaction was created. The idempotency key above still prevents a second purchase if a later run overlaps.
  if (!rule.allowed && rule.retryable) { console.warn(`[SCHEDULED] deferred (risk state or policy unreadable), left pending: ${payment.id}`); return; }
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
      transaction_type: "airtime", ...customerOrigin(payment.user_id),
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
    // Same ledger-aware reconciliation as the early replay branch above: this row existing doesn't mean the purchase succeeded, and "pending" doesn't mean nothing was debited.
    await settleScheduleFromExistingTransaction(payment.id, { transactionId: txInsert.transaction.transactionId, status: txInsert.transaction.status });
    return;
  }

  let ledgerResult;
  try {
    ledgerResult = await auditSystemMovement({
      kind: "scheduled_airtime", trigger: { type: "schedule", ref: payment.id }, subjectUserId: payment.user_id, entityType: "scheduled_payment", entityId: payment.id,
      transactionId, amount: payment.amount, idempotencyKey,
      run: () => executeUtilityPayment({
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
      }),
      outcomeOf: r => (r.pending ? { outcome: "unknown", reason: "provider_outcome_unknown", transactionId } : { outcome: "succeeded", reason: "completed", transactionId }),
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
    .select("id, user_id, phone, network, amount, scheduled_for")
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

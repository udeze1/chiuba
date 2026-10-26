// PROPOSED REPLACEMENT for backend/src/lib/strandedTransactionRecovery.ts: NOT ADOPTED, NOT IMPORTED by the app.
// The recovery job is part of the frozen "Production Financial Hardening" baseline (CLAUDE.md §17, 2026-08-05), so replacing
// it needs the user's explicit approval. To adopt: copy this file over src/lib/strandedTransactionRecovery.ts and change the
// import prefix "../src/lib/" to "./". Tests: tests/recovery/stranded-recovery.test.ts runs the same scenarios against the
// current file (the defects are pinned with it.fails) and against this one (all pass).
//
// What it changes, and why (every point traced in the code, see docs/RECOVERY_AND_EF_DEBT_FIX_PROPOSALS_2026-10-27.md):
//   1. It credits ONLY money the ledger proves was debited and not yet returned. The old job trusted the transaction's own
//      flags (status=failed, requiresManualReview, a reason, an account id): a row with those flags and no debit got a credit
//      for money that was never taken (live: ZZORIG, ₦500).
//   2. It subtracts refunds already posted for the same transaction (reference_id = the original, reference_type 'reversal'),
//      because the three producers flag a transaction when the reversal CALL throws, and a call can throw after the database
//      committed it (a lost answer). The old job then paid the customer twice.
//   3. It refuses when the provider recorded success for the payment (refunding a payment that went out pays twice).
//   4. It claims the credit with a compare-and-set on the reversal row before posting, so two overlapping runs cannot both
//      post, and re-verifies the ledger immediately before posting so a stale claim cannot double-pay.
//   5. A lost answer from the credit is settled by asking the ledger, never by the error.
//   6. It returns an explicit success flag and its errors: the scheduler (normalizeResult) treats a result without `success`
//      as success with no errors, so the old job's stillFailing rows were invisible (59 of 59 live runs say "completed").
// The database has no unique index on (transaction_id, account_id, entry_type) yet; supabase/proposed/20261026000000_ledger_
// integrity_guards.sql adds one. This file is safe without it, and the index is the hard backstop once applied.

import { v4 as uuidv4 } from "uuid";
import { supabase } from "../src/lib/supabase";
import { creditAccount } from "../src/lib/ledger";
import { insertIdempotentTransaction, findIdempotentReplay } from "../src/lib/idempotency";
import { emitEvent } from "../src/lib/events";
import { emitSignal, RULES } from "../src/lib/signals";
import { recordOutcome, type OperationType } from "../src/lib/outcomes";

const RECOVERABLE_REASON = "reversal_failed_after_provider_failure";
/** The four outward-payment types whose producers set the flag after a verified debit. Anything else is left for a human. */
const RECOVERABLE_TYPES = new Set(["withdrawal", "airtime", "data", "bill"]);
/** A credit claim older than this is treated as abandoned (the run that took it died). Longer than the 5-minute job timeout. */
export const CREDIT_CLAIM_STALE_MS = 10 * 60 * 1000;

export type RecoveryResult = {
  success: boolean;
  recovered: number;          // refunded by this run, ledger-verified
  alreadyRefunded: number;    // the ledger already shows the money returned: closed without posting anything
  unverified: number;         // blocked: the ledger/provider evidence does not support a refund; left for a human
  inProgress: number;         // another run holds a fresh claim on the credit
  stillFailing: number;       // could not finish (read/post error): retried next run
  errors: string[];
};

type StuckTx = { id: string; transaction_type: string; total_amount: number; initiated_by: string | null; metadata: Record<string, unknown> | null };

type Verification =
  | { state: "verified"; creditAmount: number; debited: number; creditedBack: number }
  | { state: "already_refunded"; debited: number; creditedBack: number }
  | { state: "unverified"; reason: string }
  | { state: "unreadable"; reason: string };

const sum = (rows: Array<{ amount: unknown }>) => rows.reduce((s, r) => s + Number(r.amount ?? 0), 0);

/** The ledger decides. Reads: the account's owner, the original debit entries, refunds already posted, any provider success. */
export async function verifyOriginalDebit(tx: StuckTx, accountId: string): Promise<Verification> {
  if (!RECOVERABLE_TYPES.has(tx.transaction_type)) return { state: "unverified", reason: `transaction type "${tx.transaction_type}" is not recoverable by this job` };
  if (!(Number(tx.total_amount) > 0)) return { state: "unverified", reason: "the transaction has no positive amount" };

  const account = await supabase.from("accounts").select("id, owner_id").eq("id", accountId).maybeSingle();
  if (account.error) return { state: "unreadable", reason: `account read failed: ${account.error.message}` };
  if (!account.data) return { state: "unverified", reason: "the account named in the transaction does not exist" };
  if (account.data.owner_id !== tx.initiated_by) return { state: "unverified", reason: "the account is not owned by the user who initiated the transaction" };

  const payments = await supabase.from("payment_references").select("id, status").eq("transaction_id", tx.id);
  if (payments.error) return { state: "unreadable", reason: `payment records read failed: ${payments.error.message}` };
  if ((payments.data ?? []).some(p => p.status === "success")) return { state: "unverified", reason: "the provider recorded this payment as successful: a refund could pay out twice" };

  const own = await supabase.from("ledger_entries").select("id, account_id, entry_type, amount").eq("transaction_id", tx.id);
  if (own.error) return { state: "unreadable", reason: `ledger read failed: ${own.error.message}` };
  const debited = sum((own.data ?? []).filter(e => e.account_id === accountId && e.entry_type === "debit"));
  if (debited <= 0) return { state: "unverified", reason: "the ledger has no debit for this transaction on this account: there is nothing to give back" };

  const back = await supabase.from("ledger_entries").select("id, account_id, entry_type, amount, reference_type")
    .eq("reference_id", tx.id).eq("account_id", accountId).eq("entry_type", "credit");
  if (back.error) return { state: "unreadable", reason: `refund read failed: ${back.error.message}` };
  const creditedBack = sum((back.data ?? []).filter(e => e.reference_type === "reversal"));

  const owed = Math.min(debited, Number(tx.total_amount)) - creditedBack;
  if (owed <= 0) return { state: "already_refunded", debited, creditedBack };
  return { state: "verified", creditAmount: owed, debited, creditedBack };
}

/** Compare-and-set on the reversal row's updated_at: exactly one concurrent caller wins. A fresh claim by someone else loses. */
async function claimCredit(reversalTxId: string): Promise<"claimed" | "in_progress" | "unreadable"> {
  const row = await supabase.from("transactions").select("id, updated_at, metadata").eq("id", reversalTxId).maybeSingle();
  if (row.error || !row.data) return "unreadable";
  const meta = (row.data.metadata ?? {}) as Record<string, unknown>;
  const startedAt = typeof meta.creditClaimedAt === "string" ? Date.parse(meta.creditClaimedAt) : NaN;
  if (Number.isFinite(startedAt) && Date.now() - startedAt < CREDIT_CLAIM_STALE_MS) return "in_progress";
  const now = new Date().toISOString();
  const won = await supabase.from("transactions")
    .update({ metadata: { ...meta, creditClaimedAt: now }, updated_at: now })
    .eq("id", reversalTxId).eq("updated_at", row.data.updated_at).select("id");
  if (won.error) return "unreadable";
  return (won.data ?? []).length === 1 ? "claimed" : "in_progress";
}

export async function recoverStrandedTransactions(): Promise<RecoveryResult> {
  const result: RecoveryResult = { success: true, recovered: 0, alreadyRefunded: 0, unverified: 0, inProgress: 0, stillFailing: 0, errors: [] };
  const finish = (): RecoveryResult => { result.success = result.errors.length === 0 && result.stillFailing === 0 && result.unverified === 0; return result; };

  const { data: stuck, error } = await supabase
    .from("transactions")
    .select("id, transaction_type, total_amount, initiated_by, metadata")
    .eq("status", "failed")
    .contains("metadata", { requiresManualReview: true, manualReviewReason: RECOVERABLE_REASON });

  if (error) {
    console.error("[STRANDED_RECOVERY] failed to fetch stranded transactions:", error.message);
    result.errors.push(error.message);
    return finish();
  }

  for (const tx of (stuck ?? []) as StuckTx[]) {
    const meta = (tx.metadata ?? {}) as Record<string, unknown>;
    const accountId = meta.account_id as string | undefined;
    if (!accountId || !tx.initiated_by) {
      // Missing what we need to safely recover this one: leave it for a human, don't guess at an account to credit.
      result.stillFailing++;
      result.errors.push(`${tx.id}: no account id or initiator recorded; cannot be recovered automatically`);
      continue;
    }

    const flagBlocked = async (reason: string) => {
      result.unverified++;
      result.errors.push(`${tx.id}: refund blocked (${reason})`);
      console.error("[STRANDED_RECOVERY] refund blocked, left for a human:", { transactionId: tx.id, reason });
      const previous = (meta.recoveryBlocked as { reason?: string } | undefined)?.reason;
      if (previous !== reason) {   // write once per distinct reason, not on every run
        await supabase.from("transactions").update({ metadata: { ...meta, recoveryBlocked: { reason, at: new Date().toISOString() } } }).eq("id", tx.id).eq("status", "failed");
      }
    };

    try {
      const check = await verifyOriginalDebit(tx, accountId);
      if (check.state === "unreadable") { result.stillFailing++; result.errors.push(`${tx.id}: ${check.reason}`); continue; }
      if (check.state === "unverified") { await flagBlocked(check.reason); continue; }
      if (check.state === "already_refunded") {
        { const closeErr = await closeOriginal(tx, meta, { note: "refund already posted in the ledger", debited: check.debited, creditedBack: check.creditedBack }); if (closeErr) result.errors.push(`${tx.id}: could not close the original (${closeErr}); the ledger is correct, the next run will close it`); }
        result.alreadyRefunded++;
        continue;
      }

      // One reversal transaction per original, found or created through the unique idempotency key.
      const idempotencyKey = `recovery-reversal-${tx.id}`;
      let reversalTxId: string;
      const replay = await findIdempotentReplay(idempotencyKey);
      if (replay) {
        reversalTxId = replay.transactionId;
      } else {
        reversalTxId = uuidv4();
        const inserted = await insertIdempotentTransaction({
          id: reversalTxId,
          reference: `RCV-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`,
          transaction_type: "reversal",
          status: "success",
          total_amount: check.creditAmount,
          currency: "NGN",
          initiated_by: tx.initiated_by,
          idempotency_key: idempotencyKey,
          metadata: { originalTransactionId: tx.id, reason: "stranded_transaction_recovery" },
        });
        reversalTxId = inserted.transaction.transactionId;
      }

      const claim = await claimCredit(reversalTxId);
      if (claim === "in_progress") { result.inProgress++; continue; }
      if (claim === "unreadable") { result.stillFailing++; result.errors.push(`${tx.id}: could not claim the credit`); continue; }

      // Re-verify now that this run holds the claim: a run that held an older, stale claim may have posted in the meantime.
      const fresh = await verifyOriginalDebit(tx, accountId);
      if (fresh.state === "unreadable") { result.stillFailing++; result.errors.push(`${tx.id}: ${fresh.reason}`); continue; }
      if (fresh.state === "unverified") { await flagBlocked(fresh.reason); continue; }
      if (fresh.state === "already_refunded") {
        { const closeErr = await closeOriginal(tx, meta, { note: "refund already posted in the ledger", debited: fresh.debited, creditedBack: fresh.creditedBack, recoveryTransactionId: reversalTxId }); if (closeErr) result.errors.push(`${tx.id}: could not close the original (${closeErr}); the ledger is correct, the next run will close it`); }
        result.alreadyRefunded++;
        continue;
      }

      let posted = false;
      try {
        await creditAccount({
          accountId,
          transactionId: reversalTxId,
          amount: fresh.creditAmount,
          description: `Recovered reversal for ${tx.transaction_type} ${tx.id}`,
          referenceId: tx.id,
          referenceType: "reversal",
          metadata: { originalTransactionId: tx.id, reason: "stranded_transaction_recovery" },
        });
        posted = true;
      } catch (creditErr) {
        // The error does not say whether the money moved (the answer may have been lost): the ledger decides.
        const after = await verifyOriginalDebit(tx, accountId);
        if (after.state === "already_refunded") posted = true;
        else { result.stillFailing++; result.errors.push(`${tx.id}: credit failed (${(creditErr as Error).message}); ledger shows it did not post`); continue; }
      }

      // Detective check after posting: a refund larger than the debit means two credits landed despite the claim.
      const verify = await verifyOriginalDebit(tx, accountId);
      if (verify.state === "already_refunded" && verify.creditedBack > verify.debited) {
        console.error("CRITICAL: over-refund detected for stranded transaction", { transactionId: tx.id, debited: verify.debited, creditedBack: verify.creditedBack });
        result.errors.push(`${tx.id}: OVER-REFUND, refunded ${verify.creditedBack} against a debit of ${verify.debited}`);
      }

      if (posted) {
        { const closeErr = await closeOriginal(tx, meta, { recoveryTransactionId: reversalTxId }); if (closeErr) result.errors.push(`${tx.id}: could not close the original (${closeErr}); the ledger is correct, the next run will close it`); }
        result.recovered++;
        await announce(tx, reversalTxId, meta);
      }
    } catch (err) {
      result.stillFailing++;
      result.errors.push(`${tx.id}: ${(err as Error).message}`);
      console.error("[STRANDED_RECOVERY] recovery attempt failed, will retry next run:", { transactionId: tx.id, error: (err as Error).message });
    }
  }

  if (result.recovered > 0 || result.alreadyRefunded > 0 || result.stillFailing > 0 || result.unverified > 0 || result.inProgress > 0) {
    console.log(`[STRANDED_RECOVERY] recovered=${result.recovered} alreadyRefunded=${result.alreadyRefunded} unverified=${result.unverified} inProgress=${result.inProgress} stillFailing=${result.stillFailing}`);
  }
  return finish();
}

/** Closes the original as reversed, only while it is still 'failed' (a concurrent run cannot be overwritten). */
async function closeOriginal(tx: StuckTx, meta: Record<string, unknown>, extra: Record<string, unknown>): Promise<string | null> {
  const { recoveryBlocked: _dropped, ...rest } = meta;
  const { error } = await supabase.from("transactions").update({
    status: "reversed",
    updated_at: new Date().toISOString(),
    metadata: { ...rest, requiresManualReview: false, recoveredAt: new Date().toISOString(), ...extra },
  }).eq("id", tx.id).eq("status", "failed");
  return error ? error.message : null;
}

// Same event/outcome shape the original reversal path emits; a late recovery is as observable as an immediate one.
async function announce(tx: StuckTx, reversalTxId: string, meta: Record<string, unknown>): Promise<void> {
  const isWithdrawal = tx.transaction_type === "withdrawal";
  const eventType = isWithdrawal ? "withdrawal_reversed" : "utility_reversed";
  const billerLabel = (meta.network as string | undefined) ?? (meta.billType as string | undefined) ?? tx.transaction_type;
  const reversedEvent = await emitEvent({
    eventType,
    aggregateId: tx.initiated_by as string,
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
      userId: tx.initiated_by as string,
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
}

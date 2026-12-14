import { supabase } from "./supabase";
import { markOutwardPaymentUnknown, resolveOutwardPayment } from "./outwardPayments";
import { releaseSettlementReserve } from "./treasury";

// F-C1 (and the same window for WITHDRAWALS): an airtime / data / bill purchase or a bank withdrawal whose process died AFTER the wallet was debited and BEFORE the provider result was recorded.
//
// THE SEQUENCE (utilities.ts executeUtilityPayment): insert the transaction `pending` -> debit the wallet -> record a provider attempt ("initiated") -> call the provider
// -> record the attempt's result -> mark the transaction `success` (or reverse). A crash can stop it between any two of those. Before this module, a debited purchase that stopped
// anywhere after the debit stayed `pending` for ever: nothing the resolvers look for (`providerOutcome = unknown`, or `failed` + reversal_failed) was ever written.
//
// WHAT THIS DOES, ONLY for a pending airtime / data / bill purchase that is older than the lease AND has a debit in the immutable ledger:
//   it reads OUR OWN record of what the provider said (transaction_attempts) and classifies, never guessing:
//     provider confirmed (an attempt completed with success)      -> the missing step is "record success"
//     provider declined for certain (every attempt declined / never sent) -> the missing step is the reversal that the failure path would have done
//     anything else (no attempt row, an attempt still "initiated", an unknown attempt) -> the provider MAY have delivered: money stays debited, nothing is refunded or resent,
//                                                            the purchase becomes an ordinary "unknown outcome" and the provider's own status answer settles it
//   The settling itself is the EXISTING audited resolver (resolveOutwardPayment): compare-and-set, one reversal at most, fee-free for these types.
// IT NEVER debits, never sends to the provider, never touches a purchase with no debit (that moved no money; the pending-age alert shows it), never touches one already marked.
// WITHDRAWALS are handled the same way since the route now writes the fee, the fee rule, the narration and the settlement reserve id ONTO the transaction BEFORE the debit (wallet.ts), which is
// what the resolver needs to charge the fee once on a confirmed payment and to release the reserve on a refund. A withdrawal created before that change has no such facts: it is still settled, but
// the fee is NOT charged (the customer is never charged on a guess) and it is counted in the detail so it is visible.
// A purchase or withdrawal that is pending with NO debit and older than the lease moved no money and can no longer move any: it is closed as failed through the existing atomic
// reconcile_fail_transaction_if_no_ledger (which re-checks the ledger under the row lock and refuses if an entry has appeared), and its reserve is released. A transaction held for a person
// (requiresManualReview) is NEVER touched here, with or without a debit.
// Re-running it changes nothing: a purchase it handled carries `providerOutcome`, and the resolver's own claim prevents a double settlement.

export const INTERRUPTED_LEASE_MS = 15 * 60 * 1000;
const TYPES = ["airtime", "data", "bill", "withdrawal"] as const;

export type InterruptedRecoveryResult = { success: boolean; errors: string[]; examined: number; notDebited: number; closedNoDebit: number; markedUnknown: number; confirmed: number; declinedAndReversed: number; withdrawalsWithoutFeeFacts: number };

type Attempt = { status: string; error_code: string | null; metadata: Record<string, unknown> | null };

export function classifyAttempts(attempts: Attempt[]): { kind: "confirmed" | "declined" | "unknown"; evidence: string; providerReference: string | null } {
  const done = attempts.find(a => a.status === "completed" && (a.metadata?.response as { success?: boolean } | undefined)?.success === true);
  if (done) return { kind: "confirmed", evidence: "an attempt completed with a successful provider answer", providerReference: ((done.metadata?.response as { providerReference?: string })?.providerReference) ?? null };
  if (attempts.length > 0 && attempts.every(a => a.status === "failed" && (a.error_code === "PROVIDER_DECLINED" || a.error_code === "PROVIDER_NOT_SENT"))) {
    return { kind: "declined", evidence: "every provider attempt was declined or provably never sent", providerReference: null };
  }
  if (attempts.length === 0) return { kind: "unknown", evidence: "no provider attempt was recorded (the call may never have been made, or its record was lost)", providerReference: null };
  return { kind: "unknown", evidence: `provider attempt(s) without a final answer: ${attempts.map(a => a.status).join(", ")}`, providerReference: null };
}

export async function recoverInterruptedUtilityPayments(opts: { now?: Date; leaseMs?: number } = {}): Promise<InterruptedRecoveryResult> {
  const now = opts.now ?? new Date();
  const cutoff = new Date(now.getTime() - (opts.leaseMs ?? INTERRUPTED_LEASE_MS)).toISOString();
  const out: InterruptedRecoveryResult = { success: true, errors: [], examined: 0, notDebited: 0, closedNoDebit: 0, markedUnknown: 0, confirmed: 0, declinedAndReversed: 0, withdrawalsWithoutFeeFacts: 0 };
  const { data, error } = await supabase.from("transactions")
    .select("id, transaction_type, total_amount, initiated_by, metadata")
    .eq("status", "pending").in("transaction_type", [...TYPES]).lt("created_at", cutoff)
    // Rows this module must NEVER act on (already marked or resolved, or held for a person) are excluded IN THE QUERY, not skipped afterwards: otherwise enough permanently-skipped rows would fill the
    // 200-row window oldest-first and starve every newer interrupted payment (the same shape as the notification health-check defect R-3).
    .is("metadata->>providerOutcome", null)
    .or("metadata->>requiresManualReview.is.null,metadata->>requiresManualReview.neq.true")
    .order("created_at", { ascending: true }).limit(200);
  if (error) return { ...out, success: false, errors: [`could not list pending purchases: ${error.message}`] };

  for (const tx of (data ?? []) as Array<{ id: string; transaction_type: "airtime" | "data" | "bill" | "withdrawal"; total_amount: number; initiated_by: string | null; metadata: Record<string, unknown> | null }>) {
    const meta = tx.metadata ?? {};
    if (meta.providerOutcome) continue;                                         // already marked or resolved: not ours
    if (meta.requiresManualReview === true) continue;                           // held for a person (risk hold, unknown debit state): never touched automatically
    out.examined++;
    try {
      const { data: debits, error: lErr } = await supabase.from("ledger_entries").select("account_id, amount").eq("transaction_id", tx.id).eq("entry_type", "debit");
      if (lErr) { out.errors.push(`${tx.id}: could not read the ledger: ${lErr.message}`); continue; }
      const debit = (debits ?? [])[0] as { account_id: string; amount: number } | undefined;
      if (!debit) {
        out.notDebited++;
        // nothing moved and (older than the lease) nothing can still move: close it atomically; the database re-checks the ledger under the row lock and refuses if an entry has appeared
        const { data: closed, error: cErr } = await supabase.rpc("reconcile_fail_transaction_if_no_ledger", { p_transaction_id: tx.id });
        if (cErr) { out.errors.push(`${tx.id}: could not close an undebited interrupted payment: ${cErr.message}`); continue; }
        if (closed === "failed") {
          out.closedNoDebit++;
          if (typeof meta.reserveId === "string") await releaseSettlementReserve(meta.reserveId, "interrupted_before_debit").catch(() => undefined);
        }
        continue;
      }
      const { data: att, error: aErr } = await supabase.from("transaction_attempts").select("status, error_code, metadata").eq("transaction_id", tx.id).order("attempt_number", { ascending: true });
      if (aErr) { out.errors.push(`${tx.id}: could not read provider attempts: ${aErr.message}`); continue; }
      const verdict = classifyAttempts((att ?? []) as Attempt[]);
      if (tx.transaction_type === "withdrawal" && meta.feeAmount === undefined) out.withdrawalsWithoutFeeFacts++;   // created before the route recorded the fee facts: settled without a fee, never with a guessed one
      await markOutwardPaymentUnknown({
        transactionId: tx.id, userId: tx.initiated_by ?? "", operationType: tx.transaction_type, amount: Number(tx.total_amount),
        reason: `interrupted_after_debit: ${verdict.evidence}`, providerReference: verdict.providerReference,
        extraMetadata: { account_id: meta.account_id ?? debit.account_id, interruptedRecovery: { evidence: verdict.evidence, classified: verdict.kind, attemptStatuses: (att ?? []).map(a => (a as Attempt).status), recoveredAt: now.toISOString() } },
      });
      out.markedUnknown++;
      if (verdict.kind === "unknown") continue;                                // the provider's status answer settles it (existing resolver job)
      const res = await resolveOutwardPayment({ transactionId: tx.id, verdict: verdict.kind === "confirmed" ? "success" : "failed", source: "poller", providerReference: verdict.providerReference });
      if (res.result === "completed") out.confirmed++;
      else if (res.result === "reversed") out.declinedAndReversed++;
    } catch (e) { out.errors.push(`${tx.id}: ${(e as Error).message}`); }
  }
  out.success = out.errors.length === 0;
  return out;
}

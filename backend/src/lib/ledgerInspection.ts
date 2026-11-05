import { supabase } from "./supabase";
import { recordOutcome, type OperationType, type ProductType } from "./outcomes";

// When a ledger call THROWS, the error does not say whether money moved: the database may have committed and the answer
// been lost. The ledger itself decides, never the error. Used by the transfer and withdrawal routes (bills and airtime
// use the same rule inline in routes/utilities.ts).
//   none        no expected entry exists: nothing moved, the transaction can be closed as failed
//   posted      every expected entry exists: the money moved, carry on as if the call had succeeded
//   partial     only some exist (cannot happen through the atomic functions): do not guess, flag for review
//   unreadable  the ledger could not be read: do not guess, flag for review

export type ExpectedEntry = { accountId: string; entryType: "debit" | "credit" };
export type PostedEntry = { account_id: string; entry_type: "debit" | "credit"; balance_before: number; balance_after: number };
export type LedgerInspection =
  | { state: "none" }
  | { state: "posted"; entries: PostedEntry[] }
  | { state: "partial" | "unreadable"; detail: string };

export async function inspectLedgerEntries(transactionId: string, expected: ExpectedEntry[]): Promise<LedgerInspection> {
  try {
    const { data, error } = await supabase
      .from("ledger_entries")
      .select("account_id, entry_type, balance_before, balance_after")
      .eq("transaction_id", transactionId);
    if (error) return { state: "unreadable", detail: error.message };
    const rows = (data ?? []) as PostedEntry[];
    const found = expected.map(e => rows.find(r => r.account_id === e.accountId && r.entry_type === e.entryType));
    const present = found.filter(Boolean).length;
    if (present === 0) return { state: "none" };
    if (present === expected.length) return { state: "posted", entries: found as PostedEntry[] };
    return { state: "partial", detail: `${present} of ${expected.length} expected ledger entries exist` };
  } catch (err) {
    return { state: "unreadable", detail: err instanceof Error ? err.message : "ledger read failed" };
  }
}

/**
 * Leaves the transaction pending (it is NOT failed, refunded or retried) and marks it for an operator. The reason is
 * written to the transaction itself, where the stranded-transaction job and the operations screens read it.
 */
export async function flagLedgerStateUnknown(params: {
  transactionId: string; operationType: OperationType; amount: number; accountId: string; reason: string;
  /** Defaults to daily_utilities (transfers, withdrawals); group money movements pass "group_savings". */
  product?: ProductType;
}): Promise<void> {
  const { transactionId, operationType, amount, accountId, reason } = params;
  const product = params.product ?? "daily_utilities";
  const { data } = await supabase.from("transactions").select("metadata").eq("id", transactionId).maybeSingle();
  await supabase.from("transactions").update({
    metadata: { ...((data?.metadata as Record<string, unknown> | null) ?? {}), account_id: accountId, requiresManualReview: true, manualReviewReason: reason },
    updated_at: new Date().toISOString(),
  }).eq("id", transactionId);
  await recordOutcome({
    transactionId, operationType, product, status: "pending_review", amount, happyPath: false,
    frictionType: "manual_review", requiresManualReview: true, manualReviewReason: reason,
  }).catch(err => console.error("[ledgerInspection] recordOutcome failed:", (err as Error).message));
}

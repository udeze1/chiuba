import { v4 as uuidv4 } from "uuid";
import { supabase } from "./supabase";
import { transferBetweenAccounts } from "./ledger";
import { insertIdempotentTransaction } from "./idempotency";
import { inspectLedgerEntries } from "./ledgerInspection";
import { decideMoneyOutcome, closeAsFailedUnlessMoved, flagLedgerStateUnknown } from "./moneyOutcome";
import { runChecked } from "./bookkeeping";

import { adminOrigin } from "./transactionOrigin";
// One member's refund when an admin dissolves a group.
//
// What was wrong: the route moved money with `transactionId: uuidv4()`, an id that has no row in `transactions`. ledger_entries.transaction_id is a
// foreign key into transactions, so every refund failed, and the group was dissolved anyway with the failures only listed in the response.
//
// What this does instead, using the conventions every other movement already follows:
//   1. A real `refund` transaction per member, `pending`, with a DETERMINISTIC idempotency key (group + member): a repeated or concurrent admin
//      request finds the same row instead of creating a second refund.
//   2. The existing atomic transfer primitive (guarded by the transaction-status guard: it locks the row and refuses a closed or already-paid one).
//   3. The Stage 1 rule: a thrown call is decided by the LEDGER (succeeded / failed / unknown), never by the error; failure is recorded through the
//      atomic close that re-reads the ledger; unknown is flagged and nothing is retried or released.
//   4. The transaction becomes `success` only after the money moved.
// The amount is the route's existing net-owed figure; no refund policy is defined here.

export type RefundStatus = "refunded" | "skipped_zero" | "failed" | "unknown";
export type MemberRefund = { userId: string; amount: number; status: RefundStatus; transactionId?: string; error?: string };

export const dissolutionRefundKey = (groupId: string, memberId: string) => `admin-dissolve-refund:${groupId}:${memberId}`;

export async function refundMemberOnDissolution(p: {
  groupId: string; groupName: string; memberId: string; userId: string; amount: number;
  poolAccountId: string; memberAccountId: string; adminId: string; reason: string;
}): Promise<MemberRefund> {
  const base = { userId: p.userId, amount: p.amount };
  const inserted = await insertIdempotentTransaction({
    id: uuidv4(),
    reference: `GDR-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`,
    transaction_type: "refund", ...adminOrigin(p.adminId),
    status: "pending",
    total_amount: p.amount,
    currency: "NGN",
    initiated_by: p.userId,
    idempotency_key: dissolutionRefundKey(p.groupId, p.memberId),
    metadata: { kind: "admin_dissolve_refund", group_id: p.groupId, group_name: p.groupName, member_id: p.memberId, admin_id: p.adminId, reason: p.reason, pool_account_id: p.poolAccountId, member_account_id: p.memberAccountId },
  });
  const transactionId = inserted.transaction.transactionId;
  const expected = [{ accountId: p.poolAccountId, entryType: "debit" as const }, { accountId: p.memberAccountId, entryType: "credit" as const }];

  if (inserted.isReplay) {
    const status = inserted.transaction.status;
    if (status === "success") return { ...base, status: "refunded", transactionId };
    if (status === "failed" || status === "reversed") return { ...base, status: "failed", transactionId, error: `an earlier attempt was closed as ${status}; needs manual follow-up` };
    // pending / processing: the ledger decides whether the earlier attempt moved the money
    const seen = await inspectLedgerEntries(transactionId, expected);
    if (seen.state === "posted") {
      await runChecked(() => supabase.from("transactions").update({ status: "success", updated_at: new Date().toISOString() }).eq("id", transactionId).eq("status", "pending"));
      return { ...base, status: "refunded", transactionId };
    }
    if (seen.state !== "none") return { ...base, status: "unknown", transactionId, error: `ledger ${seen.state}: ${seen.detail}` };
    // none: nothing moved yet; fall through and perform the movement (the guard refuses it if another request is, or was, moving it)
  }

  try {
    await transferBetweenAccounts({
      senderAccountId: p.poolAccountId, recipientAccountId: p.memberAccountId, transactionId, amount: p.amount,
      description: `Refund: ${p.groupName} dissolved by admin`,
    });
  } catch (err) {
    const verdict = await decideMoneyOutcome(transactionId, expected, err);
    if (verdict.kind === "unknown") {
      await flagLedgerStateUnknown({ transactionId, operationType: "transfer", product: "group_savings", amount: p.amount, accountId: p.poolAccountId, reason: `dissolution_refund_ledger_state_unknown: ${verdict.reason}` });
      return { ...base, status: "unknown", transactionId, error: verdict.reason };
    }
    if (verdict.kind === "failed") {
      const closed = await closeAsFailedUnlessMoved(transactionId);
      if (closed.kind === "moved") {
        await flagLedgerStateUnknown({ transactionId, operationType: "transfer", product: "group_savings", amount: p.amount, accountId: p.poolAccountId, reason: "dissolution_refund_moved_after_failure_verdict" });
        return { ...base, status: "unknown", transactionId, error: "the money moved after a failure verdict" };
      }
      return { ...base, status: "failed", transactionId, error: err instanceof Error ? err.message : "Refund failed" };
    }
    // verdict.kind === "succeeded": the call threw but the ledger proves the money moved; fall through
  }
  await runChecked(() => supabase.from("transactions").update({ status: "success", updated_at: new Date().toISOString() }).eq("id", transactionId).eq("status", "pending"));
  return { ...base, status: "refunded", transactionId };
}

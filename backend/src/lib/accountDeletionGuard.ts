import { supabase } from "./supabase";
import { getUserAccount } from "./groupAccounts";
import { getOutstandingDebtSummary } from "./emergencyFundDebt";

// Financial Integrity Audit finding (2026-08-05), §5 ("DELETE /auth/account
// has no balance check"): a user could permanently ban themselves and close
// their own account while it still held real money — accounts.account_status
// filters to 'active' everywhere in this codebase (getUserAccount() and
// every group/pool lookup alike), so a closed account with a balance becomes
// unreachable by every normal application code path from that point on.
// Real, stranded funds.
//
// This is the guard: every financial obligation must be completely settled
// before deletion is permitted. Read-only — never mutates anything itself.

export type FinancialObligationCheck = {
  blocked: boolean;
  reasons: string[];
};

export async function checkFinancialObligations(userId: string): Promise<FinancialObligationCheck> {
  const reasons: string[] = [];

  // 1. Positive wallet balance.
  const account = await getUserAccount(userId);
  if (account && account.balance > 0) {
    reasons.push(`Wallet balance is ₦${account.balance.toLocaleString()} — must be zero before deletion.`);
  }

  // 2. Any transaction still in flight — a deposit awaiting webhook
  // confirmation, a withdrawal held for manual review, anything not yet
  // resolved to success/failed/reversed.
  const { count: pendingCount } = await supabase
    .from("transactions")
    .select("id", { count: "exact", head: true })
    .eq("initiated_by", userId)
    .in("status", ["pending", "processing"]);
  if ((pendingCount ?? 0) > 0) {
    reasons.push(`${pendingCount} transaction(s) still in progress — must complete or fail before deletion.`);
  }

  // 3. Real money sitting in Suspense addressed to this user's own account
  // number, not yet resolved — exactly the scenario this same audit pass
  // built the Suspense flow to make visible instead of invisible. Deleting
  // (closing) the account while this is unresolved would immediately
  // recreate the same stranding problem the Suspense flow exists to solve.
  if (account) {
    const { count: suspenseCount } = await supabase
      .from("transactions")
      .select("id", { count: "exact", head: true })
      .eq("transaction_type", "suspense_credit")
      .contains("metadata", { destinationAccountNumber: account.account_number, resolutionStatus: "pending" });
    if ((suspenseCount ?? 0) > 0) {
      reasons.push(`${suspenseCount} unresolved Suspense item(s) are addressed to this account — must be resolved first.`);
    }
  }

  // 4. Active group obligations — an active membership in a live group
  // (still owes future contributions / is owed a future payout), or
  // outstanding Emergency Fund debt (a real, tracked liability to a group).
  const { data: activeMemberships } = await supabase
    .from("group_members")
    .select("group_id, groups!inner(status)")
    .eq("user_id", userId)
    .eq("status", "active")
    .in("groups.status", ["active", "forming"]);
  if (activeMemberships && activeMemberships.length > 0) {
    reasons.push(`Active membership in ${activeMemberships.length} group(s) — leave or complete rotation before deletion.`);
  }

  const debtSummary = await getOutstandingDebtSummary(userId);
  if (debtSummary.hasOutstanding) {
    reasons.push(`₦${debtSummary.totalOutstanding.toLocaleString()} outstanding Emergency Fund debt across ${debtSummary.debtCount} group(s) — must be repaid before deletion.`);
  }

  // 5. Unresolved disputes — an open chargeback case on any transaction
  // this user initiated.
  const { data: userTransactionIds } = await supabase
    .from("transactions")
    .select("id")
    .eq("initiated_by", userId);
  const txIds = (userTransactionIds ?? []).map(t => t.id);
  if (txIds.length > 0) {
    const { count: openDisputeCount } = await supabase
      .from("chargeback_cases")
      .select("id", { count: "exact", head: true })
      .eq("status", "open")
      .in("transaction_id", txIds);
    if ((openDisputeCount ?? 0) > 0) {
      reasons.push(`${openDisputeCount} open dispute(s) on your transactions — must be resolved before deletion.`);
    }
  }

  return { blocked: reasons.length > 0, reasons };
}

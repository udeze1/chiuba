import { supabase } from "./supabase";

// Pillar 4: a READ-ONLY classification of payouts that are still 'pending', from evidence only. It never retries, releases, cancels, redirects or settles anything.
// A payout is an INTERNAL ledger movement (group pool to the member's wallet); there is no provider request, so the evidence of "paid" is the ledger, never a provider answer.
//
//   ledger_posted_status_open   the ledger holds one debit on the pool and credits adding up to the payout total: the money MOVED, only the status was never closed.
//                               Safe next action: group money reconciliation records success from the ledger (conditional, idempotent); outside its window it needs a reviewed one-time run.
//   ledger_partial              ledger entries exist but do not add up to one payout: never settled automatically; an operator investigates.
//   never_moved_superseded      no ledger entry and the recipient already holds a successful payout for every completed cycle they were owed in that group: this row is a dead duplicate attempt.
//                               Safe next action: an operator closes it with a recorded reason (needs approval; nothing is owed).
//   never_moved_unresolved      no ledger entry and it is NOT proven that the recipient was paid: the member may still be owed money. The engine's resume path owns it (needs a cycle in the idempotency key);
//                               a row without that key has no automatic owner and needs an operator.
//   no_evidence                 no ledger entry and no group or recipient metadata: cannot be tied to any member or group; an operator classifies it.
export type PayoutBacklogCategory = "ledger_posted_status_open" | "ledger_partial" | "never_moved_superseded" | "never_moved_unresolved" | "no_evidence";

export type PayoutBacklogItem = {
  id: string; category: PayoutBacklogCategory; amount: number; createdAt: string; ageDays: number;
  ledgerEntries: number; hasIdempotencyKey: boolean; hasResumeOwner: boolean; recipientRestricted: boolean; groupId: string | null;
  nextAction: string;
};

type Tx = { id: string; total_amount: number; created_at: string; idempotency_key: string | null; metadata: Record<string, unknown> | null };
type Entry = { transaction_id: string; account_id: string; entry_type: string; amount: number };

/** Pure: the ledger shape of one payout (same rule as groupMoneyReconciliation.payoutLedgerState). */
export function payoutLedgerShape(tx: { total_amount: number; metadata: Record<string, unknown> | null }, rows: Array<{ account_id: string; entry_type: string; amount: number }>): "none" | "posted" | "partial" {
  if (rows.length === 0) return "none";
  const poolId = (tx.metadata ?? {}).pool_account_id as string | undefined;
  const total = Number(tx.total_amount);
  const debits = rows.filter(r => r.entry_type === "debit");
  const creditSum = rows.filter(r => r.entry_type === "credit").reduce((n, r) => n + Number(r.amount), 0);
  const poolDebit = debits.length === 1 && Number(debits[0].amount) === total && (!poolId || debits[0].account_id === poolId);
  return poolDebit && creditSum === total ? "posted" : "partial";
}

/** Pure: the category, from the ledger shape and the facts about the recipient's earlier payouts. */
export function categorisePayout(p: { shape: "none" | "posted" | "partial"; hasGroup: boolean; hasRecipient: boolean; completedCyclesOwed: number; successfulPayouts: number }): PayoutBacklogCategory {
  if (p.shape === "posted") return "ledger_posted_status_open";
  if (p.shape === "partial") return "ledger_partial";
  if (!p.hasGroup || !p.hasRecipient) return "no_evidence";
  if (p.completedCyclesOwed >= 1 && p.successfulPayouts >= p.completedCyclesOwed) return "never_moved_superseded";
  return "never_moved_unresolved";
}

const NEXT: Record<PayoutBacklogCategory, string> = {
  ledger_posted_status_open: "Money moved. Record success from the ledger through group money reconciliation (reviewed one-time run for rows older than its window). No money movement.",
  ledger_partial: "Do NOT settle automatically. An operator investigates the ledger entries against the payout.",
  never_moved_superseded: "Nothing moved and the member was paid for every completed cycle owed. An operator may close this duplicate attempt with a recorded reason (needs approval).",
  never_moved_unresolved: "Nothing moved and payment is not proven: the member may still be owed. Let the engine resume it (needs a cycle in the idempotency key) or have an operator decide; never close it as failed without evidence.",
  no_evidence: "Cannot be tied to a member or group. An operator classifies it (test fixture, orphan) before any action.",
};

export async function classifyPendingPayouts(opts: { now?: Date } = {}): Promise<{ total: number; byCategory: Record<PayoutBacklogCategory, { count: number; amount: number }>; items: PayoutBacklogItem[]; errors: string[] }> {
  const now = opts.now ?? new Date();
  const errors: string[] = [];
  const empty = () => ({ count: 0, amount: 0 });
  const byCategory: Record<PayoutBacklogCategory, { count: number; amount: number }> = { ledger_posted_status_open: empty(), ledger_partial: empty(), never_moved_superseded: empty(), never_moved_unresolved: empty(), no_evidence: empty() };
  const { data, error } = await supabase.from("transactions").select("id, total_amount, created_at, idempotency_key, metadata").eq("transaction_type", "payout").eq("status", "pending").order("created_at", { ascending: true }).limit(1000);
  if (error) return { total: 0, byCategory, items: [], errors: [`could not list pending payouts: ${error.message}`] };
  const txs = (data ?? []) as Tx[];
  const items: PayoutBacklogItem[] = [];
  for (const tx of txs) {
    const meta = (tx.metadata ?? {}) as Record<string, unknown>;
    const { data: entries, error: le } = await supabase.from("ledger_entries").select("transaction_id, account_id, entry_type, amount").eq("transaction_id", tx.id);
    if (le) { errors.push(`${tx.id}: ledger unreadable (${le.message})`); continue; }
    const shape = payoutLedgerShape(tx, (entries ?? []) as Entry[]);
    const groupId = typeof meta.group_id === "string" ? meta.group_id : null;
    const recipient = typeof meta.recipient_user_id === "string" ? meta.recipient_user_id : null;
    let owed = 0, paid = 0, restricted = false;
    if (groupId && recipient) {
      const c = await supabase.from("group_cycles").select("id", { count: "exact", head: true }).eq("group_id", groupId).eq("payout_recipient_user_id", recipient).eq("status", "completed");
      const s = await supabase.from("transactions").select("id", { count: "exact", head: true }).eq("transaction_type", "payout").eq("status", "success").contains("metadata", { group_id: groupId, recipient_user_id: recipient });
      if (c.error || s.error) { errors.push(`${tx.id}: could not read the recipient's earlier payouts`); continue; }
      owed = c.count ?? 0; paid = s.count ?? 0;
      const a = await supabase.from("accounts").select("account_status").eq("owner_id", recipient).eq("owner_type", "user");
      restricted = (a.data ?? []).some((r: { account_status: string }) => r.account_status !== "active");
    }
    const category = categorisePayout({ shape, hasGroup: !!groupId, hasRecipient: !!recipient, completedCyclesOwed: owed, successfulPayouts: paid });
    const hasKey = !!tx.idempotency_key;
    const item: PayoutBacklogItem = {
      id: tx.id, category, amount: Number(tx.total_amount), createdAt: tx.created_at, ageDays: Math.floor((now.getTime() - new Date(tx.created_at).getTime()) / 86_400_000),
      ledgerEntries: (entries ?? []).length, hasIdempotencyKey: hasKey, hasResumeOwner: /-cycle-\d+$/.test(tx.idempotency_key ?? ""), recipientRestricted: restricted, groupId,
      nextAction: restricted && category === "never_moved_unresolved" ? "The recipient's wallet is restricted: the payout is HELD by policy (never skipped or redirected); it is paid once the restriction ends. " + NEXT[category] : NEXT[category],
    };
    items.push(item); byCategory[category].count += 1; byCategory[category].amount += item.amount;
  }
  return { total: items.length, byCategory, items, errors };
}

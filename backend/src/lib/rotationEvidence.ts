import { supabase } from "./supabase";
import { evaluateRotationCompletion, type CompletionVerdict, type CompletionPayout, type UnbackedPayout } from "./rotationCompletion";
import { rotationEndCycle, type RotationInfo } from "./groupRotation";

// Loads the records the completion rule (lib/rotationCompletion.ts) judges, for
// one group's current rotation. Read-only. Shared by the payout engine, which
// completes a rotation, and by renewal, which re-verifies it before reopening the
// group, so both apply the same test to the same evidence.

export type RotationEvidenceGroup = {
  id: string;
  total_cycles_planned: number | null;
  current_member_count: number | null;
  cycle_started_at: string | null;
};

type LedgerRow = { transaction_id: string; account_id: string; entry_type: string; amount: number | string };

// A payout is evidence only if the ledger shows the money moved: a debit of the group's pool account and one or more
// credits, the credits adding up to the debit. (Where the credit landed is not asserted: a member's wallet account can be
// replaced after the fact, which would make an exact account match reject a genuine payout.)
export function ledgerBackingProblem(poolAccountId: string | undefined, entries: LedgerRow[]): string | null {
  if (entries.length === 0) return "no ledger entries";
  const debits = entries.filter(e => e.entry_type === "debit");
  const credits = entries.filter(e => e.entry_type === "credit");
  if (debits.length === 0) return "no debit";
  if (credits.length === 0) return "no credit";
  if (poolAccountId && !debits.some(d => d.account_id === poolAccountId)) return "the group's pool account was not debited";
  const sum = (rows: LedgerRow[]) => rows.reduce((t, r) => t + Number(r.amount), 0);
  if (sum(debits) !== sum(credits)) return `debits ${sum(debits)} and credits ${sum(credits)} do not balance`;
  if (sum(debits) <= 0) return "zero amount";
  return null;
}

export async function loadRotationVerdict(
  group: RotationEvidenceGroup,
  rotation: RotationInfo,
): Promise<{ verdict: CompletionVerdict; participants: string[]; plannedCycles: number } | { error: string }> {
  const plannedCycles = group.total_cycles_planned ?? group.current_member_count ?? 0;
  const endCycle = rotationEndCycle(rotation, plannedCycles);

  const [cyclesRes, membersRes, payoutsRes] = await Promise.all([
    supabase.from("group_cycles").select("cycle_number, status, migration_checkpoint_id, payout_recipient_user_id").eq("group_id", group.id).gte("cycle_number", rotation.startCycle).lte("cycle_number", endCycle),
    supabase.from("group_members").select("user_id, status, payout_collected").eq("group_id", group.id).in("status", ["active", "completed"]),
    // Payouts of THIS rotation only: from when it was activated.
    (() => {
      let q = supabase.from("transactions").select("id, metadata").eq("transaction_type", "payout").eq("status", "success").contains("metadata", { group_id: group.id });
      if (group.cycle_started_at) q = q.gte("created_at", group.cycle_started_at);
      return q;
    })(),
  ]);
  if (cyclesRes.error || membersRes.error || payoutsRes.error) {
    return { error: cyclesRes.error?.message ?? membersRes.error?.message ?? payoutsRes.error?.message ?? "unknown" };
  }

  const rawPayouts = payoutsRes.data ?? [];
  const ledgerRes = rawPayouts.length === 0
    ? { data: [] as LedgerRow[], error: null }
    : await supabase.from("ledger_entries").select("transaction_id, account_id, entry_type, amount").in("transaction_id", rawPayouts.map(t => t.id));
  if (ledgerRes.error) return { error: ledgerRes.error.message };
  const ledgerByTx = new Map<string, LedgerRow[]>();
  for (const e of (ledgerRes.data ?? []) as LedgerRow[]) ledgerByTx.set(e.transaction_id, [...(ledgerByTx.get(e.transaction_id) ?? []), e]);
  const backed: CompletionPayout[] = [];
  const unbacked: UnbackedPayout[] = [];
  for (const t of rawPayouts) {
    const meta = (t.metadata ?? {}) as Record<string, unknown>;
    const problem = ledgerBackingProblem(typeof meta.pool_account_id === "string" ? meta.pool_account_id : undefined, ledgerByTx.get(t.id) ?? []);
    if (problem) unbacked.push({ transactionId: t.id, reason: problem });
    else backed.push({ transactionId: t.id, recipientUserId: String(meta.recipient_user_id ?? "") });
  }

  const verdict = evaluateRotationCompletion({
    startCycle: rotation.startCycle,
    plannedCycles,
    cycles: (cyclesRes.data ?? []).map(c => ({ cycleNumber: c.cycle_number, status: c.status, attested: !!c.migration_checkpoint_id, recipientUserId: c.payout_recipient_user_id ?? null })),
    members: (membersRes.data ?? []).map(m => ({ userId: m.user_id, payoutCollected: m.payout_collected === true })),
    payouts: backed,
    unbackedPayouts: unbacked,
  });
  return { verdict, participants: (membersRes.data ?? []).map(m => m.user_id), plannedCycles };
}

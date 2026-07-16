import { supabase } from "./supabase";
import { getSettlementState } from "./reconciliation";

// settlement_batches existed with zero code referencing it — no writer, no
// reader, and it had no way to actually link to a transaction (no FK column
// existed until the 20260721 migration added transactions.settlement_batch_id).
// This groups a day's externally-settled transactions (deposits/withdrawals —
// the ones that actually move money across the VFD boundary, unlike internal
// P2P transfers/contributions/payouts which never leave CHiUBA) into one real
// batch row for finance/ops/banking-partner reconciliation.

const BATCHABLE_TYPES = ["deposit", "withdrawal"];

function dayRange(batchDate: string): { start: string; end: string } {
  const start = new Date(`${batchDate}T00:00:00Z`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start: start.toISOString(), end: end.toISOString() };
}

// Groups the given date's not-yet-batched, successful, externally-settled
// transactions into one settlement_batches row (creating it if needed) and
// stamps settlement_batch_id on each transaction. Idempotent — re-running
// for the same date only picks up newly-settled transactions since the last
// run, never double-counts an already-batched one.
export async function createOrUpdateSettlementBatch(batchDate: string): Promise<{ batchId: string; newlyBatched: number }> {
  const { start, end } = dayRange(batchDate);

  const { data: unbatched } = await supabase
    .from("transactions")
    .select("id, total_amount")
    .in("transaction_type", BATCHABLE_TYPES)
    .eq("status", "success")
    .is("settlement_batch_id", null)
    .gte("created_at", start)
    .lt("created_at", end);

  const { data: existingBatch } = await supabase
    .from("settlement_batches")
    .select("id, total_transactions, total_amount")
    .eq("batch_date", batchDate)
    .maybeSingle();

  let batchId = existingBatch?.id ?? null;
  if (!batchId) {
    const { data: created, error } = await supabase
      .from("settlement_batches")
      .insert({ batch_date: batchDate, status: "open", total_transactions: 0, total_amount: 0 })
      .select("id")
      .single();
    if (error || !created) throw new Error(`Failed to create settlement batch: ${error?.message}`);
    batchId = created.id;
  }

  if (!unbatched || unbatched.length === 0) return { batchId, newlyBatched: 0 };

  const newAmount = unbatched.reduce((sum, t) => sum + (t.total_amount ?? 0), 0);
  const ids = unbatched.map((t) => t.id);

  await Promise.all([
    supabase.from("transactions").update({ settlement_batch_id: batchId }).in("id", ids),
    supabase.from("settlement_batches").update({
      total_transactions: (existingBatch?.total_transactions ?? 0) + unbatched.length,
      total_amount: (existingBatch?.total_amount ?? 0) + newAmount,
      status: "processing",
    }).eq("id", batchId),
  ]);

  return { batchId, newlyBatched: unbatched.length };
}

// Finalizes a batch by checking reconciliation's own per-transaction verdict
// (settlement_states, updated by reconciliation.ts's updateSettlementStates)
// for every transaction in it — this is the actual integration point: a
// batch is only "settled" once reconciliation independently confirms every
// transaction in it is reconciled, not just because the money moved.
export async function finalizeSettlementBatch(batchDate: string): Promise<{ status: string; unreconciled: number }> {
  const { data: batch } = await supabase.from("settlement_batches").select("id").eq("batch_date", batchDate).maybeSingle();
  if (!batch) return { status: "not_found", unreconciled: 0 };

  const { data: batchTransactions } = await supabase.from("transactions").select("id").eq("settlement_batch_id", batch.id);
  if (!batchTransactions || batchTransactions.length === 0) return { status: "open", unreconciled: 0 };

  const states = await Promise.all(batchTransactions.map((t) => getSettlementState(t.id)));
  const unreconciled = states.filter((s) => !s || s.final_state !== "reconciled").length;

  const status = unreconciled === 0 ? "settled" : "failed";
  await supabase.from("settlement_batches").update({ status }).eq("id", batch.id);

  return { status, unreconciled };
}

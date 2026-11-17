import { supabase } from "./supabase";
import { runChecked } from "./bookkeeping";
import { recordOutcome, type OperationType } from "./outcomes";
import { classifyContributionTiming } from "./groupCalendar";
import { closeAsFailedUnlessMoved } from "./moneyOutcome";

// Settles group money movements whose outcome was UNKNOWN (docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md §16).
//
// WHY: a contribution, an Emergency Fund cover or an Emergency Fund repayment whose ledger call threw is left PENDING with its claim in place
// (lib/moneyOutcome.ts) instead of being failed and released, because the throw does not say whether the money moved. A process that dies between
// the movement and the status write leaves the same state. Something has to settle them, and the only thing allowed to is the immutable ledger.
//
// RULES
//   * Only a transaction that has stayed pending LONGER than the lease is considered. No statement can still commit after that long (the API's
//     statement timeout is seconds), so "no ledger entry" is then a fact, not a guess.
//   * SUCCEEDED  every expected ledger entry exists  -> the transaction is marked successful (compare-and-set from pending, so two overlapping runs
//                or a late original request record it exactly once); a contribution's cycle row is marked paid from the ledger time.
//   * FAILED     no ledger entry at all              -> marked failed (compare-and-set) and the claim released, conditional on being this
//                transaction's own claim; the member may then legitimately retry.
//   * NOT SETTLED  some but not all entries, or the ledger cannot be read -> left exactly as it is and reported as a job error (which pages).
//   * It never calls the ledger, never repeats a movement, never touches a provider and never edits an existing ledger entry.
//   * Member and group counters (contributions made, amount contributed, on-time streak) are NOT changed here: they are accumulated from values read
//     at request time and cannot be re-applied exactly once from a recovery job. A recovered contribution is therefore counted in the ledger, the
//     transaction and the cycle row but not in those counters; this is listed as a founder decision in the design document.

export const MONEY_RECONCILIATION_LEASE_MS = 10 * 60 * 1000;
/**
 * The job only settles movements that became unresolved RECENTLY. Anything older is a historical backlog (created before this job existed) that
 * must be reviewed and settled once, on purpose, rather than silently by a scheduled job on its first run: it is counted and reported
 * (`backlog`), never touched.
 */
export const MONEY_RECONCILIATION_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

// A payout has NO fixed entry count: pool debit + recipient credit, plus an Emergency Fund credit when debt was deducted from it (and no recipient
// credit at all if the debt took the whole payout). It is judged by amounts instead (payoutLedgerState below).
const EXPECTED_ENTRIES: Record<string, number> = { contribution: 3, emergency_fund_disbursement: 2, emergency_fund_repayment: 2, payout: 0 };
const OUTCOME_TYPE: Record<string, OperationType> = { contribution: "contribution", emergency_fund_disbursement: "payout", emergency_fund_repayment: "emergency_fund_repayment", payout: "payout" };

export type MoneyReconciliationResult = {
  success: boolean;
  errors: string[];
  succeeded: number;
  failed: number;
  notSettled: number;
  examined: number;
  /** Pending movements older than the window: not touched by this job. */
  backlog: number;
  /** Held payouts whose hold was lifted because the ledger proved nothing moved (the engine then pays the same transaction once). */
  released?: number;
};

type PendingTx = { id: string; transaction_type: string; total_amount: number; created_at: string; initiated_by: string | null; metadata: Record<string, unknown> | null };

async function ledgerState(transactionId: string, expected: number): Promise<{ state: "posted" | "none" | "partial" | "unreadable"; firstAt?: string; detail?: string }> {
  const { data, error } = await supabase.from("ledger_entries").select("created_at").eq("transaction_id", transactionId);
  if (error) return { state: "unreadable", detail: error.message };
  const rows = (data ?? []) as Array<{ created_at: string }>;
  if (rows.length === 0) return { state: "none" };
  if (rows.length < expected) return { state: "partial", detail: `${rows.length} of ${expected} expected ledger entries exist` };
  return { state: "posted", firstAt: rows.map(r => r.created_at).sort()[0] };
}

/**
 * A payout's ledger state, from amounts, not a count. The movement is one atomic database call, so it is either wholly posted (one debit of the full
 * amount on the group's pool account, and credits that add up to exactly that amount) or absent. Anything else is left for investigation.
 */
async function payoutLedgerState(tx: PendingTx): Promise<{ state: "posted" | "none" | "partial" | "unreadable"; firstAt?: string; detail?: string }> {
  const { data, error } = await supabase.from("ledger_entries").select("account_id, entry_type, amount, created_at").eq("transaction_id", tx.id);
  if (error) return { state: "unreadable", detail: error.message };
  const rows = (data ?? []) as Array<{ account_id: string; entry_type: string; amount: number; created_at: string }>;
  if (rows.length === 0) return { state: "none" };
  const poolId = (tx.metadata ?? {}).pool_account_id as string | undefined;
  const total = Number(tx.total_amount);
  const debits = rows.filter(r => r.entry_type === "debit");
  const creditSum = rows.filter(r => r.entry_type === "credit").reduce((n, r) => n + Number(r.amount), 0);
  const poolDebit = debits.length === 1 && Number(debits[0].amount) === total && (!poolId || debits[0].account_id === poolId);
  if (!poolDebit || creditSum !== total) {
    return { state: "partial", detail: `${rows.length} ledger entries exist but do not add up to one payout of ${total} (debit entries ${debits.length}, credits ${creditSum})` };
  }
  return { state: "posted", firstAt: rows.map(r => r.created_at).sort()[0] };
}

export async function reconcileUnresolvedGroupMoney(opts: { now?: Date; leaseMs?: number; windowMs?: number } = {}): Promise<MoneyReconciliationResult> {
  const now = opts.now ?? new Date();
  const cutoff = new Date(now.getTime() - (opts.leaseMs ?? MONEY_RECONCILIATION_LEASE_MS)).toISOString();
  const windowStart = new Date(now.getTime() - (opts.windowMs ?? MONEY_RECONCILIATION_WINDOW_MS)).toISOString();
  const result: MoneyReconciliationResult = { success: true, errors: [], succeeded: 0, failed: 0, notSettled: 0, examined: 0, backlog: 0 };
  const older = await supabase.from("transactions").select("id", { count: "exact", head: true })
    .in("transaction_type", Object.keys(EXPECTED_ENTRIES)).eq("status", "pending").lt("created_at", windowStart);
  if (!older.error) result.backlog = older.count ?? 0;
  if (result.backlog > 0) console.warn(`[MONEY_RECONCILIATION] ${result.backlog} pending group money movement(s) are older than the window and were NOT touched; they need a reviewed one-time reconciliation`);

  const { data, error } = await supabase
    .from("transactions")
    .select("id, transaction_type, total_amount, created_at, initiated_by, metadata")
    .in("transaction_type", Object.keys(EXPECTED_ENTRIES))
    .eq("status", "pending")
    .lt("created_at", cutoff)
    .gte("created_at", windowStart)
    .order("created_at", { ascending: true })
    .limit(200);
  if (error) return { ...result, success: false, errors: [`could not list unresolved group money movements: ${error.message}`] };

  for (const tx of (data ?? []) as PendingTx[]) {
    result.examined++;
    try {
      const ledger = tx.transaction_type === "payout" ? await payoutLedgerState(tx) : await ledgerState(tx.id, EXPECTED_ENTRIES[tx.transaction_type]);
      if (ledger.state === "partial" || ledger.state === "unreadable") {
        result.notSettled++;
        result.errors.push(`${tx.transaction_type} ${tx.id} NOT settled (${ledger.detail}); left pending for investigation`);
        continue;
      }
      const meta = (tx.metadata ?? {}) as Record<string, unknown>;

      if (ledger.state === "posted") {
        const marked = await supabase.from("transactions").update({ status: "success", updated_at: now.toISOString() }).eq("id", tx.id).eq("status", "pending").select("id");
        if (marked.error) { result.errors.push(`${tx.id}: could not record success: ${marked.error.message}`); continue; }
        if (!marked.data || marked.data.length === 0) continue;            // settled by the original request or another run in the meantime
        if (tx.transaction_type === "contribution") await recordContributionPaid(tx, meta, ledger.firstAt!, result);
        result.succeeded++;
        await recordOutcome({
          transactionId: tx.id, operationType: OUTCOME_TYPE[tx.transaction_type], product: "group_savings", status: "success", amount: Number(tx.total_amount),
          happyPath: false, frictionType: "retry", recoveryType: "self_recovered",
          metadata: { resolvedBy: "group_money_reconciliation", evidence: "ledger_entries", ledgerFirstEntryAt: ledger.firstAt },
        }).catch(e => console.error("[MONEY_RECONCILIATION] recordOutcome failed:", (e as Error).message));
        continue;
      }

      if (tx.transaction_type === "payout") {
        // A payout is never FAILED by this job: the member is owed it. If it is held (the engine could not tell whether the money moved) and the ledger
        // proves nothing moved after the lease, only the hold is lifted, by compare-and-set; the engine's own resume path then pays THE SAME transaction
        // on its next run (it reads the ledger first, so a late commit is never paid twice). An unheld payout needs nothing: the resume path owns it.
        if (meta.requiresManualReview === true) {
          const again = await payoutLedgerState(tx);
          if (again.state !== "none") { result.notSettled++; result.errors.push(`payout ${tx.id} was about to be released but the ledger changed meanwhile; left as is, the next run settles it`); continue; }
          const lifted = await supabase.from("transactions")
            .update({ metadata: { ...meta, requiresManualReview: false, holdReleasedBy: "group_money_reconciliation", holdReleasedAt: now.toISOString(), holdReleasedEvidence: "no ledger entry after the lease" }, updated_at: now.toISOString() })
            .eq("id", tx.id).eq("status", "pending").eq("metadata->>requiresManualReview", "true").select("id");
          if (lifted.error) { result.errors.push(`payout ${tx.id}: could not release the hold: ${lifted.error.message}`); continue; }
          if (lifted.data && lifted.data.length > 0) result.released = (result.released ?? 0) + 1;
        }
        continue;
      }

      // ledger.state === "none" and the lease has elapsed: nothing moved and nothing can still move.
      // Atomic decision: under the same row lock the guarded movements take, the ledger is read AGAIN. A delayed statement that committed since the
      // read above makes this refuse ("moved"); the transaction is then left pending and the NEXT run settles it as success from the ledger.
      const closed = await closeAsFailedUnlessMoved(tx.id);
      if (closed.kind === "error") { result.errors.push(`${tx.id}: could not record failure: ${closed.error}`); continue; }
      if (closed.kind === "moved") { result.notSettled++; result.errors.push(`${tx.transaction_type} ${tx.id} was about to be failed but its money moved meanwhile; left pending, the next run settles it from the ledger`); continue; }
      if (closed.kind === "already_closed") continue;
      const released = await releaseClaim(tx, meta);
      if (!released.ok) result.errors.push(`${tx.transaction_type} ${tx.id} marked failed but its claim could not be released: ${released.error}`);
      result.failed++;
      await recordOutcome({
        transactionId: tx.id, operationType: OUTCOME_TYPE[tx.transaction_type], product: "group_savings", status: "failed", amount: Number(tx.total_amount),
        happyPath: false, frictionType: "retry", failureReason: "system_error",
        metadata: { resolvedBy: "group_money_reconciliation", evidence: "no ledger entry after the lease", claimReleased: released.ok },
      }).catch(e => console.error("[MONEY_RECONCILIATION] recordOutcome failed:", (e as Error).message));
    } catch (e) {
      result.errors.push(`${tx.id}: ${(e as Error).message}`);
    }
  }
  result.success = result.errors.length === 0;
  return result;
}

/** Marks the contribution's cycle row paid, from the LEDGER time (when the money actually moved), only if the row is still this transaction's claim. */
async function recordContributionPaid(tx: PendingTx, meta: Record<string, unknown>, ledgerAt: string, result: MoneyReconciliationResult): Promise<void> {
  const groupId = meta.group_id as string | undefined; const cycle = meta.cycle as number | undefined;
  if (!groupId || cycle === undefined) return;
  const { data: row } = await supabase.from("group_cycle_contributions").select("id, status").eq("transaction_id", tx.id).maybeSingle();
  if (!row || !["pending", "missed"].includes(row.status as string)) return;
  const { data: cycleRow } = await supabase.from("group_cycles").select("due_date").eq("group_id", groupId).eq("cycle_number", cycle).maybeSingle();
  const status = classifyContributionTiming({ dueDate: cycleRow?.due_date ?? null, wasMissed: row.status === "missed", now: new Date(ledgerAt) });
  const written = await runChecked(() => supabase.from("group_cycle_contributions")
    .update({ status, paid_at: ledgerAt, updated_at: new Date().toISOString() }).eq("id", row.id).eq("transaction_id", tx.id).in("status", ["pending", "missed"]));
  if (!written.ok) result.errors.push(`contribution ${tx.id} recorded successful but its cycle row could not be marked paid: ${written.error}`);
}

/** Releases ONLY this transaction's own claim, never another's. */
async function releaseClaim(tx: PendingTx, meta: Record<string, unknown>): Promise<{ ok: boolean; error?: string }> {
  if (tx.transaction_type === "contribution") {
    return runChecked(() => supabase.from("group_cycle_contributions").update({ transaction_id: null, updated_at: new Date().toISOString() }).eq("transaction_id", tx.id));
  }
  if (tx.transaction_type === "emergency_fund_disbursement") {
    const ids = Array.isArray(meta.claimed_obligation_ids) ? (meta.claimed_obligation_ids as string[]) : [];
    const stamp = meta.claim_timestamp as string | undefined;
    if (ids.length === 0 || !stamp) return { ok: false, error: "the disbursement does not record which obligations it claimed (created before this was recorded); release them by hand" };
    return runChecked(() => supabase.from("group_cycle_contributions").update({ ef_coverage_claimed_at: null }).in("id", ids).eq("ef_coverage_claimed_at", stamp));
  }
  return { ok: true };       // an Emergency Fund repayment holds no claim
}

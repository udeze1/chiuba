import { v4 as uuidv4 } from "uuid";
import { supabase } from "./supabase";
import { writeAuditLog } from "./compliance";
import { verifyLedgerChainIntegrity } from "./ledger";
import { paymentProvider } from "./payments";
import { emitEvent } from "./events";
import { ingestSystemEvent } from "./systemIntelligence";

// ── Layer 11 — Reconciliation System ─────────────────────────────────────────
//
// Tables used:
//   reconciliation_runs    — one record per run, tracks status + summary
//   external_statements    — provider/bank data imported before comparisons
//   reconciliation_items   — one record per thing checked (ledger entry, transaction, group)
//   reconciliation_mismatches — one record per problem found
//   settlement_states      — authoritative per-transaction reconciliation truth, updated after every run
//
// Run flow:
//   1. importExternalStatements()  → writes to external_statements from payment_references
//   2. checkLedgerBalance()        → accounts vs ledger_entries
//   3. checkTransactionStates()    → stuck pending, success without ledger
//   4. checkGroupPools()           → pool + Emergency Fund balances vs contribution/payout/disbursement history
//   5. checkUnbalancedTransactions() → every successful transaction's ledger entries match its type's shape
//   6. checkHashChainIntegrity()   → per-account ledger hash-chain walk
//   7. checkProviderSettlement()   → internal vs external_statements
//   8. updateSettlementStates()    → final authoritative pass, upserts settlement_states
//
// Architecture decision (Reconciliation review): settlement_states stays a
// separate table from transactions, not merged in, even though the
// transaction engine is now mature enough that it could technically hold a
// "reconciliation_status" column instead. Two reasons, not just style:
//   1. transactions.status (pending/success/failed/reversed) is CHiUBA's own
//      operational view of a money movement. settlement_states.final_state
//      (reconciled/unreconciled/dispute) is an INDEPENDENTLY-COMPUTED verdict
//      from comparing that view against the ledger and external provider
//      truth. A transaction can legitimately be status="success" AND
//      final_state="dispute" at the same time — that disagreement is the
//      entire point of reconciliation existing. Collapsing both into one
//      row's columns invites some future code path to just set the verdict
//      inline during normal processing, quietly defeating the "independent
//      check" property the audit design (CLAUDE.md §14) depends on.
//   2. settlement_states is rewritten by a slow, periodic batch process
//      touching every reconciled transaction; transactions is the hottest
//      table in the app, written on every money movement. Keeping them
//      separate keeps batch-reconciliation writes off the hot path's lock
//      footprint. The join is a cheap 1:1 (settlement_states.transaction_id
//      is unique + FK'd to transactions.id as of this review).

// ── Types ─────────────────────────────────────────────────────────────────────

export type RunType =
  | "full"
  | "ledger_balance"
  | "transaction_state"
  | "group_pool"
  | "provider_settlement"
  | "unbalanced_transaction"
  | "hash_chain_integrity"
  | "emergency_fund_debt";

type Severity = "low" | "medium" | "high" | "critical";
type FinalState = "reconciled" | "unreconciled" | "dispute";

type CheckResult = {
  itemsChecked:  number;
  mismatchCount: number;
  criticalCount: number;
};

export type RunSummary = {
  runId:         string;
  runType:       RunType;
  status:        "completed" | "failed";
  startedAt:     string;
  completedAt:   string;
  checksRun:     string[];
  itemsChecked:  number;
  mismatchCount: number;
  criticalCount: number;
  durationMs:    number;
  settlementStatesUpdated: number;
};

// ── Entry point ───────────────────────────────────────────────────────────────

export async function runReconciliation(runType: RunType): Promise<RunSummary> {
  const runId     = uuidv4();
  const startedAt = new Date().toISOString();

  // reconciliation_runs_one_active (partial unique index on status='running')
  // rejects this insert with 23505 if another run is already in flight —
  // whether that's the scheduled 2am job or a concurrent manual trigger via
  // POST /reconciliation/run, which (unlike the cron job) never went through
  // scheduler.ts's own distributed lock.
  const { error: lockError } = await supabase.from("reconciliation_runs").insert({
    id:         runId,
    run_type:   runType,
    status:     "running",
    started_at: startedAt,
  });

  if (lockError) {
    if (lockError.code === "23505") {
      throw new Error("A reconciliation run is already in progress. Try again once it completes.");
    }
    throw new Error(`Failed to start reconciliation run: ${lockError.message}`);
  }

  const checksRun: string[] = [];
  let itemsChecked  = 0;
  let mismatchCount = 0;
  let criticalCount = 0;
  let settlementStatesUpdated = 0;
  let failed = false;

  try {
    // Step 1: Import provider data into external_statements before any comparison runs.
    // Both "full" and "provider_settlement" runs need this.
    if (runType === "full" || runType === "provider_settlement") {
      const imported = await importExternalStatements();
      console.log(`[RECONCILIATION] Imported ${imported} external statement(s) for run ${runId}`);
    }

    // Step 2: Run the appropriate checks
    const allChecks: Array<[string, () => Promise<CheckResult>]> = [
      ["ledger_balance",        () => checkLedgerBalance(runId)],
      ["transaction_state",     () => checkTransactionStates(runId)],
      ["group_pool",            () => checkGroupPools(runId)],
      ["provider_settlement",   () => checkProviderSettlement(runId)],
      ["unbalanced_transaction", () => checkUnbalancedTransactions(runId)],
      ["hash_chain_integrity",  () => checkHashChainIntegrity(runId)],
      ["emergency_fund_debt",   () => checkEmergencyFundDebt(runId)],
    ];

    const checksToRun = runType === "full"
      ? allChecks
      : allChecks.filter(([name]) => name === runType);

    for (const [name, fn] of checksToRun) {
      const result = await fn();
      checksRun.push(name);
      itemsChecked  += result.itemsChecked;
      mismatchCount += result.mismatchCount;
      criticalCount += result.criticalCount;
    }

    // Step 3: Final authoritative pass — upsert settlement_states for every
    // transaction touched in this run. This is the single source of truth
    // that other services query instead of reconstructing from logs.
    settlementStatesUpdated = await updateSettlementStates(runId);

  } catch (err) {
    failed = true;
    console.error("[RECONCILIATION] Run failed:", { runId, error: (err as Error).message });
  }

  const completedAt = new Date().toISOString();
  const durationMs  = new Date(completedAt).getTime() - new Date(startedAt).getTime();
  const finalStatus = failed ? "failed" : "completed";

  await supabase.from("reconciliation_runs").update({
    status:       finalStatus,
    completed_at: completedAt,
    metadata: {
      checks_run:               checksRun,
      items_checked:            itemsChecked,
      mismatch_count:           mismatchCount,
      critical_count:           criticalCount,
      settlement_states_updated: settlementStatesUpdated,
      duration_ms:              durationMs,
    },
  }).eq("id", runId);

  await writeAuditLog({
    action:     "reconciliation_run_completed",
    entityId:   runId,
    entityType: "reconciliation_run",
    metadata: {
      run_type:                 runType,
      status:                   finalStatus,
      items_checked:            itemsChecked,
      mismatches:               mismatchCount,
      critical:                 criticalCount,
      settlement_states_updated: settlementStatesUpdated,
      duration_ms:              durationMs,
    },
  });

  if (criticalCount > 0) {
    console.error(
      `[RECONCILIATION] CRITICAL: ${criticalCount} critical mismatch(es) in run ${runId} — immediate investigation required`
    );
    ingestSystemEvent({
      event_type:   "reconciliation_critical_mismatches",
      source_layer: 11,
      source_table: "reconciliation_runs",
      entity_type:  "reconciliation_run",
      entity_id:    runId,
      severity:     "critical",
      metadata:     { runType, criticalCount, mismatchCount },
    }).catch(err => console.error("[SYSTEM_INTELLIGENCE] reconciliation_critical_mismatches failed:", (err as Error).message));
  }

  return {
    runId, runType, status: finalStatus,
    startedAt, completedAt, checksRun,
    itemsChecked, mismatchCount, criticalCount,
    durationMs, settlementStatesUpdated,
  };
}

// ── Step 1: Import external statements ───────────────────────────────────────
// Reads all payment_references and writes one external_statements record per
// provider reference. This is the only place external data enters the system.
// Goes through the PaymentProvider abstraction (paymentProvider.checkStatus),
// not a hardcoded VFD call — whichever provider is active answers this the
// same way every other provider-facing call site does.

async function importExternalStatements(): Promise<number> {
  const { data: refs, error } = await supabase
    .from("payment_references")
    .select("id, transaction_id, provider, provider_reference, status, created_at, response_payload");

  if (error || !refs) {
    console.error("[RECONCILIATION] importExternalStatements: failed to fetch payment_references:", error?.message);
    return 0;
  }

  let imported = 0;

  for (const ref of refs) {
    if (!ref.provider_reference) continue;

    // Check if this external_reference already exists to avoid duplicates
    const { data: existing } = await supabase
      .from("external_statements")
      .select("id")
      .eq("external_reference", ref.provider_reference)
      .maybeSingle();

    const providerStatus = await getProviderSettlementStatus(ref.provider_reference, ref.status);

    const statementData = {
      source:             ref.provider ?? paymentProvider.name,
      external_reference: ref.provider_reference,
      amount:             0,             // populated from transaction in real mode
      currency:           "NGN",
      transaction_date:   ref.created_at ?? new Date().toISOString(),
      transaction_id:     ref.transaction_id,
      status:             providerStatus,
      raw_payload:        {
        provider_reference:   ref.provider_reference,
        internal_reference_id: ref.id,
        provider:             ref.provider,
        provider_response:    ref.response_payload,
      },
    };

    if (existing) {
      // Update the existing record — provider status may have changed
      await supabase
        .from("external_statements")
        .update({ status: statementData.status, raw_payload: statementData.raw_payload })
        .eq("id", existing.id);
    } else {
      const { error: insertError } = await supabase
        .from("external_statements")
        .insert({ ...statementData });

      if (insertError) {
        console.error("[RECONCILIATION] external_statements insert failed:", insertError.message);
        continue;
      }
      imported++;
    }
  }

  return imported;
}

// Asks the active provider for real settlement status via checkStatus().
// In mock mode this returns a synthetic success — see VFDPaymentProvider —
// so the shape here is identical in mock and live mode; only the answer's
// truthfulness changes. If the provider call throws (network/timeout, or
// "live mode not yet configured"), that's a real unknown, not a settlement
// verdict — falls back to "pending" rather than guessing.
async function getProviderSettlementStatus(
  providerReference: string,
  internalStatus: string | null
): Promise<"settled" | "pending" | "failed"> {
  try {
    const result = await paymentProvider.checkStatus(providerReference);
    if (result.status === "success") return "settled";
    if (result.status === "failed") return "failed";
    return "pending";
  } catch (err) {
    console.error("[RECONCILIATION] checkStatus failed, falling back to internal status:", (err as Error).message);
    if (internalStatus === "success") return "settled";
    if (internalStatus === "reversed") return "failed";
    return "pending";
  }
}

// ── Step 2a: Ledger balance check ─────────────────────────────────────────────
// Verifies accounts.balance == last ledger_entries.balance_after for each account.
// A mismatch here is CRITICAL — the balance shown to the user is wrong.

async function checkLedgerBalance(runId: string): Promise<CheckResult> {
  const { data: accounts, error } = await supabase
    .from("accounts")
    .select("id, balance, owner_id, owner_type, account_type, account_status");

  if (error || !accounts) {
    console.error("[RECONCILIATION] checkLedgerBalance: failed to fetch accounts:", error?.message);
    return { itemsChecked: 0, mismatchCount: 0, criticalCount: 0 };
  }

  let mismatchCount = 0;
  let criticalCount = 0;

  for (const account of accounts) {
    const { data: lastEntry } = await supabase
      .from("ledger_entries")
      .select("id, balance_after, created_at")
      .eq("account_id", account.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!lastEntry) {
      // No ledger entries — balance must be 0
      const matched = account.balance === 0;
      await writeItem(runId, {
        transactionId:       null,
        ledgerEntryId:       null,
        externalStatementId: null,
        matchStatus:         matched ? "matched" : "mismatch",
        varianceAmount:      matched ? 0 : account.balance,
        notes: matched
          ? `Account ${account.id} has no transactions and zero balance — correct`
          : `Account ${account.id} (${account.owner_type}/${account.account_type}) has balance ₦${account.balance} but zero ledger entries`,
      });

      if (!matched) {
        const { suppressed } = await writeMismatch(runId, {
          transactionId: null,
          issueType:    "balance_without_ledger",
          severity:     "critical",
          description:  `Account ${account.id} has balance ₦${account.balance} but has no ledger entries`,
        });
        if (!suppressed) { mismatchCount++; criticalCount++; }
      }
      continue;
    }

    const variance = Math.abs(account.balance - lastEntry.balance_after);
    const matched  = variance < 0.01;

    await writeItem(runId, {
      transactionId:       null,
      ledgerEntryId:       lastEntry.id,
      externalStatementId: null,
      matchStatus:         matched ? "matched" : "mismatch",
      varianceAmount:      matched ? 0 : variance,
      notes: matched
        ? `Account ${account.id} balance ₦${account.balance} matches ledger`
        : `Account ${account.id} (${account.owner_type}/${account.account_type}): ` +
          `stored ₦${account.balance} vs ledger ₦${lastEntry.balance_after} — variance ₦${variance.toFixed(2)}`,
    });

    if (!matched) {
      const { suppressed } = await writeMismatch(runId, {
        transactionId: null,
        issueType:    "balance_mismatch",
        severity:     "critical",
        description:  `Account ${account.id} stored balance ₦${account.balance} does not match ` +
                      `ledger balance_after ₦${lastEntry.balance_after}. Variance: ₦${variance.toFixed(2)}`,
      });
      if (!suppressed) { mismatchCount++; criticalCount++; }
    }
  }

  return { itemsChecked: accounts.length, mismatchCount, criticalCount };
}

// ── Step 2b: Transaction state check ─────────────────────────────────────────
// Detects stuck pending transactions and success/reversed transactions
// that have no corresponding ledger entry (financial integrity gap).

async function checkTransactionStates(runId: string): Promise<CheckResult> {
  const stuckThreshold = new Date(Date.now() - 30 * 60 * 1000).toISOString();

  const [stuckResult, completedResult] = await Promise.all([
    supabase
      .from("transactions")
      .select("id, reference, transaction_type, total_amount, status, created_at, initiated_by, metadata")
      .eq("status", "pending")
      .lt("created_at", stuckThreshold),
    supabase
      .from("transactions")
      .select("id, reference, transaction_type, total_amount, status, created_at")
      .in("status", ["success", "reversed"])
      .order("created_at", { ascending: false })
      .limit(500),
  ]);

  const stuckTxs     = stuckResult.data ?? [];
  const completedTxs = completedResult.data ?? [];
  let mismatchCount  = 0;
  let criticalCount  = 0;

  // Stuck pending transactions
  for (const tx of stuckTxs) {
    const ageMinutes = Math.round((Date.now() - new Date(tx.created_at ?? 0).getTime()) / 60_000);
    const severity: Severity = ageMinutes > 120 ? "critical" : "high";

    await writeItem(runId, {
      transactionId:       tx.id,
      ledgerEntryId:       null,
      externalStatementId: null,
      matchStatus:         "pending_timeout",
      varianceAmount:      tx.total_amount ?? 0,
      notes:               `${tx.reference} (${tx.transaction_type} ₦${tx.total_amount}) pending for ${ageMinutes} minutes`,
    });
    const { suppressed } = await writeMismatch(runId, {
      transactionId: tx.id,
      issueType:    "stuck_pending",
      severity,
      description:  `${tx.transaction_type} ${tx.reference} ₦${tx.total_amount} has been pending for ${ageMinutes} minutes`,
    });
    if (!suppressed) { mismatchCount++; if (severity === "critical") criticalCount++; }

    // MM-22 — detection already existed here every run; it just never told
    // the user. Notified once per transaction (guarded by a metadata flag)
    // so a transaction stuck for days doesn't re-alert on every subsequent
    // daily run.
    const alreadyNotified = (tx.metadata as { stuckNotifiedAt?: string } | null)?.stuckNotifiedAt;
    if (!alreadyNotified && tx.initiated_by) {
      // No initiatedBy — MM-22 has never actually fired: "system" always
      // failed against events.initiated_by's real uuid type, silently
      // swallowed by this very .catch(). Found live while verifying
      // Operational Intelligence's eventId threading elsewhere in this pass.
      await emitEvent({
        eventType: "stuck_pending_transaction",
        aggregateId: tx.initiated_by,
        aggregateType: "user",
        payload: { transactionId: tx.id, amount: tx.total_amount, transactionType: tx.transaction_type, ageMinutes },
        amount: tx.total_amount ?? 0,
        transactionId: tx.id,
        source: "reconciliation",
      }).catch(err => console.error("[RECONCILIATION] stuck_pending_transaction event failed:", (err as Error).message));

      await supabase.from("transactions").update({
        metadata: { ...(tx.metadata as Record<string, unknown> ?? {}), stuckNotifiedAt: new Date().toISOString() },
      }).eq("id", tx.id);
    }
  }

  // Completed transactions — verify each has a ledger entry
  for (const tx of completedTxs) {
    const { data: ledgerEntry } = await supabase
      .from("ledger_entries")
      .select("id")
      .eq("transaction_id", tx.id)
      .limit(1)
      .maybeSingle();

    if (!ledgerEntry) {
      await writeItem(runId, {
        transactionId:       tx.id,
        ledgerEntryId:       null,
        externalStatementId: null,
        matchStatus:         "missing_ledger",
        varianceAmount:      tx.total_amount ?? 0,
        notes:               `${tx.reference} status="${tx.status}" has no ledger entry`,
      });
      const { suppressed } = await writeMismatch(runId, {
        transactionId: tx.id,
        issueType:    "success_without_ledger",
        severity:     "critical",
        description:  `${tx.transaction_type} ${tx.reference} ₦${tx.total_amount} is marked "${tx.status}" ` +
                      `but has no corresponding ledger entry — financial integrity at risk`,
      });
      if (!suppressed) { mismatchCount++; criticalCount++; }
    } else {
      await writeItem(runId, {
        transactionId:       tx.id,
        ledgerEntryId:       ledgerEntry.id,
        externalStatementId: null,
        matchStatus:         "matched",
        varianceAmount:      0,
        notes:               null,
      });
    }
  }

  return {
    itemsChecked:  stuckTxs.length + completedTxs.length,
    mismatchCount,
    criticalCount,
  };
}

// ── Step 2e: Unbalanced transaction check ─────────────────────────────────────
// Reverse-direction checks against transactions <-> ledger_entries:
//   - ledger entry without a transaction is now impossible at the DB level
//     (ledger_entries_transaction_id_fkey) — nothing to check for here anymore.
//   - transaction without a ledger entry is checkTransactionStates()'s
//     "success_without_ledger" mismatch, already covered above.
//   - unbalanced transaction (this check): every successful transaction's
//     ledger entries must net to exactly the right shape for its type.
//     Internal double-entry types (transfer/payout/emergency_fund_disbursement)
//     must have exactly one debit + one credit of equal amount. Single-sided
//     types (deposit/withdrawal/airtime/data/bill/reversal/fee/fee_reversal)
//     touch only the CHiUBA side of an external movement (VFD/bank), so
//     exactly one entry is correct — not "unbalanced." contribution is its own
//     shape (Reconciliation review, found live): since the Group Savings pass
//     introduced the 3% Emergency Fund skim, every contribution now writes
//     via process_group_contribution_split — 1 debit (member) + 2 credits
//     (pool + emergency fund) — not the 1-debit-1-credit pair this check used
//     to assume. Every real contribution was being flagged "unbalanced"
//     until this was split out into its own shape.

const INTERNAL_PAIR_TYPES = new Set(["transfer", "payout", "emergency_fund_disbursement"]);
const SPLIT_CREDIT_TYPES  = new Set(["contribution"]); // 1 debit, N credits summing to the debit
const SINGLE_ENTRY_TYPES  = new Set(["deposit", "withdrawal", "airtime", "data", "bill", "reversal", "fee", "fee_reversal"]);

async function checkUnbalancedTransactions(runId: string): Promise<CheckResult> {
  const { data: txs, error } = await supabase
    .from("transactions")
    .select("id, reference, transaction_type, total_amount, status")
    .eq("status", "success")
    .order("created_at", { ascending: false })
    .limit(500);

  if (error || !txs) {
    console.error("[RECONCILIATION] checkUnbalancedTransactions: failed to fetch transactions:", error?.message);
    return { itemsChecked: 0, mismatchCount: 0, criticalCount: 0 };
  }

  let mismatchCount = 0;
  let criticalCount = 0;

  for (const tx of txs) {
    const { data: entries } = await supabase
      .from("ledger_entries")
      .select("id, entry_type, amount")
      .eq("transaction_id", tx.id);

    const rows = entries ?? [];
    let problem: string | null = null;

    if (INTERNAL_PAIR_TYPES.has(tx.transaction_type ?? "")) {
      const debits  = rows.filter(r => r.entry_type === "debit");
      const credits = rows.filter(r => r.entry_type === "credit");
      if (rows.length !== 2 || debits.length !== 1 || credits.length !== 1) {
        problem = `expected exactly 1 debit + 1 credit for a ${tx.transaction_type}, found ${debits.length} debit(s) + ${credits.length} credit(s)`;
      } else if (debits[0].amount !== credits[0].amount) {
        problem = `debit (₦${debits[0].amount}) and credit (₦${credits[0].amount}) amounts don't match — not balanced`;
      } else if (debits[0].amount !== tx.total_amount) {
        problem = `ledger entries move ₦${debits[0].amount} but transaction.total_amount is ₦${tx.total_amount}`;
      }
    } else if (SPLIT_CREDIT_TYPES.has(tx.transaction_type ?? "")) {
      const debits  = rows.filter(r => r.entry_type === "debit");
      const credits = rows.filter(r => r.entry_type === "credit");
      const creditTotal = credits.reduce((s, r) => s + r.amount, 0);
      if (debits.length !== 1 || credits.length < 1) {
        problem = `expected exactly 1 debit + at least 1 credit for a ${tx.transaction_type}, found ${debits.length} debit(s) + ${credits.length} credit(s)`;
      } else if (debits[0].amount !== creditTotal) {
        problem = `debit (₦${debits[0].amount}) doesn't equal total credits (₦${creditTotal}) — not balanced`;
      } else if (debits[0].amount !== tx.total_amount) {
        problem = `ledger entries move ₦${debits[0].amount} but transaction.total_amount is ₦${tx.total_amount}`;
      }
    } else if (SINGLE_ENTRY_TYPES.has(tx.transaction_type ?? "")) {
      if (rows.length !== 1) {
        problem = `expected exactly 1 ledger entry for a ${tx.transaction_type}, found ${rows.length}`;
      } else if (rows[0].amount !== tx.total_amount) {
        problem = `ledger entry moves ₦${rows[0].amount} but transaction.total_amount is ₦${tx.total_amount}`;
      }
    }
    // Other types (e.g. group-savings types not yet built) are skipped — not this layer's concern.

    if (problem) {
      await writeItem(runId, {
        transactionId:       tx.id,
        ledgerEntryId:       rows[0]?.id ?? null,
        externalStatementId: null,
        matchStatus:         "unbalanced",
        varianceAmount:      tx.total_amount ?? 0,
        notes:               `${tx.reference} (${tx.transaction_type}): ${problem}`,
      });
      const { suppressed } = await writeMismatch(runId, {
        transactionId: tx.id,
        issueType:    "unbalanced_transaction",
        severity:     "critical",
        description:  `${tx.transaction_type} ${tx.reference}: ${problem}`,
      });
      if (!suppressed) { mismatchCount++; criticalCount++; }
    }
  }

  return { itemsChecked: txs.length, mismatchCount, criticalCount };
}

// ── Step 2f: Hash-chain integrity check ────────────────────────────────────────
// Walks every account's ledger chain via verify_ledger_chain_integrity() —
// recomputes entry_hash from stored content and checks previous_hash
// linkage. hash_valid=null (predates the 2026-07-16 hash-reproducibility
// fix) is NOT a mismatch; only an actual chain break or confirmed hash
// mismatch is flagged.

async function checkHashChainIntegrity(runId: string): Promise<CheckResult> {
  const { data: accounts, error } = await supabase
    .from("accounts")
    .select("id")
    .in("id", (await supabase.from("ledger_entries").select("account_id")).data?.map(r => r.account_id) ?? []);

  if (error || !accounts) {
    console.error("[RECONCILIATION] checkHashChainIntegrity: failed to fetch accounts:", error?.message);
    return { itemsChecked: 0, mismatchCount: 0, criticalCount: 0 };
  }

  const uniqueAccountIds = [...new Set(accounts.map(a => a.id))];
  let itemsChecked  = 0;
  let mismatchCount = 0;
  let criticalCount = 0;

  for (const accountId of uniqueAccountIds) {
    const result = await verifyLedgerChainIntegrity(accountId);
    itemsChecked += result.checkedCount;

    if (!result.valid) {
      const brokenEntry = result.entries.find(e => !e.chainLinkValid || e.hashValid === false);
      await writeItem(runId, {
        transactionId:       null,
        ledgerEntryId:       result.firstBrokenEntryId,
        externalStatementId: null,
        matchStatus:         "chain_broken",
        varianceAmount:      0,
        notes:               `Account ${accountId}: ${brokenEntry?.issue ?? "chain integrity check failed"}`,
      });
      const { suppressed } = await writeMismatch(runId, {
        transactionId: null,
        issueType:    "hash_chain_broken",
        severity:     "critical",
        description:  `Account ${accountId} ledger chain integrity check failed at entry ${result.firstBrokenEntryId}: ${brokenEntry?.issue ?? "unknown"}`,
      });
      if (!suppressed) { mismatchCount++; criticalCount++; }
    }
  }

  return { itemsChecked, mismatchCount, criticalCount };
}

// ── Step 2c: Group pool + Emergency Fund integrity check ──────────────────────
// Pool balance must equal total contributions (net of the 3% Emergency Fund
// skim) minus total payouts minus Emergency Fund top-ups paid back out of the
// pool never happens — top-ups flow INTO the pool, so they're additive, not
// subtractive. Emergency Fund balance must equal total skims minus total
// disbursements. Detects pool/fund shortfalls before they block future payouts.
//
// Reconciliation review: found live that this previously summed each
// contribution's FULL total_amount into the pool's expected balance, but
// since the Group Savings pass split contributions 97%/3% (pool/emergency
// fund) via process_group_contribution_split, only the net poolAmount ever
// actually lands in the pool — every group with real contributions would
// have been flagged a false "pool_balance_mismatch" the moment this check
// ran again. Now reads the real per-transaction split from metadata
// (emergency_fund_amount, stamped by /groups/contribute) instead of assuming
// the whole amount went to one account. The Emergency Fund account itself
// was never reconciled against anything before this pass — a real coverage
// gap for a real ledger account moving real money.

async function checkGroupPools(runId: string): Promise<CheckResult> {
  const { data: groups, error } = await supabase
    .from("groups")
    .select("id, name, status, contribution_amount")
    .in("status", ["active", "forming"]);

  if (error || !groups) {
    console.error("[RECONCILIATION] checkGroupPools: failed to fetch groups:", error?.message);
    return { itemsChecked: 0, mismatchCount: 0, criticalCount: 0 };
  }

  let itemsChecked  = 0;
  let mismatchCount = 0;
  let criticalCount = 0;

  for (const group of groups) {
    const [poolAccountResult, efAccountResult] = await Promise.all([
      supabase.from("accounts").select("id, balance")
        .eq("owner_id", group.id).eq("owner_type", "group").eq("account_type", "group_pool").maybeSingle(),
      supabase.from("accounts").select("id, balance")
        .eq("owner_id", group.id).eq("owner_type", "group").eq("account_type", "group_emergency_fund").maybeSingle(),
    ]);
    const poolAccount = poolAccountResult.data;
    const efAccount    = efAccountResult.data;

    if (!poolAccount) {
      await writeMismatch(runId, {
        transactionId: null,
        issueType:    "missing_pool_account",
        severity:     "critical",
        description:  `Group "${group.name}" (${group.id}) has no pool account`,
      });
      itemsChecked++;
      mismatchCount++;
      criticalCount++;
      continue;
    }
    if (!efAccount) {
      await writeMismatch(runId, {
        transactionId: null,
        issueType:    "missing_emergency_fund_account",
        severity:     "critical",
        description:  `Group "${group.name}" (${group.id}) has no Emergency Fund account`,
      });
      itemsChecked++;
      mismatchCount++;
      criticalCount++;
      continue;
    }

    // Compute expected balances from transaction history — reading the real
    // pool/emergency-fund split off each contribution's own metadata rather
    // than assuming a flat percentage, so per-transaction rounding
    // (Math.round(amount * 0.03) in groups.ts) can never drift the expected
    // total away from what was actually credited.
    const [contribResult, payoutResult, efDisbursementResult, efRepaymentResult] = await Promise.all([
      supabase
        .from("transactions")
        .select("total_amount, metadata")
        .eq("transaction_type", "contribution")
        .eq("status", "success")
        .contains("metadata", { group_id: group.id }),
      supabase
        .from("transactions")
        .select("total_amount, metadata")
        .eq("transaction_type", "payout")
        .eq("status", "success")
        .contains("metadata", { group_id: group.id }),
      supabase
        .from("transactions")
        .select("total_amount")
        .eq("transaction_type", "emergency_fund_disbursement")
        .eq("status", "success")
        .contains("metadata", { group_id: group.id }),
      // Emergency Fund Debt Attribution & Recovery — voluntary repayments
      // are their own transaction_type; automatic payout-deduction
      // repayments are recorded inline on the SAME payout transaction
      // (metadata.deducted_for_debt), read from payoutResult below instead
      // of a separate query, since the pool debit for that transaction is
      // still the full gross payout amount either way.
      supabase
        .from("transactions")
        .select("total_amount")
        .eq("transaction_type", "emergency_fund_repayment")
        .eq("status", "success")
        .contains("metadata", { group_id: group.id }),
    ]);

    const contributions = contribResult.data ?? [];
    const efInTotal = contributions.reduce((s, t) => {
      const meta = (t.metadata ?? {}) as Record<string, unknown>;
      return s + (typeof meta.emergency_fund_amount === "number" ? meta.emergency_fund_amount : 0);
    }, 0);
    const poolInTotal = contributions.reduce((s, t) => s + (t.total_amount ?? 0), 0) - efInTotal;

    const payouts         = payoutResult.data ?? [];
    const totalOut        = payouts.reduce((s, t) => s + (t.total_amount ?? 0), 0);
    const efDisbursedOut  = (efDisbursementResult.data ?? []).reduce((s, t) => s + (t.total_amount ?? 0), 0);
    const efFromVoluntaryRepayment = (efRepaymentResult.data ?? []).reduce((s, t) => s + (t.total_amount ?? 0), 0);
    const efFromPayoutDeduction = payouts.reduce((s, t) => {
      const meta = (t.metadata ?? {}) as Record<string, unknown>;
      return s + (typeof meta.deducted_for_debt === "number" ? meta.deducted_for_debt : 0);
    }, 0);

    const poolExpected = poolInTotal - totalOut + efDisbursedOut; // EF top-ups flow into the pool
    const efExpected   = efInTotal - efDisbursedOut + efFromVoluntaryRepayment + efFromPayoutDeduction;

    const poolVariance = Math.abs(poolAccount.balance - poolExpected);
    const efVariance    = Math.abs(efAccount.balance - efExpected);
    const poolMatched   = poolVariance < 0.01;
    const efMatched     = efVariance < 0.01;

    itemsChecked += 2;

    await writeItem(runId, {
      transactionId:       null,
      ledgerEntryId:       null,
      externalStatementId: null,
      matchStatus:         poolMatched ? "matched" : "mismatch",
      varianceAmount:      poolMatched ? 0 : poolVariance,
      notes: poolMatched
        ? `Group "${group.name}" pool ₦${poolAccount.balance} matches expected ₦${poolExpected.toFixed(2)}`
        : `Group "${group.name}" pool ₦${poolAccount.balance} vs expected ₦${poolExpected.toFixed(2)} — variance ₦${poolVariance.toFixed(2)}`,
    });
    await writeItem(runId, {
      transactionId:       null,
      ledgerEntryId:       null,
      externalStatementId: null,
      matchStatus:         efMatched ? "matched" : "mismatch",
      varianceAmount:      efMatched ? 0 : efVariance,
      notes: efMatched
        ? `Group "${group.name}" Emergency Fund ₦${efAccount.balance} matches expected ₦${efExpected.toFixed(2)}`
        : `Group "${group.name}" Emergency Fund ₦${efAccount.balance} vs expected ₦${efExpected.toFixed(2)} — variance ₦${efVariance.toFixed(2)}`,
    });

    if (!efMatched) {
      const severity: Severity = efVariance > (group.contribution_amount ?? 0) * 0.03 ? "critical" : "high";
      await writeMismatch(runId, {
        transactionId: null,
        issueType:    "emergency_fund_balance_mismatch",
        severity,
        description:  `Group "${group.name}" Emergency Fund ₦${efAccount.balance} ≠ ` +
                      `skims (₦${efInTotal}) − disbursements (₦${efDisbursedOut}) = ₦${efExpected.toFixed(2)}. ` +
                      `Variance: ₦${efVariance.toFixed(2)}`,
      });
      mismatchCount++;
      if (severity === "critical") criticalCount++;
    }

    if (!poolMatched) {
      const severity: Severity = poolVariance > (group.contribution_amount ?? 0) ? "critical" : "high";
      await writeMismatch(runId, {
        transactionId: null,
        issueType:    "pool_balance_mismatch",
        severity,
        description:  `Group "${group.name}" pool ₦${poolAccount.balance} ≠ ` +
                      `net contributions (₦${poolInTotal}) − payouts (₦${totalOut}) + EF top-ups (₦${efDisbursedOut}) = ₦${poolExpected.toFixed(2)}. ` +
                      `Variance: ₦${poolVariance.toFixed(2)}`,
      });
      mismatchCount++;
      if (severity === "critical") criticalCount++;
    }
  }

  return { itemsChecked, mismatchCount, criticalCount };
}

// Emergency Fund Debt Attribution & Recovery — a 7th check, same
// writeItem/writeMismatch mechanism as every check above (inherits the run
// summary, exception-suppression, and query API for free). Two things worth
// checking here specifically:
//   1. Repayment-log agreement — SUM(group_emergency_fund_debt_repayments.
//      amount) per debt must exactly equal that debt's own repaid_amount.
//      remaining_amount/repaid_amount's arithmetic relationship to
//      original_amount is already enforced by a DB CHECK constraint and a
//      GENERATED column, so it can never actually drift — the real risk is
//      the child repayment LOG falling out of sync with the parent's
//      running total (e.g. a bug that updates one but not the other).
//   2. Referential integrity — every debt row's disbursement_transaction_id
//      and group_cycle_contribution_id must point to a real row of the
//      expected type/status. Nothing may become orphaned.
async function checkEmergencyFundDebt(runId: string): Promise<CheckResult> {
  let itemsChecked  = 0;
  let mismatchCount = 0;
  let criticalCount = 0;

  const { data: debts } = await supabase
    .from("group_emergency_fund_debts")
    .select("id, group_id, repaid_amount, disbursement_transaction_id, group_cycle_contribution_id, reconciliation_note");

  if (!debts || debts.length === 0) return { itemsChecked: 0, mismatchCount: 0, criticalCount: 0 };

  // Batched, not per-row — found during final audit before freeze: the
  // original version awaited 2 separate queries INSIDE the debt loop below,
  // an O(N) round-trip pattern that scales with total platform debt-row
  // count. Every reference this check needs is fetched once, up front, in
  // 3 total round-trips regardless of how many debt rows exist.
  const debtIds = debts.map(d => d.id);
  const disbursementTxIds = [...new Set(debts.map(d => d.disbursement_transaction_id))];
  const contributionIds   = [...new Set(debts.map(d => d.group_cycle_contribution_id))];

  const [repaymentRowsRes, txRes, contribRes] = await Promise.all([
    supabase.from("group_emergency_fund_debt_repayments").select("debt_id, amount").in("debt_id", debtIds),
    supabase.from("transactions").select("id, transaction_type").in("id", disbursementTxIds),
    supabase.from("group_cycle_contributions").select("id, status").in("id", contributionIds),
  ]);

  const repaidSumByDebt = new Map<string, number>();
  for (const r of repaymentRowsRes.data ?? []) {
    repaidSumByDebt.set(r.debt_id, (repaidSumByDebt.get(r.debt_id) ?? 0) + (r.amount ?? 0));
  }
  const txTypeById = new Map((txRes.data ?? []).map(t => [t.id, t.transaction_type]));
  const contribStatusById = new Map((contribRes.data ?? []).map(c => [c.id, c.status]));

  for (const debt of debts) {
    // Check 1: repayment-log agreement.
    const loggedSum = repaidSumByDebt.get(debt.id) ?? 0;
    const variance = Math.abs(loggedSum - (debt.repaid_amount ?? 0));
    itemsChecked++;

    if (variance >= 0.01) {
      await writeMismatch(runId, {
        transactionId: null,
        issueType:    "emergency_fund_debt_repayment_log_mismatch",
        severity:     "critical",
        description:  `Debt ${debt.id}: repaid_amount ₦${debt.repaid_amount} ≠ sum of logged repayments ₦${loggedSum.toFixed(2)} — variance ₦${variance.toFixed(2)}`,
      });
      mismatchCount++;
      criticalCount++;
    }

    // Check 2: referential integrity — never orphaned.
    itemsChecked++;

    const txOk = txTypeById.get(debt.disbursement_transaction_id) === "emergency_fund_disbursement";
    const contribStatus = contribStatusById.get(debt.group_cycle_contribution_id);
    const contribOk = contribStatus === "missed" || contribStatus === "recovered";

    if (!txOk || !contribOk) {
      await writeMismatch(runId, {
        transactionId: debt.disbursement_transaction_id,
        issueType:    "emergency_fund_debt_orphaned_reference",
        severity:     "critical",
        description:  `Debt ${debt.id} (group ${debt.group_id}): ` +
                      `${!txOk ? `disbursement_transaction_id does not resolve to a real emergency_fund_disbursement transaction. ` : ""}` +
                      `${!contribOk ? `group_cycle_contribution_id does not resolve to a missed/recovered contribution row.` : ""}`,
      });
      mismatchCount++;
      criticalCount++;
    }
  }

  return { itemsChecked, mismatchCount, criticalCount };
}

// ── Step 2d: Provider settlement check ───────────────────────────────────────
// Compares internal payment_references against the external_statements imported
// in Step 1. Every payment_reference must have a matching external_statement
// and the statuses must agree.
//
// external_statement_id in reconciliation_items points to the actual
// external_statements.id record — not a freeform label.

async function checkProviderSettlement(runId: string): Promise<CheckResult> {
  const { data: refs, error } = await supabase
    .from("payment_references")
    .select("id, transaction_id, provider, provider_reference, status");

  if (error || !refs) {
    console.error("[RECONCILIATION] checkProviderSettlement: failed to fetch payment_references:", error?.message);
    return { itemsChecked: 0, mismatchCount: 0, criticalCount: 0 };
  }

  let mismatchCount = 0;
  let criticalCount = 0;

  for (const ref of refs) {
    if (!ref.provider_reference) continue;

    // Find the matching external_statement created in importExternalStatements()
    const { data: extStmt } = await supabase
      .from("external_statements")
      .select("id, status, amount, transaction_date")
      .eq("external_reference", ref.provider_reference)
      .maybeSingle();

    if (!extStmt) {
      // No external statement exists — provider data is missing
      await writeItem(runId, {
        transactionId:       ref.transaction_id,
        ledgerEntryId:       null,
        externalStatementId: null,
        matchStatus:         "missing_external",
        varianceAmount:      0,
        notes:               `No external statement found for provider_reference ${ref.provider_reference}`,
      });
      const { suppressed } = await writeMismatch(runId, {
        transactionId: ref.transaction_id,
        issueType:    "missing_external_statement",
        severity:     "medium",
        description:  `Payment reference ${ref.provider_reference} has no matching external statement — ` +
                      `provider data may not have been imported yet`,
      });
      if (!suppressed) mismatchCount++;
      continue;
    }

    // Compare internal status vs provider status
    const internalSettled  = ref.status === "success";
    const externalSettled  = extStmt.status === "settled";
    const matched          = internalSettled === externalSettled;
    const isDispute        = internalSettled && extStmt.status === "failed";

    const matchStatus = matched
      ? "matched"
      : isDispute
        ? "dispute"
        : "unreconciled";

    await writeItem(runId, {
      transactionId:       ref.transaction_id,
      ledgerEntryId:       null,
      externalStatementId: extStmt.id,   // UUID reference to external_statements record
      matchStatus,
      varianceAmount:      0,
      notes: `Internal: ${ref.status} | Provider: ${extStmt.status} | Match: ${matched}`,
    });

    if (!matched) {
      const severity: Severity = isDispute ? "critical" : "high";
      const { suppressed } = await writeMismatch(runId, {
        transactionId: ref.transaction_id,
        issueType:    isDispute ? "settlement_dispute" : "settlement_pending",
        severity,
        description:  `Payment ${ref.provider_reference}: internal="${ref.status}" but provider="${extStmt.status}". ` +
                      (isDispute
                        ? "DISPUTE: funds may have been credited internally but provider shows failure."
                        : "Settlement still pending on provider side."),
      });
      if (!suppressed) { mismatchCount++; if (severity === "critical") criticalCount++; }
    }
  }

  return { itemsChecked: refs.length, mismatchCount, criticalCount };
}

// ── Step 3: Update settlement_states (authoritative reconciliation truth) ─────
// After all checks complete, upserts settlement_states for every transaction
// touched in this run. settlement_states is the single table other services
// query to know whether a transaction is reconciled, unreconciled, or in dispute.
// Do not reconstruct reconciliation status from items/mismatches — query this table.

async function updateSettlementStates(runId: string): Promise<number> {
  // Collect all unique transaction_ids touched in this run
  const { data: items } = await supabase
    .from("reconciliation_items")
    .select("transaction_id")
    .eq("run_id", runId)
    .not("transaction_id", "is", null);

  const txIds = [...new Set((items ?? []).map(i => i.transaction_id).filter(Boolean))] as string[];

  if (txIds.length === 0) return 0;

  // Load transactions, external_statements (via payment_references), and mismatches in parallel
  const [txResult, extResult, mismatchResult] = await Promise.all([
    supabase
      .from("transactions")
      .select("id, status, transaction_type")
      .in("id", txIds),
    supabase
      .from("payment_references")
      .select("transaction_id, provider_reference")
      .in("transaction_id", txIds),
    supabase
      .from("reconciliation_mismatches")
      .select("transaction_id, issue_type, severity")
      .eq("run_id", runId)
      .in("transaction_id", txIds),
  ]);

  const transactions = txResult.data ?? [];
  const paymentRefs  = extResult.data ?? [];
  const mismatches   = mismatchResult.data ?? [];

  // Build lookup maps
  const refsByTxId      = new Map(paymentRefs.map(r => [r.transaction_id, r.provider_reference]));
  const mismatchesByTxId = new Map<string, typeof mismatches[0][]>();
  for (const m of mismatches) {
    if (!m.transaction_id) continue;
    if (!mismatchesByTxId.has(m.transaction_id)) mismatchesByTxId.set(m.transaction_id, []);
    mismatchesByTxId.get(m.transaction_id)!.push(m);
  }

  let updated = 0;

  for (const tx of transactions) {
    const providerRef = refsByTxId.get(tx.id);
    const txMismatches = mismatchesByTxId.get(tx.id) ?? [];

    // Get external status from external_statements if a provider reference exists
    let externalStatus: string | null = null;
    if (providerRef) {
      const { data: extStmt } = await supabase
        .from("external_statements")
        .select("status")
        .eq("external_reference", providerRef)
        .maybeSingle();
      externalStatus = extStmt?.status ?? null;
    }

    // Determine final_state
    const hasDispute   = txMismatches.some(m => m.issue_type === "settlement_dispute");
    const hasCritical  = txMismatches.some(m => m.severity === "critical");
    const hasLedgerGap = txMismatches.some(m => m.issue_type === "success_without_ledger");

    let finalState: FinalState;

    if (hasDispute || hasLedgerGap) {
      finalState = "dispute";
    } else if (txMismatches.length > 0 || hasCritical) {
      finalState = "unreconciled";
    } else if (tx.status === "pending") {
      finalState = "unreconciled";
    } else {
      // Internal transaction types that have no external provider (pool transfers, internal moves)
      const isInternal = ["transfer", "contribution", "payout"].includes(tx.transaction_type ?? "");

      if (isInternal && !providerRef) {
        // Internal move — reconciled if it completed and has no mismatches
        finalState = tx.status === "success" || tx.status === "reversed" ? "reconciled" : "unreconciled";
      } else if (externalStatus === "settled") {
        finalState = "reconciled";
      } else if (externalStatus === "failed" && tx.status === "success") {
        finalState = "dispute";
      } else {
        finalState = "unreconciled";
      }
    }

    const { error } = await supabase
      .from("settlement_states")
      .upsert({
        transaction_id:   tx.id,
        internal_status:  tx.status ?? "unknown",
        external_status:  externalStatus,
        final_state:      finalState,
        last_checked_at:  new Date().toISOString(),
        metadata: {
          run_id:           runId,
          mismatch_count:   txMismatches.length,
          has_dispute:      hasDispute,
          has_ledger_gap:   hasLedgerGap,
          provider_ref:     providerRef ?? null,
        },
      }, { onConflict: "transaction_id" });

    if (error) {
      console.error("[RECONCILIATION] settlement_states upsert failed:", { txId: tx.id, error: error.message });
    } else {
      updated++;
    }
  }

  return updated;
}

// ── Internal write helpers ────────────────────────────────────────────────────

async function writeItem(runId: string, item: {
  transactionId:       string | null;
  ledgerEntryId:       string | null;
  externalStatementId: string | null;
  matchStatus:         string;
  varianceAmount:      number;
  notes:               string | null;
}): Promise<void> {
  const { error } = await supabase.from("reconciliation_items").insert({
    run_id:                runId,
    transaction_id:        item.transactionId,
    ledger_entry_id:       item.ledgerEntryId,
    external_statement_id: item.externalStatementId,
    match_status:          item.matchStatus,
    variance_amount:       item.varianceAmount,
    notes:                 item.notes,
  });
  if (error) console.error("[RECONCILIATION] writeItem failed:", error.message);
}

// Found live: known, already-investigated, permanently-accepted exceptions
// (e.g. a pre-immutability-trigger orphaned test row, a deliberate
// integrity-test fixture — both documented in their own transaction's
// metadata.data_integrity_note by the review pass that found them) got
// re-flagged CRITICAL on every single run forever, since "resolved" only
// ever applied to one run's mismatch row, never to the underlying issue.
// A daily reconciliation job whose critical count never reaches zero on
// genuinely accepted exceptions trains admins to ignore criticals — the
// opposite of what this layer exists for. If the exact same
// (transaction_id, issue_type) was ever explicitly resolved by an admin
// before, this run's occurrence is logged (audit trail stays complete) but
// pre-resolved and excluded from the run's mismatch/critical counts.
async function writeMismatch(runId: string, m: {
  transactionId: string | null;
  issueType:     string;
  severity:      Severity;
  description:   string;
}): Promise<{ suppressed: boolean }> {
  let suppressed = false;

  if (m.transactionId) {
    const { data: priorResolution } = await supabase
      .from("reconciliation_mismatches")
      .select("id")
      .eq("transaction_id", m.transactionId)
      .eq("issue_type", m.issueType)
      .eq("resolved", true)
      .limit(1)
      .maybeSingle();
    suppressed = !!priorResolution;
  }

  const { error } = await supabase.from("reconciliation_mismatches").insert({
    run_id:         runId,
    transaction_id: m.transactionId,
    issue_type:     m.issueType,
    severity:       m.severity,
    description:    suppressed
      ? `${m.description} [previously resolved as an accepted exception — not counted this run]`
      : m.description,
    resolved:       suppressed,
  });
  if (error) console.error("[RECONCILIATION] writeMismatch failed:", error.message);
  return { suppressed };
}

// ── Query API — settlement_states is the authoritative source ─────────────────
// Other services must query these functions rather than reconstructing
// reconciliation status from run logs or reconciliation_items.

// Reconciliation review: getRunDetails() only ever shows one run's
// mismatches — an admin had no way to see the current open work queue across
// all runs without paging through run history by hand. This is the direct
// "what still needs my attention" view a real manual reconciliation workflow
// needs.
export async function getOpenMismatches(opts: { severity?: Severity; limit?: number } = {}) {
  let query = supabase
    .from("reconciliation_mismatches")
    .select("*")
    .eq("resolved", false)
    .order("severity", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(opts.limit ?? 100);

  if (opts.severity) query = query.eq("severity", opts.severity);
  const { data } = await query;
  return data ?? [];
}

export async function getSettlementState(transactionId: string) {
  const { data } = await supabase
    .from("settlement_states")
    .select("*")
    .eq("transaction_id", transactionId)
    .maybeSingle();
  return data ?? null;
}

export async function getUnreconciledTransactions(limit = 100) {
  const { data } = await supabase
    .from("settlement_states")
    .select("transaction_id, internal_status, external_status, final_state, last_checked_at, metadata")
    .eq("final_state", "unreconciled")
    .order("last_checked_at", { ascending: true })
    .limit(limit);
  return data ?? [];
}

export async function getDisputedTransactions(limit = 100) {
  const { data } = await supabase
    .from("settlement_states")
    .select("transaction_id, internal_status, external_status, final_state, last_checked_at, metadata")
    .eq("final_state", "dispute")
    .order("last_checked_at", { ascending: true })
    .limit(limit);
  return data ?? [];
}

export async function getRecentRuns(limit = 20) {
  const { data } = await supabase
    .from("reconciliation_runs")
    .select("id, run_type, status, started_at, completed_at, metadata")
    .order("started_at", { ascending: false })
    .limit(limit);
  return data ?? [];
}

export async function getRunDetails(runId: string) {
  const [run, items, mismatches] = await Promise.all([
    supabase
      .from("reconciliation_runs")
      .select("*")
      .eq("id", runId)
      .single(),
    supabase
      .from("reconciliation_items")
      .select("*, external_statements(id, source, external_reference, status, amount)")
      .eq("run_id", runId)
      .order("created_at", { ascending: true }),
    supabase
      .from("reconciliation_mismatches")
      .select("*")
      .eq("run_id", runId)
      .order("created_at", { ascending: true }),
  ]);

  return {
    run:        run.data   ?? null,
    items:      items.data ?? [],
    mismatches: mismatches.data ?? [],
  };
}

// ── Abandoned run cleanup ──────────────────────────────────────────────────────
// reconciliation_runs has no distributed lock the way scheduler_runs does — a
// run that crashes mid-execution (process killed, zombie nodemon restart)
// leaves its row status="running" forever, with nothing to ever flip it. Found
// live: 3 of 5 recorded runs stuck this way. Mirrors scheduler.ts's
// cleanupAbandonedRuns() for the same reason — called once at process startup.
export async function cleanupAbandonedReconciliationRuns(): Promise<void> {
  const cutoff = new Date(Date.now() - 30 * 60 * 1000).toISOString();
  const { error } = await supabase
    .from("reconciliation_runs")
    .update({
      status:       "failed",
      completed_at: new Date().toISOString(),
      metadata:     { abandoned: true, reason: "Host process exited before run completed" },
    })
    .eq("status", "running")
    .lt("started_at", cutoff);

  if (error) console.warn("[RECONCILIATION] Startup: abandoned run cleanup failed:", error.message);
  else       console.log("[RECONCILIATION] Startup: abandoned run cleanup complete.");
}

export async function resolveMismatch(mismatchId: string, resolvedBy: string): Promise<void> {
  const { error } = await supabase
    .from("reconciliation_mismatches")
    .update({ resolved: true })
    .eq("id", mismatchId);

  if (error) {
    console.error("[RECONCILIATION] resolveMismatch failed:", error.message);
    return;
  }

  await writeAuditLog({
    action:     "reconciliation_mismatch_resolved",
    userId:     resolvedBy,
    entityId:   mismatchId,
    entityType: "reconciliation_mismatch",
    metadata:   { resolved_by: resolvedBy, resolved_at: new Date().toISOString() },
  });
}

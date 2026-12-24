import { supabase } from "./supabase";

/**
 * An error from a ledger call that carries what the database said, so a caller can tell a DEFINITIVE database refusal (PostgREST answered with a
 * PostgreSQL error code: the function ran and rolled back) from a LOST or unreadable answer (no code: a timeout, a dropped connection, a gateway
 * error), after which the money may or may not have moved. Message text is unchanged. See lib/moneyOutcome.ts.
 */
export class LedgerCallError extends Error {
  dbCode?: string;
  constructor(message: string, source?: { code?: string | null }) {
    super(message);
    this.name = "LedgerCallError";
    if (source?.code) this.dbCode = String(source.code);
  }
}

// Every balance movement in CHiUBA goes through this file.
// No code anywhere else should directly modify account balances.
// All operations delegate to Postgres RPCs so balance fetch + ledger write + balance update
// happen in a single atomic transaction with row-level locking (SELECT FOR UPDATE).

export type LedgerEntryType = "debit" | "credit";

export type LedgerResult = {
  balanceBefore: number;
  balanceAfter: number;
  entryId: string;
};

export type WriteLedgerParams = {
  accountId: string;
  transactionId: string;
  amount: number;
  description?: string;
  referenceId?: string;   // must be a UUID if provided — links to another entity
  referenceType?: string; // text label: "deposit", "withdrawal", "reversal", etc.
  metadata?: Record<string, unknown>;
  /** D-S1-02: set ONLY on the FIRST debit of a withdrawal / airtime / data / bill. The debit then goes through guarded_process_ledger_debit_first, which refuses (CG001-CG004) a transaction that is unknown, closed, held for review or has already moved money, under the transaction row lock. */
  firstMovementGuard?: boolean;
};

// Credit an account — money coming in
// Calls process_ledger_credit Postgres function (atomic: lock → ledger write → balance update)
export async function creditAccount(params: WriteLedgerParams): Promise<LedgerResult> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("process_ledger_credit", {
    p_account_id: params.accountId,
    p_transaction_id: params.transactionId,
    p_amount: params.amount,
    p_description: params.description ?? null,
    p_reference_id: params.referenceId ?? null,
    p_reference_type: params.referenceType ?? null,
    p_metadata: params.metadata ?? {},
  });

  if (error) throw new Error(`Ledger credit failed: ${error.message}`);
  if (!data || data.length === 0) throw new Error("Ledger credit returned no result");

  const row = data[0];
  return {
    balanceBefore: row.balance_before,
    balanceAfter: row.balance_after,
    entryId: row.entry_id,
  };
}

// Debit an account — money going out
// Postgres function enforces insufficient-funds check atomically
export async function debitAccount(params: WriteLedgerParams): Promise<LedgerResult> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc(params.firstMovementGuard ? "guarded_process_ledger_debit_first" : "process_ledger_debit", {
    p_account_id: params.accountId,
    p_transaction_id: params.transactionId,
    p_amount: params.amount,
    p_description: params.description ?? null,
    p_reference_id: params.referenceId ?? null,
    p_reference_type: params.referenceType ?? null,
    p_metadata: params.metadata ?? {},
  });

  if (error) {
    // Translate Postgres RAISE EXCEPTION into a clean error message
    if (error.message?.includes("Insufficient funds")) {
      throw new Error("Insufficient funds");
    }
    // keep the database's own code (CG001-CG004 from the first-debit guard, or a SQLSTATE) on the thrown error so a caller can classify it; the message is unchanged
    throw Object.assign(new Error(`Ledger debit failed: ${error.message}`), { dbCode: (error as { code?: string }).code });
  }
  if (!data || data.length === 0) throw new Error("Ledger debit returned no result");

  const row = data[0];
  return {
    balanceBefore: row.balance_before,
    balanceAfter: row.balance_after,
    entryId: row.entry_id,
  };
}

// Charges a platform fee — debits the payer, credits chiuba_operating,
// atomically (process_platform_fee_charge). See platformAccounts.ts /
// docs/archive/ACCOUNT_ARCHITECTURE_AUDIT.md for why chiuba_operating exists.
export type PlatformFeeChargeParams = {
  payerAccountId: string;
  operatingAccountId: string;
  transactionId: string;
  amount: number;
  description?: string;
};
export type PlatformFeeChargeResult = {
  payerBalanceBefore: number;
  payerBalanceAfter: number;
  operatingBalanceBefore: number;
  operatingBalanceAfter: number;
};
export async function chargePlatformFee(params: PlatformFeeChargeParams): Promise<PlatformFeeChargeResult> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("process_platform_fee_charge", {
    p_payer_account_id: params.payerAccountId,
    p_operating_account_id: params.operatingAccountId,
    p_transaction_id: params.transactionId,
    p_amount: params.amount,
    p_description: params.description ?? "Platform fee",
  });
  if (error) {
    if (error.message?.includes("Insufficient funds")) throw new Error("Insufficient funds");
    throw new Error(`Platform fee charge failed: ${error.message}`);
  }
  if (!data || data.length === 0) throw new Error("Platform fee charge returned no result");
  const row = data[0];
  return {
    payerBalanceBefore: row.payer_balance_before,
    payerBalanceAfter: row.payer_balance_after,
    operatingBalanceBefore: row.operating_balance_before,
    operatingBalanceAfter: row.operating_balance_after,
  };
}

// Reverses a previously-charged fee — the exact mirror of chargePlatformFee:
// credits the payer back, debits chiuba_operating back (allowed to go
// negative — see process_platform_fee_reversal).
export async function reversePlatformFeeCharge(params: PlatformFeeChargeParams): Promise<PlatformFeeChargeResult> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("process_platform_fee_reversal", {
    p_payer_account_id: params.payerAccountId,
    p_operating_account_id: params.operatingAccountId,
    p_transaction_id: params.transactionId,
    p_amount: params.amount,
    p_description: params.description ?? "Platform fee reversal",
  });
  if (error) throw new Error(`Platform fee reversal failed: ${error.message}`);
  if (!data || data.length === 0) throw new Error("Platform fee reversal returned no result");
  const row = data[0];
  return {
    payerBalanceBefore: row.payer_balance_before,
    payerBalanceAfter: row.payer_balance_after,
    operatingBalanceBefore: row.operating_balance_before,
    operatingBalanceAfter: row.operating_balance_after,
  };
}

// Funds a real user credit (referral reward, chargeback refund) FROM
// chiuba_operating instead of creating a one-sided credit from nowhere.
// Debits chiuba_operating (allowed to go negative — see process_platform_expense).
export type PlatformExpenseParams = {
  operatingAccountId: string;
  recipientAccountId: string;
  transactionId: string;
  amount: number;
  description?: string;
};
export type PlatformExpenseResult = {
  operatingBalanceBefore: number;
  operatingBalanceAfter: number;
  recipientBalanceBefore: number;
  recipientBalanceAfter: number;
};
export async function chargePlatformExpense(params: PlatformExpenseParams): Promise<PlatformExpenseResult> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("process_platform_expense", {
    p_operating_account_id: params.operatingAccountId,
    p_recipient_account_id: params.recipientAccountId,
    p_transaction_id: params.transactionId,
    p_amount: params.amount,
    p_description: params.description ?? "Platform expense",
  });
  if (error) throw new Error(`Platform expense failed: ${error.message}`);
  if (!data || data.length === 0) throw new Error("Platform expense returned no result");
  const row = data[0];
  return {
    operatingBalanceBefore: row.operating_balance_before,
    operatingBalanceAfter: row.operating_balance_after,
    recipientBalanceBefore: row.recipient_balance_before,
    recipientBalanceAfter: row.recipient_balance_after,
  };
}

export type TransferLedgerParams = {
  senderAccountId: string;
  recipientAccountId: string;
  transactionId: string;
  amount: number;
  description?: string;
};

export type TransferResult = {
  senderBalanceBefore: number;
  senderBalanceAfter: number;
  recipientBalanceBefore: number;
  recipientBalanceAfter: number;
};

// Transfer between two accounts — MUST be atomic
// Postgres function locks both accounts (ordered by ID to prevent deadlock),
// checks funds, writes both ledger entries, updates both balances in one transaction.
export async function transferBetweenAccounts(
  params: TransferLedgerParams
): Promise<TransferResult> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("guarded_process_wallet_transfer", {
    p_sender_account_id: params.senderAccountId,
    p_recipient_account_id: params.recipientAccountId,
    p_transaction_id: params.transactionId,
    p_amount: params.amount,
    p_description: params.description ?? "Wallet transfer",
  });

  if (error) {
    if (error.message?.includes("Insufficient funds")) {
      throw new Error("Insufficient funds");
    }
    throw new LedgerCallError(`Transfer failed: ${error.message}`, error);
  }
  if (!data || data.length === 0) throw new Error("Transfer returned no result");

  const row = data[0];
  return {
    senderBalanceBefore: row.sender_balance_before,
    senderBalanceAfter: row.sender_balance_after,
    recipientBalanceBefore: row.recipient_balance_before,
    recipientBalanceAfter: row.recipient_balance_after,
  };
}

export type SplitTransferParams = {
  senderAccountId: string;
  poolAccountId: string;
  emergencyFundAccountId: string;
  transactionId: string;
  totalAmount: number;
  poolAmount: number;
  emergencyFundAmount: number;
  description?: string;
};

export type SplitTransferResult = {
  senderBalanceBefore: number;
  senderBalanceAfter: number;
  poolBalanceBefore: number;
  poolBalanceAfter: number;
  emergencyFundBalanceBefore: number;
  emergencyFundBalanceAfter: number;
};

// One debit (member), two credits (pool + emergency fund) — atomic. Same
// deadlock-safe ordered-locking, single-transaction, hash-chained pattern as
// process_wallet_transfer, extended to 3 accounts. Used only by group
// contributions (the 3%-to-emergency-fund skim) — everything else keeps
// using transferBetweenAccounts unchanged.
export async function creditAccountsSplit(params: SplitTransferParams): Promise<SplitTransferResult> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("guarded_process_group_contribution_split", {
    p_sender_account_id: params.senderAccountId,
    p_pool_account_id: params.poolAccountId,
    p_ef_account_id: params.emergencyFundAccountId,
    p_transaction_id: params.transactionId,
    p_total_amount: params.totalAmount,
    p_pool_amount: params.poolAmount,
    p_ef_amount: params.emergencyFundAmount,
    p_description: params.description ?? "Group contribution",
  });

  if (error) {
    if (error.message?.includes("Insufficient funds")) {
      throw new Error("Insufficient funds");
    }
    throw new LedgerCallError(`Split contribution failed: ${error.message}`, error);
  }
  if (!data || data.length === 0) throw new Error("Split contribution returned no result");

  const row = data[0];
  return {
    senderBalanceBefore: row.sender_balance_before,
    senderBalanceAfter: row.sender_balance_after,
    poolBalanceBefore: row.pool_balance_before,
    poolBalanceAfter: row.pool_balance_after,
    emergencyFundBalanceBefore: row.ef_balance_before,
    emergencyFundBalanceAfter: row.ef_balance_after,
  };
}

export type PayoutWithDebtRepaymentParams = {
  poolAccountId: string;
  recipientAccountId: string;
  efAccountId: string;
  transactionId: string;
  payoutAmount: number;
  debtIds: string[]; // FIFO order (oldest cycle first) — decided by the caller
  description?: string;
};

export type PayoutWithDebtRepaymentResult = {
  poolBalanceBefore: number;
  poolBalanceAfter: number;
  recipientBalanceBefore: number;
  recipientBalanceAfter: number;
  efBalanceBefore: number;
  efBalanceAfter: number;
  recipientNetAmount: number;
  totalDeducted: number;
};

// Used only when a payout recipient has outstanding Emergency Fund debt in
// this group — one debit (pool) split into two credits (recipient's net
// amount + the deducted debt to the group's EF account), and the touched
// debt rows are updated atomically in the same Postgres transaction, so
// money moved and debt closed can never diverge. When there's no debt,
// callers keep using transferBetweenAccounts() exactly as before — this is
// additive, not a replacement.
export async function processGroupPayoutWithDebtRepayment(params: PayoutWithDebtRepaymentParams): Promise<PayoutWithDebtRepaymentResult> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("guarded_process_group_payout_with_debt_repayment", {
    p_pool_account_id: params.poolAccountId,
    p_recipient_account_id: params.recipientAccountId,
    p_ef_account_id: params.efAccountId,
    p_transaction_id: params.transactionId,
    p_payout_amount: params.payoutAmount,
    p_debt_ids: params.debtIds,
    p_description: params.description ?? "Group payout",
  });

  if (error) {
    if (error.message?.includes("Insufficient funds")) {
      throw new Error("Insufficient funds");
    }
    throw new LedgerCallError(`Payout with debt repayment failed: ${error.message}`, error);
  }
  if (!data || data.length === 0) throw new Error("Payout with debt repayment returned no result");

  const row = data[0];
  return {
    poolBalanceBefore: row.pool_balance_before,
    poolBalanceAfter: row.pool_balance_after,
    recipientBalanceBefore: row.recipient_balance_before,
    recipientBalanceAfter: row.recipient_balance_after,
    efBalanceBefore: row.ef_balance_before,
    efBalanceAfter: row.ef_balance_after,
    recipientNetAmount: row.recipient_net_amount,
    totalDeducted: row.total_deducted,
  };
}

export type VoluntaryDebtRepaymentParams = {
  memberAccountId: string;
  efAccountId: string;
  transactionId: string;
  debtId: string;
  amount: number;
  description?: string;
};

export type VoluntaryDebtRepaymentResult = {
  memberBalanceBefore: number;
  memberBalanceAfter: number;
  efBalanceBefore: number;
  efBalanceAfter: number;
  appliedAmount: number; // may be less than the requested amount if the debt needed less
  debtRemainingAfter: number;
  debtStatusAfter: "partially_repaid" | "repaid";
};

// Member wallet -> this group's EF account, member-initiated only. Applies
// at most the debt's remaining balance even if the member offers more —
// callers surface appliedAmount back to the UI so it can show "we only
// needed ₦X of the ₦Y offered."
export async function processVoluntaryDebtRepayment(params: VoluntaryDebtRepaymentParams): Promise<VoluntaryDebtRepaymentResult> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("guarded_process_emergency_fund_debt_voluntary_repayment", {
    p_member_account_id: params.memberAccountId,
    p_ef_account_id: params.efAccountId,
    p_transaction_id: params.transactionId,
    p_debt_id: params.debtId,
    p_amount: params.amount,
    p_description: params.description ?? "Emergency Fund debt repayment",
  });

  if (error) {
    if (error.message?.includes("Insufficient funds")) {
      throw new Error("Insufficient funds");
    }
    if (error.message?.includes("Debt already fully repaid")) {
      throw new Error("Debt already fully repaid");
    }
    throw new LedgerCallError(`Voluntary debt repayment failed: ${error.message}`, error);
  }
  if (!data || data.length === 0) throw new Error("Voluntary debt repayment returned no result");

  const row = data[0];
  return {
    memberBalanceBefore: row.member_balance_before,
    memberBalanceAfter: row.member_balance_after,
    efBalanceBefore: row.ef_balance_before,
    efBalanceAfter: row.ef_balance_after,
    appliedAmount: row.applied_amount,
    debtRemainingAfter: row.debt_remaining_after,
    debtStatusAfter: row.debt_status_after,
  };
}

export type LedgerChainEntryResult = {
  entryId: string;
  createdAt: string;
  chainLinkValid: boolean;
  hashValid: boolean | null; // null = predates the hash-reproducibility fix, not verifiable
  issue: string | null;
};

export type LedgerChainVerification = {
  accountId: string;
  checkedCount: number;
  valid: boolean; // false only on an actual chain break or a confirmed hash mismatch — never on "unverifiable"
  firstBrokenEntryId: string | null;
  entries: LedgerChainEntryResult[];
};

// Verifies one account's ledger chain: recomputes entry_hash from stored row
// content (server-side, in Postgres — see verify_ledger_chain_integrity for
// why) and checks previous_hash linkage. Mirrors events.ts's
// verifyChainIntegrity, extended to catch content tampering, not just gaps.
export async function verifyLedgerChainIntegrity(accountId: string): Promise<LedgerChainVerification> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("verify_ledger_chain_integrity", {
    p_account_id: accountId,
  });

  if (error) throw new Error(`Ledger chain verification failed: ${error.message}`);

  const entries: LedgerChainEntryResult[] = (data ?? []).map((row: {
    entry_id: string; entry_created_at: string; chain_link_valid: boolean;
    hash_valid: boolean | null; issue: string | null;
  }) => ({
    entryId: row.entry_id,
    createdAt: row.entry_created_at,
    chainLinkValid: row.chain_link_valid,
    hashValid: row.hash_valid,
    issue: row.issue,
  }));

  const firstBroken = entries.find(e => !e.chainLinkValid || e.hashValid === false);

  return {
    accountId,
    checkedCount: entries.length,
    valid: !firstBroken,
    firstBrokenEntryId: firstBroken?.entryId ?? null,
    entries,
  };
}

// ── Transaction-status guard (supabase/migrations/20261031130000_transaction_status_guard.sql) ──────────────────────────────────────────────
// The four one-shot movements above now call guarded_* wrappers: in the SAME database transaction as the movement, the transaction row is locked
// and must still be open (pending/processing), not held for manual review, and have no ledger entry yet. A delayed or repeated request therefore
// cannot move money after the transaction was failed, closed or already paid. Refusals carry SQLSTATE CG001 (not found), CG002 (not open),
// CG003 (held for manual review: treated as UNKNOWN by lib/moneyOutcome.ts) and CG004 (already moved: the ledger then shows it as posted).
export type FailIfNoLedgerResult = "failed" | "has_ledger" | "not_pending";

/** Closes a transaction as failed ONLY if, under the same row lock the guarded movements take, it is still pending and has no ledger entry. */
export async function failTransactionIfNoLedger(transactionId: string): Promise<FailIfNoLedgerResult> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("reconcile_fail_transaction_if_no_ledger", { p_transaction_id: transactionId });
  if (error) throw new LedgerCallError(`Could not close the transaction: ${error.message}`, error);
  if (data !== "failed" && data !== "has_ledger" && data !== "not_pending") throw new LedgerCallError(`Unexpected answer closing a transaction: ${String(data)}`);
  return data;
}

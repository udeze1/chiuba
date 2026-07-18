import { supabase } from "./supabase";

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
  const { data, error } = await (supabase as any).rpc("process_ledger_debit", {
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
    throw new Error(`Ledger debit failed: ${error.message}`);
  }
  if (!data || data.length === 0) throw new Error("Ledger debit returned no result");

  const row = data[0];
  return {
    balanceBefore: row.balance_before,
    balanceAfter: row.balance_after,
    entryId: row.entry_id,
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
  const { data, error } = await (supabase as any).rpc("process_wallet_transfer", {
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
    throw new Error(`Transfer failed: ${error.message}`);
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
  const { data, error } = await (supabase as any).rpc("process_group_contribution_split", {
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
    throw new Error(`Split contribution failed: ${error.message}`);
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

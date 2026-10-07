import { supabase } from "./supabase";

// Shared by the interactive Transaction History screen and (later) statement
// PDF/CSV generation — both must show identical data for the same range, so
// the classification and fetch logic lives in exactly one place.

export type StatementCategory =
  | "transfers" | "group_savings" | "bills_utilities" | "airtime_data"
  | "deposits" | "withdrawals" | "interest" | "charges_fees" | "other";

export type StatementStatus = "successful" | "pending" | "failed" | "reversed";

export type StatementEntry = {
  id: string;
  transactionId: string;
  reference: string | null;
  entryType: "debit" | "credit" | null; // null when nothing ever moved (pending/failed)
  category: StatementCategory;
  status: StatementStatus;
  amount: number;
  feeAmount: number;
  balanceAfter: number | null;
  description: string;
  counterparty: string | null;
  channel: string;
  createdAt: string;
};

const CHANNEL = "CHiUBA Mobile App";

function classifyCategory(transactionType: string | null): StatementCategory {
  switch (transactionType) {
    case "transfer": return "transfers";
    case "contribution":
    case "payout": return "group_savings";
    case "bill": return "bills_utilities";
    case "airtime":
    case "data": return "airtime_data";
    case "deposit": return "deposits";
    case "withdrawal": return "withdrawals";
    case "interest": return "interest";
    case "fee":
    case "charge": return "charges_fees";
    default: return "other";
  }
}

// Read-time only relabeling — the ledger's stored description for a P2P
// transfer is written once and shared by both legs ("Transfer to
// <recipient>"), correct for the sender but wrong for the recipient. Never
// rewritten in the ledger itself, just relabeled here for display.
function describeEntry(rawDescription: string | null, transactionType: string | null, isCredit: boolean, txMetadata: Record<string, unknown> | null): string {
  if (transactionType === "transfer" && isCredit) {
    const sender = txMetadata?.sender_account_number;
    return sender ? `Received from ${sender}` : "Transfer received";
  }
  return rawDescription ?? "Transaction";
}

function counterpartyFor(transactionType: string | null, isCredit: boolean, txMetadata: Record<string, unknown> | null): string | null {
  // Airtime/data: the recipient is the phone number the top-up went to.
  if (transactionType === "airtime" || transactionType === "data") {
    return typeof txMetadata?.phone === "string" ? txMetadata.phone : null;
  }
  if (transactionType !== "transfer") return null;
  const value = isCredit ? txMetadata?.sender_account_number : txMetadata?.recipient_account_number;
  return typeof value === "string" ? value : null;
}

// A pending/failed attempt never reached the ledger, so there is no ledger
// description to show. Rebuild the wording the purchase routes write from the
// transaction's own metadata instead of a bare "Transaction".
function describeAttempt(transactionType: string | null, amount: number, md: Record<string, unknown> | null): string {
  if (typeof md?.description === "string") return md.description;
  const phone = typeof md?.phone === "string" ? md.phone : null;
  const network = typeof md?.network === "string" ? ` (${md.network})` : "";
  if (transactionType === "airtime" && phone) return `Airtime ₦${amount} → ${phone}${network}`;
  if (transactionType === "data" && phone) {
    const plan = typeof md?.planName === "string" ? md.planName : "Data";
    return `Data ${plan} → ${phone}${network}`;
  }
  return "Transaction";
}

export async function getAccountCreatedAt(accountId: string): Promise<string | null> {
  const { data } = await supabase.from("accounts").select("created_at").eq("id", accountId).maybeSingle();
  return data?.created_at ?? null;
}

export type FetchStatementParams = {
  accountId: string;
  userId: string;
  startDate: string; // ISO, inclusive
  endDate: string;   // ISO, exclusive
  category?: StatementCategory | "all";
  status?: StatementStatus | "all";
};

// Reads EVERY row of a query, one page at a time. A statement is a financial
// record: it must never be silently cut off at an arbitrary row count (the
// earlier fixed limits dropped rows from busy accounts and long date ranges
// without any sign to the customer). A stable (created_at, id) order keeps
// pages from skipping or repeating rows that share a timestamp.
const PAGE_SIZE = 1000;
export async function readAllPages<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await page(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`Statement read failed: ${error.message}`);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE_SIZE) return rows;
  }
}

export async function fetchStatementEntries(params: FetchStatementParams): Promise<StatementEntry[]> {
  const { accountId, userId, startDate, endDate, category = "all", status = "all" } = params;

  const entries: StatementEntry[] = [];

  // ── Completed movements: sourced from the ledger (successful + reversed) ──
  if (status === "all" || status === "successful" || status === "reversed") {
    const ledgerRows = await readAllPages((from, to) => supabase
      .from("ledger_entries")
      .select("id, entry_type, amount, fee_amount, balance_after, description, created_at, transaction_id, reference_id, reference_type, metadata")
      .eq("account_id", accountId)
      .gte("created_at", startDate)
      .lt("created_at", endDate)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to));

    // A reversal's own transaction_id points at nothing in `transactions` (it's
    // a freshly-minted id passed to creditAccount for the compensating entry
    // only) — the ORIGINAL transaction it's reversing is reference_id instead.
    const lookupId = (r: { transaction_id: string; reference_id: string | null; reference_type: string | null }) =>
      r.reference_type === "reversal" && r.reference_id ? r.reference_id : r.transaction_id;

    const txIds = [...new Set(ledgerRows.map(lookupId))];
    // Chunked: hundreds of ids in one .in() would exceed the request URL limit.
    type TxRow = { id: string; transaction_type: string; reference: string | null; status: string | null; metadata: unknown };
    const txRows: TxRow[] = [];
    for (let i = 0; i < txIds.length; i += 200) {
      const { data, error } = await supabase.from("transactions").select("id, transaction_type, reference, status, metadata").in("id", txIds.slice(i, i + 200));
      if (error) throw new Error(`Statement read failed: ${error.message}`);
      txRows.push(...((data ?? []) as TxRow[]));
    }
    const txById = new Map(txRows.map((t) => [t.id, t]));

    for (const row of ledgerRows) {
      const tx = txById.get(lookupId(row));
      const txMetadata = (tx?.metadata as Record<string, unknown> | null) ?? null;
      const transactionType = tx?.transaction_type ?? null;
      const isCredit = row.entry_type === "credit";
      // An airtime/data purchase whose provider call failed is debited and then
      // reversed: the original debit line belongs to a purchase that did NOT
      // happen, so it reads "Reversed" like its compensating credit, not
      // "Successful". Scoped to airtime/data; other types are unchanged.
      const purchaseWasReversed = (transactionType === "airtime" || transactionType === "data") && tx?.status === "reversed";
      const entryStatus: StatementStatus = row.reference_type === "reversal" || purchaseWasReversed ? "reversed" : "successful";
      const entryCategory = classifyCategory(transactionType);

      if (category !== "all" && entryCategory !== category) continue;
      if (status !== "all" && status !== entryStatus) continue;

      entries.push({
        id: row.id,
        transactionId: row.transaction_id,
        reference: tx?.reference ?? null,
        entryType: row.entry_type as "debit" | "credit",
        category: entryCategory,
        status: entryStatus,
        amount: row.amount,
        feeAmount: row.fee_amount ?? 0,
        balanceAfter: row.balance_after,
        description: describeEntry(row.description, transactionType, isCredit, txMetadata),
        counterparty: counterpartyFor(transactionType, isCredit, txMetadata),
        channel: CHANNEL,
        createdAt: row.created_at ?? new Date().toISOString(),
      });
    }
  }

  // ── Attempts that never moved money: pending/processing/failed transactions.
  // These never touch the ledger, so they only exist in `transactions`. Scoped
  // by initiated_by — the one known gap is a group payout that stalls before
  // ever crediting the recipient, which would show under the initiator
  // (group leader) rather than the recipient, since no ledger entry exists yet
  // to anchor it to the recipient's account.
  if (status === "all" || status === "pending" || status === "failed") {
    const wantedStatuses = status === "all" ? ["pending", "processing", "failed"] : status === "pending" ? ["pending", "processing"] : ["failed"];
    const pendingRows = await readAllPages((from, to) => supabase
      .from("transactions")
      .select("id, transaction_type, reference, status, total_amount, metadata, created_at")
      .eq("initiated_by", userId)
      .in("status", wantedStatuses)
      .gte("created_at", startDate)
      .lt("created_at", endDate)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to));

    for (const row of pendingRows) {
      const entryCategory = classifyCategory(row.transaction_type);
      if (category !== "all" && entryCategory !== category) continue;

      const entryStatus: StatementStatus = row.status === "failed" ? "failed" : "pending";
      if (status !== "all" && status !== entryStatus) continue;

      entries.push({
        id: row.id,
        transactionId: row.id,
        reference: row.reference,
        entryType: null,
        category: entryCategory,
        status: entryStatus,
        amount: row.total_amount,
        feeAmount: 0,
        balanceAfter: null,
        description: describeAttempt(row.transaction_type, row.total_amount, row.metadata as Record<string, unknown> | null),
        counterparty: entryCategory === "airtime_data" ? counterpartyFor(row.transaction_type, false, row.metadata as Record<string, unknown> | null) : null,
        channel: CHANNEL,
        createdAt: row.created_at ?? new Date().toISOString(),
      });
    }
  }

  entries.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return entries;
}

export function summarize(entries: StatementEntry[]) {
  return entries.reduce(
    (acc, e) => {
      if (e.entryType === "credit") acc.totalIn += e.amount;
      else if (e.entryType === "debit") acc.totalOut += e.amount;
      acc.count += 1;
      return acc;
    },
    { totalIn: 0, totalOut: 0, count: 0 }
  );
}

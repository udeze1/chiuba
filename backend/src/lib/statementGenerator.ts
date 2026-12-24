import PDFDocument from "pdfkit";
import { supabase } from "./supabase";
import { fetchStatementEntries, fetchPeriodBalances, watDayStart, watDayEndExclusive, type StatementCategory } from "./statementData";
import { encryptBuffer } from "./statementEncryption";

export type StatementRequestRow = {
  id: string;
  user_id: string;
  account_id: string;
  start_date: string;
  end_date: string;
  category: string;
  format: "pdf" | "csv";
  include_balance: boolean;
  include_address: boolean;
};

function formatNaira(value: number): string {
  return `NGN ${value.toLocaleString("en-NG", { minimumFractionDigits: 2 })}`;
}

const STATUS_LABEL: Record<string, string> = { successful: "Completed", pending: "Processing", failed: "Failed", reversed: "Refunded" };

export async function buildPdf(params: {
  accountNumber: string;
  fullName: string;
  address: string | null;
  /** The wallet's balance now (only when the customer asked for it), always shown apart from the period balances. */
  currentBalance: { amount: number; asOf: string } | null;
  openingBalance: number;
  closingBalance: number;
  periodLabel: string;
  entries: Awaited<ReturnType<typeof fetchStatementEntries>>;
  summary: { totalIn: number; totalOut: number; count: number };
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: "A4" });
    const chunks: Buffer[] = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    doc.fillColor("#07B33B").fontSize(20).font("Helvetica-Bold").text("CHiUBA", { continued: false });
    doc.fillColor("#1F2937").fontSize(14).font("Helvetica-Bold").text("Account Statement", { paragraphGap: 8 });
    doc.fontSize(10).font("Helvetica").fillColor("#6B7280");
    doc.text(`Account Holder: ${params.fullName}`);
    doc.text(`Account Number: ${params.accountNumber}`);
    doc.text(`Statement Period: ${params.periodLabel}`);
    doc.text(`Opening Balance: ${formatNaira(params.openingBalance)}`);
    doc.text(`Closing Balance: ${formatNaira(params.closingBalance)}`);
    if (params.currentBalance) doc.text(`Current Balance (as of ${new Date(params.currentBalance.asOf).toLocaleString("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" })} WAT): ${formatNaira(params.currentBalance.amount)}`);
    if (params.address) doc.text(`Address: ${params.address}`);
    doc.moveDown(1);

    doc.fillColor("#0B5D2A").font("Helvetica-Bold").fontSize(11);
    doc.text(`Money In: ${formatNaira(params.summary.totalIn)}    Money Out: ${formatNaira(params.summary.totalOut)}    Transactions: ${params.summary.count}`);
    doc.moveDown(1);

    const colX = { date: 40, desc: 120, category: 300, amount: 400, balance: 480 };
    doc.fontSize(9).font("Helvetica-Bold").fillColor("#1F2937");
    doc.text("Date", colX.date, doc.y, { continued: false });
    doc.text("Description", colX.desc, doc.y - doc.currentLineHeight());
    doc.text("Category", colX.category, doc.y - doc.currentLineHeight());
    doc.text("Amount", colX.amount, doc.y - doc.currentLineHeight());
    doc.text("Balance", colX.balance, doc.y - doc.currentLineHeight());
    doc.moveDown(0.5);
    doc.moveTo(40, doc.y).lineTo(555, doc.y).strokeColor("#D4F0DD").stroke();
    doc.moveDown(0.3);

    doc.font("Helvetica").fontSize(8.5);
    for (const entry of params.entries) {
      const isCredit = entry.entryType === "credit";
      const sign = entry.entryType === null ? "" : isCredit ? "+" : "-";
      // Second line under the description: the status (when it is not a plain
      // success) and the reference — so a failed, pending or reversed row can
      // never be mistaken for a completed one, and every row is traceable.
      const meta = [entry.status !== "successful" ? STATUS_LABEL[entry.status] : null, entry.reference ? `Ref ${entry.reference}` : null]
        .filter(Boolean).join(" · ");
      const descHeight = doc.heightOfString(entry.description, { width: 175 });
      const metaHeight = meta ? doc.heightOfString(meta, { width: 175 }) : 0;
      const rowHeight = Math.max(descHeight + metaHeight, doc.currentLineHeight()) + 8;
      if (doc.y + rowHeight > 790) doc.addPage();
      const y = doc.y;
      doc.fillColor("#1F2937").text(new Date(entry.createdAt).toLocaleDateString("en-NG", { timeZone: "Africa/Lagos" }), colX.date, y, { width: 75 });
      doc.text(entry.description, colX.desc, y, { width: 175 });
      if (meta) doc.fillColor(entry.status === "successful" ? "#6B7280" : "#B45309").fontSize(7.5).text(meta, colX.desc, y + descHeight, { width: 175 }).fontSize(8.5);
      doc.fillColor("#1F2937").text(entry.category.replace("_", " "), colX.category, y, { width: 95 });
      doc.fillColor(isCredit ? "#07B33B" : "#1F2937").text(`${sign}${formatNaira(entry.amount)}`, colX.amount, y, { width: 75 });
      doc.fillColor("#6B7280").text(entry.balanceAfter !== null ? formatNaira(entry.balanceAfter) : "-", colX.balance, y, { width: 75 });
      doc.x = 40;
      doc.y = y + rowHeight;
    }

    doc.end();
  });
}

export function buildCsv(
  entries: Awaited<ReturnType<typeof fetchStatementEntries>>,
  balances?: { openingBalance: number; closingBalance: number; start: string; end: string },
): Buffer {
  // A cell that starts with = + - or @ is run as a formula by spreadsheet programs, even inside quotes. Descriptions can
  // contain text written by other users (a transfer note, a name), so such a cell is prefixed with an apostrophe.
  const escape = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? "'" + v : v).replace(/"/g, '""')}"`;
  // "Fee Charged" is the fee that was charged on that payment; the fee is ALSO its own line (category charges_fees), so
  // it is already inside the Debit total and must not be added again.
  const header = ["Date", "Description", "Category", "Status", "Reference", "Debit", "Credit", "Fee Charged", "Balance After"].join(",");
  const rows = entries.map((e) => {
    const debit = e.entryType === "debit" ? e.amount.toFixed(2) : "";
    const credit = e.entryType === "credit" ? e.amount.toFixed(2) : "";
    return [
      new Date(e.createdAt).toISOString(),
      escape(e.description),
      e.category,
      e.status,
      e.reference ? (/^[=+\-@\t\r]/.test(e.reference) ? "'" : "") + e.reference.replace(/[",\r\n]/g, " ") : "",
      debit,
      credit,
      e.feeAmount.toFixed(2),
      e.balanceAfter !== null ? e.balanceAfter.toFixed(2) : "",
    ].join(",");
  });
  // Opening and closing balance rows bracket the period (newest first: closing on top, opening at the bottom).
  const balanceRow = (label: string, at: string, amount: number) => [at, escape(label), "balance", "", "", "", "", "", amount.toFixed(2)].join(",");
  const lines = balances
    ? [header, balanceRow("Closing balance", balances.end, balances.closingBalance), ...rows, balanceRow("Opening balance", balances.start, balances.openingBalance)]
    : [header, ...rows];
  return Buffer.from(lines.join("\n"), "utf-8");
}

// Full pipeline: fetch -> render -> encrypt -> upload -> mark row completed.
// Throws on any failure — caller (the scheduler job) is responsible for
// catching and marking the request 'failed' with the error message.
export async function generateAndStoreStatement(request: StatementRequestRow): Promise<{ filePath: string; iv: string; expiresAt: string }> {
  const [{ data: account }, { data: profile }] = await Promise.all([
    supabase.from("accounts").select("account_number, balance").eq("id", request.account_id).single(),
    supabase.from("profiles").select("full_name, address").eq("user_id", request.user_id).maybeSingle(),
  ]);
  if (!account) throw new Error("Account not found for statement request");

  // The requested dates are Nigerian calendar days (WAT), from the start of the first day to the end of the last.
  const startDate = watDayStart(request.start_date);
  const endDateExclusive = watDayEndExclusive(request.end_date);

  const entries = await fetchStatementEntries({
    accountId: request.account_id,
    userId: request.user_id,
    startDate,
    endDate: endDateExclusive,
    category: (request.category as StatementCategory | "all") ?? "all",
    status: "all",
  });

  const balances = await fetchPeriodBalances({ accountId: request.account_id, startDate, endDate: endDateExclusive });
  const summary = entries.reduce(
    (acc, e) => {
      if (e.entryType === "credit") acc.totalIn += e.amount;
      else if (e.entryType === "debit") acc.totalOut += e.amount;
      acc.count += 1;
      return acc;
    },
    { totalIn: 0, totalOut: 0, count: 0 }
  );

  const periodLabel = `${new Date(request.start_date).toLocaleDateString("en-NG", { dateStyle: "medium", timeZone: "Africa/Lagos" })} - ${new Date(request.end_date).toLocaleDateString("en-NG", { dateStyle: "medium", timeZone: "Africa/Lagos" })}`;

  const fileBuffer = request.format === "pdf"
    ? await buildPdf({
        accountNumber: account.account_number,
        fullName: profile?.full_name ?? "CHiUBA User",
        address: request.include_address ? (profile?.address ?? null) : null,
        currentBalance: request.include_balance ? { amount: account.balance, asOf: new Date().toISOString() } : null,
        openingBalance: balances.openingBalance,
        closingBalance: balances.closingBalance,
        periodLabel,
        entries,
        summary,
      })
    : buildCsv(entries, { ...balances, start: startDate, end: new Date(new Date(endDateExclusive).getTime() - 1).toISOString() });

  const { ciphertext, iv } = encryptBuffer(fileBuffer);
  const filePath = `${request.user_id}/${request.id}.${request.format}.enc`;

  const { error: uploadError } = await supabase.storage.from("statements").upload(filePath, ciphertext, {
    contentType: "application/octet-stream",
    upsert: true,
  });
  if (uploadError) throw new Error(`Storage upload failed: ${uploadError.message}`);

  const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
  return { filePath, iv, expiresAt };
}

// ── Scheduler job: claim + generate one pending request per tick ─────────────
// Concurrency safety relies on the OUTER job-level lock scheduler.ts already
// enforces (only one instance runs "statement_generation" at a time) — the
// eq("status", "pending") compare-and-swap on the UPDATE is a belt-and-braces
// guard, not the primary safety mechanism.
// A request still 'processing' this long after it was requested was abandoned (the server stopped mid-generation). Without recovery it
// would block that customer from ever requesting another statement. Generation is safe to repeat: the file is replaced
// (upsert) and the row is only marked completed at the very end.
export const STATEMENT_PROCESSING_STALE_MS = 30 * 60 * 1000;

export async function runStatementGeneration(): Promise<{ processed: number; failed: number }> {
  await supabase.from("statement_requests")
    .update({ status: "pending" })
    .eq("status", "processing")
    .lt("requested_at", new Date(Date.now() - STATEMENT_PROCESSING_STALE_MS).toISOString());

  const { data: pending } = await supabase
    .from("statement_requests")
    .select("id, user_id, account_id, start_date, end_date, category, format, include_balance, include_address")
    .eq("status", "pending")
    .order("requested_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (!pending) return { processed: 0, failed: 0 };

  const { data: claimed } = await supabase
    .from("statement_requests")
    .update({ status: "processing" })
    .eq("id", pending.id)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();

  if (!claimed) return { processed: 0, failed: 0 };

  try {
    const { filePath, iv, expiresAt } = await generateAndStoreStatement(pending as StatementRequestRow);
    await supabase.from("statement_requests").update({
      status: "completed",
      file_path: filePath,
      file_iv: iv,
      expires_at: expiresAt,
      completed_at: new Date().toISOString(),
    }).eq("id", pending.id);
    return { processed: 1, failed: 0 };
  } catch (err) {
    await supabase.from("statement_requests").update({
      status: "failed",
      error_message: err instanceof Error ? err.message : "Statement generation failed",
    }).eq("id", pending.id);
    return { processed: 0, failed: 1 };
  }
}

// ── Scheduler job: delete expired files, reclaim storage ─────────────────────
// Never deletes the request ROW (it's the audit trail of what was requested
// and when) — only the storage object and the pointer to it, once expired.
export async function runStatementCleanup(): Promise<{ deleted: number }> {
  const { data: expired } = await supabase
    .from("statement_requests")
    .select("id, file_path")
    .eq("status", "completed")
    .lt("expires_at", new Date().toISOString())
    .not("file_path", "is", null)
    .limit(100);

  if (!expired || expired.length === 0) return { deleted: 0 };

  const paths = expired.map((r) => r.file_path as string).filter((p): p is string => !!p);
  if (paths.length) await supabase.storage.from("statements").remove(paths);
  await supabase.from("statement_requests").update({ file_path: null, file_iv: null }).in("id", expired.map((r) => r.id));
  return { deleted: expired.length };
}

import crypto from "node:crypto";
import { supabase } from "./supabase";
import { classifyVfdTransferStatus } from "./payments/vfdStatus";
import type { VfdAccountTransaction } from "./payments/vfdHttpClient";

// ── Provider statement ingestion (provider-to-internal reconciliation) ───────────────────────────────────────────────────────────────────
// Statement lines are stored exactly as received (append-only, tables from migration 20261111130000) in a provider-neutral shape, and `reconcile_provider_statement` matches them to OUR records.
// What is DOCUMENTED and mapped here: VFD's account-transactions row (lib/payments/vfdHttpClient.ts `VfdAccountTransaction`, from docs/VFD_API_REFERENCE.md section 3.7):
//   { time, transactionType: "INFLOW" | "OUTFLOW", transactionId, amount (a numeric string), toAccountNo?, fromAccountNo?, transactionResponse, sessionId }.
// What is NOT documented and therefore NOT assumed (exact questions for VFD are in docs/launch/MONEY_MOVEMENT_PROVIDER_RECONCILIATION.md):
//   * which of `transactionId` / `sessionId` equals OUR reference (the matcher tries every candidate key and reports which one matched);
//   * the vocabulary of `transactionResponse` (a documented transfer status code is classified; anything else is "unknown", never guessed);
//   * the time zone and exact format of `time`; how reversals, fees and charges appear (separate rows?); pagination order guarantees; settlement cut-off times.
// A row that cannot be read (unknown direction, non-numeric or non-positive amount, unreadable time, no reference) is REJECTED and reported, never silently dropped.

export type StatementDirection = "inflow" | "outflow";
export type StatusClass = "success" | "failed" | "pending" | "unknown";
export type NormalisedLine = {
  providerRef: string;
  sessionId: string | null;
  direction: StatementDirection;
  amount: number;
  occurredAt: string;                    // ISO
  statusCode: string | null;
  statusClass: StatusClass;
  counterparty: { account: string | null } | null;
  raw: unknown;
};
export type RejectedRow = { index: number; reason: string };

const maskAccount = (v: unknown): string | null => { const s = typeof v === "string" ? v.trim() : ""; return s.length >= 4 ? `****${s.slice(-4)}` : s ? "****" : null; };

/** Map VFD's DOCUMENTED account-transactions rows into the provider-neutral shape. Pure. */
export function normalizeVfdAccountTransactions(rows: unknown[]): { lines: NormalisedLine[]; rejected: RejectedRow[] } {
  const lines: NormalisedLine[] = []; const rejected: RejectedRow[] = [];
  rows.forEach((r, index) => {
    const row = (r ?? {}) as Partial<VfdAccountTransaction> & Record<string, unknown>;
    const type = typeof row.transactionType === "string" ? row.transactionType.toUpperCase() : "";
    const direction: StatementDirection | null = type === "INFLOW" ? "inflow" : type === "OUTFLOW" ? "outflow" : null;
    if (!direction) { rejected.push({ index, reason: "unknown_transaction_type" }); return; }
    const providerRef = typeof row.transactionId === "string" && row.transactionId.trim() ? row.transactionId.trim() : null;
    if (!providerRef) { rejected.push({ index, reason: "missing_transaction_id" }); return; }
    const amount = typeof row.amount === "string" && row.amount.trim() !== "" ? Number(row.amount) : typeof row.amount === "number" ? row.amount : NaN;
    if (!Number.isFinite(amount) || amount <= 0) { rejected.push({ index, reason: "invalid_amount" }); return; }
    const when = typeof row.time === "string" ? new Date(row.time) : null;
    if (!when || Number.isNaN(when.getTime())) { rejected.push({ index, reason: "unreadable_time" }); return; }
    const code = typeof row.transactionResponse === "string" && row.transactionResponse.trim() ? row.transactionResponse.trim() : null;
    // only a DOCUMENTED transfer status code is classified; a statement row is not a status query, so a failure code stays "failed" evidence only through the class below, never through an assumption
    const cls = code ? classifyVfdTransferStatus(code, { fromStatusQuery: true }) : null;
    const statusClass: StatusClass = !cls || !cls.documented ? "unknown" : cls.category === "success" ? "success" : cls.category === "failed" ? "failed" : cls.category === "pending" ? "pending" : "unknown";
    lines.push({
      providerRef, sessionId: typeof row.sessionId === "string" && row.sessionId.trim() ? row.sessionId.trim() : null, direction, amount, occurredAt: when.toISOString(), statusCode: code, statusClass,
      counterparty: { account: maskAccount(direction === "inflow" ? row.fromAccountNo : row.toAccountNo) }, raw: r,
    });
  });
  return { lines, rejected };
}

export const lineKey = (provider: string, l: Pick<NormalisedLine, "providerRef" | "direction" | "amount" | "occurredAt">): string =>
  crypto.createHash("sha256").update([provider, l.providerRef, l.direction, l.amount.toFixed(2), l.occurredAt].join("|")).digest("hex");

/** The same statement always hashes the same, whatever the order of its lines. */
export function statementHash(provider: string, lines: NormalisedLine[]): string {
  const keys = lines.map(l => lineKey(provider, l)).sort();
  return crypto.createHash("sha256").update(provider + "\n" + keys.join("\n")).digest("hex");
}

export type IngestParams = { provider: string; source: "vfd_account_transactions" | "vfd_virtual_account_transactions" | "manual_import" | "test_fixture"; mode: "mock" | "live"; accountRef?: string | null; periodFrom: string; periodTo: string; lines: NormalisedLine[]; createdBy?: string | null };
export type IngestResult = { batchId: string; alreadyIngested: boolean; lines: number; storedLines: number };

/** Live evidence may only be ingested when the provider integration itself is live; a mock deployment can only hold mock evidence. */
export function assertModeAllowed(mode: "mock" | "live", env: NodeJS.ProcessEnv = process.env): void {
  const providerLive = env.VFD_MOCK_MODE === "false";
  if (mode === "live" && !providerLive) throw new Error("live statement evidence cannot be ingested while the provider is in mock mode");
}

export async function ingestProviderStatement(p: IngestParams): Promise<IngestResult> {
  assertModeAllowed(p.mode);
  if (p.lines.length === 0) throw new Error("a statement needs at least one line");
  if (new Date(p.periodTo).getTime() < new Date(p.periodFrom).getTime()) throw new Error("periodTo is before periodFrom");
  const hash = statementHash(p.provider, p.lines);
  const inflow = p.lines.filter(l => l.direction === "inflow").reduce((s, l) => s + l.amount, 0), outflow = p.lines.filter(l => l.direction === "outflow").reduce((s, l) => s + l.amount, 0);
  const { data: existing } = await supabase.from("provider_statement_batches").select("id").eq("provider", p.provider).eq("content_hash", hash).maybeSingle();
  if (existing) return { batchId: (existing as { id: string }).id, alreadyIngested: true, lines: p.lines.length, storedLines: 0 };
  const { data: batch, error } = await supabase.from("provider_statement_batches").insert({
    provider: p.provider, source: p.source, mode: p.mode, account_ref: p.accountRef ?? null, period_from: p.periodFrom, period_to: p.periodTo, content_hash: hash, line_count: p.lines.length,
    total_inflow: inflow.toFixed(2), total_outflow: outflow.toFixed(2), created_by: p.createdBy ?? null,
  }).select("id").single();
  if (error || !batch) {
    if (error?.code === "23505") { const { data: again } = await supabase.from("provider_statement_batches").select("id").eq("provider", p.provider).eq("content_hash", hash).maybeSingle(); if (again) return { batchId: (again as { id: string }).id, alreadyIngested: true, lines: p.lines.length, storedLines: 0 }; }
    throw new Error(`could not record the statement: ${error?.message}`);
  }
  const batchId = (batch as { id: string }).id;
  const rows = p.lines.map(l => ({ batch_id: batchId, provider: p.provider, line_key: lineKey(p.provider, l), provider_ref: l.providerRef, session_id: l.sessionId, direction: l.direction, amount: l.amount.toFixed(2), occurred_at: l.occurredAt, status_code: l.statusCode, status_class: l.statusClass, counterparty: l.counterparty, raw: l.raw ?? {} }));
  const { data: stored, error: lineError } = await supabase.from("provider_statement_lines").upsert(rows, { onConflict: "provider,line_key", ignoreDuplicates: true }).select("id");
  if (lineError) throw new Error(`could not record the statement lines: ${lineError.message}`);
  return { batchId, alreadyIngested: false, lines: p.lines.length, storedLines: (stored ?? []).length };
}

export async function reconcileProviderBatch(batchId: string, grace = "2 hours"): Promise<Record<string, unknown>> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("reconcile_provider_statement", { p_batch_id: batchId, p_grace: grace });
  if (error) throw new Error(error.message);
  return data as Record<string, unknown>;
}

export const PROVIDER_FINDING_KINDS = ["provider_only_inflow", "provider_only_outflow", "provider_amount_mismatch", "provider_status_mismatch", "provider_confirmed_internal_pending", "provider_not_final", "provider_direction_mismatch", "provider_duplicate_line", "internal_only_no_provider_evidence"] as const;

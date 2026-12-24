// ── VFD DEV-sandbox live operations (D-MF-16) ───────────────────────────────────────────────────────────────────────────────────────
// Used by VFDPaymentProvider ONLY when mock mode is off AND the explicit sandbox switch is on AND the host is VFD's DEV host
// (vfdSandboxGuard.ts). Mapping rules (docs/VFD_API_REFERENCE.md section 4, vfdStatus.ts):
//   * "provably not sent" (configuration, a read-only enquiry that failed BEFORE the transfer request) -> ProviderNotSentError;
//   * once the transfer request has been made, any thrown error (timeout, dropped connection, unreadable answer) is a plain Error,
//     which the engine treats as UNKNOWN (never refunded, never resent);
//   * a transfer answer is "success" only for 00/26; EVERYTHING else is reported "pending" (outcome unknown, confirm by status query),
//     because a failure is acted on only after a status query confirms it;
//   * a status query is "failed" only for a documented failed code AND when the answer is about our reference.
import { ProviderNotSentError } from "./PaymentProvider";
import type { ProviderResult, NameEnquiryResult, ProviderBalanceResult, TransferOutPayload } from "./PaymentProvider";
import { classifyVfdTransferStatus } from "./vfdStatus";
import { evaluateVfdLiveConfig, VFD_SANDBOX_LABEL } from "./vfdSandboxGuard";
import { accountEnquiry, transferRecipientEnquiry, transfer as vfdTransfer, transactionStatusQuery } from "./vfdHttpClient";

const INTRA_BANK_CODE = "999999"; // VFD's own bank code (docs/VFD_API_REFERENCE.md section 5)

export function requireSandbox(): void {
  const cfg = evaluateVfdLiveConfig();
  if (!cfg.ok) throw new ProviderNotSentError(`VFD live call refused: ${cfg.reason}`);
}

// VFD DEV sandbox was observed (2026-11-11) to answer read-only /account/enquiry with HTTP 500 "Runtime Error" intermittently, then recover. Read-only enquiries are safe to repeat, so they are retried a
// bounded number of times. The money-moving /transfer request is NEVER retried here.
/** Exponential backoff with jitter: base, 2x, 4x... (capped), each scaled by a random 50-100%. Exported for tests. */
export function backoffDelayMs(attemptIndex: number, baseMs = 1000, capMs = 8000, random: () => number = Math.random): number {
  return Math.round(Math.min(capMs, baseMs * 2 ** attemptIndex) * (0.5 + random() * 0.5));
}
export async function retryRead<T>(fn: () => Promise<T>, attempts = 4, baseMs = 1000): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try { return await fn(); } catch (err) { last = err; if (/status=104\b/.test((err as Error).message)) throw err; if (i < attempts - 1) await new Promise((r) => setTimeout(r, backoffDelayMs(i, baseMs))); }
  }
  throw last;
}

const transferType = (bankCode: string): "intra" | "inter" => (bankCode === INTRA_BANK_CODE ? "intra" : "inter");

export async function liveNameEnquiry(accountNumber: string, bankCode: string): Promise<NameEnquiryResult> {
  requireSandbox();
  try {
    const r = await retryRead(() => transferRecipientEnquiry({ accountNo: accountNumber, bank: bankCode, transferType: transferType(bankCode) }));
    return { success: true, accountName: r.name, accountNumber, bankCode };
  } catch (err) {
    const msg = (err as Error).message;
    // A documented "not found" answer is a normal negative result; anything else is "no answer" and nothing was moved.
    if (/status=104\b/.test(msg)) return { success: false, accountName: "", accountNumber, bankCode };
    throw new ProviderNotSentError(`VFD name enquiry did not return an answer: ${msg}`);
  }
}

export async function liveTransfer(p: TransferOutPayload): Promise<ProviderResult> {
  requireSandbox();
  // Read-only preparation. A failure here means the transfer request was never made.
  let from, to;
  try {
    from = await retryRead(() => accountEnquiry());
    to = await retryRead(() => transferRecipientEnquiry({ accountNo: p.destinationAccountNumber, bank: p.destinationBankCode, transferType: transferType(p.destinationBankCode) }));
  } catch (err) {
    throw new ProviderNotSentError(`VFD transfer not sent: preparation failed: ${(err as Error).message}`);
  }
  // From here on the request may reach VFD: any thrown error propagates as a plain Error (= outcome UNKNOWN).
  const res = await vfdTransfer({
    fromAccount: from.accountNo, fromClientId: from.clientId, fromClient: from.client, fromSavingsId: from.accountId,
    toClientId: to.clientId, toClient: to.name, toSavingsId: to.account.id, toSession: transferType(p.destinationBankCode) === "inter" ? to.account.id : undefined,
    toBvn: to.bvn, toAccount: to.account.number, toBank: p.destinationBankCode,
    transferType: transferType(p.destinationBankCode), remark: p.narration.slice(0, 100), amount: String(p.amount), reference: p.reference,
  });
  const c = classifyVfdTransferStatus(res.status, { fromStatusQuery: false });
  const providerReference = res.txnId ?? p.reference;
  if (c.outcome === "success") {
    return { success: true, reference: p.reference, providerReference, status: "success", message: `${res.message} ${VFD_SANDBOX_LABEL}` };
  }
  return {
    success: false, reference: p.reference, providerReference, status: "pending",
    message: `VFD answered code ${res.status} (${c.reason}): outcome not confirmed, a status query decides ${VFD_SANDBOX_LABEL}`,
  };
}

export async function liveCheckStatus(reference: string): Promise<ProviderResult> {
  requireSandbox();
  const env = await transactionStatusQuery({ reference }); // a thrown error = no answer = still unknown (callers catch it)
  const d = (env.data ?? {}) as Record<string, unknown>;
  const unknown = (why: string): ProviderResult => ({ success: false, reference, providerReference: reference, status: "pending", message: `${why} ${VFD_SANDBOX_LABEL}` });
  if (env.status !== "00" || d.transactionStatus === undefined) return unknown(`VFD has no usable record (envelope ${env.status ?? "none"}: ${env.message ?? ""})`);
  if (typeof d.TxnId === "string" && d.TxnId !== reference) return unknown("VFD answer is about a different reference");
  const c = classifyVfdTransferStatus(d.transactionStatus, { fromStatusQuery: true });
  if (c.outcome === "success") return { success: true, reference, providerReference: reference, status: "success", message: `Confirmed by VFD status query ${VFD_SANDBOX_LABEL}` };
  if (c.outcome === "failed") return { success: false, reference, providerReference: reference, status: "failed", message: `VFD status query: failed, code ${c.code} ${VFD_SANDBOX_LABEL}` };
  return unknown(`VFD status code ${c.code ?? "none"} (${c.reason})`);
}

export async function liveBalance(): Promise<ProviderBalanceResult> {
  requireSandbox();
  let r;
  try { r = await retryRead(() => accountEnquiry()); } catch (err) { throw new ProviderNotSentError(`VFD balance enquiry failed: ${(err as Error).message}`); }
  const balance = Number(r.accountBalance);
  if (!Number.isFinite(balance)) throw new ProviderNotSentError("VFD balance enquiry returned an unreadable balance");
  return { balance, currency: "NGN", asOf: new Date().toISOString() };
}

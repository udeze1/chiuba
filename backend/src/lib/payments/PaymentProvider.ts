// The contract every external payment rail must implement. Nothing outside
// this directory should know VFD exists — routes, the transaction engine,
// and reconciliation all depend on this interface, never on a concrete
// provider. Swapping VFD for a second provider (or adding one alongside it)
// means writing one new class that implements this and changing one line in
// index.ts (see below) — no route, no ledger code, no reconciliation logic
// changes.

export type TransferOutPayload = {
  amount: number;
  destinationAccountNumber: string;
  destinationBankCode: string;
  narration: string;
  reference: string;
};

// success:false is a normal, expected outcome (insufficient float, invalid
// destination, provider declined) — callers branch on it, not on a thrown
// error. A thrown error means the call itself failed (network/timeout/5xx),
// which is what callProviderWithAttempts() retries.
export type ProviderResult = {
  success: boolean;
  reference: string;
  providerReference: string;
  status: "success" | "failed" | "pending";
  message: string;
};

export type NameEnquiryResult = {
  success: boolean;
  accountName: string;
  accountNumber: string;
  bankCode: string;
};

// A provider-agnostic shape for an async notification (bank transfer landed,
// airtime confirmed, etc.) after parseWebhookEvent() has normalized whatever
// the provider actually sent. eventType stays provider-defined text (each
// provider has its own vocabulary) — callers match on it explicitly.
export type WebhookEvent = {
  eventType: string;
  providerReference: string;
  status: "success" | "failed" | "pending";
  amount?: number;
  // The virtual account number funds landed on — only present on an
  // inbound-credit-style webhook (money arriving from an external bank
  // transfer). Real field name confirmed live against VFD's DEV sandbox
  // 2026-10-02: snake_case `account_number` (see
  // VFDPaymentProvider.parseWebhookEvent).
  destinationAccountNumber?: string;
  raw: unknown;
};

export type VirtualAccountResult = {
  success: boolean;
  accountNumber: string;
  accountName: string;
  bankName: string;
  providerReference: string;
};

export type ProviderBalanceResult = {
  balance: number;
  currency: string;
  asOf: string; // ISO timestamp
};

export interface PaymentProvider {
  readonly name: string;

  nameEnquiry(accountNumber: string, bankCode: string): Promise<NameEnquiryResult>;
  transfer(payload: TransferOutPayload): Promise<ProviderResult>;
  deposit(reference: string, amount: number): Promise<ProviderResult>;
  buyAirtime(phone: string, amount: number, network: string, reference: string): Promise<ProviderResult>;
  buyData(phone: string, planCode: string, network: string, reference: string): Promise<ProviderResult>;
  payBill(billType: string, customerId: string, amount: number, reference: string): Promise<ProviderResult>;
  checkStatus(providerReference: string): Promise<ProviderResult>;

  // Assigns a user a dedicated virtual account number to fund their wallet
  // by bank transfer — the real-mode counterpart to deposit(): a user sends
  // money to this account, the provider confirms via webhook, never a
  // synchronous call. Not yet wired into any route (deposit is still
  // synchronous-only today, per the existing carry-forward on that flow) —
  // exists on the interface now so VFD and any future provider answer it
  // identically the moment that flow gets built.
  createVirtualAccount(userId: string, accountReference: string): Promise<VirtualAccountResult>;

  // CHiUBA's own float/settlement balance held AT the provider — a treasury
  // reconciliation concern (does our recorded liquidity position match what
  // the provider actually holds), not a user-facing operation.
  getProviderBalance(): Promise<ProviderBalanceResult>;

  // Webhook support — required for any provider whose real (non-mock) mode
  // notifies CHiUBA asynchronously rather than answering synchronously.
  // verifyWebhookSignature MUST be checked before parseWebhookEvent is
  // trusted — an unauthenticated/invalid webhook must never reach
  // transaction-state logic. Takes the full headers object (not a single
  // pre-named header) since confirmed live 2026-10-02: VFD's real mechanism
  // is a static, dashboard-configured auth header/value, not a signature
  // computed over the body — a provider-specific header name, not a
  // universal one this interface can assume.
  verifyWebhookSignature(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): boolean;
  parseWebhookEvent(rawBody: Buffer): WebhookEvent | null;

  // Lets generic, provider-name-agnostic code (health checks, logs, admin
  // tooling) report mock-vs-live without reading a provider-specific env
  // var directly — see index.ts's /health handler.
  isMockMode(): boolean;
}

// ── How a failed provider call is classified (D2) ───────────────────────────────
// A thrown error from an outward money movement means one of two very different things, and the code that handles
// it must be able to tell them apart:
//
//   ProviderNotSentError  the request provably never left CHiUBA (not configured, rejected locally before sending).
//                         The provider cannot have acted, so the debit may be reversed and the call may be retried.
//   anything else         a timeout, a dropped connection, a 5xx, an unreadable answer. The provider MAY have
//                         acted. The debit must stand, nothing may be resent, and the outcome must be verified
//                         with the provider (status check or verified webhook) before anything is reversed.
//
// A live provider implementation must throw ProviderNotSentError ONLY when it is certain nothing was sent.
export class ProviderNotSentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProviderNotSentError";
  }
}

export class ProviderOutcomeUnknownError extends Error {
  readonly cause?: unknown;
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "ProviderOutcomeUnknownError";
    this.cause = cause;
  }
}

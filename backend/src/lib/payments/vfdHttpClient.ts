// ── VFD Shared HTTP Client ────────────────────────────────────────────────────
//
// Layer 2 of the real VFD integration: VFD authentication -> shared VFD HTTP
// client (this file) -> verified VFD endpoints -> VFDPaymentProvider -> CHiUBA
// ledger/reconciliation. Nothing in VFDPaymentProvider.ts or any route/ledger/
// reconciliation code depends on this file yet — each piece here is proven
// working in isolation first (backend/scripts/verify_vfd_*.ts), per the
// explicit instruction not to flip global VFD_MOCK_MODE or implement a
// money-moving operation until each piece is individually verified.
//
// Auth — verified against VFD's own docs (Authorization page, copied
// 2026-09-30), not guessed:
//   POST {VFD_BASE_URL}/vfd-tech/baas-portal/v1.1/baasauth/token
//   body: { consumerKey, consumerSecret, validityTime }
//   response: { status, message, data: { access_token, scope, token_type, expires_in } }
//
// Every other real VFD endpoint lives under a DIFFERENT base path on the same
// host (confirmed in docs/VFD_API_REFERENCE.md §3.2) and attaches the token
// via a custom header literally named `AccessToken` — NOT the standard
// `Authorization: Bearer` pattern:
//   {VFD_BASE_URL}/vtech-wallet/api/v2/wallet2{endpoint-specific path}
//
// Every Wallets response shares the same envelope: { status, message, data }.
// status "00" = success; any other value is a specific documented failure —
// vfdWalletRequest() below centralizes that check so every endpoint function
// gets it for free instead of re-implementing it. transfer() below is the
// one deliberate exception — see its own comment.

import crypto from "crypto";
import { assertVfdDevHost } from "./vfdSandboxGuard";

const AUTH_PATH = "/vfd-tech/baas-portal/v1.1/baasauth/token";

// VFD's docs show expires_in as Java's Long.MAX_VALUE (9223372036854775807)
// when validityTime: "-1" is requested, meaning "effectively never expires".
// That value overflows safe arithmetic if multiplied as milliseconds, so it's
// treated as a sentinel for "cache indefinitely" rather than computed into a
// real expiry. Any plausible finite expires_in (anything under this ceiling)
// is still honored as a real expiry, in case VFD's behavior differs from what
// the docs show once a real token comes back.
const NEVER_EXPIRES_SENTINEL_SECONDS = 1_000_000_000_000; // ~31,700 years — far past any real finite value VFD would return

type CachedToken = { token: string; expiresAt: number }; // expiresAt: Infinity = treat as non-expiring

let cached: CachedToken | null = null;

type VfdTokenResponse = {
  status: string;
  message: string;
  data?: {
    access_token: string;
    scope: string;
    token_type: string;
    expires_in: number;
  };
};

// Fetches a fresh token from VFD, or returns the cached one if still valid.
// Throws on any failure — callers must not silently proceed without a real
// token, since every other VFD call depends on this succeeding first.
export async function getAccessToken(): Promise<string> {
  if (cached && Date.now() < cached.expiresAt) {
    return cached.token;
  }

  const baseUrl = process.env.VFD_BASE_URL;
  assertVfdDevHost(baseUrl);
  const consumerKey = process.env.VFD_CLIENT_ID;
  const consumerSecret = process.env.VFD_CLIENT_SECRET;

  if (!baseUrl || !consumerKey || !consumerSecret) {
    throw new Error(
      "VFD_BASE_URL, VFD_CLIENT_ID, and VFD_CLIENT_SECRET must all be set in the environment to request a VFD access token."
    );
  }

  const response = await fetch(`${baseUrl}${AUTH_PATH}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "application/json" },
    body: JSON.stringify({ consumerKey, consumerSecret, validityTime: "-1" }),
  });

  let body: VfdTokenResponse;
  try {
    body = (await response.json()) as VfdTokenResponse;
  } catch {
    throw new Error(`VFD token request returned a non-JSON response (HTTP ${response.status})`);
  }

  if (!response.ok || body.status !== "00" || !body.data?.access_token) {
    throw new Error(`VFD token request failed: status=${body.status ?? "unknown"} message=${body.message ?? response.statusText}`);
  }

  const expiresInSeconds = body.data.expires_in;
  const expiresAt =
    typeof expiresInSeconds === "number" && expiresInSeconds < NEVER_EXPIRES_SENTINEL_SECONDS
      ? Date.now() + expiresInSeconds * 1000
      : Infinity;

  cached = { token: body.data.access_token, expiresAt };
  return cached.token;
}

// Test-only: forces the next getAccessToken() call to fetch fresh rather than
// reuse the in-memory cache. Not used by any production code path.
export function clearCachedAccessTokenForTests(): void {
  cached = null;
}

// ── Wallets API — shared request helper ───────────────────────────────────────

const WALLET_BASE_PATH = "/vtech-wallet/api/v2/wallet2";

type VfdWalletEnvelope<T> = {
  status: string;
  message: string;
  data?: T;
};

// Attaches the AccessToken header, builds the query string, checks the
// shared { status, message, data } envelope, and throws with VFD's own
// status/message on any failure. Every Wallets endpoint function should be a
// thin wrapper around this rather than re-implementing request plumbing.
async function vfdWalletRequest<T>(
  method: "GET" | "POST",
  path: string,
  options?: { query?: Record<string, string | undefined>; body?: unknown }
): Promise<T> {
  const baseUrl = process.env.VFD_BASE_URL;
  assertVfdDevHost(baseUrl);
  if (!baseUrl) {
    throw new Error("VFD_BASE_URL must be set in the environment to call the VFD Wallets API.");
  }

  const token = await getAccessToken();
  const url = new URL(`${baseUrl}${WALLET_BASE_PATH}${path}`);
  for (const [key, value] of Object.entries(options?.query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, value);
  }

  const response = await fetch(url, {
    method,
    headers: {
      "AccessToken": token,
      "Content-Type": "application/json",
      "Accept": "application/json",
    },
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  let body: VfdWalletEnvelope<T>;
  try {
    body = (await response.json()) as VfdWalletEnvelope<T>;
  } catch {
    throw new Error(`VFD request to ${path} returned a non-JSON response (HTTP ${response.status})`);
  }

  if (body.status !== "00" || body.data === undefined) {
    throw new Error(`VFD request to ${path} failed: status=${body.status ?? "unknown"} message=${body.message ?? response.statusText}`);
  }

  return body.data;
}

// ── /account/enquiry — our own (sender-side) account details ─────────────────
//
// Verified against docs/VFD_API_REFERENCE.md §3.6.1 / §5.1. Read-only, no
// money movement. Omitting accountNumber returns the pool account itself —
// this doubles as what getProviderBalance() will eventually call once it's
// wired into VFDPaymentProvider (not done in this pass).
//
// NOTE: this is NOT the endpoint for looking up a transfer recipient's name
// — that's /transfer/recipient (see §0 of the reference doc), a real naming
// trap already flagged and not repeated here.

export type VfdAccountEnquiryResult = {
  accountNo: string;
  accountBalance: string; // VFD returns this as a numeric string, e.g. "14764178.880000"
  accountId: string;
  client: string;
  clientId: string;
  savingsProductName: string;
};

export async function accountEnquiry(accountNumber?: string): Promise<VfdAccountEnquiryResult> {
  return vfdWalletRequest<VfdAccountEnquiryResult>("GET", "/account/enquiry", {
    query: { accountNumber },
  });
}

// ── /account/transactions — wallet-level transaction history ─────────────────
//
// Verified against docs/VFD_API_REFERENCE.md §3.7. Read-only. transactionType
// "wallet" returns CHiUBA/VFD-wallet-level movements (what reconciliation
// needs here); "bank" returns the underlying bank-statement view instead.

export type VfdAccountTransaction = {
  time: string;
  transactionType: "INFLOW" | "OUTFLOW";
  transactionId: string;
  amount: string;
  toAccountNo?: string;
  fromAccountNo?: string;
  transactionResponse: string;
  sessionId: string;
};

export type VfdAccountTransactionsResult = {
  content: VfdAccountTransaction[];
  totalElements: number;
  totalPages: number;
};

export async function accountTransactions(params: {
  accountNo: string;
  startDate: string; // "YYYY-MM-DD HH:mm:ss"
  endDate: string;
  page?: number;
  size?: number;
}): Promise<VfdAccountTransactionsResult> {
  return vfdWalletRequest<VfdAccountTransactionsResult>("GET", "/account/transactions", {
    query: {
      accountNo: params.accountNo,
      startDate: params.startDate,
      endDate: params.endDate,
      transactionType: "wallet",
      page: params.page?.toString(),
      size: params.size?.toString(),
    },
  });
}

// ── /client/tiers/individual — real account creation ──────────────────────────
//
// Verified against docs/VFD_API_REFERENCE.md §1 / §3.3. Query-param POST, no
// body (same pattern as the older /client/create). Deliberately Tier 1 only
// for now — BVN-only or NIN-only, never both — per the explicit 2026-10-01
// decision to keep VFD's Tier 1 limit (₦30,000/day) for launch rather than
// collect both identity methods. The `address` param (Tier 3) is documented
// but intentionally unused while that decision stands.
//
// A real, easy-to-miss trap already caught before writing this: VFD requires
// TWO DIFFERENT date formats depending on which identity method is used —
// "DD-Mon-YYYY" (e.g. "08-Mar-1995") whenever a bvn is present, but
// "YYYY-MM-DD" (e.g. "2002-01-20") for a nin-only call. Validated here with a
// clear error rather than letting a wrong format reach VFD as a confusing
// rejection.
//
// VFD's own "status 01, Client Account Exists" response still carries a real
// accountNo (confirmed in their docs' own success-shaped failure sample) —
// treated here as an idempotent success, not an error, matching this
// codebase's existing convention elsewhere (e.g. create_user_onboarding's
// own profiles-row idempotency guard) rather than forcing every caller to
// special-case VFD's specific status code themselves.

const BVN_DOB_FORMAT = /^\d{2}-[A-Za-z]{3}-\d{4}$/;      // e.g. 08-Mar-1995
const NIN_ONLY_DOB_FORMAT = /^\d{4}-\d{2}-\d{2}$/;        // e.g. 2002-01-20

export type VfdCreateIndividualAccountParams = {
  dateOfBirth: string;
  bvn?: string;
  nin?: string;
};

export type VfdCreateIndividualAccountResult = {
  firstname: string;
  middlename?: string;
  lastname: string;
  currentTier: string;
  accountNo: string;
  alreadyExisted: boolean; // true when VFD's "Client Account Exists" (status 01) was returned instead of a fresh creation
};

type VfdCreateIndividualAccountData = {
  firstname: string;
  middlename?: string;
  lastname: string;
  currentTier?: string;
  accountNo: string;
};

export async function createIndividualAccount(params: VfdCreateIndividualAccountParams): Promise<VfdCreateIndividualAccountResult> {
  const { dateOfBirth, bvn, nin } = params;

  if (!bvn && !nin) {
    throw new Error("createIndividualAccount requires at least one of bvn or nin.");
  }
  // Whenever a bvn is present (bvn-only or, in a future tier, bvn+nin), VFD's
  // docs specify the BVN-style date format even for the combined case — only
  // a pure nin-only call uses the ISO format.
  const expectedFormat = bvn ? BVN_DOB_FORMAT : NIN_ONLY_DOB_FORMAT;
  if (!expectedFormat.test(dateOfBirth)) {
    throw new Error(
      bvn
        ? `dateOfBirth must be in "DD-Mon-YYYY" format (e.g. "08-Mar-1995") when bvn is provided — got "${dateOfBirth}".`
        : `dateOfBirth must be in "YYYY-MM-DD" format (e.g. "2002-01-20") for a nin-only account — got "${dateOfBirth}".`
    );
  }

  const baseUrl = process.env.VFD_BASE_URL;
  assertVfdDevHost(baseUrl);
  if (!baseUrl) {
    throw new Error("VFD_BASE_URL must be set in the environment to call the VFD Wallets API.");
  }
  const token = await getAccessToken();

  const url = new URL(`${baseUrl}${WALLET_BASE_PATH}/client/tiers/individual`);
  if (bvn) url.searchParams.set("bvn", bvn);
  if (nin) url.searchParams.set("nin", nin);
  url.searchParams.set("dateOfBirth", dateOfBirth);

  const response = await fetch(url, {
    method: "POST",
    headers: { "AccessToken": token, "Content-Type": "application/json", "Accept": "application/json" },
  });

  let body: VfdWalletEnvelope<VfdCreateIndividualAccountData>;
  try {
    body = (await response.json()) as VfdWalletEnvelope<VfdCreateIndividualAccountData>;
  } catch {
    throw new Error(`VFD account creation returned a non-JSON response (HTTP ${response.status})`);
  }

  if (body.status === "01" && body.data?.accountNo) {
    return { ...body.data, currentTier: body.data.currentTier ?? "unknown", alreadyExisted: true };
  }

  if (body.status !== "00" || !body.data?.accountNo) {
    throw new Error(`VFD account creation failed: status=${body.status ?? "unknown"} message=${body.message ?? response.statusText}`);
  }

  return { ...body.data, currentTier: body.data.currentTier ?? "1", alreadyExisted: false };
}

// ── /client/update — tier upgrade ─────────────────────────────────────────────
//
// Verified against docs/VFD_API_REFERENCE.md §3.8. Unlike account creation,
// this is a JSON BODY, not query params. Upgrades a Tier 1 account to Tier 2
// by supplying whichever identity field it was NOT originally created with:
// a NIN-only account upgrades with `bvn`, a BVN-only account upgrades with
// `nin`. This is a verification-only addition (per request, to prove the
// capability works) — it does not change the 2026-10-01 decision to launch
// on Tier 1; nothing calls this from any real route yet.

export type VfdUpgradeTierParams = {
  accountNo: string;
  bvn?: string;
  nin?: string;
};

export type VfdUpgradeTierResult = {
  firstname: string;
  middlename?: string;
  lastname: string;
  currentTier: string;
  bvnVerification?: string;
  ninVerification?: string;
};

export async function upgradeIndividualAccountTier(params: VfdUpgradeTierParams): Promise<VfdUpgradeTierResult> {
  const { accountNo, bvn, nin } = params;
  if (!bvn && !nin) {
    throw new Error("upgradeIndividualAccountTier requires the missing identity field (bvn or nin) to upgrade with.");
  }

  return vfdWalletRequest<VfdUpgradeTierResult>("POST", "/client/update", {
    body: { accountNo, ...(bvn ? { bvn } : {}), ...(nin ? { nin } : {}) },
  });
}

// ── /transfer/recipient — beneficiary enquiry ─────────────────────────────────
//
// Verified against docs/VFD_API_REFERENCE.md §0 / §3.6.2. This is the REAL
// target for CHiUBA's nameEnquiry() — not /account/enquiry, which returns
// our own sender-side account (a naming trap already caught and documented
// before any code was written). Read-only, no money movement.

export type VfdTransferRecipientResult = {
  name: string;
  clientId: string;
  bvn?: string;
  account: { number: string; id: string };
  status: string;
  currency: string;
  bank: string;
};

export async function transferRecipientEnquiry(params: {
  accountNo: string;
  bank: string;
  transferType: "intra" | "inter";
}): Promise<VfdTransferRecipientResult> {
  return vfdWalletRequest<VfdTransferRecipientResult>("GET", "/transfer/recipient", {
    query: { accountNo: params.accountNo, bank: params.bank, transfer_type: params.transferType },
  });
}

// ── /transfer — the real money-moving endpoint ────────────────────────────────
//
// Verified against docs/VFD_API_REFERENCE.md §3.6.4 / §4 before writing any
// code. SANDBOX ONLY — test funds in VFD's dev environment, nothing real.
// Deliberately NOT called from anywhere outside verify_vfd_transfer.ts: per
// explicit instruction, VFDPaymentProvider.ts and VFD_MOCK_MODE stay
// untouched, and nothing routes a real CHiUBA transfer through this yet.
//
// signature = SHA512(fromAccount + toAccount), concatenated with no
// separator — VFD's own documented requirement, computed here rather than
// left to each caller to get subtly wrong.
//
// Unlike every other endpoint in this file, this function does NOT throw on
// a non-"00" status. A transfer's status code IS the real, meaningful
// result — per VFD's own status table (docs/VFD_API_REFERENCE.md §4), many
// non-"00" codes are legitimate business outcomes (PENDING, needs a TSQ;
// FAILED, may need a reversal) carrying their own real txnId, not exceptions
// to discard. Only a response with no status at all (genuinely malformed)
// throws.

function computeTransferSignature(fromAccount: string, toAccount: string): string {
  return crypto.createHash("sha512").update(`${fromAccount}${toAccount}`).digest("hex");
}

export type VfdTransferParams = {
  fromAccount: string;
  // Real finding (2026-10): a transfer from a sub-account's OWN number as
  // fromAccount fails with "status 99, Invalid Source" — VFD's own docs
  // define that error as "transferring from an account that's not your pool
  // account" (Pool implementation). uniqueSenderAccountId exists exactly for
  // this: it lets a specific sub-account be the real originator while
  // fromAccount stays the pool's own account. Pass the sub-account's own
  // accountId (from its account/enquiry) here when a sub-account is the true
  // sender; omit it for a pool-initiated transfer with no specific attributed sender.
  uniqueSenderAccountId?: string;
  fromClientId: string;
  fromClient: string;
  fromSavingsId: string;
  fromBvn?: string;
  toClientId: string;
  toClient: string;
  toSavingsId?: string; // populate for transferType "intra" (confirmed from VFD's own sample payload)
  toSession?: string;   // "inter"'s documented counterpart to toSavingsId — VFD's own field table points both at the same source (recipient account.id); no confirmed inter sample was available to verify this independently, so treat as unconfirmed until a real inter transfer is tested
  toBvn?: string;
  toAccount: string;
  toBank: string;
  amount: string;
  remark: string;
  transferType: "intra" | "inter";
  reference: string;
};

export type VfdTransferResult = {
  status: string;   // VFD's own code — "00" success; see docs/VFD_API_REFERENCE.md §4 for the full table
  message: string;
  txnId?: string;
  sessionId?: string;
  reference?: string;
};

export async function transfer(params: VfdTransferParams): Promise<VfdTransferResult> {
  const baseUrl = process.env.VFD_BASE_URL;
  assertVfdDevHost(baseUrl);
  if (!baseUrl) {
    throw new Error("VFD_BASE_URL must be set in the environment to call the VFD Wallets API.");
  }
  const token = await getAccessToken();
  const signature = computeTransferSignature(params.fromAccount, params.toAccount);

  const response = await fetch(`${baseUrl}${WALLET_BASE_PATH}/transfer`, {
    method: "POST",
    headers: { "AccessToken": token, "Content-Type": "application/json", "Accept": "application/json" },
    body: JSON.stringify({
      fromAccount: params.fromAccount,
      uniqueSenderAccountId: params.uniqueSenderAccountId ?? "",
      fromClientId: params.fromClientId,
      fromClient: params.fromClient,
      fromSavingsId: params.fromSavingsId,
      fromBvn: params.fromBvn ?? "",
      toClientId: params.toClientId,
      toClient: params.toClient,
      toSavingsId: params.toSavingsId ?? "",
      toSession: params.toSession ?? "",
      toBvn: params.toBvn ?? "",
      toAccount: params.toAccount,
      toBank: params.toBank,
      signature,
      amount: params.amount,
      remark: params.remark,
      transferType: params.transferType,
      reference: params.reference,
    }),
  });

  let body: VfdWalletEnvelope<{ txnId?: string; sessionId?: string; reference?: string }>;
  try {
    body = (await response.json()) as VfdWalletEnvelope<{ txnId?: string; sessionId?: string; reference?: string }>;
  } catch {
    throw new Error(`VFD transfer request returned a non-JSON response (HTTP ${response.status})`);
  }

  if (!body.status) {
    throw new Error(`VFD transfer request returned no status at all (HTTP ${response.status}) — genuinely malformed, not a documented outcome.`);
  }

  return { status: body.status, message: body.message, ...body.data };
}

// ── /credit — DEV-only inbound-credit simulator ───────────────────────────────
//
// Verified against docs/VFD_API_REFERENCE.md §0 / §3.6.11. Sandbox-only —
// simulates an external inflow into one of our accounts, so a credit/webhook
// path can be tested without a real counterparty. Uses its own handler
// rather than vfdWalletRequest(): this is the one endpoint whose documented
// success response has no `data` object at all (`{ status: "00", message:
// "Successfully notified" }`), which would otherwise fail
// vfdWalletRequest()'s generic "data must be present" check.

export type VfdCreditSimulateParams = {
  amount: string;
  accountNo: string;        // the account to credit
  senderAccountNo: string;  // VFD's own published test sender: "5050104070"
  senderBank: string;       // paired test bank code: "000002"
  senderNarration: string;
};

export async function creditSimulate(params: VfdCreditSimulateParams): Promise<{ status: string; message: string }> {
  const baseUrl = process.env.VFD_BASE_URL;
  assertVfdDevHost(baseUrl);
  if (!baseUrl) {
    throw new Error("VFD_BASE_URL must be set in the environment to call the VFD Wallets API.");
  }
  const token = await getAccessToken();

  const response = await fetch(`${baseUrl}${WALLET_BASE_PATH}/credit`, {
    method: "POST",
    headers: { "AccessToken": token, "Content-Type": "application/json", "Accept": "application/json" },
    body: JSON.stringify(params),
  });

  let body: { status: string; message: string };
  try {
    body = (await response.json()) as { status: string; message: string };
  } catch {
    throw new Error(`VFD credit simulation returned a non-JSON response (HTTP ${response.status})`);
  }

  if (body.status !== "00") {
    throw new Error(`VFD credit simulation failed: status=${body.status ?? "unknown"} message=${body.message ?? response.statusText}`);
  }

  return body;
}

// ── /transactions (TSQ) and /transactions/reversal (TRSQ) — status queries ─────
//
// Documented in docs/VFD_API_REFERENCE.md §3.6.9 / §3.6.10. Read-only. Like
// transfer(), these do NOT throw on a non-"00" envelope status: the envelope
// status/message and the data carry the meaningful answer (for example "25
// unable to locate record" is PENDING, not an error). They throw only when the
// request could not be made or the answer is not JSON — callers must treat a
// thrown error as "no answer", never as a failed payment.

export type VfdRawEnvelope = { httpStatus: number; status?: string; message?: string; data?: unknown };

async function vfdRawGet(path: string, query: Record<string, string | undefined>): Promise<VfdRawEnvelope> {
  const baseUrl = process.env.VFD_BASE_URL;
  assertVfdDevHost(baseUrl);
  if (!baseUrl) throw new Error("VFD_BASE_URL must be set in the environment to call the VFD Wallets API.");
  const token = await getAccessToken();
  const url = new URL(`${baseUrl}${WALLET_BASE_PATH}${path}`);
  for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, v);
  const response = await fetch(url, { method: "GET", headers: { "AccessToken": token, "Accept": "application/json" } });
  let body: { status?: string; message?: string; data?: unknown };
  try { body = (await response.json()) as typeof body; } catch { throw new Error(`VFD ${path} returned a non-JSON response (HTTP ${response.status})`); }
  return { httpStatus: response.status, status: body.status, message: body.message, data: body.data };
}

export async function transactionStatusQuery(params: { reference?: string; sessionId?: string }): Promise<VfdRawEnvelope> {
  if (!params.reference && !params.sessionId) throw new Error("transactionStatusQuery needs a reference or a sessionId.");
  return vfdRawGet("/transactions", { reference: params.reference, sessionId: params.sessionId });
}

export async function reversalStatusQuery(reference: string): Promise<VfdRawEnvelope> {
  return vfdRawGet("/transactions/reversal", { reference });
}

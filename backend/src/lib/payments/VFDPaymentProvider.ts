import crypto from "crypto";
import type { PaymentProvider, TransferOutPayload, ProviderResult, NameEnquiryResult, WebhookEvent, VirtualAccountResult, ProviderBalanceResult } from "./PaymentProvider";
import { ProviderNotSentError } from "./PaymentProvider";
import { classifyVfdWebhookPayload } from "./vfdStatus";
import { liveNameEnquiry, liveTransfer, liveCheckStatus, liveBalance } from "./vfdLive";
import { evaluateVfdLiveConfig } from "./vfdSandboxGuard";

// VFD MFB adapter. Mock mode active until VFD sandbox credentials are
// received — every method below returns a synthetic success after a
// realistic delay, clearly labeled "(mock)" in its message so mock
// responses can never be mistaken for real settlement in logs or support
// tickets. When sandbox arrives: set VFD_MOCK_MODE=false and fill in the
// real HTTP calls where marked.
//
// Nothing in this file should be imported directly outside payments/index.ts
// — every caller depends on the PaymentProvider interface, not this class.

const MOCK_MODE = process.env.VFD_MOCK_MODE !== "false";

export class VFDPaymentProvider implements PaymentProvider {
  readonly name = "vfd";

  async nameEnquiry(accountNumber: string, bankCode: string): Promise<NameEnquiryResult> {
    if (MOCK_MODE) {
      await delay(600);
      return { success: true, accountName: "MOCK ACCOUNT NAME", accountNumber, bankCode };
    }
    return liveNameEnquiry(accountNumber, bankCode); // sandbox-only; refuses unless the explicit sandbox switch is on (vfdSandboxGuard.ts)
  }

  async transfer(payload: TransferOutPayload): Promise<ProviderResult> {
    if (MOCK_MODE) {
      await delay(800);
      return {
        success: true,
        reference: payload.reference,
        providerReference: `VFD-MOCK-${Date.now()}`,
        status: "success",
        message: "Transfer successful (mock)",
      };
    }
    return liveTransfer(payload); // sandbox-only; see vfdLive.ts for the success / pending / unknown mapping
  }

  async deposit(reference: string, amount: number): Promise<ProviderResult> {
    if (MOCK_MODE) {
      await delay(500);
      return {
        success: true,
        reference,
        providerReference: `VFD-DEP-MOCK-${Date.now()}`,
        status: "success",
        message: "Deposit successful (mock)",
      };
    }
    // TODO: real mode — this synchronous call goes away entirely. A real
    // deposit is confirmed by VFD calling POST /webhooks/vfd when funds land
    // in the user's dedicated virtual account, handled by webhooks.ts, not
    // by this method. Kept here only so mock mode has a synchronous story.
    throw new ProviderNotSentError("VFD live deposit is webhook-driven: there is no synchronous deposit call");
  }

  async buyAirtime(phone: string, amount: number, network: string, reference: string): Promise<ProviderResult> {
    if (MOCK_MODE) {
      await delay(600);
      return {
        success: true,
        reference,
        providerReference: `VFD-AIR-MOCK-${Date.now()}`,
        status: "success",
        message: `Airtime of ₦${amount} sent to ${phone} (mock)`,
      };
    }
    // TODO: real VFD airtime API call when sandbox is ready
    throw new ProviderNotSentError("VFD live mode: this operation is not wired in the sandbox phase (bills provider is a separate gate; virtual-account creation needs identity data)");
  }

  async buyData(phone: string, planCode: string, network: string, reference: string): Promise<ProviderResult> {
    if (MOCK_MODE) {
      await delay(600);
      return {
        success: true,
        reference,
        providerReference: `VFD-DATA-MOCK-${Date.now()}`,
        status: "success",
        message: `Data bundle ${planCode} sent to ${phone} (mock)`,
      };
    }
    // TODO: real VFD data API call when sandbox is ready
    throw new ProviderNotSentError("VFD live mode: this operation is not wired in the sandbox phase (bills provider is a separate gate; virtual-account creation needs identity data)");
  }

  async payBill(billType: string, customerId: string, amount: number, reference: string): Promise<ProviderResult> {
    if (MOCK_MODE) {
      await delay(700);
      return {
        success: true,
        reference,
        providerReference: `VFD-BILL-MOCK-${Date.now()}`,
        status: "success",
        message: `${billType} bill payment of ₦${amount} for ${customerId} (mock)`,
      };
    }
    // TODO: real VFD bill payment API call when sandbox is ready
    throw new ProviderNotSentError("VFD live mode: this operation is not wired in the sandbox phase (bills provider is a separate gate; virtual-account creation needs identity data)");
  }

  async checkStatus(providerReference: string): Promise<ProviderResult> {
    if (MOCK_MODE) {
      await delay(400);
      return {
        success: true,
        reference: providerReference,
        providerReference,
        status: "success",
        message: "Transaction confirmed (mock)",
      };
    }
    return liveCheckStatus(providerReference);
  }

  async createVirtualAccount(userId: string, accountReference: string): Promise<VirtualAccountResult> {
    if (MOCK_MODE) {
      await delay(500);
      return {
        success: true,
        accountNumber: `90${Date.now().toString().slice(-8)}`,
        accountName: "CHIUBA MOCK VIRTUAL ACCOUNT",
        bankName: "VFD Microfinance Bank",
        providerReference: `VFD-VACC-MOCK-${userId.slice(0, 8)}-${accountReference}`,
      };
    }
    // TODO: real VFD virtual account creation API call when sandbox is ready.
    // VFD's documented individual-customer endpoint (/client/individual)
    // mandates BVN as input — confirmed via their public docs and VPay
    // (a product independently confirmed to run on VFD MFB's own virtual-
    // account issuance). Whether an NIN-only-verified user (no BVN) can get
    // a real VFD virtual account through a different endpoint is NOT
    // confirmed — their full API docs (vbaas-docs.vfdtech.ng) were
    // unreachable this session (broken TLS cert chain on their end).
    // Confirm with VFD directly before wiring live mode for NIN-only users;
    // until then this call site is called for whichever identity method the
    // caller verified, and will need a real branch here once that's answered.
    throw new ProviderNotSentError("VFD live mode: this operation is not wired in the sandbox phase (bills provider is a separate gate; virtual-account creation needs identity data)");
  }

  async getProviderBalance(): Promise<ProviderBalanceResult> {
    if (MOCK_MODE) {
      await delay(300);
      return { balance: 0, currency: "NGN", asOf: new Date().toISOString() };
    }
    return liveBalance();
  }

  isMockMode(): boolean {
    return MOCK_MODE;
  }

  /** True only when mock mode is off AND the explicit sandbox switch and the DEV-host rule all pass. Never means production. */
  isSandbox(): boolean {
    return !MOCK_MODE && evaluateVfdLiveConfig().ok;
  }

  // A static, dashboard-configured auth header — confirmed live 2026-10-02
  // against VFD's real DEV sandbox W-01 webhook. VFD does NOT sign the
  // request body (no HMAC, nothing computed) — it simply attaches whatever
  // fixed header name/value was entered in VFD's dashboard to every
  // delivery, verbatim. Header name (`x-auth-token`) and value prefix
  // (`Bearer `) are CHiUBA's own choices, made when configuring VFD's
  // dashboard — not something VFD dictates, so they're hardcoded here
  // rather than env-configurable. `rawBody` is unused here (nothing is
  // computed over it) but kept for interface compatibility with any future
  // provider that does sign its payload.
  verifyWebhookSignature(_rawBody: Buffer, headers: Record<string, string | string[] | undefined>): boolean {
    if (MOCK_MODE) return true; // nothing authenticates mock-mode test calls

    const headerValue = headers["x-auth-token"];
    const authHeader = Array.isArray(headerValue) ? headerValue[0] : headerValue;
    if (!authHeader) return false;

    const secret = process.env.VFD_WEBHOOK_SECRET;
    if (!secret) {
      console.error("[VFD] VFD_WEBHOOK_SECRET is not set — refusing to trust any webhook in live mode");
      return false;
    }

    const expected = `Bearer ${secret}`;
    const expectedBuf = Buffer.from(expected, "utf8");
    const gotBuf = Buffer.from(authHeader, "utf8");
    if (expectedBuf.length !== gotBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, gotBuf);
  }

  // Normalizes VFD's webhook payload shape into the provider-agnostic
  // WebhookEvent the rest of the system understands. Returns null on a
  // payload shape it doesn't recognize — callers must treat null as
  // "ignore, don't process," never as a default success/failure.
  parseWebhookEvent(rawBody: Buffer): WebhookEvent | null {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(rawBody.toString("utf8"));
    } catch {
      return null;
    }

    // The documented VFD shapes (docs/VFD_API_REFERENCE.md section 6) are read first, with the tested classifier:
    //   * the PAYOUT outcome  { status: "00", event: "payout.success" | "payout.failed", data: { reference, ... } }: the reference is inside `data`, the status is a code, and the account_number in
    //     `data` is the BENEFICIARY'S, never one of our virtual accounts, so destinationAccountNumber is deliberately left unset (the route would otherwise treat it as money arriving).
    //     A failure is reported as "failed" for the route to CONFIRM with a status query before anything is refunded; a contradictory or reference-less payload is not acted on ("pending" / null).
    //   * the PRE-SETTLEMENT inward credit (`initialCreditRequest: true`): the money has NOT settled, so it is reported "pending" and is never credited.
    const classified = classifyVfdWebhookPayload(payload);
    if (classified.kind === "payout_outcome") {
      if (!classified.reference) return null;
      const status: WebhookEvent["status"] = classified.reported === "success" ? "success" : classified.reported === "failed" ? "failed" : "pending";
      return { eventType: String(payload.event), providerReference: classified.reference, status, amount: classified.amount ?? undefined, raw: payload };
    }
    if (classified.kind === "inward_credit" && classified.preSettlement) {
      return { eventType: "inward_credit_pre_settlement", providerReference: classified.reference!, status: "pending", amount: classified.amount ?? undefined, destinationAccountNumber: classified.accountNumber ?? undefined, raw: payload };
    }

    const providerReference = (payload.reference ?? payload.providerReference ?? payload.txnRef) as string | undefined;
    if (!providerReference) return null;

    // Confirmed live 2026-10-02 against VFD's real DEV sandbox:
    // `account_number` (snake_case) is the real field name for the credited
    // virtual account number. The old camelCase guesses never matched
    // anything real; kept as harmless fallbacks in case a payload variant
    // ever uses them.
    const destinationAccountNumber = (payload.account_number ?? payload.accountNumber ?? payload.virtualAccountNumber ?? payload.destinationAccountNumber) as string | undefined;

    const rawStatus = String(payload.status ?? "").toLowerCase();

    // Confirmed live 2026-10-02: a real inward-credit webhook has NO
    // `status` field at all — VFD only ever notifies about credits that
    // have already settled, so success is implicit, not stated. This check
    // is scoped specifically to that confirmed shape (account number
    // present, no status field) — not a general "missing status defaults
    // to success" rule, which would wrongly assume success for some other,
    // unrecognized/future payload shape that also happens to omit status.
    const isConfirmedInwardCredit = !!destinationAccountNumber && !rawStatus;
    if (!isConfirmedInwardCredit && !rawStatus) return null;

    const status: WebhookEvent["status"] = isConfirmedInwardCredit
      ? "success"
      : rawStatus === "success" || rawStatus === "successful" || rawStatus === "completed" ? "success"
      : rawStatus === "failed" || rawStatus === "declined" ? "failed"
      : "pending";

    // Confirmed live 2026-10-02: VFD sends amount as a numeric STRING
    // (e.g. "500"), not a JSON number — the old strict `typeof === "number"`
    // check silently dropped it every time.
    const rawAmount = payload.amount;
    const parsedAmount = typeof rawAmount === "number" ? rawAmount
      : typeof rawAmount === "string" ? parseFloat(rawAmount)
      : undefined;
    const amount = parsedAmount !== undefined && !Number.isNaN(parsedAmount) ? parsedAmount : undefined;

    return {
      eventType: String(payload.eventType ?? payload.type ?? (isConfirmedInwardCredit ? "inward_credit" : "transaction.update")),
      providerReference,
      status,
      amount,
      destinationAccountNumber,
      raw: payload,
    };
  }
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

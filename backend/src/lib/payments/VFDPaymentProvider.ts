import crypto from "crypto";
import type { PaymentProvider, TransferOutPayload, ProviderResult, NameEnquiryResult, WebhookEvent, VirtualAccountResult, ProviderBalanceResult } from "./PaymentProvider";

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
    // TODO: real VFD name enquiry API call when sandbox is ready
    throw new Error("VFD live mode not yet configured");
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
    // TODO: real VFD transfer API call when sandbox is ready
    throw new Error("VFD live mode not yet configured");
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
    throw new Error("VFD live mode not yet configured");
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
    throw new Error("VFD live mode not yet configured");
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
    throw new Error("VFD live mode not yet configured");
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
    throw new Error("VFD live mode not yet configured");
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
    // TODO: real VFD status check when sandbox is ready
    throw new Error("VFD live mode not yet configured");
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
    throw new Error("VFD live mode not yet configured");
  }

  async getProviderBalance(): Promise<ProviderBalanceResult> {
    if (MOCK_MODE) {
      await delay(300);
      return { balance: 0, currency: "NGN", asOf: new Date().toISOString() };
    }
    // TODO: real VFD settlement-account balance API call when sandbox is ready
    throw new Error("VFD live mode not yet configured");
  }

  isMockMode(): boolean {
    return MOCK_MODE;
  }

  // HMAC-SHA256 over the raw request body, hex-encoded, compared in constant
  // time. This is the standard shape for VFD's webhook signing (adjust the
  // header name / algorithm here if the real sandbox docs specify
  // otherwise — nothing outside this file needs to change either way).
  verifyWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined): boolean {
    if (MOCK_MODE) return true; // nothing signs mock-mode test calls
    if (!signatureHeader) return false;

    const secret = process.env.VFD_WEBHOOK_SECRET;
    if (!secret) {
      console.error("[VFD] VFD_WEBHOOK_SECRET is not set — refusing to trust any webhook in live mode");
      return false;
    }

    const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
    const expectedBuf = Buffer.from(expected, "utf8");
    const gotBuf = Buffer.from(signatureHeader, "utf8");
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

    const providerReference = (payload.reference ?? payload.providerReference ?? payload.txnRef) as string | undefined;
    const rawStatus = String(payload.status ?? "").toLowerCase();
    if (!providerReference || !rawStatus) return null;

    const status: WebhookEvent["status"] =
      rawStatus === "success" || rawStatus === "successful" || rawStatus === "completed" ? "success"
      : rawStatus === "failed" || rawStatus === "declined" ? "failed"
      : "pending";

    // Provider-shape TODO: field name for the credited virtual account
    // number is a reasonable guess (accountNumber/virtualAccountNumber),
    // not yet verified against VFD's real webhook payload (sandbox not
    // received — see the carry-forward note in WHAT_NOT_DONE_YET.md).
    // Mock mode never exercises this path since VFDPaymentProvider has no
    // way to synthesize an unprompted inbound webhook — it's tested via a
    // manually-constructed WebhookEvent in verification, not this parser.
    const destinationAccountNumber = (payload.accountNumber ?? payload.virtualAccountNumber ?? payload.destinationAccountNumber) as string | undefined;

    return {
      eventType: String(payload.eventType ?? payload.type ?? "transaction.update"),
      providerReference,
      status,
      amount: typeof payload.amount === "number" ? payload.amount : undefined,
      destinationAccountNumber,
      raw: payload,
    };
  }
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

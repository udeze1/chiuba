// VFD MFB Payment Provider
// Mock mode active until VFD sandbox credentials are received.
// When sandbox arrives: set VFD_MOCK_MODE=false and fill real API calls below.

const MOCK_MODE = process.env.VFD_MOCK_MODE !== "false";

export type VFDTransferPayload = {
  amount: number;
  destinationAccountNumber: string;
  destinationBankCode: string;
  narration: string;
  reference: string;
};

export type VFDTransferResult = {
  success: boolean;
  reference: string;
  providerReference: string;
  status: "success" | "failed" | "pending";
  message: string;
};

export type VFDNameEnquiryResult = {
  success: boolean;
  accountName: string;
  accountNumber: string;
  bankCode: string;
};

export const VFDProvider = {
  // Verify a bank account and return the account name
  async nameEnquiry(accountNumber: string, bankCode: string): Promise<VFDNameEnquiryResult> {
    if (MOCK_MODE) {
      await delay(600);
      return {
        success: true,
        accountName: "MOCK ACCOUNT NAME",
        accountNumber,
        bankCode,
      };
    }

    // TODO: Replace with real VFD name enquiry API call when sandbox is ready
    throw new Error("VFD live mode not yet configured");
  },

  // Send money to an external bank account
  async transfer(payload: VFDTransferPayload): Promise<VFDTransferResult> {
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

    // TODO: Replace with real VFD transfer API call when sandbox is ready
    throw new Error("VFD live mode not yet configured");
  },

  // Fund a user wallet from external source (deposit)
  async deposit(reference: string, amount: number): Promise<VFDTransferResult> {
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

    // TODO: Replace with real VFD deposit API call when sandbox is ready
    throw new Error("VFD live mode not yet configured");
  },

  // Purchase airtime for a phone number
  async buyAirtime(phone: string, amount: number, network: string, reference: string): Promise<VFDTransferResult> {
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
    // TODO: Replace with real VFD airtime API call when sandbox is ready
    throw new Error("VFD live mode not yet configured");
  },

  // Purchase a data bundle for a phone number
  async buyData(phone: string, planCode: string, network: string, reference: string): Promise<VFDTransferResult> {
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
    // TODO: Replace with real VFD data API call when sandbox is ready
    throw new Error("VFD live mode not yet configured");
  },

  // Pay a utility bill (electricity, cable TV, water, etc.)
  async payBill(billType: string, customerId: string, amount: number, reference: string): Promise<VFDTransferResult> {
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
    // TODO: Replace with real VFD bill payment API call when sandbox is ready
    throw new Error("VFD live mode not yet configured");
  },

  // Check transaction status by provider reference
  async checkStatus(providerReference: string): Promise<VFDTransferResult> {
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

    // TODO: Replace with real VFD status check when sandbox is ready
    throw new Error("VFD live mode not yet configured");
  },
};

// Alias used throughout the codebase
export const vfd = VFDProvider;

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

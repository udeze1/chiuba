// VFD KYC Provider
// Mock mode active until VFD sandbox credentials are received — same gate as
// backend/src/lib/vfd.ts (payments), since it's the same provider relationship.
import type { KYCProvider, KYCVerificationResult } from "./types";

const MOCK_MODE = process.env.VFD_MOCK_MODE !== "false";

export const vfdKYCProvider: KYCProvider = {
  async verifyBVN(bvn: string): Promise<KYCVerificationResult> {
    if (MOCK_MODE) {
      await delay(700);
      return {
        success: true,
        verifiedFullName: "MOCK VERIFIED USER",
        providerReference: `VFD-BVN-MOCK-${Date.now()}`,
      };
    }

    // TODO: Replace with real VFD BVN lookup API call when sandbox is ready
    throw new Error("VFD KYC live mode not yet configured");
  },

  async verifyNIN(nin: string): Promise<KYCVerificationResult> {
    if (MOCK_MODE) {
      await delay(700);
      return {
        success: true,
        verifiedFullName: "MOCK VERIFIED USER",
        providerReference: `VFD-NIN-MOCK-${Date.now()}`,
      };
    }

    // TODO: Replace with real VFD NIN lookup API call when sandbox is ready
    throw new Error("VFD KYC live mode not yet configured");
  },
};

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// VFD KYC Provider
// Mock mode active until VFD sandbox credentials are received — same gate as
// backend/src/lib/vfd.ts (payments), since it's the same provider relationship.
import type { KYCProvider, KYCVerificationResult, LivenessCheckResult } from "./types";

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

  async verifyLiveness(selfieImageBase64: string): Promise<LivenessCheckResult> {
    if (MOCK_MODE) {
      await delay(900); // slightly longer than BVN/NIN mock — a real liveness call is real image processing, not a lookup
      if (!selfieImageBase64 || selfieImageBase64.length === 0) {
        return {
          success: false,
          livenessScore: null,
          matchScore: null,
          providerReference: `VFD-LIVENESS-MOCK-${Date.now()}`,
          message: "No selfie image received.",
        };
      }
      return {
        success: true,
        livenessScore: 0.97,
        matchScore: 0.95,
        providerReference: `VFD-LIVENESS-MOCK-${Date.now()}`,
      };
    }

    // TODO: Replace with real VFD Liveness Check + Image Match API call(s)
    // when their docs arrive — request shape, response shape, and whether
    // this is one call or two are all unconfirmed (see this method's own
    // type comment in types.ts).
    throw new Error("VFD liveness check live mode not yet configured");
  },
};

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

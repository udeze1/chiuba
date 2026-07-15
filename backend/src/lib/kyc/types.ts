// Generic KYC provider contract — any provider (VFD today, others later) plugs
// in here. Routes and the mobile app depend only on this shape, never on a
// specific provider's API.

export type KYCVerificationResult = {
  success: boolean;
  verifiedFullName: string | null;
  providerReference: string;
  matchScore?: number;
  message?: string; // present on failure — safe to surface to the user
};

export interface KYCProvider {
  verifyBVN(bvn: string): Promise<KYCVerificationResult>;
  verifyNIN(nin: string): Promise<KYCVerificationResult>;
}

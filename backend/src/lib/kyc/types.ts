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

// CBN Instant Payment Guidelines (12 March 2026) — a liveness check,
// confirming a real physical person is present (not a photo/video/deepfake),
// is required before an online account can move money. VFD bills this
// (₦90) and a separate "Image Match" check (₦40, selfie vs. the BVN/NIN
// photo on file) as two distinct line items — but it's unconfirmed whether
// their API is one call returning both signals or two separate calls, since
// their real Liveness/Image Match docs haven't arrived yet (see
// docs/VFD_SANDBOX_REQUEST.md, which doesn't even list this capability —
// it needs to be requested). Modeled here as ONE call returning both
// scores, the simpler assumption; splitting into two provider methods
// later, if VFD's real contract requires it, is a contained follow-up, not
// a redesign — nothing outside vfdProvider.ts would need to change.
export type LivenessCheckResult = {
  success: boolean;
  livenessScore: number | null; // 0–1, provider-defined confidence
  matchScore: number | null;    // 0–1, selfie-vs-BVN/NIN-photo confidence
  providerReference: string;
  message?: string; // present on failure — safe to surface to the user
};

export interface KYCProvider {
  verifyBVN(bvn: string): Promise<KYCVerificationResult>;
  verifyNIN(nin: string): Promise<KYCVerificationResult>;
  // selfieImageBase64: the captured selfie, base64-encoded — the exact
  // request shape (this vs. multipart, vs. a short video) is unconfirmed
  // until VFD's real Liveness Check API docs arrive; this is the mock-mode
  // contract only.
  verifyLiveness(selfieImageBase64: string): Promise<LivenessCheckResult>;
}

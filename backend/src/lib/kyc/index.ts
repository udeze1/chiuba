import type { KYCProvider } from "./types";
import { vfdKYCProvider } from "./vfdProvider";

// Swap point for future providers — add a branch (or an env-driven selector)
// here; routes, the mobile app, and the onboarding flow never change.
export function getKYCProvider(): KYCProvider {
  return vfdKYCProvider;
}

export type { KYCProvider, KYCVerificationResult } from "./types";
export { runIdentityLookup, runLivenessAndMatch, kycProviderMode } from "./adapter";
export * from "./contract";

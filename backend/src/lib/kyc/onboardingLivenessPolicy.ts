import { thresholdsFromEnv, type LivenessThresholds } from "./livenessAttempt";

// KYC Stage 4 (KYC-03, D-K8): what a liveness / image-match result must show before the onboarding selfie step counts. Pure: no provider, database or network.
// Thresholds are operator configuration (LIVENESS_MIN_SCORE, IMAGE_MATCH_MIN_SCORE); the provider's real scale is not yet known, so no value is invented here.
//   * mock mode  : the mock only proves a well-formed photo arrived. It is accepted for development and recorded as mode "mock" (never as live evidence).
//   * live mode  : BOTH thresholds must be configured, otherwise nothing passes (fail closed, reason "policy_unset"). A missing score, or a score below its threshold, fails.
//   * marginal handling (D-K8) is undecided: any score below its threshold is a plain failure that allows a retry. No "review band" is invented.
export type LivenessProviderResult = { success: boolean; livenessScore: number | null; matchScore: number | null; providerReference?: string; message?: string };
export type OnboardingLivenessVerdict = { passed: true; mode: "mock" | "live"; thresholds: LivenessThresholds | null } | { passed: false; mode: "mock" | "live"; reason: string; thresholds: LivenessThresholds | null };

export function evaluateOnboardingLiveness(result: LivenessProviderResult, env: Record<string, string | undefined> = process.env): OnboardingLivenessVerdict {
  const mode: "mock" | "live" = env.VFD_MOCK_MODE === "false" ? "live" : "mock";
  const thresholds = thresholdsFromEnv(env);
  if (!result.success) return { passed: false, mode, reason: "provider_did_not_pass", thresholds };
  if (mode === "mock") return { passed: true, mode, thresholds };
  if (!thresholds || thresholds.minMatch === null) return { passed: false, mode, reason: "policy_unset", thresholds };
  if (result.livenessScore === null || !Number.isFinite(result.livenessScore) || result.livenessScore < thresholds.minLiveness) return { passed: false, mode, reason: "liveness_below_threshold", thresholds };
  if (result.matchScore === null || !Number.isFinite(result.matchScore)) return { passed: false, mode, reason: "image_match_unavailable", thresholds };
  if (result.matchScore < thresholds.minMatch) return { passed: false, mode, reason: "image_match_below_threshold", thresholds };
  return { passed: true, mode, thresholds };
}

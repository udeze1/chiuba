import { apiRequest, ApiError } from "./apiClient";
import type { OnboardingStatus } from "./onboardingDecision";

// ── Onboarding progress: the server decides, the phone reconciles ─────────────────────────────────────────────────────────────────────────────────────────
// What the customer has finished is recorded by the backend (GET /auth/onboarding-status reads the database). The phone also keeps local notes (a saved session, a "liveness
// done" flag, a PIN hash); those are conveniences and are never accepted as proof that a verification happened. Everything below is pure so it can be tested for every
// interruption point.
export { decideResume, routeForStage } from "./onboardingDecision";
export type { OnboardingStage, OnboardingStatus, ResumeDecision } from "./onboardingDecision";

/** Fetch the server's answer. Returns { rejected: true } for a 401 and { status: null } when the server could not be reached in time. */
export async function fetchOnboardingStatus(timeoutMs = 7000): Promise<{ status: OnboardingStatus | null; rejected: boolean }> {
  try {
    const status = await Promise.race([
      apiRequest<OnboardingStatus>("/auth/onboarding-status"),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), timeoutMs)),
    ]);
    return { status, rejected: false };
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return { status: null, rejected: true };
    return { status: null, rejected: false };
  }
}

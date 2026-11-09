// Pure onboarding-resume decisions (no network, no native modules) so every interruption point can be tested. See onboardingStatus.ts for the network call.
export type OnboardingStage = "identity" | "liveness" | "pin" | "complete";
export type OnboardingStatus = { stage: OnboardingStage; phone: string | null; identityVerified: boolean; livenessVerified: boolean; pinSet: boolean;
  /** the account has a PIN the SERVER can check (one PIN, any phone) / that PIN has been proven in THIS sign-in session. Absent from older servers: treated as false. */
  pinEnrolled?: boolean; pinVerifiedThisSession?: boolean; pinLength?: number };

export type ResumeDecision =
  | { kind: "signed_out" }                                           // no usable session: start at Welcome
  | { kind: "step"; route: "VerifyIdentity" | "LivenessCheck" | "CreatePin" | "EnterPin"; phone: string }
  | { kind: "ready" };                                               // onboarding finished and this phone has its PIN: normal login

/** PURE. What to show first, from the saved session, the server's answer (null when it could not be reached) and the phone's own notes. */
export function decideResume(input: {
  session: { phone: string } | null;
  status: OnboardingStatus | null;
  sessionRejected: boolean;                 // the server answered 401: the saved session is no longer valid
  local: { livenessFlag: boolean; hasPin: boolean };
}): ResumeDecision {
  const { session, status, sessionRejected, local } = input;
  if (!session || sessionRejected) return { kind: "signed_out" };
  const phone = status?.phone ?? session.phone;

  if (status) {
    // The server is the authority. Local notes can only ADD a step on this phone (a new phone has no PIN yet); they can never remove one.
    if (status.stage === "identity") return { kind: "step", route: "VerifyIdentity", phone };
    if (status.stage === "liveness") return { kind: "step", route: "LivenessCheck", phone };
    if (status.stage === "pin") return { kind: "step", route: "CreatePin", phone };
    if (local.hasPin) return { kind: "ready" };
    // Complete on the server, but this phone has no PIN of its own yet (a new or reinstalled phone). If the account already has a server PIN the customer ENTERS their existing PIN
    // (one account, one PIN, on every phone); only an account with no server PIN at all must choose one (reset path, which needs a fresh phone code).
    return status.pinEnrolled ? { kind: "step", route: "EnterPin", phone } : { kind: "step", route: "CreatePin", phone };
  }

  // Server unreachable. Resume conservatively from the phone's own notes; the server re-checks the order on every step, so nothing can be skipped by relying on this.
  if (!local.livenessFlag) return { kind: "step", route: "VerifyIdentity", phone };               // not known to be past identity: begin at identity (it answers "already verified" quickly)
  if (!local.hasPin) return { kind: "step", route: "CreatePin", phone };
  return { kind: "ready" };
}

/** Which screen follows a given stage (used after each step completes). */
export function routeForStage(stage: OnboardingStage): "VerifyIdentity" | "LivenessCheck" | "CreatePin" | null {
  return stage === "identity" ? "VerifyIdentity" : stage === "liveness" ? "LivenessCheck" : stage === "pin" ? "CreatePin" : null;
}

/**
 * PURE. A forgotten-PIN reset is honoured ONLY by the caller that has just seen a phone code accepted (nextStep.ts, after VerifyNumber). It turns "ready" into create-PIN
 * (reset mode) and never changes a decision that already asks for an earlier step. The launch path (AuthProvider) never passes a reset, so a reset can not be started,
 * continued or completed without a fresh code.
 */
export function applyPinReset(decision: ResumeDecision, pinReset: boolean, phone: string): ResumeDecision {
  if (pinReset && decision.kind === "ready") return { kind: "step", route: "CreatePin", phone };
  return decision;
}

import { fetchOnboardingStatus, decideResume } from "./onboardingStatus";
import { applyPinReset, isDeviceReplacementPending, readyDestination } from "./onboardingDecision";
import { hasLocalPinFor, hasCompletedLiveness, getSession } from "./session";

// After any onboarding step (and after the phone code is accepted), ask the SERVER what is still outstanding and open exactly that screen. This is what stops a returning
// customer from repeating identity and liveness they already completed, and what stops anyone being shown a later step before an earlier one is done.
export type NextScreen =
  | { name: "VerifyIdentity" | "LivenessCheck" | "CreatePin" | "EnterPin"; params: { phoneNumber: string; reset?: boolean } }
  | { name: "MainTabs" };

type Nav = {
  replace: (name: "VerifyIdentity" | "LivenessCheck" | "CreatePin" | "EnterPin", params: { phoneNumber: string; reset?: boolean }) => void;
  reset: (state: { index: number; routes: { name: "MainTabs" }[] }) => void;
};

export async function nextScreenAfter(phone: string, opts: { pinReset?: boolean } = {}): Promise<NextScreen> {
  const { status, rejected } = await fetchOnboardingStatus();
  // G1 Option B: a phone that holds a fresh code but is not the bound phone goes to the PIN screen to prove the Login PIN (server-derived, so it also resumes after an app restart). Never true while the server switch is off.
  if (isDeviceReplacementPending(status)) return { name: "EnterPin", params: { phoneNumber: phone } };
  const session = await getSession();
  // The PIN on this phone counts only if it belongs to the account that just signed in; a different account chooses its own.
  const [livenessFlag, hasPin] = await Promise.all([hasCompletedLiveness(), session ? hasLocalPinFor(session.userId) : Promise.resolve(false)]);
  const base = decideResume({ session: { phone }, status, sessionRejected: rejected, local: { livenessFlag, hasPin } });
  // This function runs only right after a phone code was accepted, so it is the one place a forgotten-PIN reset may be honoured.
  const d = applyPinReset(base, opts.pinReset === true, phone);
  // A reset-style CreatePin is used for a forgotten PIN (just proved by a fresh code) and for an account that has no server PIN at all and no PIN on this phone to migrate.
  const resetStyle = d.kind === "step" && d.route === "CreatePin" && ((opts.pinReset === true && base.kind === "ready") || status?.stage === "complete");
  if (d.kind === "step") return { name: d.route, params: { phoneNumber: d.phone, ...(resetStyle ? { reset: true } : {}) } };
  if (d.kind === "ready") {
    // A phone code was just accepted, so this is a NEW session: the account PIN must be proven to the server before any money moves, even though this phone also holds a copy.
    // No server answer is NOT a reason to go into the app: the PIN screen checks again before it lets anyone through.
    if (readyDestination(status) === "EnterPin") return { name: "EnterPin", params: { phoneNumber: phone } };
    return { name: "MainTabs" };
  }
  return { name: "VerifyIdentity", params: { phoneNumber: phone } };         // no usable answer: the identity step reports "already verified" if it is
}

export function openScreen(navigation: Nav, next: NextScreen): void {
  if (next.name === "MainTabs") navigation.reset({ index: 0, routes: [{ name: "MainTabs" }] });
  else navigation.replace(next.name, next.params);
}

/** True for the server's "do the earlier step first" answers, which the app handles by opening the outstanding screen rather than showing an error. */
export const isOrderError = (code: string | undefined): boolean => code === "IDENTITY_REQUIRED" || code === "LIVENESS_REQUIRED";

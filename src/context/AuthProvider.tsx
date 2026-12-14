import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { getSession, clearSessionKeepingPin, hasLocalPinFor, adoptLegacyPinOwner, hasCompletedLiveness, markLivenessVerified, clearLivenessFlag } from "../lib/session";
import { decideResume, fetchOnboardingStatus } from "../lib/onboardingStatus";

// Where the app opens. The decision is made by decideResume() (lib/onboardingStatus.ts) from the saved session, the SERVER's record of onboarding progress, and this phone's
// own notes; the notes can add a step on this phone (a new phone has no PIN yet) but can never remove a verification the server has not recorded.
type AuthContextValue = {
  isLoading: boolean;
  isAuthenticated: boolean;
  // Each pending* value means: a saved session exists, onboarding is not finished, and this is the next outstanding step (with the customer's phone number).
  pendingIdentityPhone: string | null;   // BVN/NIN not verified yet
  pendingLivenessPhone: string | null;   // identity verified, selfie/liveness not yet
  pendingPinPhone: string | null;        // liveness verified, PIN not set (or this phone has no PIN yet)
  pendingEnterPin: boolean;              // ...and the account already has a PIN: enter it (instead of creating one)
  setAuthenticated: (value: boolean) => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [isLoading, setIsLoading] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [pendingIdentityPhone, setPendingIdentityPhone] = useState<string | null>(null);
  const [pendingLivenessPhone, setPendingLivenessPhone] = useState<string | null>(null);
  const [pendingPinPhone, setPendingPinPhone] = useState<string | null>(null);
  const [pendingEnterPin, setPendingEnterPin] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const session = await getSession();
        if (!session) { setIsAuthenticated(false); return; }

        await adoptLegacyPinOwner(session.userId);              // a PIN made before owners were recorded belongs to the account whose session this is
        const [livenessFlag, hasPin, remote] = await Promise.all([hasCompletedLiveness(), hasLocalPinFor(session.userId), fetchOnboardingStatus()]);
        const decision = decideResume({ session, status: remote.status, sessionRejected: remote.rejected, local: { livenessFlag, hasPin } });

        // Keep the phone's note honest: it follows the server whenever the server answered.
        if (remote.status) {
          if (remote.status.livenessVerified && !livenessFlag) await markLivenessVerified();
          if (!remote.status.livenessVerified && livenessFlag) await clearLivenessFlag();
        }

        if (decision.kind === "signed_out") {
          if (remote.rejected) await clearSessionKeepingPin();     // the saved session is no longer valid (expired or revoked): drop the tokens, keep this phone's PIN, and sign in again with a code
          setIsAuthenticated(false);
        } else if (decision.kind === "ready") {
          setIsAuthenticated(true);
        } else if (decision.route === "VerifyIdentity") {
          setPendingIdentityPhone(decision.phone);
        } else if (decision.route === "LivenessCheck") {
          setPendingLivenessPhone(decision.phone);
        } else {
          setPendingPinPhone(decision.phone);
          setPendingEnterPin(decision.route === "EnterPin");
        }
      } catch (err) {
        console.error("[AUTH] Failed to load saved session:", (err as Error).message);
        setIsAuthenticated(false);
      } finally {
        setIsLoading(false);
      }
    })();
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ isLoading, isAuthenticated, pendingIdentityPhone, pendingLivenessPhone, pendingPinPhone, pendingEnterPin, setAuthenticated: setIsAuthenticated }),
    [isLoading, isAuthenticated, pendingIdentityPhone, pendingLivenessPhone, pendingPinPhone, pendingEnterPin]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within an AuthProvider");
  return ctx;
}

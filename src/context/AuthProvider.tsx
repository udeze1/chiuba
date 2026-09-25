import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { getSession, hasLocalPin, hasCompletedLiveness } from "../lib/session";

type AuthContextValue = {
  isLoading: boolean;
  isAuthenticated: boolean;
  // Set when a session exists but the CBN-required liveness check hasn't
  // completed yet — happens if the app is closed between
  // VerifyIdentityScreen success and LivenessCheckScreen completion. Checked
  // BEFORE pendingPinPhone below, since liveness comes first in the real
  // onboarding sequence — resume there, not CreatePin, so a user can never
  // land in MainTabs having skipped it.
  pendingLivenessPhone: string | null;
  // Set when a session exists and liveness is done, but no local PIN has
  // been set yet — happens if the app is closed between LivenessCheckScreen
  // success and CreatePinScreen completion. Resume at CreatePin with this
  // phone rather than landing in MainTabs unprotected.
  pendingPinPhone: string | null;
  setAuthenticated: (value: boolean) => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [isLoading, setIsLoading] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [pendingLivenessPhone, setPendingLivenessPhone] = useState<string | null>(null);
  const [pendingPinPhone, setPendingPinPhone] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const session = await getSession();
        if (!session) {
          setIsAuthenticated(false);
          return;
        }
        const livenessDone = await hasCompletedLiveness();
        if (!livenessDone) {
          setPendingLivenessPhone(session.phone);
          return;
        }
        const pinExists = await hasLocalPin();
        if (!pinExists) {
          setPendingPinPhone(session.phone);
        } else {
          setIsAuthenticated(true);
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
    () => ({ isLoading, isAuthenticated, pendingLivenessPhone, pendingPinPhone, setAuthenticated: setIsAuthenticated }),
    [isLoading, isAuthenticated, pendingLivenessPhone, pendingPinPhone]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within an AuthProvider");
  return ctx;
}

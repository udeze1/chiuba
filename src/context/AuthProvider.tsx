import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { getSession, hasLocalPin } from "../lib/session";

type AuthContextValue = {
  isLoading: boolean;
  isAuthenticated: boolean;
  // Set when a session exists (account was created at identity verification)
  // but no local PIN has been set yet — happens if the app is closed between
  // VerifyIdentityScreen success and CreatePinScreen completion. Resume at
  // CreatePin with this phone rather than landing in MainTabs unprotected.
  pendingPinPhone: string | null;
  setAuthenticated: (value: boolean) => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [isLoading, setIsLoading] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [pendingPinPhone, setPendingPinPhone] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const session = await getSession();
        if (!session) {
          setIsAuthenticated(false);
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
    () => ({ isLoading, isAuthenticated, pendingPinPhone, setAuthenticated: setIsAuthenticated }),
    [isLoading, isAuthenticated, pendingPinPhone]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within an AuthProvider");
  return ctx;
}

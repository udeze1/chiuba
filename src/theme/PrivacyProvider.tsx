import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import * as SecureStore from "expo-secure-store";

const PRIVACY_STORAGE_KEY = "chiuba_hide_sensitive_stats";

type PrivacyContextValue = {
  hideStats: boolean;
  setHideStats: (value: boolean) => void;
  isLoaded: boolean;
};

const PrivacyContext = createContext<PrivacyContextValue | null>(null);

export function PrivacyProvider({ children }: { children: ReactNode }) {
  const [hideStats, setHideStatsState] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    SecureStore.getItemAsync(PRIVACY_STORAGE_KEY)
      .then((stored) => {
        if (stored === "true") setHideStatsState(true);
      })
      .catch((err) => {
        console.error("[PRIVACY] Failed to load saved preference, using default:", (err as Error).message);
      })
      .finally(() => setIsLoaded(true));
  }, []);

  function setHideStats(next: boolean) {
    setHideStatsState(next);
    SecureStore.setItemAsync(PRIVACY_STORAGE_KEY, String(next)).catch((err) => {
      console.error("[PRIVACY] Failed to persist preference:", (err as Error).message);
    });
  }

  const value = useMemo<PrivacyContextValue>(
    () => ({ hideStats, setHideStats, isLoaded }),
    [hideStats, isLoaded]
  );

  return <PrivacyContext.Provider value={value}>{children}</PrivacyContext.Provider>;
}

export function usePrivacy(): PrivacyContextValue {
  const ctx = useContext(PrivacyContext);
  if (!ctx) throw new Error("usePrivacy must be used within a PrivacyProvider");
  return ctx;
}

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useColorScheme } from "react-native";
import * as SecureStore from "expo-secure-store";
import { DEFAULT_APPEARANCE, type AppearanceMode, type ResolvedAppearance } from "./tokens";

const APPEARANCE_STORAGE_KEY = "chiuba_appearance";

type AppearanceContextValue = {
  mode: AppearanceMode;                     // the user's chosen setting
  resolvedAppearance: ResolvedAppearance;   // "system" resolved to an actual light/dark
  setMode: (mode: AppearanceMode) => void;
};

const AppearanceContext = createContext<AppearanceContextValue | null>(null);

function isAppearanceMode(value: string | null): value is AppearanceMode {
  return value === "light" || value === "dark" || value === "system";
}

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const systemScheme = useColorScheme(); // "light" | "dark" | null, live-updates if OS setting changes
  const [mode, setModeState] = useState<AppearanceMode>(DEFAULT_APPEARANCE);

  useEffect(() => {
    SecureStore.getItemAsync(APPEARANCE_STORAGE_KEY)
      .then((stored) => {
        if (isAppearanceMode(stored)) setModeState(stored);
      })
      .catch((err) => {
        console.error("[APPEARANCE] Failed to load saved appearance, using default:", (err as Error).message);
      });
  }, []);

  function setMode(next: AppearanceMode) {
    setModeState(next);
    SecureStore.setItemAsync(APPEARANCE_STORAGE_KEY, next).catch((err) => {
      console.error("[APPEARANCE] Failed to persist appearance choice:", (err as Error).message);
    });
  }

  const resolvedAppearance: ResolvedAppearance =
    mode === "system" ? (systemScheme === "dark" ? "dark" : "light") : mode;

  const value = useMemo<AppearanceContextValue>(
    () => ({ mode, resolvedAppearance, setMode }),
    [mode, resolvedAppearance]
  );

  return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>;
}

export function useAppearance(): AppearanceContextValue {
  const ctx = useContext(AppearanceContext);
  if (!ctx) throw new Error("useAppearance must be used within an AppearanceProvider");
  return ctx;
}

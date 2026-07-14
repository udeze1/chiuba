import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import * as SecureStore from "expo-secure-store";
import { resolveTokens, DEFAULT_THEME, type ThemeName, type ThemeTokens } from "./tokens";
import { useAppearance } from "./AppearanceProvider";

const THEME_STORAGE_KEY = "chiuba_theme";

type ThemeContextValue = {
  themeName: ThemeName;
  tokens: ThemeTokens;
  setTheme: (name: ThemeName) => void;
  isLoaded: boolean;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

function isThemeName(value: string | null): value is ThemeName {
  return value === "green" || value === "gold" || value === "black" || value === "white";
}

// Must render inside AppearanceProvider — resolved tokens depend on both the
// selected accent (this provider) and the resolved light/dark appearance.
export function ThemeProvider({ children }: { children: ReactNode }) {
  const { resolvedAppearance } = useAppearance();
  const [themeName, setThemeName] = useState<ThemeName>(DEFAULT_THEME);
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    SecureStore.getItemAsync(THEME_STORAGE_KEY)
      .then((stored) => {
        if (isThemeName(stored)) setThemeName(stored);
      })
      .catch((err) => {
        console.error("[THEME] Failed to load saved theme, using default:", (err as Error).message);
      })
      .finally(() => setIsLoaded(true));
  }, []);

  function setTheme(name: ThemeName) {
    setThemeName(name);
    SecureStore.setItemAsync(THEME_STORAGE_KEY, name).catch((err) => {
      console.error("[THEME] Failed to persist theme choice:", (err as Error).message);
    });
  }

  // Memoized so screens re-render only when the resolved tokens actually
  // change (theme selection OR appearance), not on every provider render.
  const value = useMemo<ThemeContextValue>(
    () => ({ themeName, tokens: resolveTokens(themeName, resolvedAppearance), setTheme, isLoaded }),
    [themeName, resolvedAppearance, isLoaded]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within a ThemeProvider");
  return ctx;
}

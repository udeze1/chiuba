// Centralized theme tokens, split across two independent axes:
//
//  - Appearance (light / dark / system) — the neutral UI: backgrounds,
//    surfaces, text, borders. Affects the whole app's look.
//  - Theme (green / gold / black / white) — the accent color: primary
//    buttons, active icons, badges, highlights. Affects semantic meaning,
//    not the base UI.
//
// These are genuinely independent settings (confirmed 2026-07-14): a user
// can be on Dark appearance with a Gold theme, Light appearance with a
// Black theme, etc. Components never hardcode a color — they read the
// resolved ThemeTokens via useTheme() (see ThemeProvider.tsx).
//
// Accent tokens are NOT a mechanical light->dark inversion. Each theme's
// dark-mode values were reconsidered on their own terms:
//  - Green/Gold: shifted to a brighter, more saturated tint so the accent
//    still pops against a dark background (a straight reuse of the light
//    values would look muddy/low-contrast on dark surfaces).
//  - Black: literally inverts to a light silver accent in dark mode — a
//    near-black button on a near-black background has ~zero contrast, so
//    the "monochrome premium" idea has to flip which end of the scale it
//    sits on.
//  - White: the opposite problem in reverse. In light mode a white primary
//    is invisible on a white page, so it renders as an outlined neutral
//    (see the light-mode comment below). In dark mode a white fill has
//    real contrast against a dark background, so it can be a clean solid
//    white button there instead.

export type ThemeName = "green" | "gold" | "black" | "white";
export type AppearanceMode = "light" | "dark" | "system";
export type ResolvedAppearance = "light" | "dark";

type NeutralTokens = {
  background: string;
  surface: string;
  textPrimary: string;
  textSecondary: string;
  success: string;
  warning: string;
  error: string;
  disabled: string;
};

type AccentTokens = {
  primary: string;
  primaryLight: string;   // soft tinted background for chips/badges/highlights
  primaryDark: string;    // emphasis text/icons — a dark shade in light mode,
                          // a light shade in dark mode; the role is "reads
                          // well as emphasis on the current background", not
                          // literally "darker".
  onPrimary: string;      // text/icon color guaranteed readable on `primary`
  card: string;           // CHiUBA's signature tinted card background
  border: string;         // subtle tinted border matching the card treatment
};

export type ThemeTokens = NeutralTokens & AccentTokens;

// ── Appearance-only neutrals — shared by every theme ────────────────────────
const NEUTRALS: Record<ResolvedAppearance, NeutralTokens> = {
  light: {
    background: "#F9FAFB",
    surface: "#FFFFFF",
    textPrimary: "#1F2937",
    textSecondary: "#6B7280",
    success: "#07B33B",
    warning: "#F59E0B",
    error: "#EF4444",
    disabled: "#D1D5DB",
  },
  dark: {
    background: "#0B0F14",
    surface: "#161B22",
    textPrimary: "#F3F4F6",
    textSecondary: "#9CA3AF",
    // Semantic colors keep the same hue in both modes (an error must always
    // read as "error") — only lifted slightly where the flat light-mode
    // value would wash out against a dark surface.
    success: "#34BF5C",
    warning: "#FBBF24",
    error: "#F87171",
    disabled: "#374151",
  },
};

// ── Theme accent tokens — per theme, per appearance ─────────────────────────
const ACCENTS: Record<ThemeName, Record<ResolvedAppearance, AccentTokens>> = {
  green: {
    light: {
      primary: "#07B33B",
      primaryLight: "#EAF9EF",
      primaryDark: "#0B5D2A",
      onPrimary: "#FFFFFF",
      card: "#EAF9EF",
      border: "#D4F0DD",
    },
    dark: {
      primary: "#34BF5C",
      primaryLight: "#12291C",
      primaryDark: "#6DD08A",
      onPrimary: "#06210F",
      card: "#12291C",
      border: "#1E4430",
    },
  },
  gold: {
    light: {
      primary: "#FFC107",
      primaryLight: "#FFF8E1",
      primaryDark: "#92400E",
      // Gold is too light for white text (fails contrast) — reuse the
      // app's standard dark text color instead of inventing a one-off.
      onPrimary: "#1F2937",
      card: "#FFF8E1",
      border: "#FFECB3",
    },
    dark: {
      primary: "#FFCA28",
      primaryLight: "#2E2504",
      primaryDark: "#FFD54F",
      onPrimary: "#2B1D00",
      card: "#2E2504",
      border: "#4A3B0A",
    },
  },
  black: {
    light: {
      // Not pure #000 as the resting fill — CLAUDE.md calls black a "used
      // sparingly" premium/structure color, so this reads as rich charcoal
      // rather than harsh. Pure black is reserved for the pressed state.
      primary: "#111827",
      primaryLight: "#F3F4F6",
      primaryDark: "#000000",
      onPrimary: "#FFFFFF",
      card: "#F3F4F6",
      border: "#E5E7EB",
    },
    dark: {
      // Inverted on purpose: a near-black accent on a near-black background
      // has no contrast, so "Black" becomes a light silver accent here —
      // still monochrome/premium, just the other end of the scale.
      primary: "#E5E7EB",
      primaryLight: "#1F2937",
      primaryDark: "#F9FAFB",
      onPrimary: "#111827",
      card: "#1F2937",
      border: "#374151",
    },
  },
  white: {
    light: {
      // A literal white "primary" is illegible here for two reasons: it's
      // used directly as icon/accent-text color in many places (not just
      // button fills), and the old primaryDark ("#E5E7EB", a light gray)
      // was meant as a subtle pressed-state shade but is actually consumed
      // everywhere as emphasis TEXT color (headers, badges) — both fail
      // against a light background. "White" in light mode reads as a
      // monochrome dark-ink accent instead (readable everywhere primary/
      // primaryDark are used), matching how "Black" is already handled;
      // the two stay genuinely distinct once you switch to Dark appearance
      // (White → crisp solid white, Black → soft silver).
      primary: "#1F2937",
      primaryLight: "#F3F4F6",
      primaryDark: "#111827",
      onPrimary: "#FFFFFF",
      card: "#F3F4F6",
      border: "#E5E7EB",
    },
    dark: {
      // The outline trick is no longer needed — a white fill has real,
      // strong contrast against a dark background, so it can be a clean
      // solid white "high-contrast" accent here instead.
      primary: "#FFFFFF",
      primaryLight: "#1C1F23",
      primaryDark: "#D1D5DB",
      onPrimary: "#111827",
      card: "#1C1F23",
      border: "#374151",
    },
  },
};

export function resolveTokens(theme: ThemeName, appearance: ResolvedAppearance): ThemeTokens {
  return { ...NEUTRALS[appearance], ...ACCENTS[theme][appearance] };
}

export const DEFAULT_THEME: ThemeName = "green";
export const DEFAULT_APPEARANCE: AppearanceMode = "system";

export const THEME_LABELS: Record<ThemeName, string> = {
  green: "Green",
  gold: "Golden Yellow",
  black: "Black",
  white: "White",
};

export const APPEARANCE_LABELS: Record<AppearanceMode, string> = {
  light: "Light",
  dark: "Dark",
  system: "System Default",
};

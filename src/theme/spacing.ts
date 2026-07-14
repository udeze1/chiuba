// Spacing, radius, and shadow tokens — static constants, same reasoning as
// typography.ts: these don't vary with appearance/theme, so no provider is
// needed. Values match what was already the dominant pattern across the app
// (e.g. card shadowOpacity 0.06/shadowRadius 12, CTA glow shadowOpacity 0.4)
// — this centralizes what was previously copy-pasted into every file.

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  base: 16,
  lg: 20,
  xl: 24,
  xxl: 32,
  xxxl: 40,
} as const;

export const radius = {
  sm: 8,
  md: 14,
  lg: 20,
  xl: 24,
  full: 9999,
} as const;

// Neutral shadows — same for every theme (a shadow isn't a brand color).
export const shadows = {
  card: {
    shadowColor: "#000",
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  raised: {
    shadowColor: "#000",
    shadowOpacity: 0.08,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 4 },
    elevation: 5,
  },
} as const;

// The one shadow that IS theme-colored (a primary-tinted "glow" under a CTA
// button) — takes the current theme's primary color as input rather than
// being a static value.
export function glowShadow(color: string) {
  return {
    shadowColor: color,
    shadowOpacity: 0.4,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  };
}

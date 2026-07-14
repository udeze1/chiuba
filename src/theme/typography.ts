// Production typography scale — Apple HIG-inspired (SF Pro's hierarchy
// philosophy), adapted to CHiUBA's own identity, not copied verbatim.
//
// The core fix this scale exists for: the app over-used bold (700/800) for
// almost every heading, label, and even body text — 376 bold usages vs. 98
// lighter ones across the codebase (2026-07 audit). Apple's actual approach
// is that body text is REGULAR weight and bold caps out at "semibold" (600)
// for nearly everything; true bold (700) is reserved for rare hero moments.
// Hierarchy comes from size + weight + spacing together, not from reaching
// for bold by default.
//
// Static tokens — unlike src/theme/tokens.ts (colors), typography doesn't
// vary with appearance or theme, so no provider/context is needed here.
// Usage: spread into a Text's style array alongside the color token:
//   style={[typography.screenTitle, { color: tokens.primaryDark }]}

export type TypographyStyle = {
  fontSize: number;
  fontWeight: "400" | "500" | "600" | "700";
  lineHeight?: number;
  letterSpacing?: number;
};

export const typography = {
  // Hero numbers/headlines only — Welcome screen, balance display, success
  // screens. The one place true bold survives.
  display: {
    fontSize: 34,
    fontWeight: "700",
    lineHeight: 41,
    letterSpacing: -0.4,
  },

  // Header titles ("Bills", "Profile", "Theme") — was bold, now semibold.
  screenTitle: {
    fontSize: 20,
    fontWeight: "600",
    lineHeight: 25,
    letterSpacing: -0.2,
  },

  // In-screen section headers ("Quick Actions", "Recent Transactions").
  sectionTitle: {
    fontSize: 17,
    fontWeight: "600",
    lineHeight: 22,
  },

  // Individual card/row titles (bank name, group name, ticket title).
  cardTitle: {
    fontSize: 16,
    fontWeight: "600",
    lineHeight: 21,
  },

  // Primary readable text — where most over-bolding lived. Regular weight.
  body: {
    fontSize: 15,
    fontWeight: "400",
    lineHeight: 21,
  },

  // Subtitles, timestamps, helper text under a title.
  secondaryBody: {
    fontSize: 13,
    fontWeight: "400",
    lineHeight: 18,
  },

  // Fine print, field hints, footnotes.
  caption: {
    fontSize: 12,
    fontWeight: "400",
    lineHeight: 16,
  },

  // Button labels — was bold, now semibold (still reads as "actionable").
  button: {
    fontSize: 16,
    fontWeight: "600",
    letterSpacing: -0.1,
  },

  // Form field labels.
  label: {
    fontSize: 13,
    fontWeight: "600",
    letterSpacing: 0.2,
  },

  // Chips, tab labels, tiny uppercase eyebrows ("QUICK HELP").
  smallLabel: {
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.4,
  },
} as const satisfies Record<string, TypographyStyle>;

export type TypographyToken = keyof typeof typography;

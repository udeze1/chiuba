// Nunito font-family name constants (loaded via @expo-google-fonts/nunito +
// expo-font in App.tsx). Scoped intentionally: only brand/marketing surfaces
// that come with a specific Figma-specified typeface (currently the Welcome
// screen) opt into these — the app-wide `typography.ts` scale stays on the
// system font for every other screen, so this doesn't change established
// typography anywhere else.
export const nunito = {
  regular: "Nunito_400Regular",
  medium: "Nunito_500Medium",
  semiBold: "Nunito_600SemiBold",
  bold: "Nunito_700Bold",
  extraBold: "Nunito_800ExtraBold",
  black: "Nunito_900Black",
} as const;

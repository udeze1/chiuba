import "./global.css";
import { StatusBar } from "expo-status-bar";
import { NavigationContainer, DefaultTheme, DarkTheme } from "@react-navigation/native";
import { AppNavigator } from ".//src/navigation/AppNavigator";
import { AppearanceProvider, useAppearance } from "./src/theme/AppearanceProvider";
import { ThemeProvider, useTheme } from "./src/theme/ThemeProvider";

function NavigationRoot() {
  const { resolvedAppearance } = useAppearance();
  const { tokens } = useTheme();

  const navigationTheme = {
    ...(resolvedAppearance === "dark" ? DarkTheme : DefaultTheme),
    dark: resolvedAppearance === "dark",
    colors: {
      ...(resolvedAppearance === "dark" ? DarkTheme.colors : DefaultTheme.colors),
      primary: tokens.primary,
      background: tokens.background,
      card: tokens.surface,
      text: tokens.textPrimary,
      border: tokens.border,
    },
  };

  return (
    <NavigationContainer theme={navigationTheme}>
      <AppNavigator />
      <StatusBar style={resolvedAppearance === "dark" ? "light" : "dark"} />
    </NavigationContainer>
  );
}

export default function App() {
  return (
    <AppearanceProvider>
      <ThemeProvider>
        <NavigationRoot />
      </ThemeProvider>
    </AppearanceProvider>
  );
}

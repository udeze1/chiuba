import "./global.css";
import { View, Text } from "react-native";
import { StatusBar } from "expo-status-bar";
import { NavigationContainer, DefaultTheme, DarkTheme } from "@react-navigation/native";
import { AppNavigator } from ".//src/navigation/AppNavigator";
import { linking } from "./src/navigation/linking";
import { AppearanceProvider, useAppearance } from "./src/theme/AppearanceProvider";
import { ThemeProvider, useTheme } from "./src/theme/ThemeProvider";
import { PrivacyProvider } from "./src/theme/PrivacyProvider";
import { AuthProvider, useAuth } from "./src/context/AuthProvider";
import { typography } from "./src/theme/typography";
import { DismissKeyboardView } from "./src/components/DismissKeyboardView";

function SplashScreen() {
  const { tokens } = useTheme();
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: tokens.background }}>
      <View
        style={{
          width: 72,
          height: 72,
          borderRadius: 22,
          backgroundColor: tokens.primary,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text style={[typography.display, { fontSize: 32, lineHeight: 36, color: tokens.onPrimary }]}>C</Text>
      </View>
    </View>
  );
}

function NavigationRoot() {
  const { resolvedAppearance } = useAppearance();
  const { tokens } = useTheme();
  const { isLoading, isAuthenticated, pendingPinPhone } = useAuth();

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

  if (isLoading) {
    return <SplashScreen />;
  }

  const initialRouteName = isAuthenticated ? "MainTabs" : pendingPinPhone ? "CreatePin" : "Welcome";

  return (
    <DismissKeyboardView>
      <NavigationContainer theme={navigationTheme} linking={linking}>
        <AppNavigator initialRouteName={initialRouteName} initialPhoneNumber={pendingPinPhone ?? undefined} />
        <StatusBar style={resolvedAppearance === "dark" ? "light" : "dark"} />
      </NavigationContainer>
    </DismissKeyboardView>
  );
}

export default function App() {
  return (
    <AppearanceProvider>
      <ThemeProvider>
        <PrivacyProvider>
          <AuthProvider>
            <NavigationRoot />
          </AuthProvider>
        </PrivacyProvider>
      </ThemeProvider>
    </AppearanceProvider>
  );
}

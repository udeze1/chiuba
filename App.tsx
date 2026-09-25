import "./global.css";
import { useState } from "react";
import { StatusBar } from "expo-status-bar";
import { useFonts } from "expo-font";
import {
  Nunito_400Regular,
  Nunito_500Medium,
  Nunito_600SemiBold,
  Nunito_700Bold,
  Nunito_800ExtraBold,
  Nunito_900Black,
} from "@expo-google-fonts/nunito";
import { NavigationContainer, DefaultTheme, DarkTheme } from "@react-navigation/native";
import { AppNavigator } from ".//src/navigation/AppNavigator";
import { linking } from "./src/navigation/linking";
import { AppearanceProvider, useAppearance } from "./src/theme/AppearanceProvider";
import { ThemeProvider, useTheme } from "./src/theme/ThemeProvider";
import { PrivacyProvider } from "./src/theme/PrivacyProvider";
import { AuthProvider, useAuth } from "./src/context/AuthProvider";
import { DismissKeyboardView } from "./src/components/DismissKeyboardView";
import { SplashScreen } from "./src/screens/SplashScreen";

function NavigationRoot() {
  const { resolvedAppearance } = useAppearance();
  const { tokens } = useTheme();
  const { isLoading, isAuthenticated, pendingLivenessPhone, pendingPinPhone } = useAuth();
  const [fontsLoaded] = useFonts({
    Nunito_400Regular,
    Nunito_500Medium,
    Nunito_600SemiBold,
    Nunito_700Bold,
    Nunito_800ExtraBold,
    Nunito_900Black,
  });
  const [splashVisible, setSplashVisible] = useState(true);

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

  if (splashVisible) {
    return <SplashScreen appReady={!isLoading && fontsLoaded} onFinished={() => setSplashVisible(false)} />;
  }

  const initialRouteName = isAuthenticated
    ? "MainTabs"
    : pendingLivenessPhone
    ? "LivenessCheck"
    : pendingPinPhone
    ? "CreatePin"
    : "Welcome";

  return (
    <DismissKeyboardView>
      <NavigationContainer theme={navigationTheme} linking={linking}>
        <AppNavigator initialRouteName={initialRouteName} initialPhoneNumber={pendingLivenessPhone ?? pendingPinPhone ?? undefined} />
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

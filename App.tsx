import "./global.css";
import { useEffect, useState } from "react";
import { Alert } from "react-native";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IS_DEVELOPER_EDITION } from "./src/lib/appEnvironment";
import { useFonts } from "expo-font";
import {
  Nunito_400Regular,
  Nunito_500Medium,
  Nunito_600SemiBold,
  Nunito_700Bold,
  Nunito_800ExtraBold,
  Nunito_900Black,
} from "@expo-google-fonts/nunito";
import { NavigationContainer, DefaultTheme, DarkTheme, createNavigationContainerRef } from "@react-navigation/native";
import { AppNavigator } from ".//src/navigation/AppNavigator";
import { linking } from "./src/navigation/linking";
import { AppearanceProvider, useAppearance } from "./src/theme/AppearanceProvider";
import { ThemeProvider, useTheme } from "./src/theme/ThemeProvider";
import { PrivacyProvider } from "./src/theme/PrivacyProvider";
import { AuthProvider, useAuth } from "./src/context/AuthProvider";
import { DismissKeyboardView } from "./src/components/DismissKeyboardView";
import { SplashScreen } from "./src/screens/SplashScreen";
import { onSessionEnded, onPinRequired } from "./src/lib/authEvents";
import { TransactionAuthHost } from "./src/components/TransactionAuthHost";
import { registerSecureEnclaveSigner } from "./src/lib/secureEnclaveSigner";
import { initPushNavigation, flushPendingPushTarget } from "./src/lib/pushNavigation";
import { flushPendingInvite, setInviteFlusher } from "./src/lib/pendingInvite";
import { recoverInstallReferrer } from "./src/lib/installReferrer";
import { releasePushTokenIfSignedOut } from "./src/lib/pushRegistration";
import type { RootStackParamList } from "./src/navigation/types";

// Hardware-backed, biometric-gated signing key for payment approval (development build only; in Expo Go it reports "not available" and the Transaction PIN is used).
registerSecureEnclaveSigner();

const navigationRef = createNavigationContainerRef<RootStackParamList>();

function NavigationRoot() {
  const { resolvedAppearance } = useAppearance();
  const { tokens } = useTheme();
  const { isLoading, isAuthenticated, pendingIdentityPhone, pendingLivenessPhone, pendingPinPhone, pendingEnterPin } = useAuth();
  const [fontsLoaded] = useFonts({
    Nunito_400Regular,
    Nunito_500Medium,
    Nunito_600SemiBold,
    Nunito_700Bold,
    Nunito_800ExtraBold,
    Nunito_900Black,
  });
  const [splashVisible, setSplashVisible] = useState(true);

  // apiClient clears the stored session and announces it when the server ends it
  // (token can't be refreshed, or the session was revoked). Send the user to
  // sign-in rather than leaving them on a screen whose requests all fail.
  useEffect(
    () =>
      onSessionEnded(() => {
        if (!navigationRef.isReady()) return;
        navigationRef.reset({ index: 0, routes: [{ name: "GetStarted" }] });
        Alert.alert("Signed out", "Your session has ended. Verify your phone number to sign in again.");
      }),
    [],
  );

  // The server refused a money request because the account PIN has not been proven in this session: open the PIN screen rather than leave a failed payment.
  useEffect(
    () =>
      onPinRequired(() => {
        if (!navigationRef.isReady()) return;
        if (navigationRef.getCurrentRoute()?.name === "EnterPin") return;
        // opened OVER the current screen, which stays as it was: after the PIN the customer returns to it and repeats the action themselves (nothing is re-sent for them)
        (navigationRef.navigate as (name: string, params: object) => void)("EnterPin", { returnToPrevious: true });
      }),
    [],
  );

  // A tapped push notification (support reply etc.) opens its exact destination.
  // Whether the app was open, backgrounded or closed, the tap is kept pending
  // until the user is unlocked; the container's onReady/onStateChange below
  // re-checks it after every navigation change (e.g. Login -> Home).
  useEffect(() => initPushNavigation(navigationRef), []);

  // A leader's invitation link opened while the app is running is followed at once;
  // one opened while locked or signed out waits (and is re-checked on every navigation
  // change below) until the person is in the app.
  useEffect(() => {
    setInviteFlusher(() => void flushPendingInvite(navigationRef));
    return () => setInviteFlusher(null);
  }, []);

  // Android only: an invitation link tapped BEFORE Chiuba was installed comes back as the Google Play install referrer. It is read once
  // and remembered exactly like a link tapped inside the app, then redeemed after sign-in (src/lib/installReferrer.ts).
  useEffect(() => { void recoverInstallReferrer(); }, []);

  // If the user signed out while offline, their push token is still registered to
  // them. On every start with no one signed in, finish releasing it (needs no
  // session — see pushRegistration.releasePushTokenIfSignedOut).
  useEffect(() => {
    if (!isLoading && !isAuthenticated) void releasePushTokenIfSignedOut();
  }, [isLoading, isAuthenticated]);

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

  // A returning user (saved session + PIN + liveness) always lands on Login to
  // unlock with PIN / Face ID — never straight into the app.
  const initialRouteName = isAuthenticated
    ? "Login"
    : pendingIdentityPhone
    ? "VerifyIdentity"
    : pendingLivenessPhone
    ? "LivenessCheck"
    : pendingPinPhone
    ? (pendingEnterPin ? "EnterPin" : "CreatePin")
    : "Welcome";

  return (
    <DismissKeyboardView>
      {DevEditionBanner ? <DevEditionBanner /> : null}
      <NavigationContainer
        ref={navigationRef}
        theme={navigationTheme}
        linking={linking}
        onReady={() => { void flushPendingPushTarget(navigationRef); void flushPendingInvite(navigationRef); }}
        onStateChange={() => { void flushPendingPushTarget(navigationRef); void flushPendingInvite(navigationRef); }}
      >
        <AppNavigator initialRouteName={initialRouteName} initialPhoneNumber={pendingIdentityPhone ?? pendingLivenessPhone ?? pendingPinPhone ?? undefined} />
        <StatusBar style={resolvedAppearance === "dark" ? "light" : "dark"} />
        <TransactionAuthHost />
      </NavigationContainer>
    </DismissKeyboardView>
  );
}

// Only a Developer Edition build (EXPO_PUBLIC_APP_ENV=development) loads the banner; a production build
// never requires it.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const DevEditionBanner = IS_DEVELOPER_EDITION ? require("./src/components/DevEditionBanner").default : null;

export default function App() {
  // One SafeAreaProvider for the whole tree. NavigationContainer adds its own only when none exists above it, so anything rendered outside it
  // (DevEditionBanner, the splash screen) needs this one; screens inside keep getting the same insets.
  return (
    <SafeAreaProvider>
      <AppearanceProvider>
        <ThemeProvider>
          <PrivacyProvider>
            <AuthProvider>
              <NavigationRoot />
            </AuthProvider>
          </PrivacyProvider>
        </ThemeProvider>
      </AppearanceProvider>
    </SafeAreaProvider>
  );
}

import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";
import { apiRequest } from "./apiClient";
import { getSession } from "./session";

// Registers this device's Expo push token with the backend (POST
// /notifications/push-token -> the existing device_tokens table that the notification
// queue already reads for the "push" channel). Registration only — whether
// pushes actually arrive on a physical device is verified separately (see
// docs/CHiUBA_REAL_DEVICE_TESTING.md).

const LAST_TOKEN_KEY = "chiuba_push_token";
// Proof-of-possession issued by the server for this exact registration. It lets
// the app release the token after sign-out even with no session (see
// releasePushTokenIfSignedOut and the backend's pushTokenReleaseRouter).
const RELEASE_SECRET_KEY = "chiuba_push_release_secret";

// Show a push as a normal banner even while the app is open.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

function platformName(): "ios" | "android" | null {
  return Platform.OS === "ios" || Platform.OS === "android" ? Platform.OS : null;
}

async function sendToBackend(token: string): Promise<void> {
  const platform = platformName();
  if (!platform) return;
  const res = await apiRequest<{ releaseSecret?: string }>("/notifications/push-token", { method: "POST", body: { token, platform } });
  await SecureStore.setItemAsync(LAST_TOKEN_KEY, token).catch(() => undefined);
  if (res?.releaseSecret) await SecureStore.setItemAsync(RELEASE_SECRET_KEY, res.releaseSecret).catch(() => undefined);
}

// Asks for notification permission (only if not already decided), fetches the
// Expo push token and registers it. Never throws — a push problem must never
// block the app. Returns the token, or null if not registered.
export async function registerForPushNotifications(): Promise<string | null> {
  try {
    if (!platformName()) return null;

    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("default", {
        name: "default",
        // HIGH so a payment or security alert shows as a heads-up banner, not a silent tray entry.
        importance: Notifications.AndroidImportance.HIGH,
      });
    }

    let { status } = await Notifications.getPermissionsAsync();
    if (status !== "granted") {
      ({ status } = await Notifications.requestPermissionsAsync());
    }
    if (status !== "granted") return null;

    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (!projectId) return null;

    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    await sendToBackend(token);
    return token;
  } catch (err) {
    // Simulators, denied permission, offline, etc. — registration is retried
    // the next time Home opens.
    console.warn("[PUSH] registration skipped:", (err as Error).message);
    return null;
  }
}

// Re-registers if the OS/Expo rotates the token while the app is running.
export function watchPushTokenChanges(): () => void {
  const subscription = Notifications.addPushTokenListener(async (event) => {
    try {
      // The listener reports the native (FCM/APNs) token; the backend needs the
      // Expo token, so fetch it again rather than forwarding the raw one.
      void event;
      await registerForPushNotifications();
    } catch {
      /* best-effort */
    }
  });
  return () => subscription.remove();
}

// Called on logout, before the session is cleared: deactivates this device's
// token for the signed-in user. Best-effort — logout must still succeed.
export async function unregisterPushToken(): Promise<void> {
  try {
    const token = await SecureStore.getItemAsync(LAST_TOKEN_KEY);
    if (!token) return;
    await apiRequest("/notifications/push-token", { method: "DELETE", body: { token } });
    await SecureStore.deleteItemAsync(LAST_TOKEN_KEY);
    await SecureStore.deleteItemAsync(RELEASE_SECRET_KEY).catch(() => undefined);
  } catch {
    // Offline or session already gone: the token and its release secret stay on
    // the phone, and clearSession() / the next app launch finish the job via
    // releasePushTokenIfSignedOut() — no session needed.
  }
}

// Releases this phone's push token using only the secret the server issued for
// it, so it works with no session at all. Safe by construction: it does nothing
// while someone is signed in, and a stale secret (the token was registered
// again by anyone since) is rejected by the server. Called when a session is
// cleared (logout, switch account, session ended, wrong device) and on every
// app start while signed out — which is what closes the offline-logout window.
export async function releasePushTokenIfSignedOut(): Promise<void> {
  try {
    if (await getSession()) return;
    const token = await SecureStore.getItemAsync(LAST_TOKEN_KEY);
    const releaseSecret = await SecureStore.getItemAsync(RELEASE_SECRET_KEY);
    if (!token) return;
    if (!releaseSecret) {
      // Registered before secrets existed: nothing to prove possession with.
      // Drop the local record; the next sign-in re-registers with a secret.
      await SecureStore.deleteItemAsync(LAST_TOKEN_KEY).catch(() => undefined);
      return;
    }
    await apiRequest("/notifications/push-token/release", { method: "POST", body: { token, releaseSecret }, auth: false });
    await SecureStore.deleteItemAsync(LAST_TOKEN_KEY);
    await SecureStore.deleteItemAsync(RELEASE_SECRET_KEY);
  } catch {
    // Still offline: kept for the next attempt.
  }
}

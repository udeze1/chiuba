import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";
import { apiRequest } from "./apiClient";

// Registers this device's Expo push token with the backend (POST
// /notifications/push-token -> the existing device_tokens table that the notification
// queue already reads for the "push" channel). Registration only — whether
// pushes actually arrive on a physical device is verified separately (see
// docs/CHiUBA_REAL_DEVICE_TESTING.md).

const LAST_TOKEN_KEY = "chiuba_push_token";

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
  await apiRequest("/notifications/push-token", { method: "POST", body: { token, platform } });
  await SecureStore.setItemAsync(LAST_TOKEN_KEY, token).catch(() => undefined);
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
  } catch {
    /* best-effort */
  }
}

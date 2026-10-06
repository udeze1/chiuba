import * as Notifications from "expo-notifications";
import type { NavigationContainerRefWithCurrent } from "@react-navigation/native";
import type { RootStackParamList } from "../navigation/types";
import { apiRequest } from "./apiClient";

// Tapping a push notification opens the thing it is about (e.g. the exact
// support ticket) instead of just the Home screen.
//
// The push payload only carries `notificationId`. The destination is resolved
// by the backend (GET /notifications/:id/deep-link — the same resolver the
// in-app inbox uses), so no ticket id or screen name is ever trusted from the
// payload itself.
//
// Works for all three launch states:
//   - app open / backgrounded: the response listener fires and we navigate;
//   - app closed: getLastNotificationResponseAsync() returns the tap that
//     launched it;
//   - app locked (cold start lands on the PIN/biometric Login screen): the
//     target is kept pending and only followed once the user has actually
//     unlocked — i.e. the current route is no longer an auth-flow screen.
//     flushPendingPushTarget() is re-run on every navigation state change.

type NavRef = NavigationContainerRefWithCurrent<RootStackParamList>;

type DeepLink =
  | { screen: "TicketDetail"; params: { ticketId: string } }
  | { screen: string; params?: unknown }
  | null;

// Screens a signed-out / locked user can be on. Anything else means the app is unlocked.
const LOCKED_OR_AUTH_ROUTES = new Set([
  "Welcome", "Login", "LoginHelp", "LegalDocument", "GetStarted",
  "VerifyNumber", "VerifyIdentity", "LivenessCheck", "CreatePin",
]);

let pendingNotificationId: string | null = null;
let flushing = false;
const handledResponses = new Set<string>();

function notificationIdFrom(response: Notifications.NotificationResponse): string | null {
  const data = response.notification.request.content.data as { notificationId?: unknown } | undefined;
  return typeof data?.notificationId === "string" ? data.notificationId : null;
}

function isUnlocked(ref: NavRef): boolean {
  if (!ref.isReady()) return false;
  const route = ref.getCurrentRoute()?.name;
  return !!route && !LOCKED_OR_AUTH_ROUTES.has(route);
}

// Follows the pending tap if (and only if) the app is ready and unlocked.
export async function flushPendingPushTarget(ref: NavRef): Promise<void> {
  if (flushing || !pendingNotificationId || !isUnlocked(ref)) return;
  const id = pendingNotificationId;
  flushing = true;
  try {
    const { deepLink } = await apiRequest<{ deepLink: DeepLink }>(`/notifications/${id}/deep-link`);
    pendingNotificationId = null;
    apiRequest(`/notifications/${id}/read`, { method: "POST" }).catch(() => undefined);

    if (deepLink?.screen === "TicketDetail") {
      ref.navigate("TicketDetail", (deepLink as { params: { ticketId: string } }).params);
    } else {
      // Not a support ticket (or no target): land on the inbox rather than doing nothing.
      ref.navigate("NotificationInbox");
    }
  } catch (err) {
    // 404 (not this user's notification) or a permanent failure: drop it.
    // A transient network failure also drops it — the inbox still has the item.
    pendingNotificationId = null;
    console.warn("[PUSH] could not follow tapped notification:", (err as Error).message);
  } finally {
    flushing = false;
  }
}

function handleResponse(response: Notifications.NotificationResponse, ref: NavRef): void {
  // Notifications.DEFAULT_ACTION_IDENTIFIER = a plain tap (not a custom action button).
  if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
  const key = response.notification.request.identifier;
  if (handledResponses.has(key)) return;
  const id = notificationIdFrom(response);
  if (!id) return;
  handledResponses.add(key);
  pendingNotificationId = id;
  void flushPendingPushTarget(ref);
}

// Call once from the navigation root. Returns an unsubscribe function.
export function initPushNavigation(ref: NavRef): () => void {
  const subscription = Notifications.addNotificationResponseReceivedListener((response) => handleResponse(response, ref));

  // App was closed: the tap that launched it.
  Notifications.getLastNotificationResponseAsync()
    .then((response) => {
      if (response) handleResponse(response, ref);
    })
    .catch(() => undefined);

  return () => subscription.remove();
}

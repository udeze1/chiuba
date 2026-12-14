import * as Notifications from "expo-notifications";
import type { NavigationContainerRefWithCurrent } from "@react-navigation/native";
import type { RootStackParamList } from "../navigation/types";
import { apiRequest, ApiError } from "./apiClient";
import { navTargetForDeepLink } from "./pushDeepLink";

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

// Screens a signed-out / locked user can be on. Anything else means the app is unlocked.
const LOCKED_OR_AUTH_ROUTES = new Set([
  "Welcome", "Login", "LoginHelp", "LegalDocument", "GetStarted",
  "VerifyNumber", "VerifyIdentity", "LivenessCheck", "CreatePin",
]);

let pendingNotificationId: string | null = null;
let flushing = false;
let flushAttempts = 0;
// A transient failure (offline, 5xx) keeps the tap pending and retries on the
// next navigation change, but only a few times so it can never loop forever.
const MAX_FLUSH_ATTEMPTS = 3;
const handledResponses = new Set<string>();

function notificationIdFrom(response: Notifications.NotificationResponse): string | null {
  const data = response.notification.request.content.data as { notificationId?: unknown } | undefined;
  return typeof data?.notificationId === "string" ? data.notificationId : null;
}

export function isUnlocked(ref: NavRef): boolean {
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
    const { deepLink } = await apiRequest<{ deepLink: unknown }>(`/notifications/${id}/deep-link`);
    pendingNotificationId = null;
    flushAttempts = 0;
    apiRequest(`/notifications/${id}/read`, { method: "POST" }).catch(() => undefined);

    // Unknown / missing / malformed targets fall back to the inbox.
    const target = navTargetForDeepLink(deepLink);
    (ref.navigate as (name: string, params?: unknown) => void)(target.name, target.params);
  } catch (err) {
    // A definite answer from the server (404 = not this user's notification,
    // 401/403, any 4xx): drop it. A transient failure (offline, 5xx) keeps the
    // tap pending for a few retries — the inbox still has the item either way.
    const definite = err instanceof ApiError && err.status >= 400 && err.status < 500;
    flushAttempts += 1;
    if (definite || flushAttempts >= MAX_FLUSH_ATTEMPTS) {
      pendingNotificationId = null;
      flushAttempts = 0;
    }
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
  flushAttempts = 0;
  // The OS keeps the "last response" until told otherwise; clear it so a later
  // cold start doesn't replay a tap that was already followed.
  Notifications.clearLastNotificationResponse?.();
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

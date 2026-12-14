import * as SecureStore from "expo-secure-store";
import { Alert } from "react-native";
import type { NavigationContainerRefWithCurrent } from "@react-navigation/native";
import type { RootStackParamList } from "../navigation/types";
import { apiRequest, ApiError } from "./apiClient";
import { isUnlocked } from "./pushNavigation";

// A group leader's invitation link (https://<app domain>/invite/<token>, or
// chiuba://invite/<token>) is followed like a tapped notification:
//
//   1. Opening the link only REMEMBERS the token. It never opens a screen directly,
//      so a locked app stays locked and a signed-out visitor is not shown a half-
//      working screen.
//   2. Once the person is signed in and unlocked, the token is redeemed for their
//      account. That creates a PENDING invitation, and the home screen is told to
//      refresh, so the invitation appears in its card directly below the balance card.
//      The person is not taken to another screen to find it.
//   3. They accept (or decline) it there themselves. Nothing makes them a member
//      until they do.
//
// A person with no account yet opens the link, signs up, and the remembered token is
// redeemed as soon as they reach the app. The token is kept in secure storage so it
// survives the sign-up flow. Limit: if the link was opened BEFORE the app was
// installed (via the app store), the install itself loses the link: the person taps
// it again once the app is installed and they have an account. See docs/INVITATION_LINK_PLATFORM_SETUP.md.

type NavRef = NavigationContainerRefWithCurrent<RootStackParamList>;

const KEY = "chiuba.pendingInviteToken";
let memoryToken: string | null = null;
let flushing = false;
let attempts = 0;
const MAX_ATTEMPTS = 3;
let flusher: (() => void) | null = null;

// Screens that show pending invitations (the home screen) subscribe so they refresh the moment a link has been redeemed.
const invitesListeners = new Set<() => void>();
export function subscribeInvitesChanged(listener: () => void): () => void {
  invitesListeners.add(listener);
  return () => { invitesListeners.delete(listener); };
}
export function notifyInvitesChanged(): void {
  for (const l of [...invitesListeners]) { try { l(); } catch { /* one screen's failure must not stop the others */ } }
}

// The app registers how to flush so a link opened while the app is already running
// and unlocked is followed straight away.
export function setInviteFlusher(fn: (() => void) | null): void {
  flusher = fn;
}

export async function setPendingInviteToken(token: string): Promise<void> {
  if (!token || token.length > 200) return;
  memoryToken = token;
  attempts = 0;
  await SecureStore.setItemAsync(KEY, token).catch(() => undefined);
  flusher?.();
}

async function readToken(): Promise<string | null> {
  if (memoryToken) return memoryToken;
  memoryToken = await SecureStore.getItemAsync(KEY).catch(() => null);
  return memoryToken;
}

async function clearToken(): Promise<void> {
  memoryToken = null;
  attempts = 0;
  await SecureStore.deleteItemAsync(KEY).catch(() => undefined);
}

export async function flushPendingInvite(ref: NavRef): Promise<void> {
  if (flushing || !isUnlocked(ref)) return;
  // Claimed BEFORE the first await: the app asks for a flush from several places at start-up (ready, every navigation change, a tapped link),
  // and a flag set only after reading the token let overlapping calls each redeem it.
  flushing = true;
  try {
    const token = await readToken();
    if (!token) return;
    await apiRequest("/groups/invite-links/redeem", { method: "POST", body: { token } });
    await clearToken();
    notifyInvitesChanged();   // the home screen's invitation card refreshes; nothing is navigated
  } catch (err) {
    // A definite answer (expired, used, full, not allowed): tell the person and drop it.
    // A transient failure (offline, server error) keeps it for a few more tries.
    const definite = err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 401 && err.status !== 429;
    attempts += 1;
    if (definite || attempts >= MAX_ATTEMPTS) {
      await clearToken();
      if (definite) Alert.alert("This invitation can't be used", err instanceof ApiError ? err.message : "Ask the group's leader for a new link.");
    }
  } finally {
    flushing = false;
  }
}

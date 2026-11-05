import { Platform } from "react-native";
import * as Application from "expo-application";
import * as SecureStore from "expo-secure-store";
import { setPendingInviteToken } from "./pendingInvite";

// ── Recovering an invitation after Chiuba is installed (Android) ─────────────
//
// When someone without Chiuba taps a group's invitation link, chiuba.com sends their Android phone to the Google Play listing with the
// invitation token in the Play URL's `referrer` parameter (backend/src/lib/inviteRouting.ts). Google Play keeps that string and hands it
// to the app, once, after the install: the "Install Referrer". On the first launch this reads it, and if it holds an invitation token the
// token is remembered exactly as if the link had been tapped inside the installed app (src/lib/pendingInvite.ts): it waits through sign-up
// and sign-in, and is then redeemed for the signed-in account, where the server checks the group, expiry and use count again.
//
// Nothing here admits anyone or trusts the token: it is only a remembered string until the server accepts or refuses it.
//
// iOS has no equivalent of the Install Referrer, so this does nothing there. See docs/INVITATION_LINK_PLATFORM_SETUP.md for the iOS situation.

export const INSTALL_REFERRER_PARAM = "chiuba_invite";   // must equal backend/src/lib/inviteRouting.ts (a test pins that)
const CHECKED_KEY = "chiuba.installReferrerChecked";
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{20,200}$/;

// The Play referrer is a query-string-like text ("chiuba_invite=<token>&utm_source=..."). Returns the token only if it has the exact shape
// of one of our link tokens; anything else (including another campaign's referrer) is ignored.
export function inviteTokenFromReferrer(referrer: string | null | undefined): string | null {
  if (!referrer) return null;
  const token = new URLSearchParams(referrer.replace(/^\?/, "")).get(INSTALL_REFERRER_PARAM);
  return token && TOKEN_SHAPE.test(token) ? token : null;
}

export type RecoverResult = "recovered" | "none" | "skipped";

// Call once when the app starts. Reads the referrer a single time per install (an answer, even an empty one, is remembered), so an old
// invitation can never be re-applied on a later launch.
export async function recoverInstallReferrer(): Promise<RecoverResult> {
  if (Platform.OS !== "android") return "skipped";
  try {
    if (await SecureStore.getItemAsync(CHECKED_KEY)) return "skipped";
  } catch {
    return "skipped";
  }
  let referrer: string;
  try {
    referrer = await Application.getInstallReferrerAsync();
  } catch {
    return "none";   // the Play service did not answer; try again on the next launch
  }
  await SecureStore.setItemAsync(CHECKED_KEY, "1").catch(() => undefined);
  const token = inviteTokenFromReferrer(referrer);
  if (!token) return "none";
  await setPendingInviteToken(token);
  return "recovered";
}

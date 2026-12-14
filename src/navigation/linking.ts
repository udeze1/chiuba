import { getStateFromPath, type LinkingOptions } from "@react-navigation/native";
import { setPendingInviteToken } from "../lib/pendingInvite";
import { APP_BASE_URL } from "../lib/linkConfig";
import type { RootStackParamList } from "./types";

// "chiuba://" works today (custom URL scheme, app.json). APP_BASE_URL becomes
// a real universal link prefix once the production domain + associated
// domains/intent filters are configured — no code change needed here, only
// EXPO_PUBLIC_APP_BASE_URL and the store-side config.
export const linking: LinkingOptions<RootStackParamList> = {
  prefixes: ["chiuba://", APP_BASE_URL],
  config: { screens: {} },
  // A leader's invitation link is NOT a screen to jump to. Opening it only remembers
  // the token; it is redeemed once the person is signed in and unlocked (see
  // lib/pendingInvite.ts), then appears as a pending invitation to accept.
  getStateFromPath(path, options) {
    const invite = /^\/?invite\/([^/?#]+)/.exec(path);
    if (invite) {
      void setPendingInviteToken(decodeURIComponent(invite[1]));
      return undefined;
    }
    return getStateFromPath(path, options);
  },
};

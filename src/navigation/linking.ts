import type { LinkingOptions } from "@react-navigation/native";
import { APP_BASE_URL } from "../lib/linkConfig";
import type { RootStackParamList } from "./types";

// "chiuba://" works today (custom URL scheme, app.json). APP_BASE_URL becomes
// a real universal link prefix once the production domain + associated
// domains/intent filters are configured — no code change needed here, only
// EXPO_PUBLIC_APP_BASE_URL and the store-side config.
export const linking: LinkingOptions<RootStackParamList> = {
  prefixes: ["chiuba://", APP_BASE_URL],
  config: {
    screens: {
      GroupInvitePreview: "invite/:inviteCode",
    },
  },
};

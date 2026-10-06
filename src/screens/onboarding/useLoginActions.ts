import { Alert } from "react-native";
import type { NavigationProp } from "@react-navigation/native";
import type { RootStackParamList } from "../../navigation/types";
import { clearSession } from "../../lib/session";

type Nav = NavigationProp<RootStackParamList>;

// The two recovery actions both the Login screen and the logged-out Help screen
// offer, defined once so they behave identically from either place.
export function useLoginActions(navigation: Nav) {
  // Forgot PIN: there is no separate reset endpoint — the real, existing path
  // is the same phone-code sign-in used for a new phone, which ends at "create
  // your PIN" and replaces the old one (POST /auth/set-pin).
  function startPinReset() {
    Alert.alert(
      "Reset your PIN?",
      "We'll send a verification code to your registered phone number, then you'll choose a new PIN.",
      [
        { text: "Cancel", style: "cancel" },
        // reset (not navigate): navigate() always pushes, which would stack a second
        // Get Started on top of one already in history. Back returns to Login.
        { text: "Continue", onPress: () => navigation.reset({ index: 1, routes: [{ name: "Login" }, { name: "GetStarted" }] }) },
      ],
    );
  }

  // Switch account: signs this phone out locally (session, PIN, cached name) so
  // the next account starts clean — otherwise the previous account's PIN and
  // liveness flag would linger beside the new account's session. The phone's
  // device key is deliberately kept (see session.ts clearSession()).
  function switchAccount() {
    Alert.alert(
      "Switch account?",
      "You'll be signed out of this account on this phone. You can sign back in any time with a verification code.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Switch account",
          style: "destructive",
          onPress: async () => {
            await clearSession();
            navigation.reset({ index: 0, routes: [{ name: "GetStarted" }] });
          },
        },
      ],
    );
  }

  return { startPinReset, switchAccount };
}

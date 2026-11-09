import { useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  Alert,
  ActivityIndicator,
  type TextInputInstance,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { apiRequest, ApiError } from "../../lib/apiClient";
import { getSession } from "../../lib/session";
import { parsePhone, phoneProblem } from "../../lib/phoneCanonical";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";

export function GetStartedScreen({
  navigation,
  route,
}: RootStackScreenProps<"GetStarted">) {
  const isLogin = route.params?.mode === "login";
  const { tokens } = useTheme();
  const [phoneNumber, setPhoneNumber] = useState("");
  const [sending, setSending] = useState(false);
  // "Already have an account? Login": with a saved account on this phone it goes
  // to the Login (PIN / Face ID) screen. Without one there is nothing to unlock,
  // and the Login screen would just loop back here — a returning user on a new
  // phone signs in with this same phone-number-plus-code screen, so we guide them.
  const [hasSavedAccount, setHasSavedAccount] = useState(false);
  const phoneInputRef = useRef<TextInputInstance>(null);

  function handleAlreadyHaveAccount() {
    if (hasSavedAccount) {
      navigation.popTo("Login");
      return;
    }
    // Nothing saved on this phone to unlock, so signing in IS phone + code (the same front door, same backend). Show it as Log in, not as sign-up.
    navigation.replace("GetStarted", { mode: "login" });
  }
  useEffect(() => {
    getSession().then((s) => setHasSavedAccount(!!s)).catch(() => undefined);
  }, []);

  function goBack() {
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.reset({ index: 0, routes: [{ name: "Welcome" }] });
  }

  // The "+234" next to the box is a label. Whatever is typed or pasted (0803..., 803..., 234803..., +234803...) is read by the ONE shared contract (lib/phoneCanonical);
  // nothing is cut short or silently corrected. Real numbering validity is decided by the server.
  const parsed = parsePhone(phoneNumber);
  const isValid = parsed.ok;
  const typedDigits = phoneNumber.replace(/\D/g, "").length;
  const problem = !parsed.ok && (parsed.reason !== "wrong_length" || typedDigits >= 10) ? phoneProblem(parsed) : null;   // no nagging while still typing

  function handleChange(text: string) {
    // keep only characters a phone number can contain (letters/symbols are ignored as typed); digits are never dropped
    setPhoneNumber(text.replace(/[^0-9+\s\-.()]/g, ""));
  }

  async function handleSendCode() {
    if (!parsed.ok || sending) return;
    const e164Phone = parsed.e164;

    setSending(true);
    try {
      await apiRequest("/auth/request-otp", {
        method: "POST",
        body: { phone: e164Phone },
        auth: false,
      });
      navigation.navigate("VerifyNumber", { phoneNumber: e164Phone, purpose: route.params?.purpose });
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Couldn't reach Chiuba. Check your connection and try again.";
      Alert.alert("Couldn't send code", message);
    } finally {
      setSending(false);
    }
  }

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View className="px-6 pt-4">
          <TouchableOpacity
            onPress={goBack}
            className="h-10 w-10 items-center justify-center"
          >
            <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
          </TouchableOpacity>
        </View>

        <View className="flex-1 px-6 pt-6">
          <Text style={[typography.display, { color: tokens.textPrimary }]}>
            {isLogin ? <>Welcome{"\n"}back to{" "}</> : <>Get started{"\n"}with{" "}</>}
            <Text style={{ color: tokens.primary }}>Chiuba</Text>
          </Text>
          <Text style={[typography.body, { color: tokens.textSecondary, marginTop: 12 }]}>
            {isLogin ? <>Enter the phone number you signed up with{"\n"}and we'll send a code to log in on this phone</> : <>Enter your phone number{"\n"}to continue</>}
          </Text>

          <View className="mt-8">
            <View className="flex-row items-center rounded-2xl px-5 py-4" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}>
              <Text style={{ fontSize: 18, width: 40, height: 40, lineHeight: 40, textAlign: "center" }}>🇳🇬</Text>
              <Text style={[typography.cardTitle, { color: tokens.textPrimary, marginRight: 12 }]}>
                +234
              </Text>
              <View className="h-6 w-px mr-3" style={{ backgroundColor: tokens.border }} />
              <TextInput
                ref={phoneInputRef}
                className="flex-1"
                style={[typography.cardTitle, { color: tokens.textPrimary }]}
                placeholder="803 123 4567"
                placeholderTextColor={tokens.textSecondary}
                keyboardType="phone-pad"
                value={phoneNumber}
                onChangeText={handleChange}
                maxLength={22}
                autoCorrect={false}
              />
            </View>

            <View className="flex-row items-center mt-4">
              <Ionicons name={problem ? "alert-circle" : "checkmark-circle"} size={18} color={problem ? "#B45309" : tokens.primary} />
              <Text style={[typography.secondaryBody, { color: problem ? "#B45309" : tokens.textSecondary, marginLeft: 8, flex: 1 }]}>
                {problem ?? (parsed.ok ? `We'll send a code to +234 ${parsed.national.slice(0, 3)} ${parsed.national.slice(3, 6)} ${parsed.national.slice(6)}` : "We'll send you a verification code")}
              </Text>
            </View>
          </View>
        </View>

        <View className="px-6 pb-8">
          <TouchableOpacity
            className="rounded-full py-5 items-center"
            style={{
              backgroundColor: isValid ? tokens.primary : tokens.disabled,
              ...(isValid
                ? {
                    shadowColor: tokens.primary,
                    shadowOpacity: 0.4,
                    shadowRadius: 10,
                    shadowOffset: { width: 0, height: 4 },
                    elevation: 6,
                  }
                : {}),
            }}
            onPress={handleSendCode}
            activeOpacity={isValid ? 0.8 : 1}
            disabled={sending}
          >
            {sending ? (
              <ActivityIndicator color={tokens.onPrimary} />
            ) : (
              <Text
                style={[typography.button, { color: isValid ? tokens.onPrimary : tokens.textSecondary }]}
              >
                Send Verification Code
              </Text>
            )}
          </TouchableOpacity>

          <View className="flex-row justify-center mt-4">
            <Text style={[typography.body, { color: tokens.textSecondary }]}>
              {isLogin ? "New to Chiuba? " : "Already have an account? "}
            </Text>
            <TouchableOpacity onPress={isLogin ? () => navigation.replace("GetStarted", { mode: "signup" }) : handleAlreadyHaveAccount}>
              <Text style={[typography.cardTitle, { color: tokens.primary }]}>
                {isLogin ? "Get started" : "Login"}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

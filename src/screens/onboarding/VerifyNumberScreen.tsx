import { useState, useRef, useEffect } from "react";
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
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { apiRequest, ApiError } from "../../lib/apiClient";
import { saveSession } from "../../lib/session";
import { canonicalPhone } from "../../lib/phoneCanonical";
import { nextScreenAfter, openScreen } from "../../lib/nextStep";
import { buildDeviceProof } from "../../lib/deviceKey";

const OTP_LENGTH = 6;
// Dev/mock-mode hint only — the backend's /auth/request-otp always returns
// this fixed code in mock mode, and /auth/verify-otp's own mock branch still
// checks the submitted code against it server-side (see backend/src/routes/
// auth.ts) — this screen no longer decides validity itself. Onboarding
// Remediation Phase 1: verification now always goes through the backend,
// which resolves/creates the Supabase Auth identity and returns a real
// session — mock and real mode share this same client-side path, they only
// differ in what the backend does internally.
const MOCK_OTP_HINT = "000000";

export function VerifyNumberScreen({
  navigation,
  route,
}: RootStackScreenProps<"VerifyNumber">) {
  const { tokens } = useTheme();
  const { phoneNumber, purpose } = route.params;
  const [otp, setOtp] = useState<string[]>(Array(OTP_LENGTH).fill(""));
  const [timer, setTimer] = useState(45);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const inputRefs = useRef<(TextInputInstance | null)[]>([]);

  const isComplete = otp.every((d) => d !== "");

  useEffect(() => {
    if (timer <= 0) return;
    const id = setInterval(() => setTimer((t) => t - 1), 1000);
    return () => clearInterval(id);
  }, [timer]);

  function handleChange(text: string, index: number) {
    if (!/^\d*$/.test(text)) return;
    const next = [...otp];
    next[index] = text.slice(-1);
    setOtp(next);
    if (text && index < OTP_LENGTH - 1) {
      inputRefs.current[index + 1]?.focus();
    }
  }

  function handleKeyPress(key: string, index: number) {
    if (key === "Backspace" && !otp[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
      const next = [...otp];
      next[index - 1] = "";
      setOtp(next);
    }
  }

  // Onboarding Remediation Phase 4 (minimal companion to Phase 1): the
  // client no longer decides "is this code correct" — it submits to the
  // backend and trusts the response. On success this is the FIRST point a
  // real session exists (backend/src/routes/auth.ts's /auth/verify-otp),
  // established before BVN/NIN runs, not after.
  async function handleVerify() {
    if (!isComplete || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      // CBN device binding: the code just entered is the new-device
      // verification, so this request also carries this phone's device proof
      // (signed over a server challenge, pinned to this phone number).
      const canonical = canonicalPhone(phoneNumber);
      const device = await buildDeviceProof(`otp:${canonical}`);
      const data = await apiRequest<{ userId: string; token: string; refreshToken: string; newDeviceRestrictedUntil?: string }>(
        "/auth/verify-otp",
        { method: "POST", auth: false, body: { phone: canonical, otp: otp.join(""), device } },
      );
      await saveSession({
        accessToken: data.token,
        refreshToken: data.refreshToken,
        userId: data.userId,
        phone: phoneNumber,
      });
      if (data.newDeviceRestrictedUntil) {
        Alert.alert(
          "New device activated",
          "For your security, this phone can send up to ₦20,000 in total out of your wallet (to banks, other Chiuba accounts, airtime, data and bills) during its first 24 hours. Group savings contributions are not affected. Your other phone has been signed out.",
        );
      }
      // the code is single-use — Back must not return to it. Open whatever the server says is still outstanding (a returning customer skips what they already finished).
      openScreen(navigation, await nextScreenAfter(canonicalPhone(phoneNumber), { pinReset: purpose === "pin_reset" }));
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Couldn't verify your code. Check your connection and try again.";
      setError(message);
      setOtp(Array(OTP_LENGTH).fill(""));
      inputRefs.current[0]?.focus();
    } finally {
      setSubmitting(false);
    }
  }

  // Resend Code: previously only reset the UI timer without ever asking the
  // backend for a new code. Now actually re-requests one — respects
  // otpRequestLimiter's real cooldown/rate limit server-side, so this can
  // legitimately fail (e.g. "Too many verification code requests") rather
  // than always silently succeeding.
  async function handleResend() {
    setError("");
    try {
      await apiRequest("/auth/request-otp", { method: "POST", auth: false, body: { phone: phoneNumber } });
      setTimer(45);
      setOtp(Array(OTP_LENGTH).fill(""));
      inputRefs.current[0]?.focus();
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Couldn't resend the code. Check your connection and try again.";
      Alert.alert("Couldn't resend code", message);
    }
  }

  const minutes = Math.floor(timer / 60);
  const seconds = timer % 60;
  const timeStr = `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View className="px-6 pt-4">
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            className="h-10 w-10 items-center justify-center"
          >
            <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
          </TouchableOpacity>
        </View>

        <View className="flex-1 px-6 pt-6">
          <Text style={[typography.display, { color: tokens.textPrimary }]}>
            Verify your number
          </Text>
          <Text style={[typography.body, { color: tokens.textSecondary, marginTop: 12 }]}>
            Enter the 6-digit code sent{"\n"}to {phoneNumber}
          </Text>

          <View className="flex-row justify-between mt-8 px-2">
            {otp.map((digit, i) => (
              <TextInput
                key={i}
                ref={(ref) => {
                  inputRefs.current[i] = ref;
                }}
                className="h-16 w-14 rounded-2xl text-center"
                style={{
                  fontSize: 24,
                  fontWeight: "700",
                  color: tokens.textPrimary,
                  borderWidth: 2,
                  borderColor: digit ? tokens.primary : tokens.border,
                  backgroundColor: digit ? tokens.card : tokens.surface,
                }}
                keyboardType="number-pad"
                maxLength={1}
                value={digit}
                onChangeText={(text) => handleChange(text, i)}
                onKeyPress={({ nativeEvent }) =>
                  handleKeyPress(nativeEvent.key, i)
                }
                selectTextOnFocus
              />
            ))}
          </View>

          <View className="items-center mt-6">
            {timer > 0 ? (
              <Text style={[typography.label, { color: tokens.primary }]}>
                Resend code in {timeStr}
              </Text>
            ) : (
              <TouchableOpacity onPress={handleResend}>
                <Text style={[typography.label, { color: tokens.primary }]}>
                  Resend Code
                </Text>
              </TouchableOpacity>
            )}
          </View>

          {__DEV__ ? (
            <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 12, textAlign: "center" }]}>
              Dev mode: use {MOCK_OTP_HINT}
            </Text>
          ) : null}

          {error ? (
            <Text style={[typography.secondaryBody, { color: tokens.error, marginTop: 12, textAlign: "center" }]}>
              {error}
            </Text>
          ) : null}
        </View>

        <View className="px-6 pb-8">
          <TouchableOpacity
            className="rounded-full py-5 items-center"
            style={{
              backgroundColor: isComplete ? tokens.primary : tokens.disabled,
              opacity: submitting ? 0.7 : 1,
              ...(isComplete
                ? {
                    shadowColor: tokens.primary,
                    shadowOpacity: 0.4,
                    shadowRadius: 10,
                    shadowOffset: { width: 0, height: 4 },
                    elevation: 6,
                  }
                : {}),
            }}
            onPress={handleVerify}
            activeOpacity={isComplete ? 0.8 : 1}
            disabled={!isComplete || submitting}
          >
            {submitting ? (
              <ActivityIndicator color={tokens.onPrimary} />
            ) : (
              <Text
                style={[typography.button, { color: isComplete ? tokens.onPrimary : tokens.textSecondary }]}
              >
                Verify Number
              </Text>
            )}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

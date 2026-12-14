import { useState, useRef } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Alert,
  type TextInputInstance,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { apiRequest, ApiError } from "../../lib/apiClient";
import { savePinHash, clearSession } from "../../lib/session";
import { nextScreenAfter, openScreen, isOrderError } from "../../lib/nextStep";
import { ensureDeviceBound } from "../../lib/deviceKey";
import { weakPinMessage } from "../../lib/pinPolicy";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";

const PIN_LENGTH = 6;                    // the Login PIN is 6 digits (a separate 4-digit Transaction PIN is created at the first payment)

function PinRow({
  label,
  value,
  onChange,
  onComplete,
  inputRefs,
  tokens,
}: {
  label: string;
  value: string[];
  onChange: (digits: string[]) => void;
  onComplete?: () => void;
  inputRefs: React.MutableRefObject<(TextInputInstance | null)[]>;
  tokens: ThemeTokens;
}) {
  function handleChange(text: string, index: number) {
    if (!/^\d*$/.test(text)) return;
    const next = [...value];
    next[index] = text.slice(-1);
    onChange(next);
    if (text && index < PIN_LENGTH - 1) {
      inputRefs.current[index + 1]?.focus();
    }
    if (text && index === PIN_LENGTH - 1) {
      onComplete?.();
    }
  }

  function handleKeyPress(key: string, index: number) {
    if (key === "Backspace" && !value[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
      const next = [...value];
      next[index - 1] = "";
      onChange(next);
    }
  }

  return (
    <View>
      <Text style={[typography.cardTitle, { color: tokens.textPrimary, marginBottom: 16 }]}>{label}</Text>
      <View className="flex-row gap-3">
        {value.map((digit, i) => (
          <View key={i} className="relative">
            <TextInput
              ref={(ref) => {
                inputRefs.current[i] = ref;
              }}
              className="h-16 w-14 rounded-2xl text-center"
              style={{
                fontSize: 24,
                fontWeight: "700",
                borderWidth: 2,
                borderColor: digit ? tokens.primary : tokens.border,
                backgroundColor: digit ? tokens.card : tokens.surface,
                color: "transparent",
              }}
              keyboardType="number-pad"
              maxLength={1}
              value={digit}
              onChangeText={(text) => handleChange(text, i)}
              onKeyPress={({ nativeEvent }) =>
                handleKeyPress(nativeEvent.key, i)
              }
              selectTextOnFocus
              secureTextEntry
            />
            {digit ? (
              <View
                className="absolute"
                style={{
                  top: "50%",
                  left: "50%",
                  marginTop: -5,
                  marginLeft: -5,
                  width: 10,
                  height: 10,
                  borderRadius: 5,
                  backgroundColor: tokens.textPrimary,
                }}
                pointerEvents="none"
              />
            ) : null}
          </View>
        ))}
      </View>
    </View>
  );
}

export function CreatePinScreen({
  navigation,
  route,
}: RootStackScreenProps<"CreatePin">) {
  const { tokens } = useTheme();
  const { phoneNumber, reset } = route.params;
  const [pin, setPin] = useState<string[]>(Array(PIN_LENGTH).fill(""));
  const [confirmPin, setConfirmPin] = useState<string[]>(
    Array(PIN_LENGTH).fill("")
  );
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const pinRefs = useRef<(TextInputInstance | null)[]>([]);
  const confirmRefs = useRef<(TextInputInstance | null)[]>([]);

  const isComplete =
    pin.every((d) => d !== "") && confirmPin.every((d) => d !== "");

  async function handleContinue() {
    if (!isComplete || submitting) return;
    if (pin.join("") !== confirmPin.join("")) {
      setError("PINs do not match");
      setConfirmPin(Array(PIN_LENGTH).fill(""));
      confirmRefs.current[0]?.focus();
      return;
    }

    const pinValue = pin.join("");
    const weak = weakPinMessage(pinValue);
    if (weak) { setError(weak); setPin(Array(PIN_LENGTH).fill("")); setConfirmPin(Array(PIN_LENGTH).fill("")); pinRefs.current[0]?.focus(); return; }

    setSubmitting(true);
    try {
      // The account already exists by this point (created at the identity step). The PIN is sent over TLS to the server, which keeps only a salted, peppered verifier (never the PIN),
      // so the same PIN works on every phone. A first PIN is set with /auth/set-pin; a forgotten-PIN reset (or an account with no server PIN yet) uses /auth/pin/reset, which the server
      // allows only within minutes of a phone code accepted on this sign-in, and which alerts the owner and signs the PIN out of every other session.
      if (reset) {
        const outcome = await apiRequest<{ code?: string; message?: string }>("/auth/pin/reset", { method: "POST", body: { newPin: pinValue } });
        // On a phone that was set up with this very code, a code alone cannot reset the PIN: the request goes to the Chiuba team. Nothing has changed, so nothing is saved here.
        if (outcome?.code === "RECOVERY_PENDING") {
          Alert.alert("We're checking it's you", outcome.message ?? "For your security, resetting your PIN on a new phone needs a quick review by the Chiuba team. Please try again later or contact support.");
          navigation.reset({ index: 0, routes: [{ name: "Welcome" }] });
          return;
        }
      }
      else {
        // The server finishes onboarding only on a bound phone (FG-33), so bind first and say plainly if it did not work.
        const bound = await ensureDeviceBound();
        if (bound === "verification_required") {
          await clearSession();
          Alert.alert("Verify this device", "Please sign in again with a verification code to set up this phone.");
          navigation.reset({ index: 0, routes: [{ name: "GetStarted" }] });
          return;
        }
        if (bound === "skipped") { setError("We couldn't set up this phone just now. Check your connection and try again."); return; }
        await apiRequest("/auth/set-pin", { method: "POST", body: { pin: pinValue } });
      }

      await savePinHash(pinValue);

      // CBN device binding: a new account's first device is bound here, right
      // after onboarding (never throws; the money routes enforce the real gate).
      await ensureDeviceBound();

      navigation.reset({
        index: 0,
        routes: [{ name: "MainTabs" }],
      });
    } catch (err) {
      if (err instanceof ApiError && isOrderError(err.code)) {            // an earlier step is outstanding on the server: open it
        openScreen(navigation, await nextScreenAfter(phoneNumber));
        return;
      }
      const message = err instanceof ApiError ? err.message : "Couldn't save your PIN. Check your connection and try again.";
      setError(message);
    } finally {
      setSubmitting(false);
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
            onPress={() => navigation.goBack()}
            className="h-10 w-10 items-center justify-center"
          >
            <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
          </TouchableOpacity>
        </View>

        <View className="flex-1 px-6 pt-6">
          <View className="flex-row items-center justify-between">
            <Text style={[typography.display, { color: tokens.textPrimary }]}>
              Create your PIN
            </Text>
            <View className="h-11 w-11 rounded-xl items-center justify-center" style={{ backgroundColor: tokens.primary }}>
              <Ionicons name="lock-closed" size={22} color={tokens.onPrimary} />
            </View>
          </View>
          <Text style={[typography.body, { color: tokens.textSecondary, marginTop: 12 }]}>
            Create a 6-digit PIN to open{"\n"}your Chiuba account.
          </Text>

          <View className="mt-8">
            <PinRow
              label="Create PIN"
              value={pin}
              onChange={(digits) => {
                setPin(digits);
                setError("");
              }}
              onComplete={() => confirmRefs.current[0]?.focus()}
              inputRefs={pinRefs}
              tokens={tokens}
            />
          </View>

          <View className="mt-8">
            <PinRow
              label="Confirm PIN"
              value={confirmPin}
              onChange={(digits) => {
                setConfirmPin(digits);
                setError("");
              }}
              inputRefs={confirmRefs}
              tokens={tokens}
            />
          </View>

          {error ? (
            <Text style={[typography.secondaryBody, { color: tokens.error, marginTop: 16 }]}>{error}</Text>
          ) : null}
        </View>

        <View className="px-6 pb-8">
          <TouchableOpacity
            className="rounded-full py-5 items-center"
            style={{
              backgroundColor: isComplete ? tokens.primary : tokens.disabled,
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
            onPress={handleContinue}
            activeOpacity={isComplete ? 0.8 : 1}
            disabled={submitting}
          >
            {submitting ? (
              <ActivityIndicator color={tokens.onPrimary} />
            ) : (
              <Text
                style={[typography.button, { color: isComplete ? tokens.onPrimary : tokens.textSecondary }]}
              >
                Continue
              </Text>
            )}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

import { useState, useRef } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { apiRequest, ApiError } from "../../lib/apiClient";
import { derivePassword, syntheticEmail, saveSession, savePinHash } from "../../lib/session";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";

const PIN_LENGTH = 4;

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
  inputRefs: React.MutableRefObject<(TextInput | null)[]>;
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
  const { phoneNumber } = route.params;
  const [pin, setPin] = useState<string[]>(Array(PIN_LENGTH).fill(""));
  const [confirmPin, setConfirmPin] = useState<string[]>(
    Array(PIN_LENGTH).fill("")
  );
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const pinRefs = useRef<(TextInput | null)[]>([]);
  const confirmRefs = useRef<(TextInput | null)[]>([]);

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
    const password = derivePassword(phoneNumber, pinValue);
    const email = syntheticEmail(phoneNumber);

    setSubmitting(true);
    try {
      await apiRequest("/auth/register", {
        method: "POST",
        auth: false,
        body: { phone: phoneNumber, email, password, consents: { policyVersion: "1.0.0" } },
      });

      // /auth/register doesn't reliably return a refresh token, so log in
      // right after to get a full session (access + refresh).
      const login = await apiRequest<{ token: string; refreshToken: string; userId: string }>(
        "/auth/login",
        { method: "POST", auth: false, body: { email, password } }
      );

      await saveSession({
        accessToken: login.token,
        refreshToken: login.refreshToken,
        userId: login.userId,
        phone: phoneNumber,
      });
      await savePinHash(pinValue);

      navigation.reset({
        index: 0,
        routes: [{ name: "MainTabs" }],
      });
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Couldn't create your account. Check your connection and try again.";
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
            Create a 4-digit PIN to secure{"\n"}your Chiuba account.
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
            className="rounded-2xl py-5 items-center"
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

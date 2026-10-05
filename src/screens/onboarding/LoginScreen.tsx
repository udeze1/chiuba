import { useState, useEffect } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as LocalAuthentication from "expo-local-authentication";
import type { RootStackScreenProps } from "../../navigation/types";
import { verifyPin as verifyStoredPin, getSession, isBiometricLoginEnabled, clearSession } from "../../lib/session";
import { ensureDeviceBound } from "../../lib/deviceKey";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";

function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 7) return phone;
  return `${digits.slice(0, 4)} **** ${digits.slice(-3)}`;
}

const PIN_LENGTH = 4;

const PAD: (string | null)[] = [
  "1", "2", "3",
  "4", "5", "6",
  "7", "8", "9",
  null, "0", "del",
];

export function LoginScreen({ navigation }: RootStackScreenProps<"Login">) {
  const { tokens } = useTheme();
  const [pin, setPin] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [shake, setShake] = useState(false);
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [biometricType, setBiometricType] = useState<"face" | "fingerprint" | null>(null);
  const [phone, setPhone] = useState<string | null>(null);

  useEffect(() => {
    checkBiometric();
    getSession().then((session) => setPhone(session?.phone ?? null));
  }, []);

  async function checkBiometric() {
    try {
      const userEnabled = await isBiometricLoginEnabled();
      if (!userEnabled) return; // user turned this off in Security settings — don't offer it at all

      const compatible = await LocalAuthentication.hasHardwareAsync();
      const enrolled = await LocalAuthentication.isEnrolledAsync();
      if (compatible && enrolled) {
        setBiometricAvailable(true);
        const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
        if (types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)) {
          setBiometricType("face");
        } else {
          setBiometricType("fingerprint");
        }
        // Auto-prompt on load
        triggerBiometric();
      }
    } catch {}
  }

  // CBN device binding: confirm (or, for an account's first launch of this
  // version, establish) this phone as the account's bound device on every unlock.
  // If the account is bound to a different phone, the stored session is stale —
  // sign out and send the user through the OTP sign-in, which is the only way
  // to move an account to a new device.
  async function proceedToApp() {
    const bound = await ensureDeviceBound();
    if (bound === "verification_required") {
      await clearSession();
      Alert.alert(
        "Verify this device",
        "Your account is active on another phone. For your security, sign in again with a verification code to use Chiuba on this phone.",
        [{ text: "OK", onPress: () => navigation.replace("GetStarted") }],
      );
      return;
    }
    navigation.replace("MainTabs", { screen: "Home" });
  }

  async function triggerBiometric() {
    try {
      const session = await getSession();
      if (!session) return; // no saved session on this device — fall back to the PIN pad

      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: "Log in to Chiuba",
        fallbackLabel: "Use PIN",
        cancelLabel: "Cancel",
        disableDeviceFallback: false,
      });
      if (result.success) {
        await proceedToApp();
      }
    } catch {}
  }

  function handleKey(key: string) {
    setError("");
    if (key === "del") {
      setPin((prev) => prev.slice(0, -1));
      return;
    }
    if (pin.length >= PIN_LENGTH) return;
    const next = [...pin, key];
    setPin(next);

    if (next.length === PIN_LENGTH) {
      setTimeout(() => handleVerifyPin(next.join("")), 100);
    }
  }

  async function handleVerifyPin(entered: string) {
    const session = await getSession();
    if (!session) {
      Alert.alert(
        "No account on this device",
        "We couldn't find a saved session here. Please sign up again.",
        [{ text: "OK", onPress: () => navigation.navigate("GetStarted") }]
      );
      setPin([]);
      return;
    }

    const isCorrect = await verifyStoredPin(entered);
    if (isCorrect) {
      await proceedToApp();
    } else {
      setShake(true);
      setError("Wrong PIN. Try again.");
      setTimeout(() => {
        setPin([]);
        setShake(false);
      }, 600);
    }
  }

  const biometricIcon = biometricType === "face" ? "scan-outline" : "finger-print-outline";
  const biometricLabel = biometricType === "face" ? "Face ID" : "Fingerprint";

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }}>
      <View style={{ flex: 1, paddingHorizontal: 28 }}>

        {/* Logo */}
        <View style={{ alignItems: "center", paddingTop: 52, paddingBottom: 32 }}>
          <View
            style={{
              width: 72,
              height: 72,
              borderRadius: 22,
              backgroundColor: tokens.primary,
              alignItems: "center",
              justifyContent: "center",
              marginBottom: 20,
              shadowColor: tokens.primary,
              shadowOpacity: 0.35,
              shadowRadius: 16,
              shadowOffset: { width: 0, height: 6 },
              elevation: 8,
            }}
          >
            <Text style={[typography.display, { fontSize: 32, lineHeight: 36, color: tokens.onPrimary }]}>C</Text>
          </View>
          <Text style={[typography.display, { fontSize: 26, lineHeight: 32, color: tokens.primaryDark }]}>
            Welcome back
          </Text>
          {phone && (
            <Text style={[typography.body, { color: tokens.textSecondary, marginTop: 6 }]}>
              {maskPhone(phone)}
            </Text>
          )}
        </View>

        {/* PIN dots */}
        <View style={{ alignItems: "center", marginBottom: 12 }}>
          <View style={{ flexDirection: "row", gap: 16, marginBottom: 16 }}>
            {Array.from({ length: PIN_LENGTH }).map((_, i) => {
              const filled = i < pin.length;
              return (
                <View
                  key={i}
                  style={{
                    width: 16,
                    height: 16,
                    borderRadius: 8,
                    backgroundColor: filled ? tokens.primary : tokens.disabled,
                    transform: [{ scale: filled ? 1.15 : 1 }],
                  }}
                />
              );
            })}
          </View>

          {error ? (
            <Text style={[typography.label, { color: tokens.error }]}>
              {error}
            </Text>
          ) : (
            <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>Enter your 4-digit PIN</Text>
          )}
        </View>

        {/* Numeric Pad */}
        <View style={{ marginTop: 16 }}>
          {[0, 1, 2, 3].map((row) => (
            <View
              key={row}
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                marginBottom: 12,
              }}
            >
              {PAD.slice(row * 3, row * 3 + 3).map((key, col) => {
                if (key === null) {
                  // Face ID / Fingerprint slot
                  return biometricAvailable ? (
                    <TouchableOpacity
                      key={`bio-${col}`}
                      activeOpacity={0.7}
                      onPress={triggerBiometric}
                      style={{
                        width: 76,
                        height: 76,
                        borderRadius: 38,
                        backgroundColor: tokens.card,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Ionicons name={biometricIcon} size={28} color={tokens.primary} />
                      <Text
                        style={[
                          typography.smallLabel,
                          { color: tokens.primary, marginTop: 3 },
                        ]}
                      >
                        {biometricLabel}
                      </Text>
                    </TouchableOpacity>
                  ) : (
                    <View key={`empty-${col}`} style={{ width: 76 }} />
                  );
                }

                if (key === "del") {
                  return (
                    <TouchableOpacity
                      key="del"
                      activeOpacity={0.6}
                      onPress={() => handleKey("del")}
                      onLongPress={() => setPin([])}
                      style={{
                        width: 76,
                        height: 76,
                        borderRadius: 38,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Ionicons name="backspace-outline" size={26} color={tokens.textPrimary} />
                    </TouchableOpacity>
                  );
                }

                return (
                  <TouchableOpacity
                    key={key}
                    activeOpacity={0.7}
                    onPress={() => handleKey(key)}
                    style={{
                      width: 76,
                      height: 76,
                      borderRadius: 38,
                      backgroundColor: tokens.surface,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 26,
                        fontWeight: "600",
                        color: tokens.textPrimary,
                      }}
                    >
                      {key}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          ))}
        </View>
      </View>

      {/* Bottom links */}
      <View
        style={{
          paddingHorizontal: 28,
          paddingBottom: 36,
          alignItems: "center",
          gap: 16,
        }}
      >
        <TouchableOpacity
          activeOpacity={0.7}
          onPress={() =>
            Alert.alert(
              "Forgot PIN?",
              "You'll be asked to verify your identity to reset your PIN.",
              [{ text: "OK" }]
            )
          }
        >
          <Text style={[typography.label, { color: tokens.primary }]}>
            Forgot PIN?
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          activeOpacity={0.7}
          onPress={() => navigation.navigate("GetStarted")}
        >
          <Text style={[typography.body, { color: tokens.textSecondary }]}>
            Not you?{" "}
            <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>Switch account</Text>
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

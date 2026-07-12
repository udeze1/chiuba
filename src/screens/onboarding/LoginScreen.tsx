import { useState, useEffect } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  Alert,
  Platform,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as LocalAuthentication from "expo-local-authentication";
import type { RootStackScreenProps } from "../../navigation/types";
import { verifyPin as verifyStoredPin, getSession } from "../../lib/session";

const PIN_LENGTH = 4;

const PAD: (string | null)[] = [
  "1", "2", "3",
  "4", "5", "6",
  "7", "8", "9",
  null, "0", "del",
];

export function LoginScreen({ navigation }: RootStackScreenProps<"Login">) {
  const [pin, setPin] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [shake, setShake] = useState(false);
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [biometricType, setBiometricType] = useState<"face" | "fingerprint" | null>(null);

  useEffect(() => {
    checkBiometric();
  }, []);

  async function checkBiometric() {
    try {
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

  async function triggerBiometric() {
    try {
      const session = await getSession();
      if (!session) return; // no saved session on this device — fall back to the PIN pad

      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: "Log in to CHiUBA",
        fallbackLabel: "Use PIN",
        cancelLabel: "Cancel",
        disableDeviceFallback: false,
      });
      if (result.success) {
        navigation.replace("MainTabs", { screen: "Home" });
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
      navigation.replace("MainTabs", { screen: "Home" });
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
    <SafeAreaView style={{ flex: 1, backgroundColor: "#fff" }}>
      <View style={{ flex: 1, paddingHorizontal: 28 }}>

        {/* Logo */}
        <View style={{ alignItems: "center", paddingTop: 52, paddingBottom: 32 }}>
          <View
            style={{
              width: 72,
              height: 72,
              borderRadius: 22,
              backgroundColor: "#07B33B",
              alignItems: "center",
              justifyContent: "center",
              marginBottom: 20,
              shadowColor: "#07B33B",
              shadowOpacity: 0.35,
              shadowRadius: 16,
              shadowOffset: { width: 0, height: 6 },
              elevation: 8,
            }}
          >
            <Text style={{ fontSize: 32, fontWeight: "800", color: "#fff" }}>C</Text>
          </View>
          <Text style={{ fontSize: 26, fontWeight: "800", color: "#0B5D2A" }}>
            Welcome back
          </Text>
          <Text style={{ fontSize: 15, color: "#6B7280", marginTop: 6 }}>
            Emeka · 0801 **** 678
          </Text>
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
                    backgroundColor: filled ? "#07B33B" : "#E5E7EB",
                    transform: [{ scale: filled ? 1.15 : 1 }],
                  }}
                />
              );
            })}
          </View>

          {error ? (
            <Text style={{ fontSize: 13, color: "#DC2626", fontWeight: "600" }}>
              {error}
            </Text>
          ) : (
            <Text style={{ fontSize: 13, color: "#9CA3AF" }}>Enter your 4-digit PIN</Text>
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
                        backgroundColor: "#EAF9EF",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Ionicons name={biometricIcon} size={28} color="#07B33B" />
                      <Text
                        style={{
                          fontSize: 10,
                          fontWeight: "700",
                          color: "#07B33B",
                          marginTop: 3,
                        }}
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
                      <Ionicons name="backspace-outline" size={26} color="#1F2937" />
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
                      backgroundColor: "#F5F5F7",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 26,
                        fontWeight: "600",
                        color: "#1F2937",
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
          <Text style={{ fontSize: 14, fontWeight: "600", color: "#07B33B" }}>
            Forgot PIN?
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          activeOpacity={0.7}
          onPress={() => navigation.navigate("GetStarted")}
        >
          <Text style={{ fontSize: 14, color: "#9CA3AF" }}>
            Not you?{" "}
            <Text style={{ fontWeight: "700", color: "#1F2937" }}>Switch account</Text>
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

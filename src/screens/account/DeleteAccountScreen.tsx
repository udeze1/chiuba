import { useState, useCallback } from "react";
import { View, Text, TouchableOpacity, Alert, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { usePinLength } from "../../lib/pinPolicy";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { apiRequest, ApiError } from "../../lib/apiClient";
import { verifyPin, clearSession } from "../../lib/session";
import { proveAccountPin } from "../../lib/pinApi";

const CONSEQUENCES = [
  "Your account is permanently deactivated and cannot be recovered",
  "You will be signed out of Chiuba on all devices",
  "Your transaction and group history is retained for legal and audit purposes, but no longer tied to a usable account",
  "This action cannot be undone",
];

export function DeleteAccountScreen({ navigation }: RootStackScreenProps<"DeleteAccount">) {
  const { tokens } = useTheme();
  const PIN_LENGTH = usePinLength();                  // 6 for a 6-digit Login PIN, 4 for a PIN made before the change
  const [step, setStep] = useState<"warning" | "pin">("warning");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [shake, setShake] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handlePress = useCallback(
    (digit: string) => {
      if (submitting || pin.length >= PIN_LENGTH) return;
      setError("");
      const next = pin + digit;
      setPin(next);
      if (next.length === PIN_LENGTH) {
        setTimeout(() => handleVerify(next), 100);
      }
    },
    [pin, submitting, PIN_LENGTH]
  );

  const handleDelete = useCallback(() => {
    if (submitting) return;
    setPin((prev) => prev.slice(0, -1));
  }, [submitting]);

  async function handleVerify(entered: string) {
    const isCorrect = await verifyPin(entered);
    if (!isCorrect) {
      setShake(true);
      setError("Wrong PIN. Try again.");
      setTimeout(() => {
        setPin("");
        setShake(false);
      }, 600);
      return;
    }

    // The server now requires a Login PIN proof made in the last 15 minutes before it deletes an account, so the PIN typed here is proven to the server as well as to this phone.
    const proof = await proveAccountPin(entered, true);
    if (proof.kind !== "verified") {
      setShake(true);
      setError(proof.kind === "wrong" ? "Wrong PIN. Try again." : proof.message);
      setTimeout(() => { setPin(""); setShake(false); }, 600);
      return;
    }

    Alert.alert(
      "Delete your account?",
      "This permanently deletes your account and cannot be undone.",
      [
        { text: "Cancel", style: "cancel", onPress: () => setPin("") },
        { text: "Delete", style: "destructive", onPress: submitDeletion },
      ]
    );
  }

  async function submitDeletion() {
    setSubmitting(true);
    try {
      await apiRequest("/auth/account", { method: "DELETE" });
      await clearSession();
      navigation.reset({ index: 0, routes: [{ name: "Welcome" }] });
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "Couldn't delete your account. Check your connection and try again.";
      setError(message);
      setPin("");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="flex-row items-center px-5 pt-2 pb-3">
        <TouchableOpacity
          onPress={() => (step === "pin" ? setStep("warning") : navigation.goBack())}
          activeOpacity={0.7}
          hitSlop={8}
          disabled={submitting}
        >
          <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
        </TouchableOpacity>
        <View className="flex-1 items-center mr-6">
          <Text style={[typography.screenTitle, { color: tokens.primaryDark }]}>Delete Account</Text>
        </View>
      </View>

      {step === "warning" ? (
        <View className="flex-1 px-5 pt-4">
          <View
            className="rounded-2xl p-5"
            style={{ backgroundColor: `${tokens.error}14`, borderWidth: 1, borderColor: `${tokens.error}33` }}
          >
            <View className="flex-row items-center mb-3">
              <Ionicons name="warning-outline" size={22} color={tokens.error} />
              <Text style={[typography.cardTitle, { color: tokens.error, marginLeft: 8 }]}>
                This can't be undone
              </Text>
            </View>
            {CONSEQUENCES.map((line, i) => (
              <View key={i} className="flex-row items-start mb-2.5">
                <Text style={[typography.body, { color: tokens.error, marginRight: 8 }]}>•</Text>
                <Text style={[typography.body, { color: tokens.textPrimary, flex: 1 }]}>{line}</Text>
              </View>
            ))}
          </View>

          <View className="flex-1" />

          <TouchableOpacity
            className="rounded-full py-4 items-center mb-4"
            activeOpacity={0.8}
            style={{ backgroundColor: tokens.error }}
            onPress={() => setStep("pin")}
          >
            <Text style={[typography.button, { color: tokens.onPrimary }]}>Continue</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View className="flex-1 justify-between">
          <View className="items-center pt-8 px-6">
            <Text style={[typography.cardTitle, { fontSize: 18, color: tokens.textPrimary, marginBottom: 8, textAlign: "center" }]}>
              Enter your PIN to confirm
            </Text>
            <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginBottom: 32, textAlign: "center" }]}>
              This confirms it's really you before we permanently delete your account.
            </Text>

            <View className="flex-row items-center mb-6" style={{ transform: [{ translateX: shake ? 6 : 0 }] }}>
              {Array.from({ length: PIN_LENGTH }, (_, i) => i).map((i) => (
                <View
                  key={i}
                  className="mx-3 h-5 w-5 rounded-full"
                  style={{
                    backgroundColor: i < pin.length ? tokens.error : "transparent",
                    borderWidth: 2,
                    borderColor: i < pin.length ? tokens.error : tokens.disabled,
                  }}
                />
              ))}
            </View>

            {submitting ? (
              <ActivityIndicator color={tokens.error} />
            ) : error ? (
              <Text style={[typography.label, { color: tokens.error, textAlign: "center" }]}>{error}</Text>
            ) : null}
          </View>

          <View className="px-10 pb-10">
            {[
              ["1", "2", "3"],
              ["4", "5", "6"],
              ["7", "8", "9"],
              ["", "0", "del"],
            ].map((row, rowIndex) => (
              <View key={rowIndex} className="flex-row justify-between mb-4">
                {row.map((key, keyIndex) => {
                  if (key === "") return <View key={keyIndex} className="h-16 w-20" />;
                  if (key === "del") {
                    return (
                      <TouchableOpacity
                        key={keyIndex}
                        onPress={handleDelete}
                        activeOpacity={0.7}
                        className="h-16 w-20 items-center justify-center"
                        disabled={submitting}
                      >
                        <Ionicons name="backspace-outline" size={28} color={tokens.textPrimary} />
                      </TouchableOpacity>
                    );
                  }
                  return (
                    <TouchableOpacity
                      key={keyIndex}
                      onPress={() => handlePress(key)}
                      activeOpacity={0.7}
                      className="h-16 w-20 rounded-2xl items-center justify-center"
                      style={{ backgroundColor: tokens.surface }}
                      disabled={submitting}
                    >
                      <Text style={[typography.screenTitle, { fontSize: 24, color: tokens.textPrimary }]}>{key}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ))}
          </View>
        </View>
      )}
    </SafeAreaView>
  );
}

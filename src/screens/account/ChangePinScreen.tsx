import { useState, useCallback } from "react";
import { View, Text, TouchableOpacity, Alert, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { usePinLength, LOGIN_PIN_LENGTH, weakPinMessage } from "../../lib/pinPolicy";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { ApiError } from "../../lib/apiClient";
import { changeAccountPin } from "../../lib/pinApi";
import { verifyPin, savePinHash, getSession } from "../../lib/session";

type Step = "current" | "new" | "confirm";

export function ChangePinScreen({
  navigation,
}: RootStackScreenProps<"ChangePin">) {
  const { tokens } = useTheme();
  const currentLength = usePinLength();                  // the Login PIN being replaced may still be a legacy 4-digit one; the NEW PIN is always 6 digits
  const [step, setStep] = useState<Step>("current");
  const [currentPinEntry, setCurrentPinEntry] = useState("");
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const required = step === "current" ? currentLength : LOGIN_PIN_LENGTH;
  const currentEntry = step === "current" ? currentPinEntry : step === "new" ? pin : confirmPin;

  function reset() {
    setCurrentPinEntry("");
    setPin("");
    setConfirmPin("");
    setStep("current");
    setError("");
  }

  async function handleSaveNewPin() {
    setSaving(true);
    try {
      const session = await getSession();
      if (!session) throw new Error("Your session has expired. Please log in again.");

      // The server checks the CURRENT PIN itself (the same lockout as everywhere), replaces the account PIN for every phone, and cuts every other sign-in session off until it
      // enters the new PIN. This phone keeps its own copy only after the server accepted the change.
      const changed = await changeAccountPin(currentPinEntry, pin);
      if (!changed.ok) throw new Error(changed.message);
      await savePinHash(pin);

      Alert.alert("PIN Updated", "Your PIN has been changed successfully.", [
        { text: "OK", onPress: () => navigation.goBack() },
      ]);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : err instanceof Error ? err.message : "Couldn't update your PIN. Please try again.";
      setError(message);
      reset();
    } finally {
      setSaving(false);
    }
  }

  const handlePress = useCallback(
    (digit: string) => {
      if (saving || currentEntry.length >= required) return;
      setError("");
      const next = currentEntry + digit;

      if (step === "current") {
        setCurrentPinEntry(next);
        if (next.length === required) {
          verifyPin(next).then((correct) => {
            if (correct) {
              setTimeout(() => setStep("new"), 150);
            } else {
              setError("Wrong PIN. Try again.");
              setTimeout(() => setCurrentPinEntry(""), 500);
            }
          });
        }
        return;
      }

      if (step === "new") {
        setPin(next);
        if (next.length === required) {
          const weak = weakPinMessage(next);
          if (weak) { setError(weak); setTimeout(() => setPin(""), 400); return; }
          setTimeout(() => setStep("confirm"), 150);
        }
        return;
      }

      // step === "confirm"
      setConfirmPin(next);
      if (next.length === required) {
        if (next === pin) {
          handleSaveNewPin();
        } else {
          setError("PINs do not match. Please try again.");
          setTimeout(() => {
            setPin("");
            setConfirmPin("");
            setStep("new");
          }, 500);
        }
      }
    },
    [currentEntry, step, pin, saving, currentPinEntry, required]
  );

  const handleDelete = useCallback(() => {
    if (saving) return;
    if (step === "current") setCurrentPinEntry((p) => p.slice(0, -1));
    else if (step === "new") setPin((p) => p.slice(0, -1));
    else setConfirmPin((p) => p.slice(0, -1));
  }, [step, saving]);

  const title =
    step === "current" ? "Enter your current PIN" : step === "new" ? "Enter new 6-digit PIN" : "Confirm your 6-digit PIN";

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="flex-row items-center px-5 pt-2 pb-3">
        <TouchableOpacity
          onPress={() => {
            if (step === "current" || saving) {
              navigation.goBack();
            } else {
              reset();
            }
          }}
          activeOpacity={0.7}
          hitSlop={8}
          disabled={saving}
        >
          <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
        </TouchableOpacity>
        <View className="flex-1 items-center mr-6">
          <Text
            style={[typography.screenTitle, { color: tokens.primaryDark }]}
          >
            Change PIN
          </Text>
        </View>
      </View>

      <View className="flex-1 justify-between">
        <View className="items-center pt-12">
          <Text
            style={[typography.cardTitle, { fontSize: 18, color: tokens.textPrimary, marginBottom: 16 }]}
          >
            {title}
          </Text>

          {/* PIN Dots */}
          <View className="flex-row items-center mb-6">
            {Array.from({ length: required }, (_, i) => i).map((i) => (
              <View
                key={i}
                className="mx-3 h-5 w-5 rounded-full"
                style={{
                  backgroundColor:
                    i < currentEntry.length ? tokens.primary : "transparent",
                  borderWidth: 2,
                  borderColor:
                    i < currentEntry.length ? tokens.primary : tokens.disabled,
                }}
              />
            ))}
          </View>

          {saving ? (
            <ActivityIndicator color={tokens.primary} />
          ) : error ? (
            <Text style={[typography.label, { color: tokens.error, textAlign: "center", paddingHorizontal: 32 }]}>{error}</Text>
          ) : null}
        </View>

        {/* Keypad */}
        <View className="px-10 pb-10">
          {[
            ["1", "2", "3"],
            ["4", "5", "6"],
            ["7", "8", "9"],
            ["", "0", "del"],
          ].map((row, rowIndex) => (
            <View key={rowIndex} className="flex-row justify-between mb-4">
              {row.map((key, keyIndex) => {
                if (key === "") {
                  return <View key={keyIndex} className="h-16 w-20" />;
                }
                if (key === "del") {
                  return (
                    <TouchableOpacity
                      key={keyIndex}
                      onPress={handleDelete}
                      activeOpacity={0.7}
                      className="h-16 w-20 items-center justify-center"
                      disabled={saving}
                    >
                      <Ionicons
                        name="backspace-outline"
                        size={28}
                        color={tokens.textPrimary}
                      />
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
                    disabled={saving}
                  >
                    <Text
                      style={[typography.screenTitle, { fontSize: 24, color: tokens.textPrimary }]}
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
    </SafeAreaView>
  );
}

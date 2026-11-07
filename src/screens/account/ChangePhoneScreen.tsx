import { useState, useCallback } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  Alert,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { apiRequest, ApiError } from "../../lib/apiClient";
import { useProfile } from "../../hooks/useProfile";
import { verifyPin, derivePassword, updateStoredPhone } from "../../lib/session";
import { parsePhone, phoneProblem, toCanonicalPhone } from "../../lib/phoneCanonical";

const PIN_LENGTH = 4;

export function ChangePhoneScreen({
  navigation,
}: RootStackScreenProps<"ChangePhone">) {
  const { tokens } = useTheme();
  const { profile, loading: profileLoading } = useProfile();
  const [step, setStep] = useState<"phone" | "pin">("phone");
  const [newPhone, setNewPhone] = useState("");
  const [pin, setPin] = useState("");
  const [pinError, setPinError] = useState("");
  const [shake, setShake] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const currentPhone = profile?.phone ?? null;
  // One shared contract for every phone field (lib/phoneCanonical): 0803..., 803..., 234803... and +234803... are the same number; nothing is cut short.
  const parsed = parsePhone(newPhone);
  const canonicalNew = parsed.ok ? parsed.e164 : null;
  const isSameAsCurrent = !!canonicalNew && !!currentPhone && canonicalNew === toCanonicalPhone(currentPhone);
  const isValid = !!canonicalNew && !isSameAsCurrent;
  const typedDigits = newPhone.replace(/\D/g, "").length;
  const problem = !parsed.ok && (parsed.reason !== "wrong_length" || typedDigits >= 10) ? phoneProblem(parsed) : null;

  function formatPhone(text: string) {
    setNewPhone(text.replace(/[^0-9+\s\-.()]/g, ""));
  }

  const handlePinKey = useCallback(
    (digit: string) => {
      if (submitting || pin.length >= PIN_LENGTH) return;
      setPinError("");
      const next = pin + digit;
      setPin(next);
      if (next.length === PIN_LENGTH) {
        setTimeout(() => submitChange(next), 100);
      }
    },
    [pin, submitting, newPhone, canonicalNew]
  );

  const handlePinDelete = useCallback(() => {
    if (submitting) return;
    setPin((prev) => prev.slice(0, -1));
  }, [submitting]);

  async function submitChange(enteredPin: string) {
    setSubmitting(true);
    try {
      const isCorrect = await verifyPin(enteredPin);
      if (!isCorrect) {
        setShake(true);
        setPinError("Wrong PIN. Try again.");
        setTimeout(() => {
          setPin("");
          setShake(false);
        }, 600);
        return;
      }

      if (!canonicalNew) throw new Error("Enter a valid Nigerian phone number.");
      const newPassword = derivePassword(canonicalNew, enteredPin);
      await apiRequest("/auth/change-phone", { method: "POST", body: { newPhone: canonicalNew, newPassword } });
      await updateStoredPhone(canonicalNew);

      Alert.alert("Phone Number Updated", "Your phone number has been changed successfully.", [
        { text: "OK", onPress: () => navigation.goBack() },
      ]);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Couldn't update your phone number. Check your connection and try again.";
      setPinError(message);
      setPin("");
    } finally {
      setSubmitting(false);
    }
  }

  if (step === "pin") {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }} edges={["top"]}>
        <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12 }}>
          <TouchableOpacity
            onPress={() => (submitting ? null : setStep("phone"))}
            style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }}
            hitSlop={8}
            activeOpacity={0.7}
            disabled={submitting}
          >
            <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
          </TouchableOpacity>
        </View>

        <View style={{ flex: 1, justifyContent: "space-between" }}>
          <View style={{ alignItems: "center", paddingTop: 24, paddingHorizontal: 24 }}>
            <Text style={[typography.cardTitle, { fontSize: 18, color: tokens.textPrimary, marginBottom: 8, textAlign: "center" }]}>
              Enter your PIN to confirm
            </Text>
            <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginBottom: 32, textAlign: "center" }]}>
              This confirms it's really you before changing your phone number to {canonicalNew ?? newPhone}.
            </Text>

            <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 24, transform: [{ translateX: shake ? 6 : 0 }] }}>
              {[0, 1, 2, 3].map((i) => (
                <View
                  key={i}
                  style={{
                    marginHorizontal: 12,
                    height: 18,
                    width: 18,
                    borderRadius: 9,
                    backgroundColor: i < pin.length ? tokens.primary : "transparent",
                    borderWidth: 2,
                    borderColor: i < pin.length ? tokens.primary : tokens.disabled,
                  }}
                />
              ))}
            </View>

            {submitting ? (
              <ActivityIndicator color={tokens.primary} />
            ) : pinError ? (
              <Text style={[typography.label, { color: tokens.error, textAlign: "center" }]}>{pinError}</Text>
            ) : null}
          </View>

          <View style={{ paddingHorizontal: 40, paddingBottom: 40 }}>
            {[
              ["1", "2", "3"],
              ["4", "5", "6"],
              ["7", "8", "9"],
              ["", "0", "del"],
            ].map((row, rowIndex) => (
              <View key={rowIndex} style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 16 }}>
                {row.map((key, keyIndex) => {
                  if (key === "") return <View key={keyIndex} style={{ height: 64, width: 80 }} />;
                  if (key === "del") {
                    return (
                      <TouchableOpacity
                        key={keyIndex}
                        onPress={handlePinDelete}
                        activeOpacity={0.7}
                        style={{ height: 64, width: 80, alignItems: "center", justifyContent: "center" }}
                        disabled={submitting}
                      >
                        <Ionicons name="backspace-outline" size={28} color={tokens.textPrimary} />
                      </TouchableOpacity>
                    );
                  }
                  return (
                    <TouchableOpacity
                      key={keyIndex}
                      onPress={() => handlePinKey(key)}
                      activeOpacity={0.7}
                      style={{ height: 64, width: 80, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: tokens.surface }}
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
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }} edges={["top"]}>
      {/* Header */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 20,
          paddingTop: 8,
          paddingBottom: 12,
          backgroundColor: tokens.surface,
          borderBottomWidth: 1,
          borderBottomColor: tokens.border,
        }}
      >
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }}
          hitSlop={8}
          activeOpacity={0.7}
        >
          <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
        </TouchableOpacity>
        <Text style={[typography.screenTitle, { color: tokens.primaryDark, fontSize: 18 }]}>
          Change Phone Number
        </Text>
        <View style={{ width: 40 }} />
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          style={{ flex: 1 }}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ padding: 16, paddingBottom: 48 }}
          keyboardShouldPersistTaps="handled"
        >
          {/* Current phone card */}
          <View
            style={{
              backgroundColor: tokens.surface,
              borderRadius: 18,
              padding: 18,
              marginBottom: 20,
              shadowColor: "#000",
              shadowOpacity: 0.05,
              shadowRadius: 12,
              shadowOffset: { width: 0, height: 3 },
              elevation: 3,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 6 }}>
              <View
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 18,
                  backgroundColor: tokens.card,
                  alignItems: "center",
                  justifyContent: "center",
                  marginRight: 12,
                }}
              >
                <Ionicons name="call-outline" size={17} color={tokens.primary} />
              </View>
              <Text style={[typography.label, { color: tokens.textSecondary }]}>
                Current Number
              </Text>
            </View>
            {profileLoading ? (
              <ActivityIndicator color={tokens.primary} style={{ marginLeft: 48, alignSelf: "flex-start" }} />
            ) : (
              <Text
                style={[
                  typography.display,
                  { fontSize: 20, lineHeight: 25, color: tokens.textPrimary, marginLeft: 48 },
                ]}
              >
                {currentPhone ?? "Not set"}
              </Text>
            )}
          </View>

          {/* New phone input */}
          <View
            style={{
              backgroundColor: tokens.surface,
              borderRadius: 18,
              padding: 18,
              marginBottom: 16,
              shadowColor: "#000",
              shadowOpacity: 0.05,
              shadowRadius: 12,
              shadowOffset: { width: 0, height: 3 },
              elevation: 3,
            }}
          >
            <Text
              style={[
                typography.label,
                {
                  color: tokens.primaryDark,
                  letterSpacing: 0.3,
                  textTransform: "uppercase",
                  marginBottom: 12,
                },
              ]}
            >
              New Phone Number
            </Text>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                backgroundColor: tokens.card,
                borderRadius: 14,
                paddingHorizontal: 16,
                paddingVertical: 14,
                borderWidth: 1.5,
                borderColor: newPhone.length > 0 ? tokens.primary : tokens.border,
              }}
            >
              <TextInput
                style={[
                  typography.cardTitle,
                  { flex: 1, fontSize: 18, color: tokens.textPrimary, padding: 0 },
                ]}
                placeholder="0801 234 5678"
                placeholderTextColor={tokens.textSecondary}
                keyboardType="phone-pad"
                value={newPhone}
                onChangeText={formatPhone}
                maxLength={22}
                autoCorrect={false}
              />
            </View>
            {problem && (
              <Text style={[typography.caption, { color: tokens.error, marginTop: 6 }]}>
                {problem}
              </Text>
            )}
            {isSameAsCurrent && (
              <Text style={[typography.caption, { color: tokens.warning, marginTop: 6 }]}>
                This is already your current number
              </Text>
            )}
          </View>

          {/* Info notice */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "flex-start",
              backgroundColor: tokens.card,
              borderRadius: 14,
              padding: 14,
              marginBottom: 28,
              borderWidth: 1,
              borderColor: tokens.border,
            }}
          >
            <Ionicons name="information-circle-outline" size={18} color={tokens.primary} style={{ marginTop: 1 }} />
            <Text
              style={[
                typography.secondaryBody,
                { flex: 1, color: tokens.primaryDark, marginLeft: 10 },
              ]}
            >
              You'll be asked to re-enter your PIN to confirm this change.
            </Text>
          </View>

          {/* Continue button */}
          <TouchableOpacity
            onPress={() => setStep("pin")}
            disabled={!isValid}
            activeOpacity={0.8}
            style={{
              backgroundColor: isValid ? tokens.primary : tokens.disabled,
              borderRadius: 18,
              paddingVertical: 18,
              alignItems: "center",
              shadowColor: tokens.primary,
              shadowOpacity: isValid ? 0.4 : 0,
              shadowRadius: 10,
              shadowOffset: { width: 0, height: 4 },
              elevation: isValid ? 6 : 0,
            }}
          >
            <Text
              style={[typography.button, { color: isValid ? tokens.onPrimary : tokens.textSecondary }]}
            >
              Continue
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

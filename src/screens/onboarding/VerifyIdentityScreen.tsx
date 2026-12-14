import { useState } from "react";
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
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { apiRequest, ApiError } from "../../lib/apiClient";
import { nextScreenAfter, openScreen } from "../../lib/nextStep";

type Tab = "BVN" | "NIN";

export function VerifyIdentityScreen({
  navigation,
  route,
}: RootStackScreenProps<"VerifyIdentity">) {
  const { tokens } = useTheme();
  const { phoneNumber } = route.params;
  const [activeTab, setActiveTab] = useState<Tab>("BVN");
  const [bvn, setBvn] = useState("");
  const [nin, setNin] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [agreedToTerms, setAgreedToTerms] = useState(false);

  const currentValue = activeTab === "BVN" ? bvn : nin;
  const isValid = currentValue.replace(/\D/g, "").length === 11;
  const canContinue = isValid && agreedToTerms;

  function handleInput(text: string) {
    const digits = text.replace(/\D/g, "").slice(0, 11);
    setError("");
    if (activeTab === "BVN") setBvn(digits);
    else setNin(digits);
  }

  // Onboarding Remediation Phase 1: this call is now authenticated (default
  // auth: true) — the session was already established at the OTP step
  // (VerifyNumberScreen), and the backend derives phone/email from that
  // session itself rather than trusting body fields. No new token comes
  // back here to conditionally save; the existing session simply carries
  // forward. This also removes the prior failure class where a null
  // token/refreshToken from a failed re-sign-in could still navigate into
  // Liveness with no session — there's no re-sign-in step left to fail.
  async function handleContinue() {
    if (!canContinue || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      await apiRequest("/auth/verify-identity", {
        method: "POST",
        body: {
          type: activeTab,
          value: currentValue,
          consents: { policyVersion: "1.0.0" },
        },
      });

      openScreen(navigation, await nextScreenAfter(phoneNumber));
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : "Couldn't verify your identity. Check your connection and try again.";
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
          <View className="flex-row items-center">
            <Text style={[typography.display, { color: tokens.textPrimary, marginRight: 12 }]}>
              Verify your {activeTab === "BVN" ? "identity" : "NIN"}
            </Text>
            <View className="h-8 w-8 rounded-full items-center justify-center" style={{ backgroundColor: tokens.primary }}>
              <Ionicons name="checkmark" size={20} color={tokens.onPrimary} />
            </View>
          </View>
          <Text style={[typography.body, { color: tokens.textSecondary, marginTop: 12 }]}>
            As required by CBN, we verify your{"\n"}BVN and NIN to secure your
            account.
          </Text>

          <View className="flex-row mt-8" style={{ borderBottomWidth: 1, borderBottomColor: tokens.border }}>
            {(["BVN", "NIN"] as Tab[]).map((tab) => (
              <TouchableOpacity
                key={tab}
                onPress={() => setActiveTab(tab)}
                className="flex-1 py-4 items-center"
                style={activeTab === tab ? { borderBottomWidth: 3, borderBottomColor: tokens.primary } : undefined}
              >
                <Text
                  style={[typography.cardTitle, { color: activeTab === tab ? tokens.primary : tokens.textSecondary }]}
                >
                  {tab}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <View className="mt-6">
            <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>
              Enter your {activeTab}
            </Text>
            <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 4 }]}>
              Input 11-digit number
            </Text>

            <TextInput
              className="rounded-2xl px-5 py-4 mt-3"
              style={[typography.cardTitle, { backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border, color: tokens.textPrimary }]}
              placeholder={`Enter 11-digit ${activeTab}`}
              placeholderTextColor={tokens.textSecondary}
              keyboardType="number-pad"
              value={currentValue}
              onChangeText={handleInput}
              maxLength={11}
            />

            {error ? (
              <Text style={[typography.secondaryBody, { color: tokens.error, marginTop: 10 }]}>{error}</Text>
            ) : null}

            <View className="flex-row items-start rounded-2xl p-5 mt-5" style={{ backgroundColor: tokens.card }}>
              <Ionicons
                name="call"
                size={24}
                color={tokens.primary}
                style={{ marginTop: 2 }}
              />
              <Text style={[typography.body, { color: tokens.textPrimary, marginLeft: 12, flex: 1 }]}>
                Dial{" "}
                <Text style={{ fontWeight: "600" }}>
                  {activeTab === "BVN" ? "*565*0#" : "*565*0#"}
                </Text>{" "}
                from your registered SIM to get your {activeTab}.
              </Text>
            </View>
          </View>
        </View>

        <View className="px-6 pb-8">
          <TouchableOpacity
            className="flex-row items-start mb-5"
            activeOpacity={0.7}
            onPress={() => setAgreedToTerms((prev) => !prev)}
          >
            <View
              className="items-center justify-center"
              style={{
                width: 22,
                height: 22,
                borderRadius: 6,
                borderWidth: 2,
                borderColor: agreedToTerms ? tokens.primary : tokens.border,
                backgroundColor: agreedToTerms ? tokens.primary : "transparent",
                marginTop: 2,
              }}
            >
              {agreedToTerms ? <Ionicons name="checkmark" size={16} color={tokens.onPrimary} /> : null}
            </View>
            <Text style={[typography.secondaryBody, { color: tokens.textPrimary, marginLeft: 10, flex: 1 }]}>
              I have read and agree to Chiuba's{" "}
              <Text
                style={{ color: tokens.primary, fontWeight: "600" }}
                onPress={() => navigation.navigate("LegalDocument", { doc: "terms" })}
              >
                Terms of Service
              </Text>{" "}
              and{" "}
              <Text
                style={{ color: tokens.primary, fontWeight: "600" }}
                onPress={() => navigation.navigate("LegalDocument", { doc: "privacy" })}
              >
                Privacy Policy
              </Text>
              .
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            className="rounded-full py-5 items-center"
            style={{
              backgroundColor: canContinue ? tokens.primary : tokens.disabled,
              opacity: submitting ? 0.7 : 1,
              ...(canContinue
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
            activeOpacity={canContinue ? 0.8 : 1}
            disabled={!canContinue || submitting}
          >
            {submitting ? (
              <ActivityIndicator color={tokens.onPrimary} />
            ) : (
              <Text
                style={[typography.button, { color: canContinue ? tokens.onPrimary : tokens.textSecondary }]}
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

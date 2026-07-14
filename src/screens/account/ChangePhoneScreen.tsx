import { useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";

const CURRENT_PHONE = "+234 901 234 5678";

export function ChangePhoneScreen({
  navigation,
}: RootStackScreenProps<"ChangePhone">) {
  const { tokens } = useTheme();
  const [newPhone, setNewPhone] = useState("");

  const isValid = newPhone.replace(/\D/g, "").length >= 10;

  function formatPhone(text: string) {
    const digits = text.replace(/\D/g, "").slice(0, 11);
    setNewPhone(digits);
  }

  function handleContinue() {
    Alert.alert(
      "Verification Code Sent",
      `A 6-digit code has been sent to +234 ${newPhone}. Enter it to confirm your new number.`,
      [{ text: "OK" }]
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
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <ScrollView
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
            <Text
              style={[
                typography.display,
                { fontSize: 20, lineHeight: 25, color: tokens.textPrimary, marginLeft: 48 },
              ]}
            >
              {CURRENT_PHONE}
            </Text>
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
              <Text
                style={[typography.cardTitle, { color: tokens.primaryDark, marginRight: 4 }]}
              >
                🇳🇬  +234
              </Text>
              <View
                style={{ width: 1, height: 22, backgroundColor: tokens.border, marginHorizontal: 10 }}
              />
              <TextInput
                style={[
                  typography.cardTitle,
                  { flex: 1, fontSize: 18, color: tokens.textPrimary, padding: 0 },
                ]}
                placeholder="000 000 0000"
                placeholderTextColor={tokens.textSecondary}
                keyboardType="phone-pad"
                value={newPhone}
                onChangeText={formatPhone}
                maxLength={11}
              />
            </View>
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
              A 6-digit verification code will be sent to your new number to confirm
              the change.
            </Text>
          </View>

          {/* Continue button */}
          <TouchableOpacity
            onPress={handleContinue}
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
              Send Verification Code
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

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

const CURRENT_EMAIL = "emeka.okafor@email.com";

function isValidEmail(email: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

export function ChangeEmailScreen({
  navigation,
}: RootStackScreenProps<"ChangeEmail">) {
  const { tokens } = useTheme();
  const [newEmail, setNewEmail] = useState("");

  const isValid = isValidEmail(newEmail) && newEmail.trim() !== CURRENT_EMAIL;

  function handleSave() {
    Alert.alert(
      "Verification Link Sent",
      `A verification link has been sent to ${newEmail.trim()}. Open it to confirm your new email address.`,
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
          Change Email Address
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
          {/* Current email card */}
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
                <Ionicons name="mail-outline" size={17} color={tokens.primary} />
              </View>
              <Text style={[typography.label, { color: tokens.textSecondary }]}>
                Current Email
              </Text>
            </View>
            <Text
              style={[
                typography.cardTitle,
                { color: tokens.textPrimary, marginLeft: 48 },
              ]}
            >
              {CURRENT_EMAIL}
            </Text>
          </View>

          {/* New email input */}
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
              New Email Address
            </Text>
            <TextInput
              style={[
                typography.cardTitle,
                {
                  backgroundColor: tokens.card,
                  borderWidth: 1.5,
                  borderColor: newEmail.length > 0 ? tokens.primary : tokens.border,
                  borderRadius: 14,
                  paddingHorizontal: 16,
                  paddingVertical: 14,
                  color: tokens.textPrimary,
                },
              ]}
              placeholder="your@email.com"
              placeholderTextColor={tokens.textSecondary}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              value={newEmail}
              onChangeText={setNewEmail}
            />
            {newEmail.length > 0 && !isValidEmail(newEmail) && (
              <Text
                style={[typography.caption, { color: tokens.error, marginTop: 6 }]}
              >
                Enter a valid email address
              </Text>
            )}
            {newEmail.trim() === CURRENT_EMAIL && (
              <Text
                style={[typography.caption, { color: tokens.warning, marginTop: 6 }]}
              >
                This is already your current email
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
              A verification link will be sent to your new email. Your address
              won't change until you confirm it.
            </Text>
          </View>

          {/* Save button */}
          <TouchableOpacity
            onPress={handleSave}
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
              Send Verification Link
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

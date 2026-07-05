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

const CURRENT_EMAIL = "emeka.okafor@email.com";

function isValidEmail(email: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

export function ChangeEmailScreen({
  navigation,
}: RootStackScreenProps<"ChangeEmail">) {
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
    <SafeAreaView style={{ flex: 1, backgroundColor: "#F9FAFB" }} edges={["top"]}>
      {/* Header */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 20,
          paddingTop: 8,
          paddingBottom: 12,
          backgroundColor: "#fff",
          borderBottomWidth: 1,
          borderBottomColor: "#F3F4F6",
        }}
      >
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }}
          hitSlop={8}
          activeOpacity={0.7}
        >
          <Ionicons name="arrow-back" size={26} color="#111827" />
        </TouchableOpacity>
        <Text style={{ fontSize: 18, fontWeight: "800", color: "#0B5D2A" }}>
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
              backgroundColor: "#fff",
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
                  backgroundColor: "#EAF9EF",
                  alignItems: "center",
                  justifyContent: "center",
                  marginRight: 12,
                }}
              >
                <Ionicons name="mail-outline" size={17} color="#07B33B" />
              </View>
              <Text style={{ fontSize: 13, color: "#6B7280", fontWeight: "600" }}>
                Current Email
              </Text>
            </View>
            <Text
              style={{
                fontSize: 16,
                fontWeight: "700",
                color: "#1F2937",
                marginLeft: 48,
              }}
            >
              {CURRENT_EMAIL}
            </Text>
          </View>

          {/* New email input */}
          <View
            style={{
              backgroundColor: "#fff",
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
              style={{
                fontSize: 12,
                fontWeight: "700",
                color: "#0B5D2A",
                letterSpacing: 0.3,
                textTransform: "uppercase",
                marginBottom: 12,
              }}
            >
              New Email Address
            </Text>
            <TextInput
              style={{
                backgroundColor: "#EAF9EF",
                borderWidth: 1.5,
                borderColor: newEmail.length > 0 ? "#07B33B" : "#D4F0DD",
                borderRadius: 14,
                paddingHorizontal: 16,
                paddingVertical: 14,
                fontSize: 16,
                fontWeight: "600",
                color: "#1F2937",
              }}
              placeholder="your@email.com"
              placeholderTextColor="#9CA3AF"
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              value={newEmail}
              onChangeText={setNewEmail}
            />
            {newEmail.length > 0 && !isValidEmail(newEmail) && (
              <Text
                style={{
                  fontSize: 12,
                  color: "#EF4444",
                  marginTop: 6,
                  fontWeight: "500",
                }}
              >
                Enter a valid email address
              </Text>
            )}
            {newEmail.trim() === CURRENT_EMAIL && (
              <Text
                style={{
                  fontSize: 12,
                  color: "#F97316",
                  marginTop: 6,
                  fontWeight: "500",
                }}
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
              backgroundColor: "#EAF9EF",
              borderRadius: 14,
              padding: 14,
              marginBottom: 28,
              borderWidth: 1,
              borderColor: "#D4F0DD",
            }}
          >
            <Ionicons name="information-circle-outline" size={18} color="#07B33B" style={{ marginTop: 1 }} />
            <Text
              style={{
                flex: 1,
                fontSize: 13,
                color: "#0B5D2A",
                marginLeft: 10,
                lineHeight: 19,
                fontWeight: "500",
              }}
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
              backgroundColor: isValid ? "#07B33B" : "#E5E7EB",
              borderRadius: 18,
              paddingVertical: 18,
              alignItems: "center",
              shadowColor: "#07B33B",
              shadowOpacity: isValid ? 0.4 : 0,
              shadowRadius: 10,
              shadowOffset: { width: 0, height: 4 },
              elevation: isValid ? 6 : 0,
            }}
          >
            <Text
              style={{
                fontSize: 17,
                fontWeight: "800",
                color: isValid ? "#fff" : "#9CA3AF",
              }}
            >
              Send Verification Link
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

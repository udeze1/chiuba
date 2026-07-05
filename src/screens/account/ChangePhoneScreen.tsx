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

const CURRENT_PHONE = "+234 901 234 5678";

export function ChangePhoneScreen({
  navigation,
}: RootStackScreenProps<"ChangePhone">) {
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
                <Ionicons name="call-outline" size={17} color="#07B33B" />
              </View>
              <Text style={{ fontSize: 13, color: "#6B7280", fontWeight: "600" }}>
                Current Number
              </Text>
            </View>
            <Text
              style={{
                fontSize: 20,
                fontWeight: "800",
                color: "#1F2937",
                marginLeft: 48,
              }}
            >
              {CURRENT_PHONE}
            </Text>
          </View>

          {/* New phone input */}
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
              New Phone Number
            </Text>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                backgroundColor: "#EAF9EF",
                borderRadius: 14,
                paddingHorizontal: 16,
                paddingVertical: 14,
                borderWidth: 1.5,
                borderColor: newPhone.length > 0 ? "#07B33B" : "#D4F0DD",
              }}
            >
              <Text
                style={{ fontSize: 16, fontWeight: "700", color: "#0B5D2A", marginRight: 4 }}
              >
                🇳🇬  +234
              </Text>
              <View
                style={{ width: 1, height: 22, backgroundColor: "#D4F0DD", marginHorizontal: 10 }}
              />
              <TextInput
                style={{
                  flex: 1,
                  fontSize: 18,
                  fontWeight: "700",
                  color: "#1F2937",
                  padding: 0,
                }}
                placeholder="000 000 0000"
                placeholderTextColor="#9CA3AF"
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
              Send Verification Code
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

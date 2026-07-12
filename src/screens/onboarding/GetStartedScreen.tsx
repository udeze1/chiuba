import { useState } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  Alert,
  ActivityIndicator,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { apiRequest, ApiError } from "../../lib/apiClient";

export function GetStartedScreen({
  navigation,
}: RootStackScreenProps<"GetStarted">) {
  const [phoneNumber, setPhoneNumber] = useState("");
  const [sending, setSending] = useState(false);

  const isValid = phoneNumber.replace(/\s/g, "").length >= 10;

  function formatPhone(text: string) {
    const digits = text.replace(/\D/g, "").slice(0, 11);
    setPhoneNumber(digits);
  }

  async function handleSendCode() {
    if (!isValid || sending) return;
    const e164Phone = `+234${phoneNumber.replace(/^0+/, "")}`;

    setSending(true);
    try {
      await apiRequest("/auth/request-otp", {
        method: "POST",
        body: { phone: e164Phone },
        auth: false,
      });
      navigation.navigate("VerifyNumber", { phoneNumber: e164Phone });
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Couldn't reach CHiUBA. Check your connection and try again.";
      Alert.alert("Couldn't send code", message);
    } finally {
      setSending(false);
    }
  }

  return (
    <SafeAreaView className="flex-1 bg-white">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View className="px-6 pt-4">
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            className="h-10 w-10 items-center justify-center"
          >
            <Ionicons name="arrow-back" size={26} color="#111" />
          </TouchableOpacity>
        </View>

        <View className="flex-1 px-6 pt-6">
          <Text className="text-3xl font-bold text-gray-900">
            Get started{"\n"}with{" "}
            <Text className="text-green-500">Chiuba</Text>
          </Text>
          <Text className="text-base text-gray-500 mt-3">
            Enter your phone number{"\n"}to continue
          </Text>

          <View className="mt-8">
            <View className="flex-row items-center bg-green-50 rounded-2xl px-5 py-4 border border-green-100">
              <Text className="text-lg mr-1" style={{ width: 40, height: 40, lineHeight: 40, textAlign: "center" }}>🇳🇬</Text>
              <Text className="text-lg text-gray-700 font-semibold mr-3">
                +234
              </Text>
              <View className="h-6 w-px bg-gray-300 mr-3" />
              <TextInput
                className="flex-1 text-lg font-semibold text-gray-900"
                placeholder="Enter phone number"
                placeholderTextColor="#9CA3AF"
                keyboardType="phone-pad"
                value={phoneNumber}
                onChangeText={formatPhone}
                maxLength={11}
              />
            </View>

            <View className="flex-row items-center mt-4">
              <Ionicons name="checkmark-circle" size={18} color="#07B33B" />
              <Text className="text-sm text-gray-500 ml-2">
                We'll send you a verification code
              </Text>
            </View>
          </View>
        </View>

        <View className="px-6 pb-8">
          <TouchableOpacity
            className={`rounded-2xl py-5 items-center ${
              isValid ? "bg-green-500" : "bg-gray-200"
            }`}
            style={
              isValid
                ? {
                    shadowColor: "#07B33B",
                    shadowOpacity: 0.4,
                    shadowRadius: 10,
                    shadowOffset: { width: 0, height: 4 },
                    elevation: 6,
                  }
                : undefined
            }
            onPress={handleSendCode}
            activeOpacity={isValid ? 0.8 : 1}
            disabled={sending}
          >
            {sending ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text
                className={`text-lg font-bold ${
                  isValid ? "text-white" : "text-gray-400"
                }`}
              >
                Send Verification Code
              </Text>
            )}
          </TouchableOpacity>

          <View className="flex-row justify-center mt-4">
            <Text className="text-base text-gray-500">
              Already have an account?{" "}
            </Text>
            <TouchableOpacity onPress={() => navigation.navigate("Login")}>
              <Text className="text-base font-bold text-green-500">
                Login
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

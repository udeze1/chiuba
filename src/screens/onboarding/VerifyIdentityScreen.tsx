import { useState } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";

type Tab = "BVN" | "NIN";

export function VerifyIdentityScreen({
  navigation,
  route,
}: RootStackScreenProps<"VerifyIdentity">) {
  const { phoneNumber } = route.params;
  const [activeTab, setActiveTab] = useState<Tab>("BVN");
  const [bvn, setBvn] = useState("");
  const [nin, setNin] = useState("");

  const currentValue = activeTab === "BVN" ? bvn : nin;
  const isValid = currentValue.replace(/\D/g, "").length === 11;

  function handleInput(text: string) {
    const digits = text.replace(/\D/g, "").slice(0, 11);
    if (activeTab === "BVN") setBvn(digits);
    else setNin(digits);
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
          <View className="flex-row items-center">
            <Text className="text-3xl font-bold text-gray-900 mr-3">
              Verify your {activeTab === "BVN" ? "identity" : "NIN"}
            </Text>
            <View className="h-8 w-8 rounded-full bg-green-500 items-center justify-center">
              <Ionicons name="checkmark" size={20} color="#fff" />
            </View>
          </View>
          <Text className="text-base text-gray-500 mt-3 leading-relaxed">
            As required by CBN, we verify your{"\n"}BVN and NIN to secure your
            account.
          </Text>

          <View className="flex-row mt-8 border-b border-gray-200">
            {(["BVN", "NIN"] as Tab[]).map((tab) => (
              <TouchableOpacity
                key={tab}
                onPress={() => setActiveTab(tab)}
                className={`flex-1 py-4 items-center ${
                  activeTab === tab ? "border-b-[3px] border-green-500" : ""
                }`}
              >
                <Text
                  className={`text-lg font-bold ${
                    activeTab === tab ? "text-green-500" : "text-gray-400"
                  }`}
                >
                  {tab}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <View className="mt-6">
            <Text className="text-base font-semibold text-gray-900">
              Enter your {activeTab}
            </Text>
            <Text className="text-sm text-gray-500 mt-1">
              Input 11-digit number
            </Text>

            <TextInput
              className="bg-green-50 rounded-2xl px-5 py-4 mt-3 text-lg font-semibold text-gray-900 border border-green-100"
              placeholder={`Enter 11-digit ${activeTab}`}
              placeholderTextColor="#9CA3AF"
              keyboardType="number-pad"
              value={currentValue}
              onChangeText={handleInput}
              maxLength={11}
            />

            <View className="flex-row items-start bg-green-50 rounded-2xl p-5 mt-5">
              <Ionicons
                name="call"
                size={24}
                color="#07B33B"
                style={{ marginTop: 2 }}
              />
              <Text className="flex-1 text-base text-gray-700 font-medium ml-3 leading-5">
                Dial{" "}
                <Text className="font-bold">
                  {activeTab === "BVN" ? "*565*0#" : "*565*0#"}
                </Text>{" "}
                from your registered SIM to get your {activeTab}.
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
            onPress={() => {
              if (isValid) {
                navigation.navigate("CreatePin", { phoneNumber });
              }
            }}
            activeOpacity={isValid ? 0.8 : 1}
          >
            <Text
              className={`text-lg font-bold ${
                isValid ? "text-white" : "text-gray-400"
              }`}
            >
              Continue
            </Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

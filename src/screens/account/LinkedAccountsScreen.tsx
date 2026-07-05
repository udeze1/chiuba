import { View, Text, TouchableOpacity, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";

const LINKED_BANKS = [
  {
    id: "1",
    bankName: "GTBank",
    accountNumber: "●●●●●●3456",
    accountHolder: "John Doe",
    isDefault: true,
  },
];

const PAYMENT_METHODS = [
  {
    id: "1",
    type: "Visa",
    lastFour: "1234",
  },
];

export function LinkedAccountsScreen({
  navigation,
}: RootStackScreenProps<"LinkedAccounts">) {
  return (
    <SafeAreaView className="flex-1 bg-white">
      <View className="flex-row items-center px-5 pt-2 pb-3">
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          activeOpacity={0.7}
          hitSlop={8}
        >
          <Ionicons name="arrow-back" size={24} color="#1A1A1A" />
        </TouchableOpacity>
        <Text
          className="text-xl font-bold ml-4"
          style={{ color: "#1F2937" }}
        >
          Linked Accounts
        </Text>
      </View>

      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 40 }}
      >
        <View className="px-5 pt-2">
          <Text className="text-[15px] mb-6" style={{ color: "#6B7280" }}>
            Link your bank accounts for easy funding and withdrawals
          </Text>

          {/* Linked Bank Accounts */}
          <Text
            className="text-[17px] font-bold mb-3"
            style={{ color: "#1F2937" }}
          >
            Linked Bank Accounts
          </Text>

          {LINKED_BANKS.map((bank) => (
            <View
              key={bank.id}
              className="rounded-2xl p-4 mb-3 flex-row items-center"
              style={{ borderWidth: 1, borderColor: "#D4F0DD" }}
            >
              <View
                className="h-12 w-12 rounded-full items-center justify-center mr-3"
                style={{ backgroundColor: "#FEF2F2" }}
              >
                <Ionicons name="business" size={22} color="#DC2626" />
              </View>
              <View className="flex-1">
                <Text
                  className="text-[16px] font-bold"
                  style={{ color: "#1F2937" }}
                >
                  {bank.bankName}
                </Text>
                <Text
                  className="text-[14px] mt-0.5"
                  style={{ color: "#6B7280" }}
                >
                  {bank.accountNumber} {"•"} {bank.accountHolder}
                </Text>
              </View>
              {bank.isDefault && (
                <View
                  className="rounded-lg px-3 py-1.5"
                  style={{
                    borderWidth: 1,
                    borderColor: "#D4F0DD",
                  }}
                >
                  <Text
                    className="text-[13px] font-bold"
                    style={{ color: "#0B5D2A" }}
                  >
                    Default
                  </Text>
                </View>
              )}
            </View>
          ))}

          <TouchableOpacity
            activeOpacity={0.7}
            className="flex-row items-center mt-1 mb-6"
          >
            <Ionicons name="add" size={20} color="#07B33B" />
            <Text
              className="text-[15px] font-bold ml-1"
              style={{ color: "#07B33B" }}
            >
              Link New Account
            </Text>
          </TouchableOpacity>

          {/* Divider */}
          <View
            className="mb-6"
            style={{ height: 1, backgroundColor: "#E5E7EB" }}
          />

          {/* Payment Methods */}
          <Text
            className="text-[17px] font-bold mb-3"
            style={{ color: "#1F2937" }}
          >
            Payment Methods
          </Text>

          {PAYMENT_METHODS.map((method) => (
            <View
              key={method.id}
              className="rounded-2xl p-4 mb-3 flex-row items-center"
              style={{ borderWidth: 1, borderColor: "#D4F0DD" }}
            >
              <View
                className="h-12 w-12 rounded-full items-center justify-center mr-3"
                style={{ backgroundColor: "#F3F4F6" }}
              >
                <Ionicons name="card" size={22} color="#1F2937" />
              </View>
              <View className="flex-1">
                <Text
                  className="text-[16px] font-bold"
                  style={{ color: "#1F2937" }}
                >
                  {method.type} {"●●●●"} {method.lastFour}
                </Text>
              </View>
              <TouchableOpacity activeOpacity={0.7}>
                <Text
                  className="text-[14px] font-bold"
                  style={{ color: "#DC2626" }}
                >
                  Remove
                </Text>
              </TouchableOpacity>
            </View>
          ))}

          <TouchableOpacity
            activeOpacity={0.7}
            className="flex-row items-center mt-1"
          >
            <Ionicons name="add" size={20} color="#07B33B" />
            <Text
              className="text-[15px] font-bold ml-1"
              style={{ color: "#07B33B" }}
            >
              Add Card
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

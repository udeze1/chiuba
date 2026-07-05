import { View, Text, ScrollView, TouchableOpacity } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import type { RootStackParamList } from "../navigation/types";
import type { Transaction } from "../data/mockData";
import { TransactionItem } from "../components/TransactionItem";
import { RECENT_TRANSACTIONS } from "../data/mockData";

function buildReceiptParams(txn: Transaction): RootStackParamList["Receipt"] {
  const isCredit = txn.type === "credit";

  const iconMap: Record<string, { iconName: string; iconBg: string; iconColor: string }> = {
    "Money Received":   { iconName: "arrow-down-outline",    iconBg: "#EAF9EF", iconColor: "#07B33B" },
    "Airtime Purchase": { iconName: "phone-portrait-outline", iconBg: "#FEF9C3", iconColor: "#CA8A04" },
    "Transfer Sent":    { iconName: "send-outline",           iconBg: "#EDE9FE", iconColor: "#7C3AED" },
    "Group Saving":     { iconName: "people-outline",         iconBg: "#EAF9EF", iconColor: "#07B33B" },
  };

  const icon = iconMap[txn.title] ?? { iconName: "receipt-outline", iconBg: "#F3F4F6", iconColor: "#6B7280" };

  const fieldMap: Record<string, Array<{ label: string; value: string; valueColor?: string }>> = {
    "Money Received": [
      { label: "From",       value: txn.subtitle.replace("From ", "") },
      { label: "Via",        value: "CHiUBA" },
      { label: "Amount",     value: `₦${txn.amount}` },
    ],
    "Airtime Purchase": [
      { label: "Phone",    value: txn.subtitle.replace("MTN ", "").replace("GLO ", "").replace("Airtel ", "").replace("9mobile ", "") },
      { label: "Network",  value: txn.subtitle.includes("MTN") ? "MTN" : txn.subtitle.includes("GLO") ? "GLO" : txn.subtitle.includes("Airtel") ? "Airtel" : "9mobile" },
      { label: "Amount",   value: `₦${txn.amount}` },
    ],
    "Transfer Sent": [
      { label: "To",     value: txn.subtitle.replace("To ", "") },
      { label: "Via",    value: "CHiUBA" },
      { label: "Amount", value: `₦${txn.amount}` },
      { label: "Fee",    value: "₦0.00", valueColor: "#07B33B" },
    ],
    "Group Saving": [
      { label: "Group",          value: txn.subtitle },
      { label: "Payout pool",    value: `₦${(parseFloat(txn.amount.replace(/,/g, "")) * 0.97).toLocaleString()}` },
      { label: "Emergency Fund", value: `₦${(parseFloat(txn.amount.replace(/,/g, "")) * 0.03).toLocaleString()} (3%)`, valueColor: "#07B33B" },
    ],
  };

  return {
    transactionType: txn.title,
    amount: `₦${txn.amount}`,
    isCredit,
    status: "successful",
    iconName: icon.iconName,
    iconBg: icon.iconBg,
    iconColor: icon.iconColor,
    fields: fieldMap[txn.title] ?? [{ label: "Details", value: txn.subtitle }],
    reference: "CHB" + txn.id.padStart(3, "0") + "DEMO",
    timestamp: txn.time,
  };
}

export function ActivityScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();

  const openReceipt = (txn: Transaction) => {
    navigation.navigate("Receipt", buildReceiptParams(txn));
  };

  return (
    <SafeAreaView className="flex-1 bg-gray-50">
      <View className="bg-white px-5 pt-4 pb-4 border-b border-gray-100">
        <Text className="text-xl font-bold text-[#0B5D2A]">Activity</Text>
      </View>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
        <View className="mx-5 mt-4 flex-row gap-3 mb-5">
          {["All", "Sent", "Received", "Bills"].map((filter, i) => (
            <TouchableOpacity
              key={filter}
              className={`px-5 py-2.5 rounded-full border ${i === 0 ? "bg-green-500 border-green-500" : "bg-green-50 border-green-100"}`}
            >
              <Text className={`text-base ${i === 0 ? "font-bold text-white" : "font-semibold text-gray-700"}`}>
                {filter}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <View
          className="mx-5 bg-white rounded-2xl p-5"
          style={{
            shadowColor: "#000",
            shadowOpacity: 0.06,
            shadowRadius: 12,
            shadowOffset: { width: 0, height: 3 },
            elevation: 3,
          }}
        >
          <Text className="text-sm font-bold text-[#6B7280] uppercase tracking-wide mb-3">Today</Text>
          {RECENT_TRANSACTIONS.slice(0, 2).map((txn, i) => (
            <View key={txn.id}>
              <TransactionItem item={txn} onPress={() => openReceipt(txn)} />
              {i < 1 && <View className="h-px bg-gray-100 mx-1" />}
            </View>
          ))}
        </View>

        <View
          className="mx-5 mt-4 bg-white rounded-2xl p-5"
          style={{
            shadowColor: "#000",
            shadowOpacity: 0.06,
            shadowRadius: 12,
            shadowOffset: { width: 0, height: 3 },
            elevation: 3,
          }}
        >
          <Text className="text-sm font-bold text-[#6B7280] uppercase tracking-wide mb-3">Yesterday</Text>
          {RECENT_TRANSACTIONS.slice(2, 4).map((txn, i) => (
            <View key={txn.id}>
              <TransactionItem item={txn} onPress={() => openReceipt(txn)} />
              {i < 1 && <View className="h-px bg-gray-100 mx-1" />}
            </View>
          ))}
        </View>

        <View
          className="mx-5 mt-4 bg-white rounded-2xl p-5 mb-6"
          style={{
            shadowColor: "#000",
            shadowOpacity: 0.06,
            shadowRadius: 12,
            shadowOffset: { width: 0, height: 3 },
            elevation: 3,
          }}
        >
          <Text className="text-sm font-bold text-[#6B7280] uppercase tracking-wide mb-3">Earlier</Text>
          {RECENT_TRANSACTIONS.slice(4).map((txn) => (
            <View key={txn.id}>
              <TransactionItem item={txn} onPress={() => openReceipt(txn)} />
            </View>
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

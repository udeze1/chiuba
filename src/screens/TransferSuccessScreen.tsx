import { View, Text, TouchableOpacity } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../navigation/types";

const greenButtonShadow = {
  shadowColor: "#07B33B",
  shadowOpacity: 0.4,
  shadowRadius: 10,
  shadowOffset: { width: 0, height: 4 },
  elevation: 6,
};

export function TransferSuccessScreen({
  navigation,
  route,
}: RootStackScreenProps<"TransferSuccess">) {
  const { type, accountName, amount, reference } = route.params;
  const formattedAmount = "₦" + parseFloat(amount).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

  return (
    <SafeAreaView className="flex-1 bg-gray-50" edges={["top"]}>
      <View className="flex-1 items-center justify-center px-5">
        {/* Checkmark Icon */}
        <View className="h-28 w-28 rounded-full bg-green-50 items-center justify-center mb-8">
          <View className="h-20 w-20 rounded-full bg-green-100 items-center justify-center">
            <Ionicons name="checkmark" size={48} color="#07B33B" />
          </View>
        </View>

        <Text className="text-3xl font-bold text-gray-900 mb-3">Transfer Successful!</Text>
        <Text className="text-base text-gray-500 text-center leading-6 mb-10">
          Your transfer of {formattedAmount} to {accountName} was successful.
        </Text>

        {/* Details Card */}
        <View className="w-full bg-green-50 rounded-2xl p-6 border border-green-100">
          <DetailRow label="Amount" value={formattedAmount} />
          <DetailRow label="Recipient" value={accountName} />
          <DetailRow
            label="Transfer Type"
            value={type === "chiuba" ? "CHiUBA Transfer" : "Bank Transfer"}
          />
          <DetailRow label="Reference" value={reference} />
          <DetailRow label="Status" value="Successful" isStatus />
        </View>
      </View>

      {/* Bottom Pinned Buttons */}
      <View className="bg-white border-t border-gray-100 px-5 pb-8 pt-4">
        <TouchableOpacity
          className="rounded-2xl py-5 bg-green-500 items-center mb-3"
          onPress={() => navigation.popToTop()}
          activeOpacity={0.8}
          style={greenButtonShadow}
        >
          <Text className="text-lg font-bold text-white">Done</Text>
        </TouchableOpacity>

        <TouchableOpacity
          className="rounded-2xl py-5 bg-green-50 items-center border border-green-200"
          activeOpacity={0.7}
          onPress={() =>
            navigation.navigate("Receipt", {
              transactionType: type === "chiuba" ? "CHiUBA Transfer" : "Bank Transfer",
              amount: formattedAmount,
              isCredit: false,
              status: "successful",
              iconName: "send",
              iconBg: "#EAF9EF",
              iconColor: "#07B33B",
              fields: [
                { label: "Recipient", value: accountName },
                { label: "Transfer type", value: type === "chiuba" ? "CHiUBA Transfer" : "Bank Transfer" },
                { label: "Amount sent", value: formattedAmount },
                { label: "Fee", value: "₦0.00", valueColor: "#07B33B" },
              ],
              reference,
              timestamp: new Date().toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" }),
            })
          }
        >
          <Text className="text-lg font-bold text-green-600">View Receipt</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

function DetailRow({
  label,
  value,
  isStatus,
}: {
  label: string;
  value: string;
  isStatus?: boolean;
}) {
  return (
    <View className="flex-row items-center justify-between py-4 border-b border-gray-100 last:border-b-0">
      <Text className="text-base text-gray-500">{label}</Text>
      {isStatus ? (
        <View className="flex-row items-center bg-green-100 rounded-full px-4 py-1.5">
          <Ionicons name="checkmark-circle" size={16} color="#07B33B" />
          <Text className="text-sm font-bold text-green-700 ml-1.5">{value}</Text>
        </View>
      ) : (
        <Text className="text-base font-bold text-gray-900">{value}</Text>
      )}
    </View>
  );
}

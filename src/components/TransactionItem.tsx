import { View, Text, TouchableOpacity } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { Transaction } from "../data/mockData";

export function TransactionItem({
  item,
  onPress,
}: {
  item: Transaction;
  onPress?: () => void;
}) {
  const isCredit = item.type === "credit";

  return (
    <TouchableOpacity
      activeOpacity={onPress ? 0.7 : 1}
      onPress={onPress}
      className="flex-row items-center py-3.5"
    >
      <View
        className="mr-4 h-12 w-12 items-center justify-center rounded-2xl"
        style={{ backgroundColor: isCredit ? "#EAF9EF" : "#FFF3E0" }}
      >
        <Ionicons
          name={isCredit ? "arrow-down" : "arrow-up"}
          size={20}
          color={isCredit ? "#07B33B" : "#E65100"}
        />
      </View>
      <View className="flex-1">
        <Text className="text-base font-bold text-gray-900">{item.title}</Text>
        <Text className="text-sm text-gray-500 mt-0.5">{item.subtitle}</Text>
      </View>
      <View className="items-end">
        <Text
          className={`text-base font-bold ${isCredit ? "text-green-600" : "text-gray-900"}`}
        >
          {isCredit ? "+" : "-"}₦{item.amount}
        </Text>
        <Text className="text-xs text-gray-400 mt-0.5">{item.time}</Text>
      </View>
    </TouchableOpacity>
  );
}

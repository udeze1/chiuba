import { View, Text, TouchableOpacity } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { Transaction } from "../data/mockData";
import { useTheme } from "../theme/ThemeProvider";
import { typography } from "../theme/typography";

export function TransactionItem({
  item,
  onPress,
}: {
  item: Transaction;
  onPress?: () => void;
}) {
  const { tokens } = useTheme();
  const isCredit = item.type === "credit";

  return (
    <TouchableOpacity
      activeOpacity={onPress ? 0.7 : 1}
      onPress={onPress}
      className="flex-row items-center py-3.5"
    >
      <View
        className="mr-4 h-12 w-12 items-center justify-center rounded-2xl"
        style={{ backgroundColor: isCredit ? tokens.card : "#FFF3E0" }}
      >
        <Ionicons
          name={isCredit ? "arrow-down" : "arrow-up"}
          size={20}
          color={isCredit ? tokens.primary : "#E65100"}
        />
      </View>
      <View className="flex-1">
        <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>{item.title}</Text>
        <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 2 }]}>{item.subtitle}</Text>
      </View>
      <View className="items-end">
        <Text
          style={[typography.cardTitle, { color: isCredit ? tokens.success : tokens.textPrimary }]}
        >
          {isCredit ? "+" : "-"}₦{item.amount}
        </Text>
        <Text style={[typography.caption, { color: tokens.textSecondary, marginTop: 2 }]}>{item.time}</Text>
      </View>
    </TouchableOpacity>
  );
}

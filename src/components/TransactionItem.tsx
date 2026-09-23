import { View, Text, TouchableOpacity } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { Transaction } from "../data/mockData";
import { useTheme } from "../theme/ThemeProvider";
import { typography } from "../theme/typography";
import { STATUS_VISUAL } from "../lib/statementDisplay";

export function TransactionItem({
  item,
  onPress,
}: {
  item: Transaction;
  onPress?: () => void;
}) {
  const { tokens } = useTheme();
  const isCredit = item.type === "credit";
  // Same dot+label pattern ActivityScreen's own EntryRow already uses for
  // every entry — reused here, not reinvented, so a transaction looks the
  // same whether it's seen from Home's preview or the full Activity list.
  // Undefined for any Transaction that isn't sourced from real statement
  // data (a stray mock/demo caller) — those render exactly as before.
  // Only shown for a status that actually needs the user's attention — a
  // "successful" (or absent) status leaves this row exactly as it always
  // was, showing the relative time; there's only room for one of the two on
  // this compact row, and a normal transaction doesn't need a badge here
  // (the full Activity list always shows both, since it has the room).
  const showStatus = item.status && item.status !== "successful";
  const statusVisual = showStatus ? STATUS_VISUAL[item.status!] : null;
  const statusColor = statusVisual
    ? { success: tokens.success, warning: tokens.warning, error: tokens.error, neutral: tokens.textSecondary }[statusVisual.tone]
    : null;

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
        {statusVisual && statusColor ? (
          <View className="flex-row items-center" style={{ gap: 3, marginTop: 2 }}>
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: statusColor }} />
            <Text style={[typography.caption, { fontSize: 11, color: statusColor }]}>{statusVisual.label}</Text>
          </View>
        ) : (
          <Text style={[typography.caption, { color: tokens.textSecondary, marginTop: 2 }]}>{item.time}</Text>
        )}
      </View>
    </TouchableOpacity>
  );
}

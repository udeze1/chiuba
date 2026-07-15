import { View, Text, TouchableOpacity } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../navigation/types";
import { useTheme } from "../theme/ThemeProvider";
import type { ThemeTokens } from "../theme/tokens";
import { typography } from "../theme/typography";

export function TransferSuccessScreen({
  navigation,
  route,
}: RootStackScreenProps<"TransferSuccess">) {
  const { tokens } = useTheme();
  const { type, accountName, amount, reference } = route.params;
  const formattedAmount = "₦" + parseFloat(amount).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }} edges={["top"]}>
      <View className="flex-1 items-center justify-center px-5">
        {/* Checkmark Icon */}
        <View className="h-28 w-28 rounded-full items-center justify-center mb-8" style={{ backgroundColor: tokens.card }}>
          <View className="h-20 w-20 rounded-full items-center justify-center" style={{ backgroundColor: tokens.primary }}>
            <Ionicons name="checkmark" size={48} color={tokens.onPrimary} />
          </View>
        </View>

        <Text style={[typography.display, { fontSize: 30, lineHeight: 36, marginBottom: 12, color: tokens.textPrimary }]}>Transfer Successful!</Text>
        <Text style={[typography.body, { textAlign: "center", lineHeight: 24, marginBottom: 40, color: tokens.textSecondary }]}>
          Your transfer of {formattedAmount} to {accountName} was successful.
        </Text>

        {/* Details Card */}
        <View className="w-full rounded-2xl p-6" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}>
          <DetailRow label="Amount" value={formattedAmount} tokens={tokens} />
          <DetailRow label="Recipient" value={accountName} tokens={tokens} />
          <DetailRow
            label="Transfer Type"
            value={type === "chiuba" ? "CHiUBA Transfer" : "Bank Transfer"}
            tokens={tokens}
          />
          <DetailRow label="Reference" value={reference} tokens={tokens} />
          <DetailRow label="Status" value="Successful" isStatus tokens={tokens} />
        </View>
      </View>

      {/* Bottom Pinned Buttons */}
      <View className="px-5 pb-8 pt-4" style={{ backgroundColor: tokens.surface, borderTopWidth: 1, borderTopColor: tokens.border }}>
        <TouchableOpacity
          className="rounded-full py-5 items-center mb-3"
          onPress={() => navigation.popToTop()}
          activeOpacity={0.8}
          style={{ backgroundColor: tokens.primary, shadowColor: tokens.primary, shadowOpacity: 0.4, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 6 }}
        >
          <Text style={[typography.button, { color: tokens.onPrimary }]}>Done</Text>
        </TouchableOpacity>

        <TouchableOpacity
          className="rounded-full py-5 items-center"
          style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}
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
          <Text style={[typography.button, { color: tokens.primaryDark }]}>View Receipt</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

function DetailRow({
  label,
  value,
  isStatus,
  tokens,
}: {
  label: string;
  value: string;
  isStatus?: boolean;
  tokens: ThemeTokens;
}) {
  return (
    <View className="flex-row items-center justify-between py-4" style={{ borderBottomWidth: 1, borderBottomColor: tokens.border }}>
      <Text style={[typography.body, { color: tokens.textSecondary }]}>{label}</Text>
      {isStatus ? (
        <View className="flex-row items-center rounded-full px-4 py-1.5" style={{ backgroundColor: `${tokens.success}26` }}>
          <Ionicons name="checkmark-circle" size={16} color={tokens.success} />
          <Text style={[typography.label, { marginLeft: 6, color: tokens.success }]}>{value}</Text>
        </View>
      ) : (
        <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>{value}</Text>
      )}
    </View>
  );
}

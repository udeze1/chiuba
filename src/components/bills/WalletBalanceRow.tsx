import { View, Text, TouchableOpacity } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { usePrivacy } from "../../theme/PrivacyProvider";

// The "Wallet Balance" row shared by Airtime and Data (one component so the
// two screens always present the balance the same way). The hide/show toggle
// uses the same shared privacy state and masking as the Profile "Hide stats"
// control. `balance` is the real wallet balance, null while loading.
export function WalletBalanceRow({ balance }: { balance: number | null }) {
  const { tokens } = useTheme();
  const { hideStats, setHideStats } = usePrivacy();
  return (
    <View
      className="mx-5 mt-4 rounded-2xl px-5 py-4 flex-row items-center justify-between"
      style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}
    >
      <View className="flex-row items-center">
        <Ionicons name="wallet" size={22} color={tokens.primary} />
        <Text style={[typography.body, { marginLeft: 12, color: tokens.textSecondary }]}>Wallet Balance</Text>
      </View>
      <View className="flex-row items-center">
        <Text style={[typography.cardTitle, { fontSize: 18, marginRight: 10, color: tokens.textPrimary }]}>
          {hideStats ? "••••" : balance == null ? "Loading…" : `₦${balance.toLocaleString("en-NG", { minimumFractionDigits: 2 })}`}
        </Text>
        <TouchableOpacity onPress={() => setHideStats(!hideStats)} hitSlop={8} accessibilityLabel={hideStats ? "Show balance" : "Hide balance"}>
          <Ionicons name={hideStats ? "eye-off-outline" : "eye-outline"} size={16} color={tokens.textSecondary} />
        </TouchableOpacity>
      </View>
    </View>
  );
}

import { useState } from "react";
import { View, Text, TouchableOpacity } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import { formatNaira } from "../../data/mockData";
import { apiRequest } from "../../lib/apiClient";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { spacing, radius } from "../../theme/spacing";

type Props = {
  balance: number | null;
  hidden: boolean;
  onToggleHidden: () => void;
};

// The shared "Available Balance" hero card for both transfer screens —
// extracted so ChiubaTransferScreen and OtherBankTransferScreen render an
// identical balance card rather than each keeping its own copy. Balance
// data/visibility state stay owned by each screen (via useWalletBalance,
// already real) — this component is presentation only, plus one small
// genuinely-new capability: copying the user's own CHiUBA account number,
// reusing the same real GET /wallet/account-details endpoint
// BankTransferScreen already calls, not new business logic.
export function TransferBalanceCard({ balance, hidden, onToggleHidden }: Props) {
  const { tokens } = useTheme();
  const [copied, setCopied] = useState(false);

  async function handleCopyAccountNumber() {
    try {
      const details = await apiRequest<{ accountNumber: string }>("/wallet/account-details");
      await Clipboard.setStringAsync(details.accountNumber);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Best-effort — no account provisioned yet, or a transient network
      // failure; nothing useful to copy, so this silently no-ops rather
      // than interrupting the transfer flow with an error.
    }
  }

  return (
    <View
      style={{
        backgroundColor: tokens.primary,
        borderRadius: radius.lg,
        paddingHorizontal: spacing.lg,
        paddingVertical: spacing.xl,
        marginBottom: spacing.lg,
        flexDirection: "row",
        alignItems: "flex-start",
        justifyContent: "space-between",
      }}
    >
      <View style={{ flex: 1 }}>
        <Text style={[typography.body, { fontSize: 15, color: tokens.onPrimary, opacity: 0.85, marginBottom: 8 }]}>
          Available Balance
        </Text>
        <Text style={[typography.display, { fontSize: 30, lineHeight: 35, color: tokens.onPrimary }]}>
          {hidden ? "•••••••" : balance == null ? "Loading…" : formatNaira(balance)}
        </Text>
      </View>

      <View style={{ alignItems: "center", gap: spacing.md }}>
        <TouchableOpacity
          onPress={onToggleHidden}
          hitSlop={8}
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: `${tokens.onPrimary}26`,
          }}
        >
          <Ionicons name={hidden ? "eye-off-outline" : "eye-outline"} size={19} color={tokens.onPrimary} />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={handleCopyAccountNumber}
          hitSlop={8}
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: `${tokens.onPrimary}26`,
          }}
        >
          <Ionicons name={copied ? "checkmark" : "copy-outline"} size={18} color={tokens.onPrimary} />
        </TouchableOpacity>
      </View>
    </View>
  );
}

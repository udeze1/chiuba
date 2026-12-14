import { View, Text, TouchableOpacity } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import type { RootStackParamList } from "../navigation/types";
import { formatNaira } from "../data/mockData";
import { useWalletBalance } from "../hooks/useWalletBalance";
import { useTheme } from "../theme/ThemeProvider";
import { typography } from "../theme/typography";

type BalanceCardProps = {
  compact?: boolean;
  label?: string;
};

export function BalanceCard({ compact, label = "Total Balance" }: BalanceCardProps) {
  const [hidden, setHidden] = useState(false);
  const { tokens } = useTheme();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { balance, restricted } = useWalletBalance();

  return (
    <View
      className="rounded-2xl p-5"
      style={{
        backgroundColor: compact ? tokens.surface : tokens.primary,
        shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3,
      }}
    >
      <View className="flex-row items-center justify-between mb-1">
        <Text
          style={[typography.body, { color: compact ? tokens.textSecondary : tokens.onPrimary, opacity: compact ? 1 : 0.75 }]}
        >
          {label}
        </Text>
        <TouchableOpacity onPress={() => setHidden(!hidden)} hitSlop={8}>
          <Ionicons
            name={hidden ? "eye-off-outline" : "eye-outline"}
            size={20}
            color={compact ? tokens.textSecondary : tokens.onPrimary}
            style={{ opacity: compact ? 1 : 0.7 }}
          />
        </TouchableOpacity>
      </View>

      <Text
        style={[
          typography.display,
          {
            fontSize: compact ? 30 : 36,
            lineHeight: compact ? 36 : 40,
            marginTop: 4,
            color: compact ? tokens.textPrimary : tokens.onPrimary,
          },
        ]}
      >
        {hidden ? "••••••" : balance == null ? "Loading…" : formatNaira(balance)}
      </Text>

      {restricted && balance != null && !hidden && (
        <Text style={[typography.caption, { color: compact ? tokens.textSecondary : tokens.onPrimary, marginTop: 6 }]}>
          Your money is safe. It will be available to spend once your identity verification is complete.
        </Text>
      )}

      {!compact && (
        <View className="flex-row items-center gap-3 mt-5">
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => navigation.navigate("AddMoney")}
            className="flex-1 flex-row items-center justify-center rounded-full py-3.5"
            style={{ backgroundColor: `${tokens.onPrimary}33` }}
          >
            <Ionicons name="add" size={18} color={tokens.onPrimary} />
            <Text style={[typography.button, { color: tokens.onPrimary, marginLeft: 6 }]}>Add Money</Text>
          </TouchableOpacity>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => navigation.navigate("ChiubaTransfer", {})}
            className="flex-1 flex-row items-center justify-center rounded-full py-3.5"
            style={{ backgroundColor: `${tokens.onPrimary}33` }}
          >
            <Ionicons name="arrow-up" size={18} color={tokens.onPrimary} />
            <Text style={[typography.button, { color: tokens.onPrimary, marginLeft: 6 }]}>Send</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

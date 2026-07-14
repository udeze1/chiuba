import { View, Text } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";

export function CashbackBanner({ label }: { label: string }) {
  const { tokens } = useTheme();
  return (
    <View
      className="rounded-2xl px-5 py-4 flex-row items-center mb-5"
      style={{ backgroundColor: tokens.primary, shadowColor: tokens.primary, shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 4 }}
    >
      <View className="h-10 w-10 rounded-xl items-center justify-center mr-4" style={{ backgroundColor: `${tokens.onPrimary}33` }}>
        <Ionicons name="gift" size={22} color={tokens.onPrimary} />
      </View>
      <View className="flex-1">
        <Text style={[typography.cardTitle, { fontSize: 18, lineHeight: 23, color: tokens.onPrimary }]}>6% Cashback</Text>
        <Text style={[typography.secondaryBody, { color: tokens.onPrimary, opacity: 0.75, marginTop: 2 }]}>{label}</Text>
      </View>
    </View>
  );
}

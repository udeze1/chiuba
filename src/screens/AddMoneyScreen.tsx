import { View, Text, TouchableOpacity, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../navigation/types";
import { useTheme } from "../theme/ThemeProvider";
import { typography } from "../theme/typography";

// MVP scope: Bank Transfer only. Cash Deposit, Card Top-up, Bank USSD, and
// QR Code (all visible in the OPay reference used for inspiration) are
// deliberately not built — they aren't part of MVP and would each need a
// real backend integration that doesn't exist yet.
export function AddMoneyScreen({ navigation }: RootStackScreenProps<"AddMoney">) {
  const { tokens } = useTheme();

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="flex-row items-center px-5 pt-2 pb-4">
        <TouchableOpacity onPress={() => navigation.goBack()} activeOpacity={0.7} hitSlop={8}>
          <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
        </TouchableOpacity>
        <View className="flex-1 items-center mr-6">
          <Text style={[typography.screenTitle, { color: tokens.primaryDark }]}>Add Money</Text>
        </View>
      </View>

      <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 20, paddingBottom: 40 }}>
        <TouchableOpacity
          activeOpacity={0.7}
          onPress={() => navigation.navigate("BankTransfer")}
          className="flex-row items-center rounded-2xl p-5"
          style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}
        >
          <View className="w-12 h-12 rounded-xl items-center justify-center mr-4" style={{ backgroundColor: tokens.card }}>
            <Ionicons name="business-outline" size={24} color={tokens.primary} />
          </View>
          <View className="flex-1">
            <Text style={[typography.cardTitle, { fontSize: 16, color: tokens.textPrimary }]}>Bank Transfer</Text>
            <Text style={[typography.secondaryBody, { marginTop: 2, color: tokens.textSecondary }]}>
              Add money via mobile or internet banking
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={tokens.textSecondary} />
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

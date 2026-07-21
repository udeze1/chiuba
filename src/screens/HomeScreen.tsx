import { useCallback, useState } from "react";
import { View, Text, ScrollView, TouchableOpacity } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation, useFocusEffect } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import type { RootStackParamList } from "../navigation/types";
import { BalanceCard } from "../components/BalanceCard";
import { QuickActions } from "../components/QuickActions";
import { PayAndBuy } from "../components/PayAndBuy";
import { TransactionItem } from "../components/TransactionItem";
import { RECENT_TRANSACTIONS } from "../data/mockData";
import { PENDING_INVITES } from "../data/groupManagementData";
import { useTheme } from "../theme/ThemeProvider";
import { typography } from "../theme/typography";
import { apiRequest } from "../lib/apiClient";

export function HomeScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { tokens } = useTheme();
  const [hasUnreadNotifications, setHasUnreadNotifications] = useState(false);

  useFocusEffect(
    useCallback(() => {
      apiRequest<{ unreadCount: number }>("/notifications/unread-count")
        .then((res) => setHasUnreadNotifications(res.unreadCount > 0))
        .catch(() => {}); // badge silently stays as-is on a transient failure — not worth an error UI for a dot
    }, [])
  );
  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }} edges={["top"]}>
      <View className="px-6 pt-2 pb-4">
        <View className="flex-row items-center justify-between">
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => navigation.navigate("PersonalProfile")}
            className="flex-row items-center"
          >
            <View className="relative mr-4">
              <View className="h-14 w-14 rounded-full items-center justify-center" style={{ backgroundColor: tokens.card }}>
                <Text style={[typography.cardTitle, { color: tokens.primaryDark }]}>EO</Text>
              </View>
              <View className="absolute -bottom-0.5 -right-0.5 h-4 w-4 rounded-full border-2" style={{ backgroundColor: tokens.primary, borderColor: tokens.background }} />
            </View>
            <View>
              <Text style={[typography.body, { color: tokens.textSecondary }]}>Good morning</Text>
              <Text style={[typography.screenTitle, { color: tokens.textPrimary, marginTop: -1 }]}>Emeka</Text>
            </View>
          </TouchableOpacity>
          <View className="flex-row gap-2">
            <TouchableOpacity
              onPress={() => navigation.navigate("HelpSupport")}
              activeOpacity={0.7}
              className="h-11 w-11 items-center justify-center rounded-full"
              style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}
            >
              <Ionicons name="headset-outline" size={20} color={tokens.textSecondary} />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => navigation.navigate("NotificationInbox")}
              activeOpacity={0.7}
              className="relative h-11 w-11 items-center justify-center rounded-full"
              style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}
            >
              <Ionicons name="notifications-outline" size={20} color={tokens.textSecondary} />
              {hasUnreadNotifications && (
                <View className="absolute top-2 right-2 h-2 w-2 rounded-full" style={{ backgroundColor: tokens.error }} />
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 24 }}>
        <View className="px-6 mt-2">
          <BalanceCard />
        </View>

        {PENDING_INVITES.length > 0 && (
          <View className="px-6 mt-4">
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => navigation.navigate("GroupInvites")}
              className="flex-row items-center rounded-2xl p-4"
              style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}
            >
              <View className="h-11 w-11 rounded-full items-center justify-center mr-3" style={{ backgroundColor: tokens.primaryLight }}>
                <Ionicons name="mail-open-outline" size={20} color={tokens.primary} />
              </View>
              <View className="flex-1">
                <Text style={[typography.cardTitle, { color: tokens.primaryDark }]}>
                  {PENDING_INVITES.length} group invitation{PENDING_INVITES.length > 1 ? "s" : ""} waiting
                </Text>
                <Text style={[typography.caption, { color: tokens.primary, marginTop: 2 }]}>Tap to view</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={tokens.primary} />
            </TouchableOpacity>
          </View>
        )}

        <View className="px-6 mt-6">
          <QuickActions />
        </View>

        <View className="px-6 mt-6">
          <PayAndBuy />
        </View>

        <View className="px-6 mt-6">
          <View
            className="rounded-2xl p-5"
            style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}
          >
            <View className="flex-row items-center justify-between mb-5">
              <Text style={[typography.sectionTitle, { color: tokens.textPrimary }]}>Recent Transactions</Text>
              <TouchableOpacity className="flex-row items-center">
                <Text style={[typography.label, { color: tokens.primaryDark }]}>See All</Text>
              </TouchableOpacity>
            </View>

            {RECENT_TRANSACTIONS.slice(0, 4).map((txn, index) => (
              <View key={txn.id}>
                <TransactionItem item={txn} />
                {index < 3 && <View className="h-px my-1" style={{ backgroundColor: tokens.border }} />}
              </View>
            ))}
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

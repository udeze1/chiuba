import { View, Text, ScrollView, TouchableOpacity } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import type { RootStackParamList } from "../navigation/types";
import { BalanceCard } from "../components/BalanceCard";
import { QuickActions } from "../components/QuickActions";
import { PayAndBuy } from "../components/PayAndBuy";
import { TransactionItem } from "../components/TransactionItem";
import { RECENT_TRANSACTIONS } from "../data/mockData";
import { PENDING_INVITES } from "../data/groupManagementData";

export function HomeScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  return (
    <SafeAreaView className="flex-1 bg-gray-50" edges={["top"]}>
      <View className="px-6 pt-2 pb-4">
        <View className="flex-row items-center justify-between">
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => navigation.navigate("PersonalProfile")}
            className="flex-row items-center"
          >
            <View className="relative mr-4">
              <View className="h-14 w-14 rounded-full bg-green-50 items-center justify-center">
                <Text className="text-xl font-bold text-green-600">EO</Text>
              </View>
              <View className="absolute -bottom-0.5 -right-0.5 h-4 w-4 rounded-full bg-green-500 border-2 border-gray-50" />
            </View>
            <View>
              <Text className="text-base text-[#6B7280]">Good morning</Text>
              <Text className="text-2xl font-bold text-[#1F2937] -mt-0.5">Emeka</Text>
            </View>
          </TouchableOpacity>
          <View className="flex-row gap-2">
            <TouchableOpacity
              onPress={() => navigation.navigate("HelpSupport")}
              activeOpacity={0.7}
              className="h-11 w-11 items-center justify-center rounded-full bg-white"
              style={{ shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}
            >
              <Ionicons name="headset-outline" size={20} color="#555" />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => navigation.navigate("NotificationInbox")}
              activeOpacity={0.7}
              className="relative h-11 w-11 items-center justify-center rounded-full bg-white"
              style={{ shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}
            >
              <Ionicons name="notifications-outline" size={20} color="#555" />
              <View className="absolute top-2 right-2 h-2 w-2 rounded-full bg-red-500" />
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
              style={{ backgroundColor: "#EAF9EF", borderWidth: 1, borderColor: "#D4F0DD" }}
            >
              <View className="h-11 w-11 rounded-full items-center justify-center mr-3" style={{ backgroundColor: "#C3F0D2" }}>
                <Ionicons name="mail-open-outline" size={20} color="#07B33B" />
              </View>
              <View className="flex-1">
                <Text className="text-sm font-bold" style={{ color: "#0B5D2A" }}>
                  {PENDING_INVITES.length} group invitation{PENDING_INVITES.length > 1 ? "s" : ""} waiting
                </Text>
                <Text className="text-xs mt-0.5" style={{ color: "#07B33B" }}>Tap to view</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#07B33B" />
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
            className="rounded-2xl bg-white p-5"
            style={{ shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}
          >
            <View className="flex-row items-center justify-between mb-5">
              <Text className="text-lg font-bold text-[#1F2937]">Recent Transactions</Text>
              <TouchableOpacity className="flex-row items-center">
                <Text className="text-sm font-semibold text-green-600">See All</Text>
              </TouchableOpacity>
            </View>

            {RECENT_TRANSACTIONS.slice(0, 4).map((txn, index) => (
              <View key={txn.id}>
                <TransactionItem item={txn} />
                {index < 3 && <View className="h-px bg-gray-100 my-1" />}
              </View>
            ))}
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

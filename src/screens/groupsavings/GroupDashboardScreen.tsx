import { useState, useCallback } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  RefreshControl,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import {
  AVAILABLE_GROUPS,
  PAYOUT_SCHEDULE,
  RECENT_ACTIVITY,
  WALLET_BALANCE,
} from "../../data/groupSavingsData";
import { CURRENT_USER_IS_GROUP_LEADER } from "../../data/leaderDashboardData";

const CONTRIBUTION_AMOUNT = 5000;
const NEXT_DEBIT_DATE = "Mar 31, 2026";
const NEXT_DEBIT_WEEK = 8;
import type { PayoutScheduleItem, ActivityItem } from "../../data/groupSavingsData";
import type { RootStackScreenProps } from "../../navigation/types";

function BalanceCard({ onAdd, onHistory }: { onAdd: () => void; onHistory: () => void }) {
  return (
    <View className="bg-green-500 rounded-3xl p-6">
      <Text className="text-green-100 text-sm font-medium">CHiUBA Wallet Balance</Text>
      <Text className="text-white text-4xl font-bold mt-2">
        ₦{WALLET_BALANCE.toLocaleString()}
      </Text>

      <View className="flex-row mt-6 justify-around">
        {[
          { icon: "add" as const, label: "Add", onPress: onAdd },
          { icon: "send" as const, label: "Send", onPress: () => {} },
          { icon: "time" as const, label: "History", onPress: onHistory },
        ].map((action) => (
          <TouchableOpacity
            key={action.label}
            className="items-center"
            activeOpacity={0.7}
            onPress={action.onPress}
          >
            <View className="h-14 w-14 rounded-2xl bg-white/20 items-center justify-center mb-2">
              <Ionicons name={action.icon} size={24} color="#fff" />
            </View>
            <Text className="text-white text-xs font-medium">{action.label}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

function ContributionBanner({ onAddMoney }: { onAddMoney: () => void }) {
  const isLow = WALLET_BALANCE < CONTRIBUTION_AMOUNT;

  return (
    <View
      style={{
        marginTop: 14,
        borderRadius: 16,
        padding: 14,
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: isLow ? "#FFF7ED" : "#EAF9EF",
        borderWidth: 1,
        borderColor: isLow ? "#FDE68A" : "#D4F0DD",
      }}
    >
      <View
        style={{
          width: 36,
          height: 36,
          borderRadius: 10,
          backgroundColor: isLow ? "#FEF3C7" : "#C3F0D2",
          alignItems: "center",
          justifyContent: "center",
          marginRight: 12,
        }}
      >
        <Ionicons
          name={isLow ? "warning-outline" : "checkmark-circle-outline"}
          size={20}
          color={isLow ? "#B45309" : "#07B33B"}
        />
      </View>

      <View style={{ flex: 1 }}>
        <Text
          style={{
            fontSize: 13,
            fontWeight: "700",
            color: isLow ? "#92400E" : "#0B5D2A",
          }}
        >
          {isLow
            ? `Top up before ${NEXT_DEBIT_DATE}`
            : `You're set for Week ${NEXT_DEBIT_WEEK}`}
        </Text>
        <Text
          style={{
            fontSize: 12,
            color: isLow ? "#B45309" : "#07B33B",
            marginTop: 2,
          }}
        >
          ₦{CONTRIBUTION_AMOUNT.toLocaleString()} auto-debit · {NEXT_DEBIT_DATE}
        </Text>
      </View>

      {isLow && (
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={onAddMoney}
          style={{
            backgroundColor: "#07B33B",
            borderRadius: 10,
            paddingHorizontal: 14,
            paddingVertical: 8,
            marginLeft: 10,
          }}
        >
          <Text style={{ fontSize: 13, fontWeight: "700", color: "#fff" }}>
            Add Money
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

function MyGroupCard() {
  return (
    <View
      className="bg-white rounded-2xl p-5 mt-5"
      style={{
        shadowColor: "#000",
        shadowOpacity: 0.06,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 3 },
        elevation: 3,
      }}
    >
      <Text className="text-base font-bold text-gray-900 mb-4">My Group</Text>

      <View className="flex-row items-center justify-between mb-3">
        <View className="flex-1">
          <Text className="text-xl font-bold text-gray-900">
            Ogbete Market Traders
          </Text>
        </View>
        <View className="bg-green-50 px-4 py-1.5 rounded-full">
          <Text className="text-sm font-bold text-green-600">Active</Text>
        </View>
      </View>

      <View className="flex-row items-center mb-1.5">
        <Ionicons name="calendar-outline" size={16} color="#9CA3AF" />
        <Text className="text-base text-gray-500 ml-2">
          Next auto-debit: Feb 15, 2026
        </Text>
      </View>
      <View className="flex-row items-center">
        <Ionicons name="gift-outline" size={16} color="#9CA3AF" />
        <Text className="text-base text-gray-500 ml-2">
          Your payout: Week 8 (Mar 31)
        </Text>
      </View>
    </View>
  );
}

function QuickActionsSection({
  isLeader,
  onEmergencyFund,
  onLeaderTools,
}: {
  isLeader: boolean;
  onEmergencyFund: () => void;
  onLeaderTools: () => void;
}) {
  const firstAction = isLeader
    ? { icon: "flag-outline" as const, label: "Follow\nUps", onPress: onLeaderTools }
    : { icon: "phone-portrait-outline" as const, label: "Airtime" };

  const actions: {
    icon: keyof typeof Ionicons.glyphMap;
    label: string;
    onPress?: () => void;
  }[] = [
    firstAction,
    { icon: "shield-checkmark-outline", label: "Emergency\nFund", onPress: onEmergencyFund },
    { icon: "swap-horizontal-outline", label: "Transfer" },
    { icon: "wallet-outline", label: "Save" },
  ];

  return (
    <View className="mt-6">
      <Text className="text-base font-bold text-gray-900 mb-4">
        Quick Actions
      </Text>
      <View className="flex-row justify-between">
        {actions.map((action) => (
          <TouchableOpacity
            key={action.label}
            className="items-center flex-1"
            activeOpacity={0.7}
            onPress={action.onPress}
          >
            <View
              className="h-14 w-14 rounded-2xl bg-green-50 items-center justify-center mb-2 border border-green-100"
            >
              <Ionicons name={action.icon} size={26} color="#07B33B" />
            </View>
            <Text className="text-sm font-bold text-gray-600 text-center">
              {action.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

function PayoutScheduleSection() {
  const [expanded, setExpanded] = useState(false);
  const visibleItems = expanded
    ? PAYOUT_SCHEDULE
    : PAYOUT_SCHEDULE.slice(0, 5);
  const hiddenCount = PAYOUT_SCHEDULE.length - 5;

  return (
    <View
      className="mt-6 bg-white rounded-2xl p-5"
      style={{
        shadowColor: "#000",
        shadowOpacity: 0.06,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 3 },
        elevation: 3,
      }}
    >
      <Text className="text-base font-bold text-gray-900 mb-4">
        Payout Schedule
      </Text>

      {visibleItems.map((item) => (
        <View
          key={item.week}
          className={`flex-row items-center py-3.5 border-b border-gray-100 ${
            item.isCurrentUser ? "bg-green-50 -mx-2 px-2 rounded-xl" : ""
          }`}
        >
          <View className="w-6 items-center mr-3">
            {item.completed ? (
              <Ionicons name="checkmark-circle" size={20} color="#07B33B" />
            ) : item.isCurrentUser ? (
              <Ionicons name="time" size={20} color="#07B33B" />
            ) : (
              <View className="h-2.5 w-2.5 rounded-full bg-gray-300" />
            )}
          </View>

          <View className="flex-1">
            <Text
              className={`text-base ${
                item.isCurrentUser
                  ? "font-bold text-green-600"
                  : "font-medium text-gray-900"
              }`}
            >
              Week {item.week}:{" "}
              <Text
                className={
                  item.isCurrentUser ? "text-green-600" : "text-gray-600"
                }
              >
                {item.memberName} ({item.date})
              </Text>
            </Text>
          </View>

          <Text
            className={`text-base font-bold ${
              item.isCurrentUser ? "text-green-600" : "text-gray-900"
            }`}
          >
            ₦{item.amount.toLocaleString()}
          </Text>
        </View>
      ))}

      {!expanded && hiddenCount > 0 && (
        <TouchableOpacity
          className="flex-row items-center justify-center py-3 mt-1"
          onPress={() => setExpanded(true)}
        >
          <Ionicons name="chevron-down" size={18} color="#07B33B" />
          <Text className="text-base font-bold text-green-500 ml-1">
            {hiddenCount} more week{hiddenCount > 1 ? "s" : ""}
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

function MembersSection() {
  const group = AVAILABLE_GROUPS[0];

  const statusColor = (status: string) => {
    switch (status) {
      case "auto-debited":
        return "#07B33B";
      case "funded":
        return "#FFC107";
      case "upcoming":
        return "#F97316";
      default:
        return "#9CA3AF";
    }
  };

  const statusLabel = (status: string, week?: number) => {
    switch (status) {
      case "auto-debited":
        return "Auto-debited";
      case "funded":
        return "Funded";
      case "upcoming":
        return `Upcoming (Week ${week})`;
      default:
        return "Pending";
    }
  };

  const displayMembers = [
    ...group.members.slice(0, 3),
    {
      id: "you",
      name: "You",
      initials: "YU",
      rating: 0,
      cyclesCompleted: 0,
      contributionStatus: "upcoming" as const,
      payoutWeek: 8,
    },
  ];

  return (
    <View
      className="mt-6 bg-white rounded-2xl p-5"
      style={{
        shadowColor: "#000",
        shadowOpacity: 0.06,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 3 },
        elevation: 3,
      }}
    >
      <View className="flex-row items-center justify-between mb-4">
        <Text className="text-base font-bold text-gray-900">
          Members ({group.currentMembers}/{group.totalMembers})
        </Text>
        <TouchableOpacity>
          <Text className="text-sm font-bold text-green-500">
            View all
          </Text>
        </TouchableOpacity>
      </View>

      {displayMembers.map((member, index) => (
        <View
          key={member.id}
          className={`flex-row items-center py-3 ${
            index < displayMembers.length - 1 ? "border-b border-gray-100" : ""
          }`}
        >
          <View
            className="h-3.5 w-3.5 rounded-full mr-3"
            style={{ backgroundColor: statusColor(member.contributionStatus) }}
          />
          <Text className="flex-1 text-base font-bold text-gray-900">
            {member.name}
          </Text>
          <Text
            className="text-sm font-bold"
            style={{ color: statusColor(member.contributionStatus) }}
          >
            {statusLabel(member.contributionStatus, member.payoutWeek)}
          </Text>
        </View>
      ))}
    </View>
  );
}

function RecentActivitySection() {
  const activityIcon = (type: ActivityItem["type"]): keyof typeof Ionicons.glyphMap => {
    switch (type) {
      case "auto-debit":
        return "arrow-down-circle";
      case "payout":
        return "arrow-up-circle";
      case "joined":
        return "log-in";
      case "new-member":
        return "person-add";
      default:
        return "ellipse";
    }
  };

  const activityColor = (type: ActivityItem["type"]) => {
    switch (type) {
      case "auto-debit":
        return "#07B33B";
      case "payout":
        return "#F97316";
      case "joined":
        return "#3B82F6";
      default:
        return "#9CA3AF";
    }
  };

  return (
    <View
      className="mt-6 bg-white rounded-2xl p-5"
      style={{
        shadowColor: "#000",
        shadowOpacity: 0.06,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 3 },
        elevation: 3,
      }}
    >
      <Text className="text-base font-bold text-gray-900 mb-4">
        Recent Activity
      </Text>

      {RECENT_ACTIVITY.map((item, index) => (
        <View
          key={item.id}
          className={`flex-row items-center py-3.5 ${
            index < RECENT_ACTIVITY.length - 1 ? "border-b border-gray-100" : ""
          }`}
        >
          <Ionicons
            name={activityIcon(item.type)}
            size={22}
            color={activityColor(item.type)}
          />
          <View className="flex-1 ml-3">
            <Text className="text-base font-medium text-gray-900">
              {item.description}
            </Text>
          </View>
          <Text className="text-sm text-gray-400 ml-2">{item.date}</Text>
        </View>
      ))}
    </View>
  );
}

export function GroupDashboardScreen({
  navigation,
}: RootStackScreenProps<"GroupDashboard">) {
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    setTimeout(() => setRefreshing(false), 1000);
  }, []);

  return (
    <SafeAreaView className="flex-1 bg-gray-50">
      <View className="bg-white px-5 pt-4 pb-4 border-b border-gray-100 flex-row items-center justify-between">
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          className="flex-row items-center"
        >
          <Ionicons name="arrow-back" size={26} color="#111" />
          <Text className="text-xl font-bold text-gray-900 ml-4">
            My Chiuba
          </Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => navigation.navigate("GroupSettings", { groupId: "1" })}>
          <Ionicons name="settings-outline" size={22} color="#111" />
        </TouchableOpacity>
      </View>

      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 32 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor="#07B33B"
            colors={["#07B33B"]}
          />
        }
      >
        <View className="px-5 pt-4">
          <BalanceCard
            onAdd={() => navigation.navigate("AddMoneyGroup")}
            onHistory={() => navigation.navigate("GroupSavingHistory")}
          />
          <ContributionBanner onAddMoney={() => navigation.navigate("AddMoneyGroup")} />
          <MyGroupCard />
          <QuickActionsSection
            isLeader={CURRENT_USER_IS_GROUP_LEADER["1"] ?? false}
            onEmergencyFund={() => navigation.navigate("EmergencyFund", { groupId: "1" })}
            onLeaderTools={() => navigation.navigate("GroupLeaderDashboard", { groupId: "1" })}
          />
          <PayoutScheduleSection />
          <MembersSection />
          <RecentActivitySection />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

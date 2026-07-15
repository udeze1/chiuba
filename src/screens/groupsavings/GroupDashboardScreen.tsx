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
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";

const CONTRIBUTION_AMOUNT = 5000;
const NEXT_DEBIT_DATE = "Mar 31, 2026";
const NEXT_DEBIT_WEEK = 8;
import type { PayoutScheduleItem, ActivityItem } from "../../data/groupSavingsData";
import type { RootStackScreenProps } from "../../navigation/types";

function BalanceCard({ onAdd, onHistory, tokens }: { onAdd: () => void; onHistory: () => void; tokens: ThemeTokens }) {
  return (
    <View className="rounded-3xl p-6" style={{ backgroundColor: tokens.primary }}>
      <Text style={[typography.label, { color: tokens.onPrimary, opacity: 0.75 }]}>CHiUBA Wallet Balance</Text>
      <Text style={[typography.display, { fontSize: 36, lineHeight: 40, marginTop: 8, color: tokens.onPrimary }]}>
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
            <View className="h-14 w-14 rounded-2xl items-center justify-center mb-2" style={{ backgroundColor: `${tokens.onPrimary}33` }}>
              <Ionicons name={action.icon} size={24} color={tokens.onPrimary} />
            </View>
            <Text style={[typography.caption, { color: tokens.onPrimary }]}>{action.label}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

function ContributionBanner({ onAddMoney, tokens }: { onAddMoney: () => void; tokens: ThemeTokens }) {
  const isLow = WALLET_BALANCE < CONTRIBUTION_AMOUNT;

  return (
    <View
      style={{
        marginTop: 14,
        borderRadius: 16,
        padding: 14,
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: isLow ? `${tokens.warning}1A` : tokens.card,
        borderWidth: 1,
        borderColor: isLow ? `${tokens.warning}4D` : tokens.border,
      }}
    >
      <View
        style={{
          width: 36,
          height: 36,
          borderRadius: 10,
          backgroundColor: isLow ? `${tokens.warning}33` : tokens.primaryLight,
          alignItems: "center",
          justifyContent: "center",
          marginRight: 12,
        }}
      >
        <Ionicons
          name={isLow ? "warning-outline" : "checkmark-circle-outline"}
          size={20}
          color={isLow ? tokens.warning : tokens.primary}
        />
      </View>

      <View style={{ flex: 1 }}>
        <Text
          style={[typography.cardTitle, { fontSize: 13, color: isLow ? tokens.textPrimary : tokens.primaryDark }]}
        >
          {isLow
            ? `Top up before ${NEXT_DEBIT_DATE}`
            : `You're set for Week ${NEXT_DEBIT_WEEK}`}
        </Text>
        <Text
          style={[typography.caption, { color: isLow ? tokens.warning : tokens.primary, marginTop: 2 }]}
        >
          ₦{CONTRIBUTION_AMOUNT.toLocaleString()} auto-debit · {NEXT_DEBIT_DATE}
        </Text>
      </View>

      {isLow && (
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={onAddMoney}
          style={{
            backgroundColor: tokens.primary,
            borderRadius: 10,
            paddingHorizontal: 14,
            paddingVertical: 8,
            marginLeft: 10,
          }}
        >
          <Text style={[typography.label, { color: tokens.onPrimary }]}>
            Add Money
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

function MyGroupCard({ tokens }: { tokens: ThemeTokens }) {
  return (
    <View
      className="rounded-2xl p-5 mt-5"
      style={{
        backgroundColor: tokens.surface,
        shadowColor: "#000",
        shadowOpacity: 0.06,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 3 },
        elevation: 3,
      }}
    >
      <Text style={[typography.cardTitle, { marginBottom: 16, color: tokens.textPrimary }]}>My Group</Text>

      <View className="flex-row items-center justify-between mb-3">
        <View className="flex-1">
          <Text style={[typography.screenTitle, { color: tokens.textPrimary }]}>
            Ogbete Market Traders
          </Text>
        </View>
        <View className="px-4 py-1.5 rounded-full" style={{ backgroundColor: tokens.card }}>
          <Text style={[typography.label, { color: tokens.primaryDark }]}>Active</Text>
        </View>
      </View>

      <View className="flex-row items-center mb-1.5">
        <Ionicons name="calendar-outline" size={16} color={tokens.textSecondary} />
        <Text style={[typography.body, { marginLeft: 8, color: tokens.textSecondary }]}>
          Next auto-debit: Feb 15, 2026
        </Text>
      </View>
      <View className="flex-row items-center">
        <Ionicons name="gift-outline" size={16} color={tokens.textSecondary} />
        <Text style={[typography.body, { marginLeft: 8, color: tokens.textSecondary }]}>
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
  tokens,
}: {
  isLeader: boolean;
  onEmergencyFund: () => void;
  onLeaderTools: () => void;
  tokens: ThemeTokens;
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
      <Text style={[typography.cardTitle, { marginBottom: 16, color: tokens.textPrimary }]}>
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
              className="h-14 w-14 rounded-2xl items-center justify-center mb-2"
              style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}
            >
              <Ionicons name={action.icon} size={26} color={tokens.primary} />
            </View>
            <Text style={[typography.label, { textAlign: "center", color: tokens.textSecondary }]}>
              {action.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

function PayoutScheduleSection({ tokens }: { tokens: ThemeTokens }) {
  const [expanded, setExpanded] = useState(false);
  const visibleItems = expanded
    ? PAYOUT_SCHEDULE
    : PAYOUT_SCHEDULE.slice(0, 5);
  const hiddenCount = PAYOUT_SCHEDULE.length - 5;

  return (
    <View
      className="mt-6 rounded-2xl p-5"
      style={{
        backgroundColor: tokens.surface,
        shadowColor: "#000",
        shadowOpacity: 0.06,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 3 },
        elevation: 3,
      }}
    >
      <Text style={[typography.cardTitle, { marginBottom: 16, color: tokens.textPrimary }]}>
        Payout Schedule
      </Text>

      {visibleItems.map((item: PayoutScheduleItem) => (
        <View
          key={item.week}
          className="flex-row items-center py-3.5"
          style={{
            borderBottomWidth: 1,
            borderBottomColor: tokens.border,
            backgroundColor: item.isCurrentUser ? tokens.card : undefined,
            marginHorizontal: item.isCurrentUser ? -8 : 0,
            paddingHorizontal: item.isCurrentUser ? 8 : 0,
            borderRadius: item.isCurrentUser ? 12 : 0,
          }}
        >
          <View className="w-6 items-center mr-3">
            {item.completed ? (
              <Ionicons name="checkmark-circle" size={20} color={tokens.primary} />
            ) : item.isCurrentUser ? (
              <Ionicons name="time" size={20} color={tokens.primary} />
            ) : (
              <View className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: tokens.disabled }} />
            )}
          </View>

          <View className="flex-1">
            <Text
              style={[typography.body, { fontWeight: item.isCurrentUser ? "700" : "500", color: item.isCurrentUser ? tokens.primaryDark : tokens.textPrimary }]}
            >
              Week {item.week}:{" "}
              <Text style={{ color: item.isCurrentUser ? tokens.primaryDark : tokens.textSecondary }}>
                {item.memberName} ({item.date})
              </Text>
            </Text>
          </View>

          <Text
            style={[typography.cardTitle, { color: item.isCurrentUser ? tokens.primaryDark : tokens.textPrimary }]}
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
          <Ionicons name="chevron-down" size={18} color={tokens.primary} />
          <Text style={[typography.cardTitle, { marginLeft: 4, color: tokens.primary }]}>
            {hiddenCount} more week{hiddenCount > 1 ? "s" : ""}
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

// Contribution status colors are a fixed 4-way legend (done / funded /
// upcoming / pending) — they encode distinct meanings that must stay
// distinguishable from each other regardless of the selected accent theme,
// so only the "done" state maps to the semantic success token; the rest are
// intentionally fixed.
function statusColor(status: string, tokens: ThemeTokens) {
  switch (status) {
    case "auto-debited":
      return tokens.success;
    case "funded":
      return "#FFC107";
    case "upcoming":
      return "#F97316";
    default:
      return tokens.textSecondary;
  }
}

function statusLabel(status: string, week?: number) {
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
}

function MembersSection({ tokens }: { tokens: ThemeTokens }) {
  const group = AVAILABLE_GROUPS[0];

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
      className="mt-6 rounded-2xl p-5"
      style={{
        backgroundColor: tokens.surface,
        shadowColor: "#000",
        shadowOpacity: 0.06,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 3 },
        elevation: 3,
      }}
    >
      <View className="flex-row items-center justify-between mb-4">
        <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>
          Members ({group.currentMembers}/{group.totalMembers})
        </Text>
        <TouchableOpacity>
          <Text style={[typography.label, { color: tokens.primary }]}>
            View all
          </Text>
        </TouchableOpacity>
      </View>

      {displayMembers.map((member, index) => (
        <View
          key={member.id}
          className="flex-row items-center py-3"
          style={index < displayMembers.length - 1 ? { borderBottomWidth: 1, borderBottomColor: tokens.border } : undefined}
        >
          <View
            className="h-3.5 w-3.5 rounded-full mr-3"
            style={{ backgroundColor: statusColor(member.contributionStatus, tokens) }}
          />
          <Text style={[typography.cardTitle, { flex: 1, color: tokens.textPrimary }]}>
            {member.name}
          </Text>
          <Text
            style={[typography.label, { color: statusColor(member.contributionStatus, tokens) }]}
          >
            {statusLabel(member.contributionStatus, member.payoutWeek)}
          </Text>
        </View>
      ))}
    </View>
  );
}

// Activity icon colors are a fixed legend too (debit / payout / joined),
// same reasoning as the member status colors above.
function activityIcon(type: ActivityItem["type"]): keyof typeof Ionicons.glyphMap {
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
}

function activityColor(type: ActivityItem["type"], tokens: ThemeTokens) {
  switch (type) {
    case "auto-debit":
      return tokens.success;
    case "payout":
      return "#F97316";
    case "joined":
      return "#3B82F6";
    default:
      return tokens.textSecondary;
  }
}

function RecentActivitySection({ tokens }: { tokens: ThemeTokens }) {
  return (
    <View
      className="mt-6 rounded-2xl p-5"
      style={{
        backgroundColor: tokens.surface,
        shadowColor: "#000",
        shadowOpacity: 0.06,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 3 },
        elevation: 3,
      }}
    >
      <Text style={[typography.cardTitle, { marginBottom: 16, color: tokens.textPrimary }]}>
        Recent Activity
      </Text>

      {RECENT_ACTIVITY.map((item, index) => (
        <View
          key={item.id}
          className="flex-row items-center py-3.5"
          style={index < RECENT_ACTIVITY.length - 1 ? { borderBottomWidth: 1, borderBottomColor: tokens.border } : undefined}
        >
          <Ionicons
            name={activityIcon(item.type)}
            size={22}
            color={activityColor(item.type, tokens)}
          />
          <View className="flex-1 ml-3">
            <Text style={[typography.body, { color: tokens.textPrimary }]}>
              {item.description}
            </Text>
          </View>
          <Text style={[typography.secondaryBody, { marginLeft: 8, color: tokens.textSecondary }]}>{item.date}</Text>
        </View>
      ))}
    </View>
  );
}

export function GroupDashboardScreen({
  navigation,
}: RootStackScreenProps<"GroupDashboard">) {
  const { tokens } = useTheme();
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    setTimeout(() => setRefreshing(false), 1000);
  }, []);

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="px-5 pt-4 pb-4 flex-row items-center justify-between" style={{ backgroundColor: tokens.surface, borderBottomWidth: 1, borderBottomColor: tokens.border }}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          className="flex-row items-center"
        >
          <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
          <Text style={[typography.screenTitle, { marginLeft: 16, color: tokens.textPrimary }]}>
            My Chiuba
          </Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => navigation.navigate("GroupSettings", { groupId: "1" })}>
          <Ionicons name="settings-outline" size={22} color={tokens.textPrimary} />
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
            tintColor={tokens.primary}
            colors={[tokens.primary]}
          />
        }
      >
        <View className="px-5 pt-4">
          <BalanceCard
            onAdd={() => navigation.navigate("AddMoneyGroup")}
            onHistory={() => navigation.navigate("MainTabs", { screen: "Activity", params: { initialFilter: "group_savings" } })}
            tokens={tokens}
          />
          <ContributionBanner onAddMoney={() => navigation.navigate("AddMoneyGroup")} tokens={tokens} />
          <MyGroupCard tokens={tokens} />
          <QuickActionsSection
            isLeader={CURRENT_USER_IS_GROUP_LEADER["1"] ?? false}
            onEmergencyFund={() => navigation.navigate("EmergencyFund", { groupId: "1" })}
            onLeaderTools={() => navigation.navigate("GroupLeaderDashboard", { groupId: "1" })}
            tokens={tokens}
          />
          <PayoutScheduleSection tokens={tokens} />
          <MembersSection tokens={tokens} />
          <RecentActivitySection tokens={tokens} />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

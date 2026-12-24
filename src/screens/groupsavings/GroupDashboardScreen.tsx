import { useState, useCallback, useEffect, useRef } from "react";
import { V1_SCOPE } from "../../lib/v1Scope";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  RefreshControl,
  ActivityIndicator,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";
import { apiRequest } from "../../lib/apiClient";
import { UserAvatar } from "../../components/UserAvatar";
import type { RootStackScreenProps } from "../../navigation/types";

type MyGroup = {
  groupId: string;
  role: "leader" | "member";
  name: string;
  status: string;
  contributionAmount: number;
  frequency: string;
  currentCycle: number;
  // Within the current rotation (after a renewal the stored cycle keeps counting). Older servers omit it.
  cycleInRotation?: number;
  totalCyclesPlanned: number;
  currentMemberCount: number;
  maxMembers: number;
  healthScore: number;
};

type ScheduleEntry = {
  cycle: number;
  dueDate: string;
  payoutRecipientName: string | null;
  status: string;
  isCurrentUser: boolean;
  efCovered: boolean;
};

type GroupMember = {
  user_id: string;
  role: "leader" | "member";
  status: string;
  // Already returned by GET /groups/:id (members select) — used only to order the list for display.
  payout_position: number | null;
  fullName: string;
  avatarUrl: string | null;
  total_contributions_made: number;
  payout_collected: boolean;
  outstandingEfDebt: number;
};

type ActivityEntry = {
  id: string;
  description: string;
  entryType: "debit" | "credit" | null;
  amount: number;
  createdAt: string;
};

function BalanceCard({ balance, poolBalance, onAdd, onHistory, tokens }: { balance: number; poolBalance: number; onAdd: () => void; onHistory: () => void; tokens: ThemeTokens }) {
  return (
    <View className="rounded-3xl p-6" style={{ backgroundColor: tokens.primary }}>
      <Text style={[typography.label, { color: tokens.onPrimary, opacity: 0.75 }]}>Chiuba Wallet Balance</Text>
      <Text style={[typography.display, { fontSize: 36, lineHeight: 40, marginTop: 8, color: tokens.onPrimary }]}>
        ₦{balance.toLocaleString()}
      </Text>
      <Text style={[typography.caption, { color: tokens.onPrimary, opacity: 0.8, marginTop: 4 }]}>
        Group pool: ₦{poolBalance.toLocaleString()}
      </Text>

      <View className="flex-row mt-6 justify-around">
        {[
          { icon: "add" as const, label: "Add", onPress: onAdd },
          { icon: "time" as const, label: "History", onPress: onHistory },
        ].map((action) => (
          <TouchableOpacity key={action.label} className="items-center" activeOpacity={0.7} onPress={action.onPress}>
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

function ContributionBanner({ group, myScheduleEntry, walletBalance, onAddMoney, tokens }: {
  group: MyGroup; myScheduleEntry: ScheduleEntry | undefined; walletBalance: number; onAddMoney: () => void; tokens: ThemeTokens;
}) {
  const isLow = walletBalance < group.contributionAmount;
  const dueDateLabel = myScheduleEntry ? new Date(myScheduleEntry.dueDate).toDateString() : "soon";

  return (
    <View
      style={{
        marginTop: 14, borderRadius: 16, padding: 14, flexDirection: "row", alignItems: "center",
        backgroundColor: isLow ? `${tokens.warning}1A` : tokens.card,
        borderWidth: 1, borderColor: isLow ? `${tokens.warning}4D` : tokens.border,
      }}
    >
      <View style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: isLow ? `${tokens.warning}33` : tokens.primaryLight, alignItems: "center", justifyContent: "center", marginRight: 12 }}>
        <Ionicons name={isLow ? "warning-outline" : "checkmark-circle-outline"} size={20} color={isLow ? tokens.warning : tokens.primary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[typography.cardTitle, { fontSize: 13, color: isLow ? tokens.textPrimary : tokens.primaryDark }]}>
          {isLow ? `Top up before ${dueDateLabel}` : `You're set for cycle ${group.currentCycle}`}
        </Text>
        <Text style={[typography.caption, { color: isLow ? tokens.warning : tokens.primary, marginTop: 2 }]}>
          ₦{group.contributionAmount.toLocaleString()} due · {dueDateLabel}
        </Text>
      </View>
      {isLow && (
        <TouchableOpacity activeOpacity={0.8} onPress={onAddMoney} style={{ backgroundColor: tokens.primary, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8, marginLeft: 10 }}>
          <Text style={[typography.label, { color: tokens.onPrimary }]}>Add Money</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

function MyGroupCard({ group, myScheduleEntry, tokens }: { group: MyGroup; myScheduleEntry: ScheduleEntry | undefined; tokens: ThemeTokens }) {
  return (
    <View className="rounded-2xl p-5 mt-5" style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}>
      <Text style={[typography.cardTitle, { marginBottom: 16, color: tokens.textPrimary }]}>My Group</Text>
      <View className="flex-row items-center justify-between mb-3">
        <View className="flex-1">
          <Text style={[typography.screenTitle, { color: tokens.textPrimary }]}>{group.name}</Text>
        </View>
        <View className="px-4 py-1.5 rounded-full" style={{ backgroundColor: tokens.card }}>
          <Text style={[typography.label, { color: tokens.primaryDark }]}>{group.status === "active" ? "Active" : group.status}</Text>
        </View>
      </View>
      <View className="flex-row items-center mb-1.5">
        <Ionicons name="calendar-outline" size={16} color={tokens.textSecondary} />
        <Text style={[typography.body, { marginLeft: 8, color: tokens.textSecondary }]}>
          Cycle {group.cycleInRotation ?? group.currentCycle} of {group.totalCyclesPlanned}
        </Text>
      </View>
      {myScheduleEntry && (
        <View className="flex-row items-center">
          <Ionicons name="gift-outline" size={16} color={tokens.textSecondary} />
          <Text style={[typography.body, { marginLeft: 8, color: tokens.textSecondary }]}>
            Your payout: cycle {myScheduleEntry.cycle} ({new Date(myScheduleEntry.dueDate).toDateString()})
          </Text>
        </View>
      )}
    </View>
  );
}

type ConfidenceTier = "building" | "established" | "proven";

// Group Reputation — this member's own (user_id, group_id)-scoped standing,
// computed live server-side (backend/src/lib/groupReputation.ts) from this
// group's own contribution/cycle/Emergency-Fund history only. Deliberately
// not the global Trust Score or Financial Identity shown elsewhere in the
// app, and not the cross-group Group Behavior Intelligence — this number
// only ever reflects this one circle.
type MyReputation = {
  contributionsCompleted: number;
  cyclesCompleted: number;
  missedContributions: number;
  participation: number | null;
  reliability: number | null;
  reputation: number | null;
  confidenceTier: ConfidenceTier;
  defaults: { outstandingCount: number; outstandingAmount: number };
};

function tierLabel(tier: ConfidenceTier): string {
  if (tier === "proven") return "Proven";
  if (tier === "established") return "Established";
  return "Building";
}

function MyReputationCard({ groupId, tokens }: { groupId: string; tokens: ThemeTokens }) {
  const [reputation, setReputation] = useState<MyReputation | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiRequest<{ success: boolean } & MyReputation>(`/groups/${groupId}/my-reputation`)
      .then(res => setReputation(res))
      .catch(() => setReputation(null))
      .finally(() => setLoading(false));
  }, [groupId]);

  // Nothing to show yet (still loading, or a brand-new member with zero
  // decided cycles) — never render a misleading placeholder score.
  if (loading || !reputation || reputation.reputation == null) return null;

  return (
    <View className="rounded-2xl p-5 mt-5" style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}>
      <Text style={[typography.cardTitle, { marginBottom: 16, color: tokens.textPrimary }]}>My Group Reputation</Text>
      <View className="flex-row items-center">
        <View style={{ flex: 1 }}>
          <Text style={[typography.display, { fontSize: 32, color: tokens.primaryDark }]}>{reputation.reputation}</Text>
          <Text style={[typography.caption, { marginTop: 2, color: tokens.textSecondary }]}>{tierLabel(reputation.confidenceTier)} standing in this group</Text>
        </View>
        <View className="items-end">
          <Text style={[typography.body, { color: tokens.textPrimary }]}>{reputation.contributionsCompleted} contributions · {reputation.cyclesCompleted} cycles</Text>
          {reputation.missedContributions > 0 && (
            <Text style={[typography.caption, { marginTop: 2, color: tokens.textSecondary }]}>{reputation.missedContributions} missed</Text>
          )}
        </View>
      </View>
      {reputation.defaults.outstandingCount > 0 && (
        <View className="rounded-xl px-4 py-3 mt-4" style={{ backgroundColor: `${tokens.error}1A` }}>
          <Text style={[typography.secondaryBody, { color: tokens.error }]}>
            ₦{reputation.defaults.outstandingAmount.toLocaleString()} still owed to this group's Emergency Fund.
          </Text>
        </View>
      )}
    </View>
  );
}

function QuickActionsSection({ isLeader, onEmergencyFund, onLeaderTools, tokens }: {
  isLeader: boolean; onEmergencyFund: () => void; onLeaderTools: () => void; tokens: ThemeTokens;
}) {
  const actions: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress?: () => void }[] = [
    ...(isLeader ? [{ icon: "flag-outline" as const, label: "Follow\nUps", onPress: onLeaderTools }] : []),
    ...(V1_SCOPE.emergencyFund ? [{ icon: "shield-checkmark-outline" as const, label: "Emergency\nFund", onPress: onEmergencyFund }] : []),
  ];

  return (
    <View className="mt-6">
      <Text style={[typography.cardTitle, { marginBottom: 16, color: tokens.textPrimary }]}>Quick Actions</Text>
      <View className="flex-row justify-between">
        {actions.map((action) => (
          <TouchableOpacity key={action.label} className="items-center flex-1" activeOpacity={0.7} onPress={action.onPress}>
            <View className="h-14 w-14 rounded-2xl items-center justify-center mb-2" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}>
              <Ionicons name={action.icon} size={26} color={tokens.primary} />
            </View>
            <Text style={[typography.label, { textAlign: "center", color: tokens.textSecondary }]}>{action.label}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

function PayoutScheduleSection({ schedule, tokens }: { schedule: ScheduleEntry[]; tokens: ThemeTokens }) {
  const [expanded, setExpanded] = useState(false);
  const visibleItems = expanded ? schedule : schedule.slice(0, 5);
  const hiddenCount = schedule.length - 5;

  return (
    <View className="mt-6 rounded-2xl p-5" style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}>
      <Text style={[typography.cardTitle, { marginBottom: 16, color: tokens.textPrimary }]}>Payout Schedule</Text>

      {visibleItems.map((item) => (
        <View
          key={item.cycle}
          className="flex-row items-center py-3.5"
          style={{
            borderBottomWidth: 1, borderBottomColor: tokens.border,
            backgroundColor: item.isCurrentUser ? tokens.card : undefined,
            marginHorizontal: item.isCurrentUser ? -8 : 0,
            paddingHorizontal: item.isCurrentUser ? 8 : 0,
            borderRadius: item.isCurrentUser ? 12 : 0,
          }}
        >
          <View className="w-6 items-center mr-3">
            {item.status === "completed" ? (
              <Ionicons name="checkmark-circle" size={20} color={tokens.primary} />
            ) : item.isCurrentUser ? (
              <Ionicons name="time" size={20} color={tokens.primary} />
            ) : (
              <View className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: tokens.disabled }} />
            )}
          </View>
          <View className="flex-1">
            <Text style={[typography.body, { fontWeight: item.isCurrentUser ? "700" : "500", color: item.isCurrentUser ? tokens.primaryDark : tokens.textPrimary }]}>
              Cycle {item.cycle}:{" "}
              <Text style={{ color: item.isCurrentUser ? tokens.primaryDark : tokens.textSecondary }}>
                {item.payoutRecipientName ?? "Unassigned"} ({new Date(item.dueDate).toDateString()})
              </Text>
            </Text>
          </View>
          {item.efCovered && (
            <View className="flex-row items-center" style={{ marginLeft: 8 }}>
              <Ionicons name="shield-checkmark" size={14} color={tokens.warning} />
            </View>
          )}
        </View>
      ))}

      {!expanded && hiddenCount > 0 && (
        <TouchableOpacity className="flex-row items-center justify-center py-3 mt-1" onPress={() => setExpanded(true)}>
          <Ionicons name="chevron-down" size={18} color={tokens.primary} />
          <Text style={[typography.cardTitle, { marginLeft: 4, color: tokens.primary }]}>{hiddenCount} more cycle{hiddenCount > 1 ? "s" : ""}</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

function statusColor(status: string, payoutCollected: boolean, tokens: ThemeTokens) {
  if (payoutCollected) return tokens.success;
  if (status === "defaulted") return "#F97316";
  return tokens.textSecondary;
}

function statusLabel(status: string, payoutCollected: boolean, contributionsMade: number) {
  if (payoutCollected) return "Paid out";
  if (status === "defaulted") return "Defaulted";
  return `${contributionsMade} contribution${contributionsMade === 1 ? "" : "s"}`;
}

// Display order only: leader first, then payout position (members without one last), then name, then id so the order never changes between loads.
function compareMembersForDisplay(a: GroupMember, b: GroupMember): number {
  if ((a.role === "leader") !== (b.role === "leader")) return a.role === "leader" ? -1 : 1;
  const pa = a.payout_position ?? Number.POSITIVE_INFINITY;
  const pb = b.payout_position ?? Number.POSITIVE_INFINITY;
  if (pa !== pb) return pa < pb ? -1 : 1;
  const byName = a.fullName.localeCompare(b.fullName);
  if (byName !== 0) return byName;
  return a.user_id < b.user_id ? -1 : a.user_id > b.user_id ? 1 : 0;
}

const MEMBERS_COLLAPSED_COUNT = 4;

function MembersSection({ members, maxMembers, tokens }: { members: GroupMember[]; maxMembers: number; tokens: ThemeTokens }) {
  const [expanded, setExpanded] = useState(false);
  const sortedMembers = [...members].sort(compareMembersForDisplay);
  const displayMembers = expanded ? sortedMembers : sortedMembers.slice(0, MEMBERS_COLLAPSED_COUNT);
  const hiddenCount = sortedMembers.length - MEMBERS_COLLAPSED_COUNT;

  return (
    <View className="mt-6 rounded-2xl p-5" style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}>
      <View className="flex-row items-center justify-between mb-4">
        <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>Members ({members.length}/{maxMembers})</Text>
      </View>
      {displayMembers.map((member, index) => (
        <View key={member.user_id} className="flex-row items-center py-3" style={index < displayMembers.length - 1 ? { borderBottomWidth: 1, borderBottomColor: tokens.border } : undefined}>
          <View className="mr-3">
            <UserAvatar name={member.fullName} seed={member.user_id} photoUrl={member.avatarUrl} size={36} />
          </View>
          <View className="h-3 w-3 rounded-full mr-2" style={{ backgroundColor: statusColor(member.status, member.payout_collected, tokens) }} />
          <View className="flex-1">
            <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>{member.fullName}{member.role === "leader" ? " (Leader)" : ""}</Text>
            {member.outstandingEfDebt > 0 && (
              <Text style={[typography.secondaryBody, { color: tokens.error, marginTop: 1 }]}>Owes ₦{member.outstandingEfDebt.toLocaleString()} to EF</Text>
            )}
          </View>
          <Text style={[typography.label, { color: statusColor(member.status, member.payout_collected, tokens) }]}>
            {statusLabel(member.status, member.payout_collected, member.total_contributions_made)}
          </Text>
        </View>
      ))}

      {hiddenCount > 0 && (
        <TouchableOpacity className="flex-row items-center justify-center py-3 mt-1" onPress={() => setExpanded(v => !v)}>
          <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={18} color={tokens.primary} />
          <Text style={[typography.cardTitle, { marginLeft: 4, color: tokens.primary }]}>
            {expanded ? "Show less" : `Show ${hiddenCount} more`}
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

function activityIcon(entryType: ActivityEntry["entryType"]): keyof typeof Ionicons.glyphMap {
  return entryType === "credit" ? "arrow-up-circle" : "arrow-down-circle";
}
function activityColor(entryType: ActivityEntry["entryType"], tokens: ThemeTokens) {
  return entryType === "credit" ? tokens.success : "#F97316";
}

function RecentActivitySection({ activity, tokens }: { activity: ActivityEntry[]; tokens: ThemeTokens }) {
  if (activity.length === 0) return null;
  return (
    <View className="mt-6 rounded-2xl p-5" style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}>
      <Text style={[typography.cardTitle, { marginBottom: 16, color: tokens.textPrimary }]}>Recent Activity</Text>
      {activity.map((item, index) => (
        <View key={item.id} className="flex-row items-center py-3.5" style={index < activity.length - 1 ? { borderBottomWidth: 1, borderBottomColor: tokens.border } : undefined}>
          <Ionicons name={activityIcon(item.entryType)} size={22} color={activityColor(item.entryType, tokens)} />
          <View className="flex-1 ml-3">
            <Text style={[typography.body, { color: tokens.textPrimary }]}>{item.description}</Text>
          </View>
          <Text style={[typography.secondaryBody, { marginLeft: 8, color: tokens.textSecondary }]}>{new Date(item.createdAt).toLocaleDateString()}</Text>
        </View>
      ))}
    </View>
  );
}

export function GroupDashboardScreen({ navigation, route }: RootStackScreenProps<"GroupDashboard">) {
  const { tokens } = useTheme();
  const requestedGroupId = route.params.groupId;
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [walletBalance, setWalletBalance] = useState(0);
  const [poolBalance, setPoolBalance] = useState(0);
  const [group, setGroup] = useState<MyGroup | null>(null);
  const [schedule, setSchedule] = useState<ScheduleEntry[]>([]);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  // A first load that failed. A failed pull-to-refresh after a good load is NOT an error: what is on screen stays.
  const [loadError, setLoadError] = useState(false);
  const hasLoadedOnce = useRef(false);

  const loadData = useCallback(async () => {
    try {
      const [balanceRes, groupsRes] = await Promise.all([
        apiRequest<{ balance: number }>("/wallet/balance"),
        apiRequest<{ groups: MyGroup[] }>("/groups/mine"),
      ]);
      // Prefer whatever group was actually navigated to (e.g. right after
      // creating or joining one) — falls back to "first active, else first"
      // only when no specific group was requested (e.g. a bare tab-bar entry).
      const activeGroup =
        groupsRes.groups.find(g => g.groupId === requestedGroupId) ??
        groupsRes.groups.find(g => g.status === "active") ??
        groupsRes.groups[0] ??
        null;

      let detailRes: { group: { poolBalance: number }; members: GroupMember[] } | null = null;
      let scheduleRes: { schedule: ScheduleEntry[] } | null = null;
      let statementRes: { entries: ActivityEntry[] } | null = null;
      if (activeGroup) {
        const now = new Date();
        [detailRes, scheduleRes, statementRes] = await Promise.all([
          apiRequest<{ group: { poolBalance: number }; members: GroupMember[] }>(`/groups/${activeGroup.groupId}`),
          apiRequest<{ schedule: ScheduleEntry[] }>(`/groups/${activeGroup.groupId}/schedule`),
          apiRequest<{ entries: ActivityEntry[] }>(`/wallet/statement?category=group_savings&month=${now.getMonth() + 1}&year=${now.getFullYear()}`),
        ]);
      }

      // Nothing is shown until every request has succeeded, so a group is never drawn half-filled
      // (empty schedule, "Members (0/10)", wallet and pool at ₦0).
      setWalletBalance(balanceRes.balance);
      setGroup(activeGroup);
      if (detailRes && scheduleRes && statementRes) {
        setPoolBalance(detailRes.group.poolBalance);
        setMembers(detailRes.members);
        setSchedule(scheduleRes.schedule);
        setActivity(statementRes.entries.slice(0, 5));
      }
      hasLoadedOnce.current = true;
      setLoadError(false);
    } catch {
      // The first load failing is its own state ("Couldn't load your group"), never "not in a group yet".
      // After a good load, a failed pull-to-refresh leaves what is already on screen.
      if (!hasLoadedOnce.current) setLoadError(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [requestedGroupId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    loadData();
  }, [loadData]);

  // "Try again" on the error state: same full-screen loading as the first open.
  const onRetry = useCallback(() => {
    setLoadError(false);
    setLoading(true);
    loadData();
  }, [loadData]);

  const myScheduleEntry = schedule.find(s => s.isCurrentUser && s.status !== "completed");

  if (loading) {
    return (
      <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background, alignItems: "center", justifyContent: "center" }}>
        <ActivityIndicator color={tokens.primary} size="large" />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="px-5 pt-4 pb-4 flex-row items-center justify-between" style={{ backgroundColor: tokens.surface, borderBottomWidth: 1, borderBottomColor: tokens.border }}>
        <TouchableOpacity onPress={() => navigation.goBack()} className="flex-row items-center">
          <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
          <Text style={[typography.screenTitle, { marginLeft: 16, color: tokens.textPrimary }]}>My Chiuba</Text>
        </TouchableOpacity>
        {group && (
          <TouchableOpacity onPress={() => navigation.navigate("GroupSettings", { groupId: group.groupId })}>
            <Ionicons name="settings-outline" size={22} color={tokens.textPrimary} />
          </TouchableOpacity>
        )}
      </View>

      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 32 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={tokens.primary} colors={[tokens.primary]} />}
      >
        <View className="px-5 pt-4">
          {!loadError && (
          <BalanceCard
            balance={walletBalance}
            poolBalance={poolBalance}
            onAdd={() => { if (group) navigation.navigate("AddMoneyGroup", { groupId: group.groupId }); }}
            onHistory={() => navigation.navigate("MainTabs", { screen: "Activity", params: { initialFilter: "group_savings" } })}
            tokens={tokens}
          />
          )}

          {loadError ? (
            <View style={{ alignItems: "center", paddingTop: 60 }}>
              <Ionicons name="cloud-offline-outline" size={48} color={tokens.textSecondary} />
              <Text style={[typography.cardTitle, { color: tokens.textPrimary, marginTop: 16, textAlign: "center" }]}>
                Couldn't load your group. Check your connection and try again.
              </Text>
              <TouchableOpacity
                onPress={onRetry}
                activeOpacity={0.8}
                style={{ marginTop: 16, backgroundColor: tokens.primary, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 24 }}
              >
                <Text style={[typography.button, { color: tokens.onPrimary }]}>Try again</Text>
              </TouchableOpacity>
            </View>
          ) : !group ? (
            <View style={{ alignItems: "center", paddingTop: 60 }}>
              <Ionicons name="people-outline" size={48} color={tokens.textSecondary} />
              <Text style={[typography.cardTitle, { color: tokens.textPrimary, marginTop: 16, textAlign: "center" }]}>
                You're not in a group yet
              </Text>
              <TouchableOpacity
                onPress={() => navigation.navigate("SavingPurpose")}
                style={{ marginTop: 16, backgroundColor: tokens.primary, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 24 }}
              >
                <Text style={[typography.button, { color: tokens.onPrimary }]}>Join or Create a Group</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              <ContributionBanner group={group} myScheduleEntry={myScheduleEntry} walletBalance={walletBalance} onAddMoney={() => navigation.navigate("AddMoneyGroup", { groupId: group.groupId })} tokens={tokens} />
              <MyGroupCard group={group} myScheduleEntry={myScheduleEntry} tokens={tokens} />
              <MyReputationCard groupId={group.groupId} tokens={tokens} />
              <QuickActionsSection
                isLeader={group.role === "leader"}
                onEmergencyFund={() => navigation.navigate("EmergencyFund", { groupId: group.groupId })}
                onLeaderTools={() => navigation.navigate("GroupLeaderDashboard", { groupId: group.groupId })}
                tokens={tokens}
              />
              <PayoutScheduleSection schedule={schedule} tokens={tokens} />
              <MembersSection members={members} maxMembers={group.maxMembers} tokens={tokens} />
              <RecentActivitySection activity={activity} tokens={tokens} />
            </>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

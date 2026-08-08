import { useState, useCallback, useEffect } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  RefreshControl,
  Modal,
  Linking,
  Alert,
  ActivityIndicator,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { apiRequest } from "../../lib/apiClient";
import { UserAvatar } from "../../components/UserAvatar";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";

type QueueMember = {
  memberId: string;
  userId: string;
  name: string;
  avatarUrl: string | null;
  phoneNumber: string | null;
  consecutiveMissed: number;
  daysOverdue: number;
};

type ConfidenceTier = "building" | "established" | "proven";

// Group Reputation — (user_id, group_id)-scoped relationship intelligence,
// computed live server-side (backend/src/lib/groupReputation.ts). Replaces
// the narrower MemberHistorySummary this modal used to fetch from
// /history — the reputation endpoint returns a strict superset (same
// history array, same three original numbers under their original field
// names, plus the full component breakdown), so this is the only call site
// that needs to change; the older /history endpoint itself is untouched.
type GroupReputationSummary = {
  contributionsCompleted: number;
  cyclesCompleted: number;
  missedContributions: number;
  recoveredContributions: number;
  defaults: { outstandingCount: number; outstandingAmount: number; recoveredCount: number; recoveredAmount: number };
  participation: number | null;
  reliability: number | null;
  reputation: number | null;
  confidenceTier: ConfidenceTier;
  evidence: {
    eligibleCycles: number;
    onTimeRate: number | null;
    completionRate: number | null;
    recoveryQuality: number | null;
    outstandingDefaultPenaltyApplied: boolean;
    consecutiveOnTime: number;
  };
  history: { cycle: number; status: string; date: string | null }[];
};

function tierLabel(tier: ConfidenceTier): string {
  if (tier === "proven") return "Proven";
  if (tier === "established") return "Established";
  return "Building";
}

function pct(n: number | null): string {
  return n == null ? "—" : `${Math.round(n * 100)}%`;
}

function initialsOf(name: string): string {
  return name.split(" ").map(p => p[0]).slice(0, 2).join("").toUpperCase() || "?";
}

function ActionQueueCard({ member, onCall, onViewHistory, tokens }: {
  member: QueueMember; onCall: (member: QueueMember) => void; onViewHistory: (member: QueueMember) => void; tokens: ThemeTokens;
}) {
  return (
    <View style={{ borderRadius: 18, borderWidth: 1, borderColor: `${tokens.warning}4D`, backgroundColor: `${tokens.warning}1A`, padding: 16, marginBottom: 14 }}>
      <View className="flex-row items-center flex-1">
        {/* A real photo always wins; the warning-tinted circle stays the
            fallback (not the standard green UserAvatar palette) so the
            overdue-alert styling this card is built around isn't diluted. */}
        {member.avatarUrl ? (
          <View className="mr-3">
            <UserAvatar name={member.name} seed={member.userId} photoUrl={member.avatarUrl} size={44} />
          </View>
        ) : (
          <View className="h-11 w-11 rounded-full items-center justify-center mr-3" style={{ backgroundColor: `${tokens.warning}33` }}>
            <Text style={[typography.label, { color: tokens.warning }]}>{initialsOf(member.name)}</Text>
          </View>
        )}
        <View className="flex-1">
          <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>{member.name}</Text>
          <Text style={[typography.secondaryBody, { marginTop: 2, color: tokens.warning }]}>
            {member.consecutiveMissed} consecutive miss{member.consecutiveMissed !== 1 ? "es" : ""} · {member.daysOverdue} day{member.daysOverdue !== 1 ? "s" : ""} overdue
          </Text>
        </View>
      </View>

      <View className="flex-row mt-4" style={{ gap: 10 }}>
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={() => onCall(member)}
          className="flex-1 flex-row items-center justify-center"
          style={{ backgroundColor: tokens.primary, borderRadius: 12, paddingVertical: 11 }}
        >
          <Ionicons name="call-outline" size={17} color={tokens.onPrimary} />
          <Text style={[typography.label, { marginLeft: 8, color: tokens.onPrimary }]}>Call Member</Text>
        </TouchableOpacity>

        <TouchableOpacity
          activeOpacity={0.8}
          onPress={() => onViewHistory(member)}
          className="flex-1 flex-row items-center justify-center"
          style={{ backgroundColor: tokens.surface, borderRadius: 12, paddingVertical: 11, borderWidth: 1, borderColor: tokens.border }}
        >
          <Ionicons name="time-outline" size={17} color={tokens.primaryDark} />
          <Text style={[typography.label, { marginLeft: 8, color: tokens.primaryDark }]}>History</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

function EmptyQueueState({ tokens }: { tokens: ThemeTokens }) {
  return (
    <View className="items-center justify-center" style={{ paddingVertical: 48 }}>
      <View className="h-16 w-16 rounded-full items-center justify-center mb-4" style={{ backgroundColor: tokens.card }}>
        <Ionicons name="checkmark-circle-outline" size={32} color={tokens.primary} />
      </View>
      <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>All caught up</Text>
      <Text style={[typography.secondaryBody, { textAlign: "center", marginTop: 4, paddingHorizontal: 32, color: tokens.textSecondary }]}>
        No members need your attention right now.
      </Text>
    </View>
  );
}

function statusMeta(status: string, tokens: ThemeTokens) {
  switch (status) {
    case "paid_early":
    case "paid_on_time":
      return { label: "Paid on time", color: tokens.success };
    case "paid_late":
      return { label: "Paid late", color: "#F97316" };
    case "recovered":
      return { label: "Recovered", color: tokens.primary };
    case "missed":
      return { label: "Missed", color: tokens.error };
    default:
      return { label: "Pending", color: tokens.textSecondary };
  }
}

function MemberHistoryModal({ member, summary, loading, onClose, tokens }: {
  member: QueueMember | null; summary: GroupReputationSummary | null; loading: boolean; onClose: () => void; tokens: ThemeTokens;
}) {
  if (!member) return null;

  return (
    <Modal visible={!!member} animationType="slide" transparent onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.4)", justifyContent: "flex-end" }}>
        <View style={{ backgroundColor: tokens.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, maxHeight: "85%" }}>
          <View className="flex-row items-center justify-between mb-1">
            <Text style={[typography.sectionTitle, { color: tokens.textPrimary }]}>{member.name}</Text>
            <TouchableOpacity onPress={onClose}>
              <Ionicons name="close" size={24} color={tokens.textSecondary} />
            </TouchableOpacity>
          </View>
          <Text style={[typography.secondaryBody, { marginBottom: 20, color: tokens.textSecondary }]}>Group Reputation — this group only</Text>

          {loading ? (
            <ActivityIndicator color={tokens.primary} />
          ) : summary ? (
            <>
              {/* The final score + confidence tier — never shown without the
                  components that produced it, directly below. */}
              <View className="flex-row items-center mb-5" style={{ backgroundColor: tokens.card, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: tokens.border }}>
                <View style={{ flex: 1 }}>
                  <Text style={[typography.display, { fontSize: 32, color: tokens.primaryDark }]}>
                    {summary.reputation == null ? "—" : summary.reputation}
                  </Text>
                  <Text style={[typography.caption, { marginTop: 2, color: tokens.textSecondary }]}>
                    Group Reputation · {tierLabel(summary.confidenceTier)}
                  </Text>
                </View>
                <View style={{ alignItems: "flex-end" }}>
                  <Text style={[typography.sectionTitle, { color: tokens.textPrimary }]}>
                    {summary.reliability == null ? "—" : summary.reliability}
                  </Text>
                  <Text style={[typography.caption, { color: tokens.textSecondary }]}>Reliability</Text>
                </View>
              </View>

              <View className="flex-row mb-3" style={{ gap: 10 }}>
                {[
                  { value: summary.contributionsCompleted, label: "Contributions" },
                  { value: summary.cyclesCompleted, label: "Cycles completed" },
                  { value: summary.missedContributions, label: "Missed" },
                ].map(stat => (
                  <View key={stat.label} className="flex-1 items-center" style={{ backgroundColor: tokens.card, borderRadius: 14, paddingVertical: 12, borderWidth: 1, borderColor: tokens.border }}>
                    <Text style={[typography.sectionTitle, { color: tokens.primaryDark }]}>{stat.value}</Text>
                    <Text style={[typography.caption, { marginTop: 2, textAlign: "center", color: tokens.textSecondary }]}>{stat.label}</Text>
                  </View>
                ))}
              </View>

              <View className="flex-row mb-5" style={{ gap: 10 }}>
                {[
                  { value: pct(summary.participation), label: "Participation" },
                  { value: summary.recoveredContributions, label: "Recovered" },
                  { value: summary.defaults.outstandingCount, label: "Outstanding EF debt" },
                ].map(stat => (
                  <View key={stat.label} className="flex-1 items-center" style={{ backgroundColor: tokens.card, borderRadius: 14, paddingVertical: 12, borderWidth: 1, borderColor: tokens.border }}>
                    <Text style={[typography.sectionTitle, { color: tokens.primaryDark }]}>{stat.value}</Text>
                    <Text style={[typography.caption, { marginTop: 2, textAlign: "center", color: tokens.textSecondary }]}>{stat.label}</Text>
                  </View>
                ))}
              </View>

              {summary.defaults.outstandingCount > 0 && (
                <View className="rounded-xl px-4 py-3 mb-4" style={{ backgroundColor: `${tokens.error}1A` }}>
                  <Text style={[typography.secondaryBody, { color: tokens.error }]}>
                    ₦{summary.defaults.outstandingAmount.toLocaleString()} still outstanding to the Emergency Fund in this group.
                  </Text>
                </View>
              )}

              <ScrollView showsVerticalScrollIndicator={false}>
                {summary.history.map((entry) => {
                  const meta = statusMeta(entry.status, tokens);
                  return (
                    <View key={entry.cycle} className="flex-row items-center py-3" style={{ borderBottomWidth: 1, borderBottomColor: tokens.border }}>
                      <View className="flex-1">
                        <Text style={[typography.body, { color: tokens.textPrimary }]}>Cycle {entry.cycle}</Text>
                        <Text style={[typography.secondaryBody, { marginTop: 2, color: tokens.textSecondary }]}>
                          {entry.date ? new Date(entry.date).toDateString() : ""}
                        </Text>
                      </View>
                      <Text style={[typography.label, { color: meta.color }]}>{meta.label}</Text>
                    </View>
                  );
                })}
              </ScrollView>
            </>
          ) : (
            <Text style={[typography.body, { color: tokens.textSecondary }]}>Couldn't load history for this member.</Text>
          )}
        </View>
      </View>
    </Modal>
  );
}

export function GroupLeaderDashboardScreen({
  navigation,
  route,
}: RootStackScreenProps<"GroupLeaderDashboard">) {
  const { tokens } = useTheme();
  const { groupId } = route.params;
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [groupName, setGroupName] = useState("Your Group");
  const [queue, setQueue] = useState<QueueMember[]>([]);
  const [historyMember, setHistoryMember] = useState<QueueMember | null>(null);
  const [historySummary, setHistorySummary] = useState<GroupReputationSummary | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const res = await apiRequest<{ groupName: string; queue: QueueMember[] }>(`/groups/${groupId}/follow-ups`);
      setGroupName(res.groupName);
      setQueue(res.queue);
    } catch {
      setQueue([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [groupId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    loadData();
  }, [loadData]);

  const allCaughtUp = queue.length === 0;

  const handleCall = (member: QueueMember) => {
    if (!member.phoneNumber) {
      Alert.alert("No phone number", "This member hasn't provided a phone number.");
      return;
    }
    Linking.openURL(`tel:${member.phoneNumber}`).catch(() => {
      Alert.alert("Unable to place call", "Please dial the number manually.");
    });
  };

  const handleViewHistory = async (member: QueueMember) => {
    setHistoryMember(member);
    setHistoryLoading(true);
    try {
      const res = await apiRequest<{ success: boolean } & GroupReputationSummary>(`/groups/${groupId}/members/${member.memberId}/reputation`);
      setHistorySummary(res);
    } catch {
      setHistorySummary(null);
    } finally {
      setHistoryLoading(false);
    }
  };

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
          <Text style={[typography.screenTitle, { marginLeft: 16, color: tokens.textPrimary }]}>Follow-Ups</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 32 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={tokens.primary} colors={[tokens.primary]} />}
      >
        <View className="px-5 pt-4">
          <View className="rounded-3xl p-6" style={{ backgroundColor: allCaughtUp ? tokens.primary : tokens.warning }}>
            <Text style={[typography.label, { color: allCaughtUp ? tokens.onPrimary : tokens.textPrimary, opacity: 0.8 }]}>
              {groupName}
            </Text>
            <Text style={[typography.display, { fontSize: 24, lineHeight: 29, marginTop: 8, color: allCaughtUp ? tokens.onPrimary : tokens.textPrimary }]}>
              {queue.length === 0 ? "Everyone is on track" : `${queue.length} member${queue.length === 1 ? "" : "s"} ${queue.length === 1 ? "hasn't" : "haven't"} responded to a reminder`}
            </Text>
            <Text style={[typography.secondaryBody, { marginTop: 8, color: allCaughtUp ? tokens.onPrimary : tokens.textPrimary, opacity: 0.8 }]}>
              {queue.length === 0 ? "No one needs a follow-up call right now." : "The automated reminder didn't work — a personal call could."}
            </Text>
          </View>

          <View className="mt-6">
            <Text style={[typography.cardTitle, { marginBottom: 16, color: tokens.textPrimary }]}>Who needs my attention right now?</Text>

            {queue.length === 0 ? (
              <View className="rounded-2xl" style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}>
                <EmptyQueueState tokens={tokens} />
              </View>
            ) : (
              queue.map((member) => (
                <ActionQueueCard key={member.memberId} member={member} onCall={handleCall} onViewHistory={handleViewHistory} tokens={tokens} />
              ))
            )}
          </View>
        </View>
      </ScrollView>

      <MemberHistoryModal
        member={historyMember}
        summary={historySummary}
        loading={historyLoading}
        onClose={() => { setHistoryMember(null); setHistorySummary(null); }}
        tokens={tokens}
      />
    </SafeAreaView>
  );
}

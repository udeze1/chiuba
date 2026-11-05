import { useState, useEffect, useCallback } from "react";
import { View, Text, TouchableOpacity, ScrollView, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";
import { apiRequest } from "../../lib/apiClient";
import { UserAvatar } from "../../components/UserAvatar";

type PreviewGroup = {
  id: string;
  name: string;
  location: string;
  contributionAmount: number;
  frequency: string;
  maxMembers: number;
  currentMemberCount: number;
  spotsRemaining: number;
  startDate: string;
  totalCyclesPlanned: number;
  healthScore: number;
  status: string;
};

type PreviewMember = { userId: string; role: string; fullName: string; avatarUrl: string | null; contributionsMade: number };

function healthLabel(score: number): string {
  if (score >= 86) return "Resilient";
  if (score >= 71) return "Healthy";
  if (score >= 51) return "Stable";
  if (score >= 31) return "Fragile";
  return "New / unproven";
}


function DetailRow({ icon, label, value, valueColor, tokens }: {
  icon: keyof typeof Ionicons.glyphMap; label: string; value: string; valueColor?: string; tokens: ThemeTokens;
}) {
  return (
    <View className="flex-row items-center justify-between py-4" style={{ borderBottomWidth: 1, borderBottomColor: tokens.border }}>
      <View className="flex-row items-center">
        <Ionicons name={icon} size={20} color={tokens.primary} />
        <Text style={[typography.body, { marginLeft: 12, color: tokens.textSecondary }]}>{label}</Text>
      </View>
      <Text style={[typography.cardTitle, { color: valueColor || tokens.textPrimary }]}>{value}</Text>
    </View>
  );
}

export function GroupDetailsScreen({
  navigation,
  route,
}: RootStackScreenProps<"GroupDetails">) {
  const { tokens } = useTheme();
  const { groupId } = route.params;
  const [loading, setLoading] = useState(true);
  const [group, setGroup] = useState<PreviewGroup | null>(null);
  const [members, setMembers] = useState<PreviewMember[]>([]);

  const loadData = useCallback(async () => {
    try {
      const res = await apiRequest<{ group: PreviewGroup; members: PreviewMember[] }>(`/groups/${groupId}/public-preview`);
      setGroup(res.group);
      setMembers(res.members);
    } catch {
      setGroup(null);
    } finally {
      setLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  if (loading) {
    return (
      <SafeAreaView className="flex-1 items-center justify-center" style={{ backgroundColor: tokens.background }}>
        <ActivityIndicator color={tokens.primary} size="large" />
      </SafeAreaView>
    );
  }

  if (!group) {
    return (
      <SafeAreaView className="flex-1 items-center justify-center" style={{ backgroundColor: tokens.background }}>
        <Ionicons name="alert-circle-outline" size={48} color={tokens.disabled} />
        <Text style={[typography.sectionTitle, { marginTop: 16, color: tokens.textSecondary }]}>Group not found</Text>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="px-5 pt-4 pb-4 flex-row items-center justify-between" style={{ backgroundColor: tokens.surface, borderBottomWidth: 1, borderBottomColor: tokens.border }}>
        <TouchableOpacity onPress={() => navigation.goBack()} className="flex-row items-center">
          <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
          <Text numberOfLines={1} style={[typography.screenTitle, { marginLeft: 16, maxWidth: 240, color: tokens.textPrimary }]}>
            {group.name}
          </Text>
        </TouchableOpacity>
      </View>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 24 }}>
        <View className="mx-5 mt-4 rounded-2xl p-5" style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}>
          <DetailRow icon="location-outline" label="Location" value={group.location || "Not set"} tokens={tokens} />
          <DetailRow icon="cash-outline" label="Contribution" value={`₦${group.contributionAmount.toLocaleString()} / ${group.frequency}`} tokens={tokens} />
          <DetailRow icon="people-outline" label="Members" value={`${group.currentMemberCount}/${group.maxMembers} (${group.spotsRemaining} spot${group.spotsRemaining !== 1 ? "s" : ""} left)`} tokens={tokens} />
          <DetailRow icon="calendar-outline" label="Start date" value={new Date(group.startDate).toDateString()} tokens={tokens} />
          <DetailRow icon="time-outline" label="Cycles" value={`${group.totalCyclesPlanned}`} tokens={tokens} />
          {/* Always "Automatic" now — the backend ranks every group's payout
              order, including any pre-existing group whose stored
              payout_order_type still legacy-reads 'manual' (that column no
              longer influences any real behavior — see
              backend/src/routes/groups.ts's public-preview route). */}
          <DetailRow icon="sync-outline" label="Payout order" value="Automatic (ranked by track record)" tokens={tokens} />
          <DetailRow icon="shield-checkmark-outline" label="Group health" value={healthLabel(group.healthScore)} tokens={tokens} />
        </View>

        <View className="mx-5 mt-4 rounded-2xl p-5" style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}>
          <View className="flex-row items-center justify-between mb-4">
            <Text style={[typography.sectionTitle, { color: tokens.textPrimary }]}>Members ({group.currentMemberCount}/{group.maxMembers})</Text>
          </View>

          {members.map((member, index) => (
            <View key={member.userId} className="flex-row items-center py-3" style={index < members.length - 1 ? { borderBottomWidth: 1, borderBottomColor: tokens.border } : undefined}>
              <View className="mr-3">
                <UserAvatar name={member.fullName} seed={member.userId} photoUrl={member.avatarUrl} size={48} />
              </View>
              <View className="flex-1">
                <Text style={[typography.screenTitle, { color: tokens.textPrimary }]}>
                  {member.fullName}{member.role === "leader" ? " (Leader)" : ""}
                </Text>
                <Text style={[typography.secondaryBody, { marginTop: 2, color: tokens.textSecondary }]}>
                  {member.contributionsMade} contribution{member.contributionsMade !== 1 ? "s" : ""} made
                </Text>
              </View>
            </View>
          ))}
        </View>
      </ScrollView>

      <View className="px-5 pb-8 pt-4" style={{ backgroundColor: tokens.surface, borderTopWidth: 1, borderTopColor: tokens.border }}>
        <View className="rounded-2xl p-4" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}>
          <Text style={[typography.cardTitle, { color: tokens.textPrimary, marginBottom: 4 }]}>Joining is by invitation</Text>
          <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>
            Ask this group's leader to send you an invitation link. When you open it, the invitation appears in your app and you accept it there.
          </Text>
        </View>
      </View>
    </SafeAreaView>
  );
}

import { useState, useEffect, useCallback } from "react";
import { View, Text, TouchableOpacity, ScrollView, ActivityIndicator, Alert } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";
import { apiRequest, ApiError } from "../../lib/apiClient";

type PreviewGroup = {
  id: string; name: string; contributionAmount: number; frequency: string;
  totalCyclesPlanned: number; inviteCode: string;
};

function ReviewRow({ label, value, highlighted, tokens }: { label: string; value: string; highlighted?: boolean; tokens: ThemeTokens }) {
  return (
    <View className="flex-row items-center justify-between py-4" style={{ borderBottomWidth: 1, borderBottomColor: tokens.border }}>
      <Text style={[typography.body, { color: tokens.textSecondary }]}>{label}</Text>
      <Text style={[typography.cardTitle, { color: highlighted ? tokens.primaryDark : tokens.textPrimary }]}>{value}</Text>
    </View>
  );
}

export function ReviewConfirmScreen({
  navigation,
  route,
}: RootStackScreenProps<"ReviewConfirm">) {
  const { tokens } = useTheme();
  const { groupId } = route.params;
  const [loading, setLoading] = useState(true);
  const [joining, setJoining] = useState(false);
  const [group, setGroup] = useState<PreviewGroup | null>(null);
  const [walletBalance, setWalletBalance] = useState(0);

  const loadData = useCallback(async () => {
    try {
      const [previewRes, balanceRes] = await Promise.all([
        apiRequest<{ group: PreviewGroup }>(`/groups/${groupId}/public-preview`),
        apiRequest<{ balance: number }>("/wallet/balance"),
      ]);
      setGroup(previewRes.group);
      setWalletBalance(balanceRes.balance);
    } catch {
      setGroup(null);
    } finally {
      setLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleJoin() {
    if (!group) return;
    setJoining(true);
    try {
      await apiRequest("/groups/join", { method: "POST", body: { inviteCode: group.inviteCode } });
      navigation.navigate("JoinSuccess", { groupId, groupName: group.name });
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Couldn't join this group. Check your connection and try again.";
      Alert.alert("Couldn't Join Group", message);
    } finally {
      setJoining(false);
    }
  }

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
        <Text style={[typography.body, { color: tokens.textSecondary }]}>Couldn't load this group.</Text>
      </SafeAreaView>
    );
  }

  const totalContribution = group.contributionAmount * group.totalCyclesPlanned;

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="px-5 pt-4 pb-4" style={{ backgroundColor: tokens.surface, borderBottomWidth: 1, borderBottomColor: tokens.border }}>
        <TouchableOpacity onPress={() => navigation.goBack()} className="flex-row items-center">
          <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
          <Text style={[typography.screenTitle, { marginLeft: 16, color: tokens.textPrimary }]}>Review & Confirm</Text>
        </TouchableOpacity>
      </View>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 24 }}>
        <View className="px-5 pt-8 items-center">
          <Text style={[typography.display, { fontSize: 36, lineHeight: 40, color: tokens.textPrimary }]}>
            ₦{group.contributionAmount.toLocaleString()}
          </Text>
          <Text style={[typography.body, { marginTop: 4, color: tokens.textSecondary }]}>per {group.frequency}</Text>
        </View>

        <View className="mx-5 mt-8 rounded-2xl p-5" style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}>
          <ReviewRow label="Group" value={group.name} tokens={tokens} />
          <ReviewRow label="Cycles" value={`${group.totalCyclesPlanned}`} tokens={tokens} />
          <ReviewRow label="Total Contribution" value={`₦${totalContribution.toLocaleString()}`} tokens={tokens} />
          <ReviewRow label="Your payout order" value="Assigned when the group activates" highlighted tokens={tokens} />
          <ReviewRow label="Payment Method" value="Chiuba Wallet" tokens={tokens} />
          <ReviewRow label="Available Balance" value={`₦${walletBalance.toLocaleString()}`} tokens={tokens} />
        </View>
      </ScrollView>

      <View className="px-5 pb-8 pt-4" style={{ backgroundColor: tokens.surface, borderTopWidth: 1, borderTopColor: tokens.border }}>
        <TouchableOpacity
          className="rounded-full py-5 items-center"
          style={{ backgroundColor: tokens.primary, opacity: joining ? 0.7 : 1 }}
          onPress={handleJoin}
          disabled={joining}
          activeOpacity={0.8}
        >
          {joining ? <ActivityIndicator color={tokens.onPrimary} /> : (
            <Text style={[typography.button, { fontSize: 18, color: tokens.onPrimary }]}>Join Group</Text>
          )}
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

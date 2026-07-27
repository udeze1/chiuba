import { useState, useEffect, useCallback } from "react";
import { View, Text, TouchableOpacity, ScrollView, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";
import { apiRequest } from "../../lib/apiClient";

type LedgerRow = { amount: number; description: string; createdAt: string };
type EmergencyFundData = {
  balance: number;
  totalContributed: number;
  totalDisbursed: number;
  contributions: LedgerRow[];
  disbursements: LedgerRow[];
};

function SectionCard({ icon, title, expanded, onToggle, children, tokens }: {
  icon: keyof typeof Ionicons.glyphMap; title: string; expanded: boolean; onToggle: () => void; children: React.ReactNode; tokens: ThemeTokens;
}) {
  return (
    <View style={{ backgroundColor: tokens.surface, borderRadius: 20, marginBottom: 16, shadowColor: "#000", shadowOpacity: 0.05, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3, overflow: "hidden" }}>
      <TouchableOpacity activeOpacity={0.7} onPress={onToggle} style={{ flexDirection: "row", alignItems: "center", padding: 20 }}>
        <Ionicons name={icon} size={20} color={tokens.primary} />
        <Text style={[typography.cardTitle, { flex: 1, color: tokens.textPrimary, marginLeft: 10 }]}>{title}</Text>
        <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={18} color={tokens.textSecondary} />
      </TouchableOpacity>
      {expanded && (
        <View style={{ borderTopWidth: 1, borderTopColor: tokens.border, paddingHorizontal: 20, paddingBottom: 20 }}>
          {children}
        </View>
      )}
    </View>
  );
}

function LedgerRowItem({ row, tokens, positive }: { row: LedgerRow; tokens: ThemeTokens; positive: boolean }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: tokens.border }}>
      <View style={{ flex: 1 }}>
        <Text style={[typography.cardTitle, { fontSize: 14, color: tokens.textPrimary }]}>{row.description}</Text>
        <Text style={[typography.secondaryBody, { marginTop: 2, color: tokens.textSecondary }]}>{new Date(row.createdAt).toDateString()}</Text>
      </View>
      <Text style={[typography.cardTitle, { fontSize: 14, color: positive ? tokens.success : tokens.warning }]}>
        {positive ? "+" : "-"}₦{row.amount.toLocaleString()}
      </Text>
    </View>
  );
}

export function EmergencyFundScreen({
  navigation,
  route,
}: RootStackScreenProps<"EmergencyFund">) {
  const { tokens } = useTheme();
  const { groupId } = route.params;
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<EmergencyFundData | null>(null);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [disbursementsExpanded, setDisbursementsExpanded] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const res = await apiRequest<EmergencyFundData>(`/groups/${groupId}/emergency-fund`);
      setData(res);
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }}>
      <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12, backgroundColor: tokens.surface, borderBottomWidth: 1, borderBottomColor: tokens.border }}>
        <TouchableOpacity onPress={() => navigation.goBack()} activeOpacity={0.7} hitSlop={8}>
          <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
        </TouchableOpacity>
        <Text style={[typography.screenTitle, { flex: 1, textAlign: "center", fontSize: 18, color: tokens.primaryDark, marginRight: 24 }]}>
          Emergency Fund
        </Text>
      </View>

      {loading ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <ActivityIndicator color={tokens.primary} size="large" />
        </View>
      ) : !data ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 20 }}>
          <Ionicons name="shield-outline" size={48} color={tokens.textSecondary} />
          <Text style={[typography.body, { color: tokens.textSecondary, marginTop: 12, textAlign: "center" }]}>
            Couldn't load this group's Emergency Fund.
          </Text>
        </View>
      ) : (
        <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 40 }}>
          <View style={{ backgroundColor: tokens.surface, alignItems: "center", paddingTop: 36, paddingBottom: 36, marginBottom: 16 }}>
            <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: tokens.card, alignItems: "center", justifyContent: "center", marginBottom: 20 }}>
              <Ionicons name="shield-outline" size={34} color={tokens.primary} />
            </View>
            <Text style={[typography.display, { fontSize: 44, lineHeight: 48, color: tokens.primaryDark, letterSpacing: -1 }]}>
              ₦{data.balance.toLocaleString()}
            </Text>
            <Text style={[typography.body, { marginTop: 8, color: tokens.textSecondary, textAlign: "center", paddingHorizontal: 24 }]}>
              3% of every contribution funds this pool automatically — it covers your group's payout if a member defaults.
            </Text>
          </View>

          <View style={{ paddingHorizontal: 20 }}>
            <View style={{ backgroundColor: tokens.surface, borderRadius: 20, padding: 20, marginBottom: 16, flexDirection: "row", shadowColor: "#000", shadowOpacity: 0.05, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}>
              <View style={{ flex: 1 }}>
                <Text style={[typography.smallLabel, { color: tokens.textSecondary }]}>TOTAL CONTRIBUTED</Text>
                <Text style={[typography.cardTitle, { fontSize: 20, color: tokens.success, marginTop: 4 }]}>₦{data.totalContributed.toLocaleString()}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[typography.smallLabel, { color: tokens.textSecondary }]}>TOTAL DISBURSED</Text>
                <Text style={[typography.cardTitle, { fontSize: 20, color: tokens.warning, marginTop: 4 }]}>₦{data.totalDisbursed.toLocaleString()}</Text>
              </View>
            </View>

            <SectionCard icon="time-outline" title={`Contributions (${data.contributions.length})`} expanded={historyExpanded} onToggle={() => setHistoryExpanded(!historyExpanded)} tokens={tokens}>
              {data.contributions.length === 0 ? (
                <Text style={[typography.body, { color: tokens.textSecondary, paddingVertical: 12 }]}>No contributions yet.</Text>
              ) : (
                data.contributions.map((row, i) => <LedgerRowItem key={i} row={row} tokens={tokens} positive />)
              )}
            </SectionCard>

            <SectionCard icon="shield-checkmark-outline" title={`Disbursements (${data.disbursements.length})`} expanded={disbursementsExpanded} onToggle={() => setDisbursementsExpanded(!disbursementsExpanded)} tokens={tokens}>
              {data.disbursements.length === 0 ? (
                <Text style={[typography.body, { color: tokens.textSecondary, paddingVertical: 12 }]}>
                  No disbursements yet — your group hasn't needed a default covered.
                </Text>
              ) : (
                data.disbursements.map((row, i) => <LedgerRowItem key={i} row={row} tokens={tokens} positive={false} />)
              )}
            </SectionCard>
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

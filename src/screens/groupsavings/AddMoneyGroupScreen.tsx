import { useState, useRef, useEffect, useCallback } from "react";
import { V1_SCOPE } from "../../lib/v1Scope";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Alert,
  ActivityIndicator,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { apiRequest, ApiError } from "../../lib/apiClient";
import { generateIdempotencyKey } from "../../lib/idempotency";
import { describeContributionOutcome, describeContributionError, contributionReceipt, mayRenewIdempotencyKey, type ContributionResponse } from "../../lib/contributionOutcome";

type MyGroup = {
  groupId: string;
  name: string;
  status: string;
  contributionAmount: number;
  frequency: string;
  currentCycle: number;
};

type ScheduleEntry = { cycle: number; dueDate: string; status: string };

// This screen pays this cycle's fixed group contribution — it is not a free
// top-up amount picker. Group contributions must exactly match
// group.contribution_amount (enforced server-side by /groups/contribute),
// so unlike a wallet deposit there's nothing for the member to choose here.
export function AddMoneyGroupScreen({
  navigation,
  route,
}: RootStackScreenProps<"AddMoneyGroup">) {
  const { tokens } = useTheme();
  const requestedGroupId = route.params?.groupId;
  // True only when the load succeeded and the requested group is not in the member's list (or no id was passed) —
  // never set on a failed load, and never replaced by another group.
  const [groupMissing, setGroupMissing] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [walletBalance, setWalletBalance] = useState(0);
  const [group, setGroup] = useState<MyGroup | null>(null);
  const [dueDate, setDueDate] = useState<string | null>(null);
  const [platformFee, setPlatformFee] = useState(0);
  const idempotencyKey = useRef(generateIdempotencyKey());
  const lastResult = useRef<"none" | "success" | "processing" | "failed-definite" | "unknown">("none");

  const loadData = useCallback(async () => {
    setLoading(true);
    // No group id was passed: nothing to pay, and no request is made.
    if (!requestedGroupId || typeof requestedGroupId !== "string") {
      setGroupMissing(true);
      setLoading(false);
      return;
    }
    setLoadError(false);
    try {
      const [balanceRes, groupsRes] = await Promise.all([
        apiRequest<{ balance: number }>("/wallet/balance"),
        apiRequest<{ groups: MyGroup[] }>("/groups/mine"),
      ]);
      // Exactly the group that was asked for — never another one.
      const activeGroup = groupsRes.groups.find(g => g.groupId === requestedGroupId) ?? null;

      let nextDueDate: string | null = null;
      let nextPlatformFee = 0;
      if (activeGroup) {
        const [scheduleRes, feeRes] = await Promise.all([
          apiRequest<{ schedule: ScheduleEntry[] }>(`/groups/${activeGroup.groupId}/schedule`),
          // Same calculateFee() the backend charges with — the preview can
          // never drift from the real charge. Fails soft to ₦0 display; the
          // backend still charges correctly either way.
          apiRequest<{ feeAmount: number }>(`/groups/contribution-fee?amount=${activeGroup.contributionAmount}`).catch(() => ({ feeAmount: 0 })),
        ]);
        const currentEntry = scheduleRes.schedule.find(s => s.cycle === activeGroup.currentCycle);
        nextDueDate = currentEntry?.dueDate ?? null;
        nextPlatformFee = feeRes.feeAmount;
      }

      // Nothing is shown until every request has succeeded, so a half-loaded screen is never drawn.
      setWalletBalance(balanceRes.balance);
      setDueDate(nextDueDate);
      setPlatformFee(nextPlatformFee);
      setGroup(activeGroup);
      setGroupMissing(activeGroup === null);
    } catch {
      // A failed load is its own state ("Couldn't load your group"), never "not in a group".
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [requestedGroupId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const contributionAmount = group?.contributionAmount ?? 0;
  const totalCharge = contributionAmount + platformFee;
  const isBalanceLow = walletBalance < totalCharge;

  async function submitContribution() {
    if (!group || submitting) return;   // a second tap while a request is in flight never sends a second request
    setSubmitting(true);
    try {
      // FI-040: the screen says "successful" only when the answer explicitly says so; a 202 "processing" answer, a replayed failure
      // and an unrecognised answer are not success (see lib/contributionOutcome.ts for the server's response contract).
      const response = await apiRequest<ContributionResponse>("/groups/contribute", {
        method: "POST",
        body: { groupId: group.groupId, amount: contributionAmount, idempotencyKey: idempotencyKey.current },
      });
      const outcome = describeContributionOutcome(response);
      if (outcome.kind === "success") {
        lastResult.current = "success";
        Alert.alert("Contribution Successful", contributionReceipt({ amount: contributionAmount, groupName: group.name, cycle: group.currentCycle, reference: outcome.reference }), [
          { text: "OK", onPress: () => navigation.goBack() },
        ]);
      } else if (outcome.kind === "processing") {
        lastResult.current = "processing";   // unknown outcome: a retry keeps the SAME idempotency key
        Alert.alert("Contribution Being Verified", [outcome.message, `Cycle: ${group.currentCycle}`, outcome.reference ? `Reference: ${outcome.reference}` : ""].filter(Boolean).join("\n"), [
          { text: "OK", onPress: () => navigation.goBack() },
        ]);
      } else {
        lastResult.current = "failed-definite";
        Alert.alert("Contribution Not Completed", [outcome.message, outcome.reference ? `Reference: ${outcome.reference}` : ""].filter(Boolean).join("\n"));
      }
    } catch (err) {
      const outcome = describeContributionError(err, err instanceof ApiError, err instanceof ApiError ? err.message : undefined);
      lastResult.current = outcome.definite ? "failed-definite" : "unknown";
      Alert.alert(outcome.kind === "failed" ? "Contribution Not Completed" : "Contribution Not Confirmed", outcome.message);
    } finally {
      setSubmitting(false);
    }
  }

  const handlePay = () => {
    if (!group) return;
    if (walletBalance < totalCharge) {
      Alert.alert(
        "Insufficient Balance",
        platformFee > 0
          ? `You need ₦${totalCharge.toLocaleString()} in your wallet (₦${contributionAmount.toLocaleString()} contribution + ₦${platformFee.toLocaleString()} platform fee). Top up your wallet first.`
          : `You need ₦${contributionAmount.toLocaleString()} in your wallet to make this contribution. Top up your wallet first.`,
        [
          { text: "Cancel", style: "cancel" },
          { text: "Top Up Wallet", onPress: () => navigation.navigate("MainTabs", { screen: "Home" }) },
        ]
      );
      return;
    }
    if (mayRenewIdempotencyKey(lastResult.current)) idempotencyKey.current = generateIdempotencyKey();   // after an unknown outcome the SAME key is kept so a retry cannot become a second contribution
    Alert.alert(
      "Confirm Contribution",
      platformFee > 0
        ? `Pay your ₦${contributionAmount.toLocaleString()} contribution to ${group.name} for cycle ${group.currentCycle}? A ₦${platformFee.toLocaleString()} platform fee applies — total ₦${totalCharge.toLocaleString()}.`
        : `Pay your ₦${contributionAmount.toLocaleString()} contribution to ${group.name} for cycle ${group.currentCycle}?`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Confirm", onPress: submitContribution },
      ]
    );
  };

  if (loading) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background, alignItems: "center", justifyContent: "center" }}>
        <ActivityIndicator color={tokens.primary} size="large" />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 20,
          paddingTop: 8,
          paddingBottom: 14,
          backgroundColor: tokens.surface,
          borderBottomWidth: 1,
          borderBottomColor: tokens.border,
        }}
      >
        <TouchableOpacity onPress={() => navigation.goBack()} activeOpacity={0.7} hitSlop={8}>
          <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
        </TouchableOpacity>
        <Text style={[typography.screenTitle, { flex: 1, textAlign: "center", fontSize: 18, color: tokens.primaryDark, marginRight: 24 }]}>
          Pay Contribution
        </Text>
      </View>

      <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 20, paddingBottom: 48 }}>
        {!group && groupMissing ? (
          <View style={{ alignItems: "center", paddingTop: 60 }}>
            <Ionicons name="people-outline" size={48} color={tokens.textSecondary} />
            <Text style={[typography.cardTitle, { color: tokens.textPrimary, marginTop: 16, textAlign: "center" }]}>
              You're no longer in this group
            </Text>
            <TouchableOpacity
              onPress={() => navigation.goBack()}
              activeOpacity={0.8}
              style={{ marginTop: 16, backgroundColor: tokens.primary, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 24 }}
            >
              <Text style={[typography.button, { color: tokens.onPrimary }]}>Go back</Text>
            </TouchableOpacity>
          </View>
        ) : loadError || !group ? (
          <View style={{ alignItems: "center", paddingTop: 60 }}>
            <Ionicons name="cloud-offline-outline" size={48} color={tokens.textSecondary} />
            <Text style={[typography.cardTitle, { color: tokens.textPrimary, marginTop: 16, textAlign: "center" }]}>
              Couldn't load your group. Check your connection and try again.
            </Text>
            <TouchableOpacity
              onPress={loadData}
              activeOpacity={0.8}
              style={{ marginTop: 16, backgroundColor: tokens.primary, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 24 }}
            >
              <Text style={[typography.button, { color: tokens.onPrimary }]}>Try again</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <View style={{ backgroundColor: tokens.primary, borderRadius: 20, padding: 20, marginBottom: 16 }}>
              <Text style={[typography.label, { color: tokens.onPrimary, opacity: 0.8 }]}>Chiuba Wallet Balance</Text>
              <Text style={[typography.display, { fontSize: 36, lineHeight: 40, color: tokens.onPrimary, marginTop: 4 }]}>
                ₦{walletBalance.toLocaleString()}
              </Text>
              <View style={{ flexDirection: "row", alignItems: "center", marginTop: 10 }}>
                <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, backgroundColor: isBalanceLow ? `${tokens.warning}33` : `${tokens.onPrimary}33` }}>
                  <Text style={[typography.smallLabel, { fontSize: 12, color: isBalanceLow ? tokens.warning : tokens.onPrimary }]}>
                    {isBalanceLow ? "⚠ Insufficient for this contribution" : "✓ Sufficient balance"}
                  </Text>
                </View>
              </View>
            </View>

            <View
              style={{
                backgroundColor: tokens.card,
                borderRadius: 16,
                padding: 18,
                marginBottom: 24,
                borderWidth: 1,
                borderColor: tokens.border,
              }}
            >
              <Text style={[typography.caption, { color: tokens.textSecondary }]}>{group.name} — Cycle {group.currentCycle}</Text>
              <Text style={[typography.display, { fontSize: 32, color: tokens.primaryDark, marginTop: 4 }]}>
                ₦{contributionAmount.toLocaleString()}
              </Text>
              {dueDate && (
                <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 6 }]}>
                  Due {new Date(dueDate).toDateString()}
                </Text>
              )}
              {platformFee > 0 && (
                <View style={{ marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: tokens.border }}>
                  <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                    <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>Contribution</Text>
                    <Text style={[typography.secondaryBody, { color: tokens.textPrimary }]}>₦{contributionAmount.toLocaleString()}</Text>
                  </View>
                  <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 6 }}>
                    <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>Platform fee</Text>
                    <Text style={[typography.secondaryBody, { color: tokens.textPrimary }]}>₦{platformFee.toLocaleString()}</Text>
                  </View>
                  <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 8 }}>
                    <Text style={[typography.cardTitle, { fontSize: 15, color: tokens.primaryDark }]}>Total</Text>
                    <Text style={[typography.cardTitle, { fontSize: 15, color: tokens.primaryDark }]}>₦{totalCharge.toLocaleString()}</Text>
                  </View>
                </View>
              )}
            </View>

            <TouchableOpacity
              activeOpacity={0.8}
              onPress={handlePay}
              disabled={submitting}
              style={{
                backgroundColor: tokens.primary,
                borderRadius: 18,
                paddingVertical: 17,
                alignItems: "center",
                marginBottom: 16,
                opacity: submitting ? 0.7 : 1,
              }}
            >
              {submitting ? (
                <ActivityIndicator color={tokens.onPrimary} />
              ) : (
                <Text style={[typography.button, { fontSize: 17, color: tokens.onPrimary }]}>
                  Pay ₦{totalCharge.toLocaleString()}
                </Text>
              )}
            </TouchableOpacity>

            {V1_SCOPE.emergencyFund && (
              <Text style={[typography.caption, { textAlign: "center", lineHeight: 18, color: tokens.textSecondary }]}>
                3% of every contribution funds the group's Emergency Fund, which covers payout
                shortfalls if another member defaults.
              </Text>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

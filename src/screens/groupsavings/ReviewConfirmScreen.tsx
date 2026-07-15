import { View, Text, TouchableOpacity, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { AVAILABLE_GROUPS, WALLET_BALANCE } from "../../data/groupSavingsData";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";

function ReviewRow({
  label,
  value,
  highlighted,
  tokens,
}: {
  label: string;
  value: string;
  highlighted?: boolean;
  tokens: ThemeTokens;
}) {
  return (
    <View className="flex-row items-center justify-between py-4" style={{ borderBottomWidth: 1, borderBottomColor: tokens.border }}>
      <Text style={[typography.body, { color: tokens.textSecondary }]}>{label}</Text>
      <Text
        style={[typography.cardTitle, { color: highlighted ? tokens.primaryDark : tokens.textPrimary }]}
      >
        {value}
      </Text>
    </View>
  );
}

export function ReviewConfirmScreen({
  navigation,
  route,
}: RootStackScreenProps<"ReviewConfirm">) {
  const { tokens } = useTheme();
  const { groupId, payoutSlot } = route.params;
  const group = AVAILABLE_GROUPS.find((g) => g.id === groupId)!;
  const totalContribution = group.contribution * group.duration;

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="px-5 pt-4 pb-4" style={{ backgroundColor: tokens.surface, borderBottomWidth: 1, borderBottomColor: tokens.border }}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          className="flex-row items-center"
        >
          <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
          <Text style={[typography.screenTitle, { marginLeft: 16, color: tokens.textPrimary }]}>
            Review & Confirm
          </Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 24 }}
      >
        <View className="px-5 pt-8 items-center">
          <Text style={[typography.display, { fontSize: 36, lineHeight: 40, color: tokens.textPrimary }]}>
            ₦{group.contribution.toLocaleString()}
          </Text>
          <Text style={[typography.body, { marginTop: 4, color: tokens.textSecondary }]}>per week</Text>
        </View>

        <View
          className="mx-5 mt-8 rounded-2xl p-5"
          style={{
            backgroundColor: tokens.surface,
            shadowColor: "#000",
            shadowOpacity: 0.06,
            shadowRadius: 12,
            shadowOffset: { width: 0, height: 3 },
            elevation: 3,
          }}
        >
          <ReviewRow label="Group" value={group.name} tokens={tokens} />
          <ReviewRow
            label="Duration"
            value={`${group.duration} weeks`}
            tokens={tokens}
          />
          <ReviewRow
            label="Total Contribution"
            value={`₦${totalContribution.toLocaleString()}`}
            tokens={tokens}
          />
          <ReviewRow label="Payout Slot" value={`Week ${payoutSlot}`} tokens={tokens} />
          <ReviewRow
            label="Expected Payout"
            value={`₦${totalContribution.toLocaleString()} on Mar 31`}
            highlighted
            tokens={tokens}
          />
          <ReviewRow label="Payment Method" value="Chiuba Wallet" tokens={tokens} />
          <ReviewRow
            label="Available Balance"
            value={`₦${WALLET_BALANCE.toLocaleString()}`}
            tokens={tokens}
          />
        </View>
      </ScrollView>

      <View className="px-5 pb-8 pt-4" style={{ backgroundColor: tokens.surface, borderTopWidth: 1, borderTopColor: tokens.border }}>
        <TouchableOpacity
          className="rounded-full py-5 items-center"
          style={{
            backgroundColor: tokens.primary,
            shadowColor: tokens.primary,
            shadowOpacity: 0.4,
            shadowRadius: 10,
            shadowOffset: { width: 0, height: 4 },
            elevation: 6,
          }}
          onPress={() =>
            navigation.navigate("JoinSuccess", {
              groupId,
              position: payoutSlot,
              expectedPayout: `₦${totalContribution.toLocaleString()}`,
              payoutDate: "Mar 31, 2026",
              firstDebit: "Feb 15, 2026",
            })
          }
          activeOpacity={0.8}
        >
          <Text style={[typography.button, { fontSize: 18, color: tokens.onPrimary }]}>
            Join Group
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

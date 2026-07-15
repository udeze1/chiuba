import { useState } from "react";
import { View, Text, TouchableOpacity, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { AVAILABLE_GROUPS, WALLET_BALANCE } from "../../data/groupSavingsData";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";

function SummaryRow({
  label,
  value,
  tokens,
}: {
  label: string;
  value: string;
  bold?: boolean;
  tokens: ThemeTokens;
}) {
  return (
    <View className="flex-row items-center justify-between py-2.5">
      <Text style={[typography.body, { color: tokens.textSecondary }]}>{label}</Text>
      <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>
        {value}
      </Text>
    </View>
  );
}

function Checkbox({ checked, tokens }: { checked: boolean; tokens: ThemeTokens }) {
  return (
    <View
      className="h-6 w-6 rounded-lg items-center justify-center mt-0.5"
      style={{
        backgroundColor: checked ? tokens.primary : tokens.surface,
        borderWidth: checked ? 0 : 2,
        borderColor: tokens.border,
      }}
    >
      {checked && <Ionicons name="checkmark" size={16} color={tokens.onPrimary} />}
    </View>
  );
}

export function JoinGroupScreen({
  navigation,
  route,
}: RootStackScreenProps<"JoinGroup">) {
  const { tokens } = useTheme();
  const { groupId } = route.params;
  const group = AVAILABLE_GROUPS.find((g) => g.id === groupId)!;

  const [authorizeDebit, setAuthorizeDebit] = useState(false);
  const [agreeTerms, setAgreeTerms] = useState(false);

  const payoutSlot = 8;
  const totalContribution = group.contribution * group.duration;
  const canContinue = authorizeDebit && agreeTerms;

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="px-5 pt-4 pb-4 flex-row items-center justify-between" style={{ backgroundColor: tokens.surface, borderBottomWidth: 1, borderBottomColor: tokens.border }}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          className="flex-row items-center"
        >
          <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
          <Text style={[typography.screenTitle, { marginLeft: 16, color: tokens.textPrimary }]}>
            Join Group
          </Text>
        </TouchableOpacity>
        <TouchableOpacity>
          <Ionicons name="share-outline" size={22} color={tokens.textPrimary} />
        </TouchableOpacity>
      </View>

      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 24 }}
      >
        <View className="px-5 pt-5">
          <View
            className="rounded-2xl p-5"
            style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}
          >
            <View className="flex-row items-center mb-4">
              <View className="h-12 w-12 rounded-xl items-center justify-center mr-3" style={{ backgroundColor: tokens.surface }}>
                <Ionicons name="people" size={22} color={tokens.primary} />
              </View>
              <View>
                <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>
                  {group.name}
                </Text>
                <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>{group.location}</Text>
              </View>
            </View>

            <View className="h-px mb-2" style={{ backgroundColor: tokens.border }} />

            <SummaryRow
              label="Your contribution"
              value={`₦${group.contribution.toLocaleString()} / ${group.frequency}`}
              bold
              tokens={tokens}
            />
            <SummaryRow label="Start date" value={group.startDate} tokens={tokens} />
            <SummaryRow
              label="Duration"
              value={`${group.duration} weeks`}
              tokens={tokens}
            />
            <SummaryRow
              label="Total contribution"
              value={`₦${totalContribution.toLocaleString()}`}
              bold
              tokens={tokens}
            />
            <SummaryRow
              label="Your payout slot"
              value={`Week ${payoutSlot}`}
              tokens={tokens}
            />
            <SummaryRow
              label="You'll receive"
              value={`₦${totalContribution.toLocaleString()} on Mar 31`}
              bold
              tokens={tokens}
            />
          </View>

          <View
            className="flex-row items-center justify-between rounded-2xl p-5 mt-4"
            style={{ backgroundColor: tokens.background, borderWidth: 1, borderColor: tokens.border }}
          >
            <View className="flex-row items-center">
              <View className="h-12 w-12 rounded-xl items-center justify-center mr-3" style={{ backgroundColor: tokens.card }}>
                <Ionicons name="wallet" size={22} color={tokens.primary} />
              </View>
              <View>
                <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>
                  Your Chiuba Wallet
                </Text>
                <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>
                  Available balance
                </Text>
              </View>
            </View>
            <Text style={[typography.screenTitle, { color: tokens.textPrimary }]}>
              ₦{WALLET_BALANCE.toLocaleString()}
            </Text>
          </View>

          <View
            className="rounded-2xl p-5 mt-4"
            style={{
              backgroundColor: tokens.surface,
              shadowColor: "#000",
              shadowOpacity: 0.06,
              shadowRadius: 12,
              shadowOffset: { width: 0, height: 3 },
              elevation: 3,
            }}
          >
            <Text style={[typography.cardTitle, { marginBottom: 8, color: tokens.textPrimary }]}>
              Authorize auto-debit
            </Text>
            <Text style={[typography.body, { marginBottom: 20, lineHeight: 20, color: tokens.textSecondary }]}>
              ₦{group.contribution.toLocaleString()} will be automatically
              debited from your Chiuba wallet every {group.frequency}.
            </Text>

            <TouchableOpacity
              className="flex-row items-start mb-4"
              onPress={() => setAuthorizeDebit(!authorizeDebit)}
              activeOpacity={0.7}
            >
              <Checkbox checked={authorizeDebit} tokens={tokens} />
              <Text style={[typography.body, { marginLeft: 12, flex: 1, color: tokens.textPrimary }]}>
                I authorize Chiuba to debit me weekly
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              className="flex-row items-start"
              onPress={() => setAgreeTerms(!agreeTerms)}
              activeOpacity={0.7}
            >
              <Checkbox checked={agreeTerms} tokens={tokens} />
              <Text style={[typography.body, { marginLeft: 12, flex: 1, color: tokens.textPrimary }]}>
                I agree to the Group Saving terms and conditions
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>

      <View className="px-5 pb-8 pt-4" style={{ backgroundColor: tokens.surface, borderTopWidth: 1, borderTopColor: tokens.border }}>
        <TouchableOpacity
          className="rounded-full py-5 items-center"
          style={{
            backgroundColor: canContinue ? tokens.primary : tokens.disabled,
            ...(canContinue
              ? {
                  shadowColor: tokens.primary,
                  shadowOpacity: 0.4,
                  shadowRadius: 10,
                  shadowOffset: { width: 0, height: 4 },
                  elevation: 6,
                }
              : {}),
          }}
          onPress={() => {
            if (canContinue) {
              navigation.navigate("ReviewConfirm", { groupId, payoutSlot });
            }
          }}
          activeOpacity={canContinue ? 0.8 : 1}
        >
          <Text
            style={[typography.button, { fontSize: 18, color: canContinue ? tokens.onPrimary : tokens.textSecondary }]}
          >
            Continue
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

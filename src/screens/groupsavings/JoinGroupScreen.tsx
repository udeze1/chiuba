import { useState } from "react";
import { View, Text, TouchableOpacity, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { AVAILABLE_GROUPS, WALLET_BALANCE } from "../../data/groupSavingsData";
import type { RootStackScreenProps } from "../../navigation/types";

function SummaryRow({
  label,
  value,
  bold,
}: {
  label: string;
  value: string;
  bold?: boolean;
}) {
  return (
    <View className="flex-row items-center justify-between py-2.5">
      <Text className="text-base text-gray-500">{label}</Text>
      <Text
        className={`text-base ${bold ? "font-bold text-gray-900" : "font-bold text-gray-900"}`}
      >
        {value}
      </Text>
    </View>
  );
}

export function JoinGroupScreen({
  navigation,
  route,
}: RootStackScreenProps<"JoinGroup">) {
  const { groupId } = route.params;
  const group = AVAILABLE_GROUPS.find((g) => g.id === groupId)!;

  const [authorizeDebit, setAuthorizeDebit] = useState(false);
  const [agreeTerms, setAgreeTerms] = useState(false);

  const payoutSlot = 8;
  const totalContribution = group.contribution * group.duration;
  const canContinue = authorizeDebit && agreeTerms;

  return (
    <SafeAreaView className="flex-1 bg-gray-50">
      <View className="bg-white px-5 pt-4 pb-4 border-b border-gray-100 flex-row items-center justify-between">
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          className="flex-row items-center"
        >
          <Ionicons name="arrow-back" size={26} color="#111" />
          <Text className="text-xl font-bold text-gray-900 ml-4">
            Join Group
          </Text>
        </TouchableOpacity>
        <TouchableOpacity>
          <Ionicons name="share-outline" size={22} color="#111" />
        </TouchableOpacity>
      </View>

      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 24 }}
      >
        <View className="px-5 pt-5">
          <View
            className="bg-green-50 rounded-2xl p-5 border border-green-100"
          >
            <View className="flex-row items-center mb-4">
              <View className="h-12 w-12 rounded-xl bg-green-50 items-center justify-center mr-3">
                <Ionicons name="people" size={22} color="#07B33B" />
              </View>
              <View>
                <Text className="text-base font-bold text-gray-900">
                  {group.name}
                </Text>
                <Text className="text-sm text-gray-500">{group.location}</Text>
              </View>
            </View>

            <View className="h-px bg-gray-200 mb-2" />

            <SummaryRow
              label="Your contribution"
              value={`₦${group.contribution.toLocaleString()} / ${group.frequency}`}
              bold
            />
            <SummaryRow label="Start date" value={group.startDate} />
            <SummaryRow
              label="Duration"
              value={`${group.duration} weeks`}
            />
            <SummaryRow
              label="Total contribution"
              value={`₦${totalContribution.toLocaleString()}`}
              bold
            />
            <SummaryRow
              label="Your payout slot"
              value={`Week ${payoutSlot}`}
            />
            <SummaryRow
              label="You'll receive"
              value={`₦${totalContribution.toLocaleString()} on Mar 31`}
              bold
            />
          </View>

          <View
            className="flex-row items-center justify-between bg-gray-50 rounded-2xl p-5 mt-4 border border-gray-100"
          >
            <View className="flex-row items-center">
              <View className="h-12 w-12 rounded-xl bg-green-50 items-center justify-center mr-3">
                <Ionicons name="wallet" size={22} color="#07B33B" />
              </View>
              <View>
                <Text className="text-base font-bold text-gray-900">
                  Your Chiuba Wallet
                </Text>
                <Text className="text-sm text-gray-500">
                  Available balance
                </Text>
              </View>
            </View>
            <Text className="text-xl font-bold text-gray-900">
              ₦{WALLET_BALANCE.toLocaleString()}
            </Text>
          </View>

          <View
            className="bg-white rounded-2xl p-5 mt-4"
            style={{
              shadowColor: "#000",
              shadowOpacity: 0.06,
              shadowRadius: 12,
              shadowOffset: { width: 0, height: 3 },
              elevation: 3,
            }}
          >
            <Text className="text-base font-bold text-gray-900 mb-2">
              Authorize auto-debit
            </Text>
            <Text className="text-base text-gray-500 mb-5 leading-5">
              ₦{group.contribution.toLocaleString()} will be automatically
              debited from your Chiuba wallet every {group.frequency}.
            </Text>

            <TouchableOpacity
              className="flex-row items-start mb-4"
              onPress={() => setAuthorizeDebit(!authorizeDebit)}
              activeOpacity={0.7}
            >
              <View
                className={`h-6 w-6 rounded-lg items-center justify-center mt-0.5 ${
                  authorizeDebit
                    ? "bg-green-500"
                    : "border-2 border-gray-300 bg-white"
                }`}
              >
                {authorizeDebit && (
                  <Ionicons name="checkmark" size={16} color="#fff" />
                )}
              </View>
              <Text className="text-base text-gray-700 font-medium ml-3 flex-1">
                I authorize Chiuba to debit me weekly
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              className="flex-row items-start"
              onPress={() => setAgreeTerms(!agreeTerms)}
              activeOpacity={0.7}
            >
              <View
                className={`h-6 w-6 rounded-lg items-center justify-center mt-0.5 ${
                  agreeTerms
                    ? "bg-green-500"
                    : "border-2 border-gray-300 bg-white"
                }`}
              >
                {agreeTerms && (
                  <Ionicons name="checkmark" size={16} color="#fff" />
                )}
              </View>
              <Text className="text-base text-gray-700 font-medium ml-3 flex-1">
                I agree to the Group Saving terms and conditions
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>

      <View className="px-5 pb-8 pt-4 bg-white border-t border-gray-100">
        <TouchableOpacity
          className={`rounded-2xl py-5 items-center ${
            canContinue ? "bg-green-500" : "bg-gray-200"
          }`}
          style={
            canContinue
              ? {
                  shadowColor: "#07B33B",
                  shadowOpacity: 0.4,
                  shadowRadius: 10,
                  shadowOffset: { width: 0, height: 4 },
                  elevation: 6,
                }
              : undefined
          }
          onPress={() => {
            if (canContinue) {
              navigation.navigate("ReviewConfirm", { groupId, payoutSlot });
            }
          }}
          activeOpacity={canContinue ? 0.8 : 1}
        >
          <Text
            className={`text-lg font-bold ${
              canContinue ? "text-white" : "text-gray-400"
            }`}
          >
            Continue
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

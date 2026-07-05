import { View, Text, TouchableOpacity, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { AVAILABLE_GROUPS, WALLET_BALANCE } from "../../data/groupSavingsData";
import type { RootStackScreenProps } from "../../navigation/types";

function ReviewRow({
  label,
  value,
  highlighted,
}: {
  label: string;
  value: string;
  highlighted?: boolean;
}) {
  return (
    <View className="flex-row items-center justify-between py-4 border-b border-gray-100">
      <Text className="text-base text-gray-500">{label}</Text>
      <Text
        className={`text-base font-bold ${highlighted ? "text-green-600" : "text-gray-900"}`}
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
  const { groupId, payoutSlot } = route.params;
  const group = AVAILABLE_GROUPS.find((g) => g.id === groupId)!;
  const totalContribution = group.contribution * group.duration;

  return (
    <SafeAreaView className="flex-1 bg-gray-50">
      <View className="bg-white px-5 pt-4 pb-4 border-b border-gray-100">
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          className="flex-row items-center"
        >
          <Ionicons name="arrow-back" size={26} color="#111" />
          <Text className="text-xl font-bold text-gray-900 ml-4">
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
          <Text className="text-4xl font-bold text-gray-900">
            ₦{group.contribution.toLocaleString()}
          </Text>
          <Text className="text-base text-gray-500 mt-1 font-medium">per week</Text>
        </View>

        <View
          className="mx-5 mt-8 bg-white rounded-2xl p-5"
          style={{
            shadowColor: "#000",
            shadowOpacity: 0.06,
            shadowRadius: 12,
            shadowOffset: { width: 0, height: 3 },
            elevation: 3,
          }}
        >
          <ReviewRow label="Group" value={group.name} />
          <ReviewRow
            label="Duration"
            value={`${group.duration} weeks`}
          />
          <ReviewRow
            label="Total Contribution"
            value={`₦${totalContribution.toLocaleString()}`}
          />
          <ReviewRow label="Payout Slot" value={`Week ${payoutSlot}`} />
          <ReviewRow
            label="Expected Payout"
            value={`₦${totalContribution.toLocaleString()} on Mar 31`}
            highlighted
          />
          <ReviewRow label="Payment Method" value="Chiuba Wallet" />
          <ReviewRow
            label="Available Balance"
            value={`₦${WALLET_BALANCE.toLocaleString()}`}
          />
        </View>
      </ScrollView>

      <View className="px-5 pb-8 pt-4 bg-white border-t border-gray-100">
        <TouchableOpacity
          className="bg-green-500 rounded-2xl py-5 items-center"
          style={{
            shadowColor: "#07B33B",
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
          <Text className="text-white text-lg font-bold">
            Join Group
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

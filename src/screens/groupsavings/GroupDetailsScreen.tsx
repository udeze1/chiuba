import { View, Text, TouchableOpacity, ScrollView, FlatList } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { AVAILABLE_GROUPS } from "../../data/groupSavingsData";
import type { RootStackScreenProps } from "../../navigation/types";

function DetailRow({
  icon,
  label,
  value,
  valueColor,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
  valueColor?: string;
}) {
  return (
    <View className="flex-row items-center justify-between py-4 border-b border-gray-100">
      <View className="flex-row items-center">
        <Ionicons name={icon} size={20} color="#07B33B" />
        <Text className="text-base text-gray-500 ml-3">{label}</Text>
      </View>
      <Text
        className="text-base font-bold"
        style={{ color: valueColor || "#111" }}
      >
        {value}
      </Text>
    </View>
  );
}

export function GroupDetailsScreen({
  navigation,
  route,
}: RootStackScreenProps<"GroupDetails">) {
  const { groupId } = route.params;
  const group = AVAILABLE_GROUPS.find((g) => g.id === groupId);

  if (!group) {
    return (
      <SafeAreaView className="flex-1 bg-gray-50 items-center justify-center">
        <Ionicons name="alert-circle-outline" size={48} color="#D1D5DB" />
        <Text className="text-lg font-bold text-gray-400 mt-4">
          Group not found
        </Text>
      </SafeAreaView>
    );
  }

  const spotsLeft = group.totalMembers - group.currentMembers;

  return (
    <SafeAreaView className="flex-1 bg-gray-50">
      <View className="bg-white px-5 pt-4 pb-4 border-b border-gray-100 flex-row items-center justify-between">
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          className="flex-row items-center"
        >
          <Ionicons name="arrow-back" size={26} color="#111" />
          <Text
            className="text-xl font-bold text-gray-900 ml-4"
            numberOfLines={1}
            style={{ maxWidth: 240 }}
          >
            {group.name}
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
        <View
          className="mx-5 mt-4 bg-white rounded-2xl p-5"
          style={{
            shadowColor: "#000",
            shadowOpacity: 0.06,
            shadowRadius: 12,
            shadowOffset: { width: 0, height: 3 },
            elevation: 3,
          }}
        >
          <DetailRow
            icon="location-outline"
            label="Location"
            value={group.location}
          />
          <DetailRow
            icon="cash-outline"
            label="Contribution"
            value={`₦${group.contribution.toLocaleString()} / ${group.frequency}`}
          />
          <DetailRow
            icon="people-outline"
            label="Members"
            value={`${group.currentMembers}/${group.totalMembers} members (${spotsLeft} spot${spotsLeft > 1 ? "s" : ""} left)`}
          />
          <DetailRow
            icon="calendar-outline"
            label="Start date"
            value={group.startDate}
          />
          <DetailRow
            icon="time-outline"
            label="Duration"
            value={`${group.duration} weeks`}
          />
          <DetailRow
            icon="sync-outline"
            label="Type"
            value={group.type}
          />
          <DetailRow
            icon="star"
            label="Group rating"
            value={`${group.rating} / 5 (${group.reviewCount} reviews)`}
          />
        </View>

        <View
          className="mx-5 mt-4 bg-white rounded-2xl p-5"
          style={{
            shadowColor: "#000",
            shadowOpacity: 0.06,
            shadowRadius: 12,
            shadowOffset: { width: 0, height: 3 },
            elevation: 3,
          }}
        >
          <View className="flex-row items-center justify-between mb-4">
            <Text className="text-lg font-bold text-gray-900">
              Members ({group.currentMembers}/{group.totalMembers})
            </Text>
            <TouchableOpacity>
              <Text className="text-sm font-bold text-green-500">
                View all
              </Text>
            </TouchableOpacity>
          </View>

          {group.members.slice(0, 4).map((member, index) => (
            <View
              key={member.id}
              className={`flex-row items-center py-3 ${
                index < Math.min(group.members.length, 4) - 1
                  ? "border-b border-gray-100"
                  : ""
              }`}
            >
              <View className="h-12 w-12 rounded-full bg-green-50 items-center justify-center mr-3">
                <Text className="text-sm font-bold text-green-600">
                  {member.initials}
                </Text>
              </View>
              <View className="flex-1">
                <Text className="text-lg font-bold text-gray-900">
                  {member.name}
                </Text>
                <Text className="text-sm text-gray-500 mt-0.5">
                  {member.cyclesCompleted} cycle
                  {member.cyclesCompleted > 1 ? "s" : ""} completed
                </Text>
              </View>
              <View className="flex-row items-center">
                <Text className="text-base font-bold text-gray-900 mr-1">
                  {member.rating}
                </Text>
                <Ionicons name="star" size={16} color="#FFC107" />
              </View>
            </View>
          ))}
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
          onPress={() => navigation.navigate("JoinGroup", { groupId })}
          activeOpacity={0.8}
        >
          <Text className="text-white text-lg font-bold">
            Join this group
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

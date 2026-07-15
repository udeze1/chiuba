import { View, Text, TouchableOpacity, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { AVAILABLE_GROUPS } from "../../data/groupSavingsData";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";

function DetailRow({
  icon,
  label,
  value,
  valueColor,
  tokens,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
  valueColor?: string;
  tokens: ThemeTokens;
}) {
  return (
    <View className="flex-row items-center justify-between py-4" style={{ borderBottomWidth: 1, borderBottomColor: tokens.border }}>
      <View className="flex-row items-center">
        <Ionicons name={icon} size={20} color={tokens.primary} />
        <Text style={[typography.body, { marginLeft: 12, color: tokens.textSecondary }]}>{label}</Text>
      </View>
      <Text
        style={[typography.cardTitle, { color: valueColor || tokens.textPrimary }]}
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
  const { tokens } = useTheme();
  const { groupId } = route.params;
  const group = AVAILABLE_GROUPS.find((g) => g.id === groupId);

  if (!group) {
    return (
      <SafeAreaView className="flex-1 items-center justify-center" style={{ backgroundColor: tokens.background }}>
        <Ionicons name="alert-circle-outline" size={48} color={tokens.disabled} />
        <Text style={[typography.sectionTitle, { marginTop: 16, color: tokens.textSecondary }]}>
          Group not found
        </Text>
      </SafeAreaView>
    );
  }

  const spotsLeft = group.totalMembers - group.currentMembers;

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="px-5 pt-4 pb-4 flex-row items-center justify-between" style={{ backgroundColor: tokens.surface, borderBottomWidth: 1, borderBottomColor: tokens.border }}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          className="flex-row items-center"
        >
          <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
          <Text
            numberOfLines={1}
            style={[typography.screenTitle, { marginLeft: 16, maxWidth: 240, color: tokens.textPrimary }]}
          >
            {group.name}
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
        <View
          className="mx-5 mt-4 rounded-2xl p-5"
          style={{
            backgroundColor: tokens.surface,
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
            tokens={tokens}
          />
          <DetailRow
            icon="cash-outline"
            label="Contribution"
            value={`₦${group.contribution.toLocaleString()} / ${group.frequency}`}
            tokens={tokens}
          />
          <DetailRow
            icon="people-outline"
            label="Members"
            value={`${group.currentMembers}/${group.totalMembers} members (${spotsLeft} spot${spotsLeft > 1 ? "s" : ""} left)`}
            tokens={tokens}
          />
          <DetailRow
            icon="calendar-outline"
            label="Start date"
            value={group.startDate}
            tokens={tokens}
          />
          <DetailRow
            icon="time-outline"
            label="Duration"
            value={`${group.duration} weeks`}
            tokens={tokens}
          />
          <DetailRow
            icon="sync-outline"
            label="Type"
            value={group.type}
            tokens={tokens}
          />
          <DetailRow
            icon="star"
            label="Group rating"
            value={`${group.rating} / 5 (${group.reviewCount} reviews)`}
            tokens={tokens}
          />
        </View>

        <View
          className="mx-5 mt-4 rounded-2xl p-5"
          style={{
            backgroundColor: tokens.surface,
            shadowColor: "#000",
            shadowOpacity: 0.06,
            shadowRadius: 12,
            shadowOffset: { width: 0, height: 3 },
            elevation: 3,
          }}
        >
          <View className="flex-row items-center justify-between mb-4">
            <Text style={[typography.sectionTitle, { color: tokens.textPrimary }]}>
              Members ({group.currentMembers}/{group.totalMembers})
            </Text>
            <TouchableOpacity>
              <Text style={[typography.label, { color: tokens.primary }]}>
                View all
              </Text>
            </TouchableOpacity>
          </View>

          {group.members.slice(0, 4).map((member, index) => (
            <View
              key={member.id}
              className="flex-row items-center py-3"
              style={
                index < Math.min(group.members.length, 4) - 1
                  ? { borderBottomWidth: 1, borderBottomColor: tokens.border }
                  : undefined
              }
            >
              <View className="h-12 w-12 rounded-full items-center justify-center mr-3" style={{ backgroundColor: tokens.card }}>
                <Text style={[typography.label, { color: tokens.primaryDark }]}>
                  {member.initials}
                </Text>
              </View>
              <View className="flex-1">
                <Text style={[typography.screenTitle, { color: tokens.textPrimary }]}>
                  {member.name}
                </Text>
                <Text style={[typography.secondaryBody, { marginTop: 2, color: tokens.textSecondary }]}>
                  {member.cyclesCompleted} cycle
                  {member.cyclesCompleted > 1 ? "s" : ""} completed
                </Text>
              </View>
              <View className="flex-row items-center">
                <Text style={[typography.cardTitle, { marginRight: 4, color: tokens.textPrimary }]}>
                  {member.rating}
                </Text>
                {/* Rating stars stay gold regardless of theme — a fixed rating
                    convention, not a brand accent (a "black" or "white" star
                    wouldn't read as a rating). */}
                <Ionicons name="star" size={16} color="#FFC107" />
              </View>
            </View>
          ))}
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
          onPress={() => navigation.navigate("JoinGroup", { groupId })}
          activeOpacity={0.8}
        >
          <Text style={[typography.button, { fontSize: 18, color: tokens.onPrimary }]}>
            Join this group
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

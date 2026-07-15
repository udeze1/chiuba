import { useState, useCallback } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  FlatList,
  RefreshControl,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { AVAILABLE_GROUPS, FILTER_CHIPS } from "../../data/groupSavingsData";
import type { SavingsGroup } from "../../data/groupSavingsData";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";

function GroupCard({
  group,
  onViewDetails,
  tokens,
}: {
  group: SavingsGroup;
  onViewDetails: () => void;
  tokens: ThemeTokens;
}) {
  const spotsLeft = group.totalMembers - group.currentMembers;

  return (
    <View
      className="rounded-2xl p-5 mb-4"
      style={{
        backgroundColor: tokens.surface,
        shadowColor: "#000",
        shadowOpacity: 0.06,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 3 },
        elevation: 3,
      }}
    >
      <View className="flex-row items-start mb-3">
        <View className="h-3 w-3 rounded-full mt-2 mr-3" style={{ backgroundColor: tokens.primary }} />
        <View className="flex-1">
          <Text style={[typography.screenTitle, { color: tokens.textPrimary }]}>{group.name}</Text>
          <Text style={[typography.body, { marginTop: 2, color: tokens.textSecondary }]}>{group.location}</Text>
        </View>
      </View>

      <Text style={[typography.display, { fontSize: 24, lineHeight: 29, marginBottom: 12, color: tokens.textPrimary }]}>
        ₦{group.contribution.toLocaleString()}{" "}
        <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>
          / {group.frequency}
        </Text>
      </Text>

      <View className="flex-row items-center mb-3">
        <Text style={[typography.body, { color: tokens.textSecondary }]}>
          {group.currentMembers}/{group.totalMembers} members
        </Text>
        {spotsLeft > 0 && (
          <View className="rounded-full px-4 py-1.5 ml-3" style={{ backgroundColor: tokens.card }}>
            <Text style={[typography.label, { color: tokens.primaryDark }]}>
              {spotsLeft} spot{spotsLeft > 1 ? "s" : ""} left
            </Text>
          </View>
        )}
      </View>

      <View className="flex-row items-center">
        <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>{group.type}</Text>
        <View className="h-1 w-1 rounded-full mx-2" style={{ backgroundColor: tokens.disabled }} />
        <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>
          Starts {group.startDate}
        </Text>
      </View>

      <TouchableOpacity
        className="flex-row items-center justify-center mt-4 py-3.5 rounded-full"
        style={{ borderWidth: 2, borderColor: tokens.primary }}
        onPress={onViewDetails}
        activeOpacity={0.7}
      >
        <Text style={[typography.button, { marginRight: 4, color: tokens.primary }]}>
          View Details
        </Text>
        <Ionicons name="chevron-forward" size={18} color={tokens.primary} />
      </TouchableOpacity>
    </View>
  );
}

function EmptyState({ tokens }: { tokens: ThemeTokens }) {
  return (
    <View className="flex-1 items-center justify-center py-20">
      <Ionicons name="search-outline" size={48} color={tokens.disabled} />
      <Text style={[typography.sectionTitle, { marginTop: 16, color: tokens.textSecondary }]}>
        No groups found
      </Text>
      <Text style={[typography.body, { marginTop: 4, color: tokens.textSecondary }]}>
        Try adjusting your search or filters
      </Text>
    </View>
  );
}

export function AvailableGroupsScreen({
  navigation,
}: RootStackScreenProps<"AvailableGroups">) {
  const { tokens } = useTheme();
  const [search, setSearch] = useState("");
  const [activeFilter, setActiveFilter] = useState("Near Me");
  const [refreshing, setRefreshing] = useState(false);

  const filtered = AVAILABLE_GROUPS.filter(
    (g) =>
      g.name.toLowerCase().includes(search.toLowerCase()) ||
      g.location.toLowerCase().includes(search.toLowerCase())
  );

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    setTimeout(() => setRefreshing(false), 1000);
  }, []);

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="px-5 pt-4 pb-4" style={{ backgroundColor: tokens.surface, borderBottomWidth: 1, borderBottomColor: tokens.border }}>
        <View className="flex-row items-center justify-between mb-4">
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            className="flex-row items-center"
          >
            <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
            <Text style={[typography.screenTitle, { marginLeft: 16, color: tokens.textPrimary }]}>
              Available Groups
            </Text>
          </TouchableOpacity>
          <TouchableOpacity>
            <Ionicons name="funnel-outline" size={22} color={tokens.textPrimary} />
          </TouchableOpacity>
        </View>

        <View className="flex-row items-center rounded-2xl px-5 py-4" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}>
          <Ionicons name="search" size={22} color={tokens.textSecondary} />
          <TextInput
            className="flex-1"
            style={[typography.body, { marginLeft: 12, color: tokens.textPrimary }]}
            placeholder="Search by location, amount..."
            placeholderTextColor={tokens.textSecondary}
            value={search}
            onChangeText={setSearch}
          />
        </View>

        <FlatList
          horizontal
          data={FILTER_CHIPS}
          keyExtractor={(item) => item}
          showsHorizontalScrollIndicator={false}
          className="mt-3"
          contentContainerStyle={{ gap: 8 }}
          renderItem={({ item }) => {
            const active = activeFilter === item;
            return (
              <TouchableOpacity
                className="px-5 py-2.5 rounded-full"
                style={{
                  backgroundColor: active ? tokens.primary : tokens.surface,
                  borderWidth: 1,
                  borderColor: active ? tokens.primary : tokens.border,
                }}
                onPress={() => setActiveFilter(item)}
              >
                <Text
                  style={[typography.cardTitle, { color: active ? tokens.onPrimary : tokens.textPrimary }]}
                >
                  {item}
                </Text>
              </TouchableOpacity>
            );
          }}
        />
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ padding: 24, paddingTop: 16 }}
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={<EmptyState tokens={tokens} />}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={tokens.primary}
            colors={[tokens.primary]}
          />
        }
        renderItem={({ item }) => (
          <GroupCard
            group={item}
            onViewDetails={() =>
              navigation.navigate("GroupDetails", { groupId: item.id })
            }
            tokens={tokens}
          />
        )}
      />
    </SafeAreaView>
  );
}

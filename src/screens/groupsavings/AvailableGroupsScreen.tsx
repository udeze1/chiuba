import { useState, useCallback, useEffect } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  FlatList,
  RefreshControl,
  ActivityIndicator,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";
import { apiRequest } from "../../lib/apiClient";

type DiscoverGroup = {
  id: string;
  name: string;
  location: string;
  contributionAmount: number;
  frequency: string;
  maxMembers: number;
  currentMemberCount: number;
  spotsRemaining: number;
  healthScore: number;
  status: string;
  startDate: string;
};

function healthLabel(score: number): string {
  if (score >= 86) return "Resilient";
  if (score >= 71) return "Healthy";
  if (score >= 51) return "Stable";
  if (score >= 31) return "Fragile";
  return "New / unproven";
}

function GroupCard({ group, onViewDetails, tokens }: { group: DiscoverGroup; onViewDetails: () => void; tokens: ThemeTokens }) {
  return (
    <View className="rounded-2xl p-5 mb-4" style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}>
      <View className="flex-row items-start mb-3">
        <View className="h-3 w-3 rounded-full mt-2 mr-3" style={{ backgroundColor: tokens.primary }} />
        <View className="flex-1">
          <Text style={[typography.screenTitle, { color: tokens.textPrimary }]}>{group.name}</Text>
          <Text style={[typography.body, { marginTop: 2, color: tokens.textSecondary }]}>{group.location || "Location not set"}</Text>
        </View>
      </View>

      <Text style={[typography.display, { fontSize: 24, lineHeight: 29, marginBottom: 12, color: tokens.textPrimary }]}>
        ₦{group.contributionAmount.toLocaleString()}{" "}
        <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>/ {group.frequency}</Text>
      </Text>

      <View className="flex-row items-center mb-3" style={{ flexWrap: "wrap", gap: 8 }}>
        <Text style={[typography.body, { color: tokens.textSecondary }]}>
          {group.currentMemberCount}/{group.maxMembers} members
        </Text>
        {group.spotsRemaining > 0 && (
          <View className="rounded-full px-4 py-1.5" style={{ backgroundColor: tokens.card }}>
            <Text style={[typography.label, { color: tokens.primaryDark }]}>
              {group.spotsRemaining} spot{group.spotsRemaining > 1 ? "s" : ""} left
            </Text>
          </View>
        )}
        <View className="rounded-full px-4 py-1.5" style={{ backgroundColor: tokens.card }}>
          <Text style={[typography.label, { color: tokens.primaryDark }]}>{healthLabel(group.healthScore)}</Text>
        </View>
      </View>

      <View className="flex-row items-center">
        <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>
          {group.status === "forming" ? "Forming" : "Active"}
        </Text>
        <View className="h-1 w-1 rounded-full mx-2" style={{ backgroundColor: tokens.disabled }} />
        <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>Starts {new Date(group.startDate).toDateString()}</Text>
      </View>

      <TouchableOpacity
        className="flex-row items-center justify-center mt-4 py-3.5 rounded-full"
        style={{ borderWidth: 2, borderColor: tokens.primary }}
        onPress={onViewDetails}
        activeOpacity={0.7}
      >
        <Text style={[typography.button, { marginRight: 4, color: tokens.primary }]}>View Details</Text>
        <Ionicons name="chevron-forward" size={18} color={tokens.primary} />
      </TouchableOpacity>
    </View>
  );
}

function EmptyState({ onCreate, tokens }: { onCreate: () => void; tokens: ThemeTokens }) {
  return (
    <View className="flex-1 items-center justify-center py-20">
      <Ionicons name="search-outline" size={48} color={tokens.disabled} />
      <Text style={[typography.sectionTitle, { marginTop: 16, color: tokens.textSecondary }]}>No groups found</Text>
      <Text style={[typography.body, { marginTop: 4, color: tokens.textSecondary }]}>Try adjusting your search</Text>
      <CreateOwnCta onPress={onCreate} tokens={tokens} style={{ marginTop: 24 }} />
    </View>
  );
}

// "Can't find a group? Create your own" — shown both in the empty state and
// at the bottom of a populated results list, per spec.
function CreateOwnCta({ onPress, tokens, style }: { onPress: () => void; tokens: ThemeTokens; style?: object }) {
  return (
    <TouchableOpacity
      className="flex-row items-center justify-center py-4"
      activeOpacity={0.7}
      onPress={onPress}
      style={[{ borderTopWidth: 1, borderTopColor: tokens.border, width: "100%" }, style]}
    >
      <Ionicons name="add" size={20} color={tokens.primary} style={{ marginRight: 8 }} />
      <Text style={[typography.button, { color: tokens.primary }]}>Can't find a group? Create your own</Text>
    </TouchableOpacity>
  );
}

export function AvailableGroupsScreen({
  navigation,
}: RootStackScreenProps<"AvailableGroups">) {
  const { tokens } = useTheme();
  const [search, setSearch] = useState("");
  const [groups, setGroups] = useState<DiscoverGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadGroups = useCallback(async (searchTerm: string) => {
    try {
      const params = searchTerm ? `?location=${encodeURIComponent(searchTerm)}` : "";
      const res = await apiRequest<{ groups: DiscoverGroup[] }>(`/groups/discover${params}`);
      setGroups(res.groups);
    } catch {
      setGroups([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadGroups(search);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    loadGroups(search);
  }, [loadGroups, search]);

  const handleSearchSubmit = () => {
    setLoading(true);
    loadGroups(search);
  };

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="px-5 pt-4 pb-4" style={{ backgroundColor: tokens.surface, borderBottomWidth: 1, borderBottomColor: tokens.border }}>
        <View className="flex-row items-center justify-between mb-4">
          <TouchableOpacity onPress={() => navigation.goBack()} className="flex-row items-center">
            <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
            <Text style={[typography.screenTitle, { marginLeft: 16, color: tokens.textPrimary }]}>Available Groups</Text>
          </TouchableOpacity>
        </View>

        <View className="flex-row items-center rounded-2xl px-5 py-4" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}>
          <Ionicons name="search" size={22} color={tokens.textSecondary} />
          <TextInput
            className="flex-1"
            style={[typography.body, { marginLeft: 12, color: tokens.textPrimary }]}
            placeholder="Search by location..."
            placeholderTextColor={tokens.textSecondary}
            value={search}
            onChangeText={setSearch}
            onSubmitEditing={handleSearchSubmit}
            returnKeyType="search"
          />
        </View>
      </View>

      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={tokens.primary} size="large" />
        </View>
      ) : (
        <FlatList
          data={groups}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ padding: 24, paddingTop: 16 }}
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={<EmptyState onCreate={() => navigation.navigate("CreateGroup")} tokens={tokens} />}
          ListFooterComponent={
            groups.length > 0
              ? <CreateOwnCta onPress={() => navigation.navigate("CreateGroup")} tokens={tokens} style={{ marginTop: 8 }} />
              : undefined
          }
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={tokens.primary} colors={[tokens.primary]} />}
          renderItem={({ item }) => (
            <GroupCard group={item} onViewDetails={() => navigation.navigate("GroupDetails", { groupId: item.id })} tokens={tokens} />
          )}
        />
      )}
    </SafeAreaView>
  );
}

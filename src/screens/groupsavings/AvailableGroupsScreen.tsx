import { useState, useCallback } from "react";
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
import { AVAILABLE_GROUPS, FILTER_CHIPS } from "../../data/groupSavingsData";
import type { SavingsGroup } from "../../data/groupSavingsData";
import type { RootStackScreenProps } from "../../navigation/types";

function GroupCard({
  group,
  onViewDetails,
}: {
  group: SavingsGroup;
  onViewDetails: () => void;
}) {
  const spotsLeft = group.totalMembers - group.currentMembers;

  return (
    <View
      className="bg-white rounded-2xl p-5 mb-4"
      style={{
        shadowColor: "#000",
        shadowOpacity: 0.06,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 3 },
        elevation: 3,
      }}
    >
      <View className="flex-row items-start mb-3">
        <View className="h-3 w-3 rounded-full bg-green-500 mt-2 mr-3" />
        <View className="flex-1">
          <Text className="text-xl font-bold text-gray-900">{group.name}</Text>
          <Text className="text-base text-gray-500 mt-0.5">{group.location}</Text>
        </View>
      </View>

      <Text className="text-2xl font-bold text-gray-900 mb-3">
        ₦{group.contribution.toLocaleString()}{" "}
        <Text className="text-sm font-normal text-gray-500">
          / {group.frequency}
        </Text>
      </Text>

      <View className="flex-row items-center mb-3">
        <Text className="text-base text-gray-600">
          {group.currentMembers}/{group.totalMembers} members
        </Text>
        {spotsLeft > 0 && (
          <View className="bg-green-50 rounded-full px-4 py-1.5 ml-3">
            <Text className="text-sm font-bold text-green-600">
              {spotsLeft} spot{spotsLeft > 1 ? "s" : ""} left
            </Text>
          </View>
        )}
      </View>

      <View className="flex-row items-center">
        <Text className="text-sm text-gray-500">{group.type}</Text>
        <View className="h-1 w-1 rounded-full bg-gray-400 mx-2" />
        <Text className="text-sm text-gray-500">
          Starts {group.startDate}
        </Text>
      </View>

      <TouchableOpacity
        className="flex-row items-center justify-center mt-4 py-3.5 border-2 border-green-500 rounded-2xl"
        onPress={onViewDetails}
        activeOpacity={0.7}
      >
        <Text className="text-green-500 text-base font-bold mr-1">
          View Details
        </Text>
        <Ionicons name="chevron-forward" size={18} color="#07B33B" />
      </TouchableOpacity>
    </View>
  );
}

function EmptyState() {
  return (
    <View className="flex-1 items-center justify-center py-20">
      <Ionicons name="search-outline" size={48} color="#D1D5DB" />
      <Text className="text-lg font-bold text-gray-400 mt-4">
        No groups found
      </Text>
      <Text className="text-base text-gray-400 mt-1">
        Try adjusting your search or filters
      </Text>
    </View>
  );
}

export function AvailableGroupsScreen({
  navigation,
}: RootStackScreenProps<"AvailableGroups">) {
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
    <SafeAreaView className="flex-1 bg-gray-50">
      <View className="bg-white px-5 pt-4 pb-4 border-b border-gray-100">
        <View className="flex-row items-center justify-between mb-4">
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            className="flex-row items-center"
          >
            <Ionicons name="arrow-back" size={26} color="#111" />
            <Text className="text-xl font-bold text-gray-900 ml-4">
              Available Groups
            </Text>
          </TouchableOpacity>
          <TouchableOpacity>
            <Ionicons name="funnel-outline" size={22} color="#111" />
          </TouchableOpacity>
        </View>

        <View className="flex-row items-center bg-green-50 rounded-2xl px-5 py-4 border border-green-100">
          <Ionicons name="search" size={22} color="#9CA3AF" />
          <TextInput
            className="flex-1 text-base font-medium text-gray-900 ml-3"
            placeholder="Search by location, amount..."
            placeholderTextColor="#9CA3AF"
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
          renderItem={({ item }) => (
            <TouchableOpacity
              className={`px-5 py-2.5 rounded-full border ${
                activeFilter === item
                  ? "bg-green-500 border-green-500"
                  : "bg-white border-green-100"
              }`}
              onPress={() => setActiveFilter(item)}
            >
              <Text
                className={`text-base ${
                  activeFilter === item ? "font-bold text-white" : "font-semibold text-gray-700"
                }`}
              >
                {item}
              </Text>
            </TouchableOpacity>
          )}
        />
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ padding: 24, paddingTop: 16 }}
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={EmptyState}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor="#07B33B"
            colors={["#07B33B"]}
          />
        }
        renderItem={({ item }) => (
          <GroupCard
            group={item}
            onViewDetails={() =>
              navigation.navigate("GroupDetails", { groupId: item.id })
            }
          />
        )}
      />
    </SafeAreaView>
  );
}

import { useState, useCallback } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  RefreshControl,
  Modal,
  Linking,
  Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import {
  ACTION_QUEUE,
  MEMBER_HISTORY,
  type ActionQueueMember,
} from "../../data/leaderDashboardData";
import { AVAILABLE_GROUPS } from "../../data/groupSavingsData";
import type { RootStackScreenProps } from "../../navigation/types";

function ActionQueueCard({
  member,
  onCall,
  onViewHistory,
}: {
  member: ActionQueueMember;
  onCall: (member: ActionQueueMember) => void;
  onViewHistory: (member: ActionQueueMember) => void;
}) {
  return (
    <View
      style={{
        borderRadius: 18,
        borderWidth: 1,
        borderColor: "#FDE68A",
        backgroundColor: "#FFFBEB",
        padding: 16,
        marginBottom: 14,
      }}
    >
      <View className="flex-row items-center flex-1">
        <View
          className="h-11 w-11 rounded-full items-center justify-center mr-3"
          style={{ backgroundColor: "#FEF3C7" }}
        >
          <Text className="text-sm font-bold" style={{ color: "#92400E" }}>
            {member.initials}
          </Text>
        </View>
        <View className="flex-1">
          <Text className="text-base font-bold text-gray-900">
            {member.name}
          </Text>
          <Text className="text-sm mt-0.5" style={{ color: "#92400E" }}>
            ₦{member.amountOwed.toLocaleString()} owed · no response{" "}
            {member.daysOverdue} day{member.daysOverdue !== 1 ? "s" : ""} after
            the reminder
          </Text>
        </View>
      </View>

      <View className="flex-row mt-4" style={{ gap: 10 }}>
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={() => onCall(member)}
          className="flex-1 flex-row items-center justify-center"
          style={{
            backgroundColor: "#07B33B",
            borderRadius: 12,
            paddingVertical: 11,
          }}
        >
          <Ionicons name="call-outline" size={17} color="#fff" />
          <Text className="text-sm font-bold text-white ml-2">
            Call Member
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          activeOpacity={0.8}
          onPress={() => onViewHistory(member)}
          className="flex-1 flex-row items-center justify-center"
          style={{
            backgroundColor: "#fff",
            borderRadius: 12,
            paddingVertical: 11,
            borderWidth: 1,
            borderColor: "#D4F0DD",
          }}
        >
          <Ionicons name="time-outline" size={17} color="#0B5D2A" />
          <Text
            className="text-sm font-bold ml-2"
            style={{ color: "#0B5D2A" }}
          >
            History
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

function EmptyQueueState() {
  return (
    <View
      className="items-center justify-center"
      style={{ paddingVertical: 48 }}
    >
      <View
        className="h-16 w-16 rounded-full items-center justify-center mb-4"
        style={{ backgroundColor: "#EAF9EF" }}
      >
        <Ionicons name="checkmark-circle-outline" size={32} color="#07B33B" />
      </View>
      <Text className="text-base font-bold text-gray-900">All caught up</Text>
      <Text className="text-sm text-center mt-1 px-8" style={{ color: "#6B7280" }}>
        No members need your attention right now.
      </Text>
    </View>
  );
}

function MemberHistoryModal({
  member,
  onClose,
}: {
  member: ActionQueueMember | null;
  onClose: () => void;
}) {
  if (!member) return null;
  const summary = MEMBER_HISTORY[member.id];

  const statusMeta = (status: "paid_on_time" | "paid_late" | "missed") => {
    switch (status) {
      case "paid_on_time":
        return { label: "Paid on time", color: "#07B33B" };
      case "paid_late":
        return { label: "Paid late", color: "#F97316" };
      case "missed":
        return { label: "Missed", color: "#DC2626" };
    }
  };

  return (
    <Modal
      visible={!!member}
      animationType="slide"
      transparent
      onRequestClose={onClose}
    >
      <View
        style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.4)", justifyContent: "flex-end" }}
      >
        <View
          style={{
            backgroundColor: "#fff",
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            padding: 20,
            maxHeight: "80%",
          }}
        >
          <View className="flex-row items-center justify-between mb-1">
            <Text className="text-lg font-bold text-gray-900">
              {member.name}
            </Text>
            <TouchableOpacity onPress={onClose}>
              <Ionicons name="close" size={24} color="#6B7280" />
            </TouchableOpacity>
          </View>
          <Text className="text-sm mb-5" style={{ color: "#6B7280" }}>
            Contribution history
          </Text>

          {summary && (
            <View className="flex-row mb-5" style={{ gap: 10 }}>
              <View
                className="flex-1 items-center"
                style={{
                  backgroundColor: "#EAF9EF",
                  borderRadius: 14,
                  paddingVertical: 12,
                  borderWidth: 1,
                  borderColor: "#D4F0DD",
                }}
              >
                <Text className="text-lg font-bold" style={{ color: "#0B5D2A" }}>
                  {summary.totalContributions}
                </Text>
                <Text className="text-xs mt-0.5" style={{ color: "#6B7280" }}>
                  Total cycles
                </Text>
              </View>
              <View
                className="flex-1 items-center"
                style={{
                  backgroundColor: "#EAF9EF",
                  borderRadius: 14,
                  paddingVertical: 12,
                  borderWidth: 1,
                  borderColor: "#D4F0DD",
                }}
              >
                <Text className="text-lg font-bold" style={{ color: "#0B5D2A" }}>
                  {summary.missedCount}
                </Text>
                <Text className="text-xs mt-0.5" style={{ color: "#6B7280" }}>
                  Missed
                </Text>
              </View>
              <View
                className="flex-1 items-center"
                style={{
                  backgroundColor: "#EAF9EF",
                  borderRadius: 14,
                  paddingVertical: 12,
                  borderWidth: 1,
                  borderColor: "#D4F0DD",
                }}
              >
                <Text className="text-lg font-bold" style={{ color: "#0B5D2A" }}>
                  {summary.consecutiveOnTime}
                </Text>
                <Text className="text-xs mt-0.5 text-center" style={{ color: "#6B7280" }}>
                  On-time streak
                </Text>
              </View>
            </View>
          )}

          <ScrollView showsVerticalScrollIndicator={false}>
            {summary?.history.map((entry) => {
              const meta = statusMeta(entry.status);
              return (
                <View
                  key={entry.cycle}
                  className="flex-row items-center py-3 border-b border-gray-100"
                >
                  <View className="flex-1">
                    <Text className="text-base font-medium text-gray-900">
                      Cycle {entry.cycle}
                    </Text>
                    <Text className="text-sm mt-0.5" style={{ color: "#6B7280" }}>
                      {entry.date}
                    </Text>
                  </View>
                  <Text
                    className="text-sm font-bold"
                    style={{ color: meta.color }}
                  >
                    {meta.label}
                  </Text>
                </View>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

export function GroupLeaderDashboardScreen({
  navigation,
  route,
}: RootStackScreenProps<"GroupLeaderDashboard">) {
  const { groupId } = route.params;
  const group = AVAILABLE_GROUPS.find((g) => g.id === groupId);
  const [refreshing, setRefreshing] = useState(false);
  const [historyMember, setHistoryMember] = useState<ActionQueueMember | null>(
    null
  );

  const queue = ACTION_QUEUE[groupId] ?? [];

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    setTimeout(() => setRefreshing(false), 1000);
  }, []);

  const handleCall = (member: ActionQueueMember) => {
    Linking.openURL(`tel:${member.phoneNumber}`).catch(() => {
      Alert.alert("Unable to place call", "Please dial the number manually.");
    });
  };

  return (
    <SafeAreaView className="flex-1 bg-gray-50">
      <View className="bg-white px-5 pt-4 pb-4 border-b border-gray-100 flex-row items-center justify-between">
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          className="flex-row items-center"
        >
          <Ionicons name="arrow-back" size={26} color="#111" />
          <Text className="text-xl font-bold text-gray-900 ml-4">
            Follow-Ups
          </Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 32 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor="#07B33B"
            colors={["#07B33B"]}
          />
        }
      >
        <View className="px-5 pt-4">
          <View
            className="rounded-3xl p-6"
            style={{ backgroundColor: queue.length === 0 ? "#07B33B" : "#B45309" }}
          >
            <Text
              className="text-sm font-medium"
              style={{ color: queue.length === 0 ? "#DCFCE7" : "#FDE68A" }}
            >
              {group?.name ?? "Your Group"}
            </Text>
            <Text className="text-white text-2xl font-bold mt-2">
              {queue.length === 0
                ? "Everyone is on track"
                : `${queue.length} member${queue.length === 1 ? "" : "s"} ${
                    queue.length === 1 ? "hasn't" : "haven't"
                  } responded to a reminder`}
            </Text>
            <Text
              className="text-sm mt-2"
              style={{ color: queue.length === 0 ? "#DCFCE7" : "#FEF3C7" }}
            >
              {queue.length === 0
                ? "No one needs a follow-up call right now."
                : "The automated reminder didn't work — a personal call could."}
            </Text>
          </View>

          <View className="mt-6">
            <Text className="text-base font-bold text-gray-900 mb-4">
              Who needs my attention right now?
            </Text>

            {queue.length === 0 ? (
              <View
                className="bg-white rounded-2xl"
                style={{
                  shadowColor: "#000",
                  shadowOpacity: 0.06,
                  shadowRadius: 12,
                  shadowOffset: { width: 0, height: 3 },
                  elevation: 3,
                }}
              >
                <EmptyQueueState />
              </View>
            ) : (
              queue.map((member) => (
                <ActionQueueCard
                  key={member.id}
                  member={member}
                  onCall={handleCall}
                  onViewHistory={setHistoryMember}
                />
              ))
            )}
          </View>
        </View>
      </ScrollView>

      <MemberHistoryModal
        member={historyMember}
        onClose={() => setHistoryMember(null)}
      />
    </SafeAreaView>
  );
}

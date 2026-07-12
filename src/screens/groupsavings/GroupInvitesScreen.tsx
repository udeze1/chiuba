import { useCallback, useEffect, useState } from "react";
import { View, Text, TouchableOpacity, ScrollView, Alert, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { apiRequest, ApiError } from "../../lib/apiClient";
import type { RootStackScreenProps } from "../../navigation/types";

type GroupInvite = {
  id: string;
  groupId: string;
  groupName: string;
  location: string;
  contributionAmount: number;
  frequency: string;
  invitedByName: string;
};

function InviteCard({
  invite,
  onAccept,
  onDecline,
  busy,
}: {
  invite: GroupInvite;
  onAccept: () => void;
  onDecline: () => void;
  busy: boolean;
}) {
  return (
    <View
      className="rounded-2xl p-5 mb-4"
      style={{ backgroundColor: "#EAF9EF", borderWidth: 1, borderColor: "#D4F0DD" }}
    >
      <View className="flex-row items-center mb-3">
        <Ionicons name="people-circle-outline" size={28} color="#07B33B" />
        <View className="ml-3 flex-1">
          <Text className="text-lg font-bold text-gray-900">{invite.groupName}</Text>
          <Text className="text-sm" style={{ color: "#6B7280" }}>{invite.location}</Text>
        </View>
      </View>

      <Text className="text-sm mb-1" style={{ color: "#0B5D2A" }}>
        ₦{invite.contributionAmount.toLocaleString()} / {invite.frequency}
      </Text>
      <Text className="text-sm mb-4" style={{ color: "#6B7280" }}>
        Invited by {invite.invitedByName}
      </Text>

      <View className="flex-row" style={{ gap: 10 }}>
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={onAccept}
          disabled={busy}
          className="flex-1 items-center"
          style={{ backgroundColor: "#07B33B", borderRadius: 12, paddingVertical: 12, opacity: busy ? 0.6 : 1 }}
        >
          {busy ? <ActivityIndicator color="#fff" size="small" /> : <Text className="text-white text-sm font-bold">Accept</Text>}
        </TouchableOpacity>
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={onDecline}
          disabled={busy}
          className="flex-1 items-center"
          style={{ backgroundColor: "#fff", borderRadius: 12, paddingVertical: 12, borderWidth: 1, borderColor: "#D4F0DD", opacity: busy ? 0.6 : 1 }}
        >
          <Text className="text-sm font-bold" style={{ color: "#0B5D2A" }}>Decline</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

function EmptyState() {
  return (
    <View className="items-center justify-center" style={{ paddingVertical: 64 }}>
      <View className="h-16 w-16 rounded-full items-center justify-center mb-4" style={{ backgroundColor: "#EAF9EF" }}>
        <Ionicons name="mail-open-outline" size={30} color="#07B33B" />
      </View>
      <Text className="text-base font-bold text-gray-900">No pending invitations</Text>
      <Text className="text-sm text-center mt-1 px-8" style={{ color: "#6B7280" }}>
        When a group leader invites you, it will show up here.
      </Text>
    </View>
  );
}

export function GroupInvitesScreen({ navigation }: RootStackScreenProps<"GroupInvites">) {
  const [invites, setInvites] = useState<GroupInvite[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadInvites = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ invites: GroupInvite[] }>("/groups/invites/mine");
      setInvites(res.invites);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Couldn't load your invitations. Check your connection.";
      Alert.alert("Couldn't load invitations", message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInvites();
  }, [loadInvites]);

  const handleAccept = async (id: string, groupName: string) => {
    setBusyId(id);
    try {
      await apiRequest(`/groups/invites/${id}/accept`, { method: "POST" });
      setInvites((prev) => prev.filter((i) => i.id !== id));
      Alert.alert("Joined!", `You're now a member of ${groupName}.`);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Couldn't accept this invitation. Try again.";
      Alert.alert("Couldn't accept invitation", message);
    } finally {
      setBusyId(null);
    }
  };

  const handleDecline = async (id: string) => {
    setBusyId(id);
    try {
      await apiRequest(`/groups/invites/${id}/decline`, { method: "POST" });
      setInvites((prev) => prev.filter((i) => i.id !== id));
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Couldn't decline this invitation. Try again.";
      Alert.alert("Couldn't decline invitation", message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-gray-50">
      <View className="bg-white px-5 pt-4 pb-4 border-b border-gray-100 flex-row items-center">
        <TouchableOpacity onPress={() => navigation.goBack()} className="flex-row items-center">
          <Ionicons name="arrow-back" size={26} color="#111" />
          <Text className="text-xl font-bold text-gray-900 ml-4">Group Invitations</Text>
        </TouchableOpacity>
      </View>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 20, paddingTop: 16 }}>
        {loading ? (
          <View style={{ paddingVertical: 64, alignItems: "center" }}>
            <ActivityIndicator color="#07B33B" />
          </View>
        ) : invites.length === 0 ? (
          <EmptyState />
        ) : (
          invites.map((invite) => (
            <InviteCard
              key={invite.id}
              invite={invite}
              busy={busyId === invite.id}
              onAccept={() => handleAccept(invite.id, invite.groupName)}
              onDecline={() => handleDecline(invite.id)}
            />
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

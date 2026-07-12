import { useCallback, useEffect, useState } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Alert,
  ActivityIndicator,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { apiRequest, ApiError } from "../../lib/apiClient";
import { getSession } from "../../lib/session";
import type { RootStackScreenProps } from "../../navigation/types";

type GroupDetail = {
  id: string;
  name: string;
  location: string | null;
  status: string;
  contribution_amount: number;
};

type GroupMember = {
  user_id: string;
  role: "leader" | "member";
  status: string;
  fullName: string;
};

function SectionCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View
      className="bg-white rounded-2xl p-5 mt-5"
      style={{
        shadowColor: "#000",
        shadowOpacity: 0.06,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 3 },
        elevation: 3,
      }}
    >
      <Text className="text-base font-bold text-gray-900 mb-4">{title}</Text>
      {children}
    </View>
  );
}

function FieldInput({
  label,
  value,
  onChangeText,
  editable = true,
  keyboardType,
}: {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  editable?: boolean;
  keyboardType?: "default" | "numeric" | "phone-pad";
}) {
  return (
    <View className="mb-4">
      <Text className="text-sm font-bold mb-2" style={{ color: "#6B7280" }}>
        {label}
      </Text>
      <View
        className="flex-row items-center"
        style={{
          backgroundColor: editable ? "#EAF9EF" : "#F3F4F6",
          borderRadius: 14,
          borderWidth: 1,
          borderColor: editable ? "#D4F0DD" : "#E5E7EB",
          paddingHorizontal: 16,
          paddingVertical: 14,
        }}
      >
        <TextInput
          className="flex-1 text-base font-semibold"
          style={{ color: editable ? "#1F2937" : "#9CA3AF" }}
          value={value}
          onChangeText={onChangeText}
          editable={editable}
          keyboardType={keyboardType}
        />
        {!editable && <Ionicons name="lock-closed" size={16} color="#9CA3AF" />}
      </View>
    </View>
  );
}

function LockedNotice({ text }: { text: string }) {
  return (
    <View
      className="flex-row items-start mb-4"
      style={{
        backgroundColor: "#FFFBEB",
        borderColor: "#FDE68A",
        borderWidth: 1,
        borderRadius: 14,
        padding: 14,
      }}
    >
      <Ionicons name="information-circle-outline" size={18} color="#92400E" style={{ marginTop: 1 }} />
      <Text className="text-sm ml-2 flex-1" style={{ color: "#92400E" }}>
        {text}
      </Text>
    </View>
  );
}

export function GroupSettingsScreen({
  navigation,
  route,
}: RootStackScreenProps<"GroupSettings">) {
  const { groupId } = route.params;

  const [loading, setLoading] = useState(true);
  const [group, setGroup] = useState<GroupDetail | null>(null);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [yourRole, setYourRole] = useState<"leader" | "member" | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [location, setLocation] = useState("");
  const [contribution, setContribution] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");

  const [saving, setSaving] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const [actioning, setActioning] = useState(false);

  const isLeader = yourRole === "leader";
  const isActive = group?.status === "active";
  const outgoingInvites = members.filter((m) => m.status === "invited");
  const activeMembers = members.filter((m) => m.status === "active" && m.user_id !== currentUserId);

  const loadGroup = useCallback(async () => {
    setLoading(true);
    try {
      const [res, session] = await Promise.all([
        apiRequest<{ group: GroupDetail; members: GroupMember[]; yourRole: "leader" | "member" }>(`/groups/${groupId}`),
        getSession(),
      ]);
      setGroup(res.group);
      setMembers(res.members);
      setYourRole(res.yourRole);
      setCurrentUserId(session?.userId ?? null);
      setName(res.group.name);
      setLocation(res.group.location ?? "");
      setContribution(String(res.group.contribution_amount ?? ""));
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Couldn't load this group. Check your connection.";
      Alert.alert("Couldn't load group", message);
    } finally {
      setLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    loadGroup();
  }, [loadGroup]);

  if (loading) {
    return (
      <SafeAreaView className="flex-1 bg-gray-50 items-center justify-center">
        <ActivityIndicator color="#07B33B" />
      </SafeAreaView>
    );
  }

  if (!group) {
    return (
      <SafeAreaView className="flex-1 bg-gray-50 items-center justify-center">
        <Text className="text-gray-400">Group not found</Text>
      </SafeAreaView>
    );
  }

  const handleSave = async () => {
    const updates: Record<string, unknown> = {};
    if (name !== group.name) updates.name = name;
    if (location !== (group.location ?? "")) updates.location = location;
    if (!isActive && Number(contribution) !== group.contribution_amount) {
      updates.contribution_amount = Number(contribution);
    }
    if (Object.keys(updates).length === 0) return;

    setSaving(true);
    try {
      await apiRequest(`/groups/${groupId}`, { method: "PATCH", body: updates });
      Alert.alert("Settings saved", "Group settings updated.");
      loadGroup();
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Couldn't save these changes. Try again.";
      Alert.alert("Couldn't save changes", message);
    } finally {
      setSaving(false);
    }
  };

  const handleSendInvite = async () => {
    if (!phoneNumber.trim()) {
      Alert.alert("Phone number required", "Enter the phone number of the person you want to invite.");
      return;
    }
    setInviting(true);
    try {
      await apiRequest(`/groups/${groupId}/invite`, { method: "POST", body: { phoneNumber: phoneNumber.trim() } });
      Alert.alert("Invitation sent", `An invite was sent to ${phoneNumber}.`);
      setPhoneNumber("");
      loadGroup();
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Couldn't send this invite. Try again.";
      Alert.alert("Couldn't send invite", message);
    } finally {
      setInviting(false);
    }
  };

  const handleTransferLeadership = (member: GroupMember) => {
    Alert.alert(
      "Transfer leadership",
      `Make ${member.fullName} the new group leader? This happens immediately.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Transfer",
          style: "destructive",
          onPress: async () => {
            setTransferring(true);
            try {
              await apiRequest(`/groups/${groupId}/transfer-leadership`, {
                method: "POST",
                body: { newLeaderUserId: member.user_id },
              });
              Alert.alert("Leadership transferred", `${member.fullName} is now the group leader.`);
              loadGroup();
            } catch (err) {
              const message = err instanceof ApiError ? err.message : "Couldn't transfer leadership. Try again.";
              Alert.alert("Couldn't transfer leadership", message);
            } finally {
              setTransferring(false);
            }
          },
        },
      ]
    );
  };

  const handleDissolve = () => {
    if (isActive) {
      Alert.alert(
        "Can't dissolve from the app",
        "This group has active contributions. Contact CHiUBA support to close it down safely."
      );
      return;
    }
    Alert.alert("Dissolve group", "This will permanently dissolve the group. Continue?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Dissolve",
        style: "destructive",
        onPress: async () => {
          setActioning(true);
          try {
            await apiRequest(`/groups/${groupId}/dissolve`, { method: "POST" });
            Alert.alert("Group dissolved", "", [{ text: "OK", onPress: () => navigation.goBack() }]);
          } catch (err) {
            const message = err instanceof ApiError ? err.message : "Couldn't dissolve this group. Try again.";
            Alert.alert("Couldn't dissolve group", message);
          } finally {
            setActioning(false);
          }
        },
      },
    ]);
  };

  const handleLeave = () => {
    if (isActive) {
      Alert.alert(
        "Can't leave right now",
        "You can only leave a group before its cycle starts. Once contributions begin, reach out to your group leader."
      );
      return;
    }
    Alert.alert("Leave group", "Are you sure you want to leave this group?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Leave",
        style: "destructive",
        onPress: async () => {
          setActioning(true);
          try {
            await apiRequest(`/groups/${groupId}/leave`, { method: "POST" });
            Alert.alert("You have left the group", "", [{ text: "OK", onPress: () => navigation.goBack() }]);
          } catch (err) {
            const message = err instanceof ApiError ? err.message : "Couldn't leave this group. Try again.";
            Alert.alert("Couldn't leave group", message);
          } finally {
            setActioning(false);
          }
        },
      },
    ]);
  };

  return (
    <SafeAreaView className="flex-1 bg-gray-50">
      <View className="bg-white px-5 pt-4 pb-4 border-b border-gray-100 flex-row items-center">
        <TouchableOpacity onPress={() => navigation.goBack()} className="flex-row items-center">
          <Ionicons name="arrow-back" size={26} color="#111" />
          <Text className="text-xl font-bold text-gray-900 ml-4">Group Settings</Text>
        </TouchableOpacity>
      </View>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 40 }}>
        <View className="px-5">
          {isActive && (
            <View className="mt-5">
              <LockedNotice text="Contributions are already active for this group. Contribution amount, frequency, member cap, and payout order are locked for the rest of the cycle." />
            </View>
          )}

          <SectionCard title="Group Details">
            <FieldInput label="Name" value={name} onChangeText={setName} />
            <FieldInput label="Location" value={location} onChangeText={setLocation} />
            <FieldInput
              label="Contribution Amount (₦)"
              value={contribution}
              onChangeText={setContribution}
              editable={!isActive}
              keyboardType="numeric"
            />
            {isLeader && (
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={handleSave}
                disabled={saving}
                style={{ backgroundColor: "#07B33B", borderRadius: 14, paddingVertical: 14, alignItems: "center", marginTop: 4, opacity: saving ? 0.6 : 1 }}
              >
                {saving ? <ActivityIndicator color="#fff" /> : <Text className="text-white text-base font-bold">Save Changes</Text>}
              </TouchableOpacity>
            )}
          </SectionCard>

          {isLeader && (
            <SectionCard title="Invite a Member">
              <Text className="text-sm mb-3" style={{ color: "#6B7280" }}>
                Only you, as group leader, can invite someone into this group.
              </Text>
              <View className="flex-row items-center" style={{ gap: 10 }}>
                <View
                  className="flex-1 flex-row items-center"
                  style={{ backgroundColor: "#EAF9EF", borderRadius: 14, borderWidth: 1, borderColor: "#D4F0DD", paddingHorizontal: 16, paddingVertical: 14 }}
                >
                  <TextInput
                    className="flex-1 text-base font-semibold text-gray-900"
                    placeholder="Phone number"
                    placeholderTextColor="#9CA3AF"
                    value={phoneNumber}
                    onChangeText={setPhoneNumber}
                    keyboardType="phone-pad"
                  />
                </View>
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={handleSendInvite}
                  disabled={inviting}
                  style={{ backgroundColor: "#07B33B", borderRadius: 14, paddingHorizontal: 20, paddingVertical: 14, opacity: inviting ? 0.6 : 1 }}
                >
                  {inviting ? <ActivityIndicator color="#fff" size="small" /> : <Text className="text-white text-base font-bold">Invite</Text>}
                </TouchableOpacity>
              </View>

              {outgoingInvites.length > 0 && (
                <View className="mt-4">
                  <Text className="text-sm font-bold mb-2" style={{ color: "#6B7280" }}>
                    Pending ({outgoingInvites.length})
                  </Text>
                  {outgoingInvites.map((invite) => (
                    <View
                      key={invite.user_id}
                      className="flex-row items-center justify-between py-2.5 border-b border-gray-100"
                    >
                      <Text className="text-base text-gray-900">{invite.fullName}</Text>
                      <Text className="text-sm" style={{ color: "#6B7280" }}>
                        Invite pending
                      </Text>
                    </View>
                  ))}
                </View>
              )}
            </SectionCard>
          )}

          {isLeader && (
            <SectionCard title="Transfer Leadership">
              <Text className="text-sm mb-3" style={{ color: "#6B7280" }}>
                Pick another active member to take over as leader. This happens immediately, no confirmation needed from them.
              </Text>
              {activeMembers.length === 0 ? (
                <Text className="text-sm" style={{ color: "#9CA3AF" }}>No other active members yet.</Text>
              ) : (
                activeMembers.map((member, index) => (
                  <TouchableOpacity
                    key={member.user_id}
                    activeOpacity={0.7}
                    onPress={() => handleTransferLeadership(member)}
                    disabled={transferring}
                    className={`flex-row items-center py-3 ${index < activeMembers.length - 1 ? "border-b border-gray-100" : ""}`}
                    style={{ opacity: transferring ? 0.6 : 1 }}
                  >
                    <View className="h-10 w-10 rounded-full bg-green-50 items-center justify-center mr-3">
                      <Text className="text-sm font-bold text-green-600">
                        {member.fullName.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase()}
                      </Text>
                    </View>
                    <Text className="flex-1 text-base font-semibold text-gray-900">{member.fullName}</Text>
                    <Ionicons name="chevron-forward" size={18} color="#9CA3AF" />
                  </TouchableOpacity>
                ))
              )}
            </SectionCard>
          )}

          {isLeader ? (
            <SectionCard title="Dissolve Group">
              <Text className="text-sm mb-4" style={{ color: "#6B7280" }}>
                {isActive
                  ? "This group has active contributions and can't be dissolved from the app."
                  : "This permanently ends the group before any contributions have started."}
              </Text>
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={handleDissolve}
                disabled={actioning}
                style={{
                  borderRadius: 14,
                  paddingVertical: 14,
                  alignItems: "center",
                  borderWidth: 1,
                  borderColor: isActive ? "#E5E7EB" : "#FCA5A5",
                  backgroundColor: isActive ? "#F9FAFB" : "#FEF2F2",
                  opacity: actioning ? 0.6 : 1,
                }}
              >
                {actioning ? (
                  <ActivityIndicator color="#DC2626" size="small" />
                ) : (
                  <Text className="text-base font-bold" style={{ color: isActive ? "#9CA3AF" : "#DC2626" }}>
                    Dissolve Group
                  </Text>
                )}
              </TouchableOpacity>
            </SectionCard>
          ) : (
            <SectionCard title="Leave Group">
              <Text className="text-sm mb-4" style={{ color: "#6B7280" }}>
                {isActive
                  ? "You can only leave before the group's cycle starts. Once contributions begin, reach out to your group leader."
                  : "You can leave freely — the cycle hasn't started yet."}
              </Text>
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={handleLeave}
                disabled={actioning}
                style={{
                  borderRadius: 14,
                  paddingVertical: 14,
                  alignItems: "center",
                  borderWidth: 1,
                  borderColor: isActive ? "#E5E7EB" : "#FCA5A5",
                  backgroundColor: isActive ? "#F9FAFB" : "#FEF2F2",
                  opacity: actioning ? 0.6 : 1,
                }}
              >
                {actioning ? (
                  <ActivityIndicator color="#DC2626" size="small" />
                ) : (
                  <Text className="text-base font-bold" style={{ color: isActive ? "#9CA3AF" : "#DC2626" }}>
                    Leave Group
                  </Text>
                )}
              </TouchableOpacity>
            </SectionCard>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

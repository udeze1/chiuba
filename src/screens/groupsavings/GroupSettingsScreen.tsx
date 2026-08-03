import { useCallback, useEffect, useState } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Alert,
  ActivityIndicator,
  Share,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import { apiRequest, ApiError } from "../../lib/apiClient";
import { getSession } from "../../lib/session";
import { buildGroupInviteLink } from "../../lib/linkConfig";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";
import { radius } from "../../theme/spacing";
import { UserAvatar } from "../../components/UserAvatar";

type GroupDetail = {
  id: string;
  name: string;
  location: string | null;
  status: string;
  contribution_amount: number;
  invite_code: string | null;
};

type GroupMember = {
  user_id: string;
  role: "leader" | "member";
  status: string;
  fullName: string;
  avatarUrl: string | null;
};

function SectionCard({ title, children, tokens }: { title: string; children: React.ReactNode; tokens: ThemeTokens }) {
  return (
    <View
      className="rounded-2xl p-5 mt-5"
      style={{
        backgroundColor: tokens.surface,
        shadowColor: "#000",
        shadowOpacity: 0.06,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 3 },
        elevation: 3,
      }}
    >
      <Text style={[typography.cardTitle, { marginBottom: 16, color: tokens.textPrimary }]}>{title}</Text>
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
  tokens,
}: {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  editable?: boolean;
  keyboardType?: "default" | "numeric" | "phone-pad";
  tokens: ThemeTokens;
}) {
  return (
    <View className="mb-4">
      <Text style={[typography.label, { marginBottom: 8, color: tokens.textSecondary }]}>
        {label}
      </Text>
      <View
        className="flex-row items-center"
        style={{
          backgroundColor: editable ? tokens.card : tokens.background,
          borderRadius: 14,
          borderWidth: 1,
          borderColor: editable ? tokens.border : tokens.border,
          paddingHorizontal: 16,
          paddingVertical: 14,
        }}
      >
        <TextInput
          className="flex-1"
          style={[typography.cardTitle, { color: editable ? tokens.textPrimary : tokens.textSecondary }]}
          value={value}
          onChangeText={onChangeText}
          editable={editable}
          keyboardType={keyboardType}
        />
        {!editable && <Ionicons name="lock-closed" size={16} color={tokens.textSecondary} />}
      </View>
    </View>
  );
}

function LockedNotice({ text, tokens }: { text: string; tokens: ThemeTokens }) {
  return (
    <View
      className="flex-row items-start mb-4"
      style={{
        backgroundColor: `${tokens.warning}1A`,
        borderColor: `${tokens.warning}4D`,
        borderWidth: 1,
        borderRadius: 14,
        padding: 14,
      }}
    >
      <Ionicons name="information-circle-outline" size={18} color={tokens.warning} style={{ marginTop: 1 }} />
      <Text style={[typography.secondaryBody, { marginLeft: 8, flex: 1, color: tokens.textPrimary }]}>
        {text}
      </Text>
    </View>
  );
}

export function GroupSettingsScreen({
  navigation,
  route,
}: RootStackScreenProps<"GroupSettings">) {
  const { tokens } = useTheme();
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
  const [regeneratingLink, setRegeneratingLink] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);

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
      <SafeAreaView className="flex-1 items-center justify-center" style={{ backgroundColor: tokens.background }}>
        <ActivityIndicator color={tokens.primary} />
      </SafeAreaView>
    );
  }

  if (!group) {
    return (
      <SafeAreaView className="flex-1 items-center justify-center" style={{ backgroundColor: tokens.background }}>
        <Text style={[typography.body, { color: tokens.textSecondary }]}>Group not found</Text>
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

  const handleCopyLink = async () => {
    if (!group.invite_code) return;
    await Clipboard.setStringAsync(buildGroupInviteLink(group.invite_code));
    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), 2000);
  };

  const handleShareLink = async () => {
    if (!group.invite_code) return;
    try {
      await Share.share({
        message: `Join "${group.name}" on Chiuba: ${buildGroupInviteLink(group.invite_code)}`,
      });
    } catch {
      // User cancelled the share sheet — nothing to do
    }
  };

  const handleRegenerateLink = () => {
    Alert.alert(
      "Regenerate invite link?",
      "The old link will stop working immediately. Anyone you already shared it with will need the new one.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Regenerate",
          style: "destructive",
          onPress: async () => {
            setRegeneratingLink(true);
            try {
              const data = await apiRequest<{ inviteCode: string }>(`/groups/${groupId}/invite-link/regenerate`, {
                method: "POST",
              });
              setGroup((prev) => (prev ? { ...prev, invite_code: data.inviteCode } : prev));
            } catch (err) {
              const message = err instanceof ApiError ? err.message : "Couldn't regenerate the link. Try again.";
              Alert.alert("Couldn't regenerate link", message);
            } finally {
              setRegeneratingLink(false);
            }
          },
        },
      ]
    );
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
        "This group has active contributions. Contact Chiuba support to close it down safely."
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
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="px-5 pt-4 pb-4 flex-row items-center" style={{ backgroundColor: tokens.surface, borderBottomWidth: 1, borderBottomColor: tokens.border }}>
        <TouchableOpacity onPress={() => navigation.goBack()} className="flex-row items-center">
          <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
          <Text style={[typography.screenTitle, { marginLeft: 16, color: tokens.textPrimary }]}>Group Settings</Text>
        </TouchableOpacity>
      </View>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 40 }}>
        <View className="px-5">
          {isActive && (
            <View className="mt-5">
              <LockedNotice text="Contributions are already active for this group. Contribution amount, frequency, member cap, and payout order are locked for the rest of the cycle." tokens={tokens} />
            </View>
          )}

          <SectionCard title="Group Details" tokens={tokens}>
            <FieldInput label="Name" value={name} onChangeText={setName} tokens={tokens} />
            <FieldInput label="Location" value={location} onChangeText={setLocation} tokens={tokens} />
            <FieldInput
              label="Contribution Amount (₦)"
              value={contribution}
              onChangeText={setContribution}
              editable={!isActive}
              keyboardType="numeric"
              tokens={tokens}
            />
            {isLeader && (
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={handleSave}
                disabled={saving}
                style={{ backgroundColor: tokens.primary, borderRadius: radius.full, paddingVertical: 14, alignItems: "center", marginTop: 4, opacity: saving ? 0.6 : 1 }}
              >
                {saving ? <ActivityIndicator color={tokens.onPrimary} /> : <Text style={[typography.button, { color: tokens.onPrimary }]}>Save Changes</Text>}
              </TouchableOpacity>
            )}
          </SectionCard>

          {isLeader && (
            <SectionCard title="Invite via Link" tokens={tokens}>
              <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginBottom: 16 }]}>
                Share this link — anyone who opens it can join {group.name} directly.
              </Text>
              <View
                className="rounded-xl px-4 py-3 mb-4"
                style={{ backgroundColor: tokens.background, borderWidth: 1, borderColor: tokens.border }}
              >
                <Text style={[typography.body, { color: tokens.textPrimary }]} numberOfLines={1}>
                  {group.invite_code ? buildGroupInviteLink(group.invite_code) : "No invite link yet"}
                </Text>
              </View>
              <View className="flex-row gap-3 mb-3">
                <TouchableOpacity
                  className="flex-1 rounded-full py-3.5 items-center flex-row justify-center"
                  activeOpacity={0.7}
                  style={{ backgroundColor: tokens.background, borderWidth: 1, borderColor: tokens.border }}
                  onPress={handleCopyLink}
                  disabled={!group.invite_code}
                >
                  <Ionicons
                    name={linkCopied ? "checkmark" : "copy-outline"}
                    size={16}
                    color={linkCopied ? tokens.primary : tokens.textPrimary}
                    style={{ marginRight: 6 }}
                  />
                  <Text style={[typography.button, { fontSize: 14, color: linkCopied ? tokens.primary : tokens.textPrimary }]}>
                    {linkCopied ? "Copied!" : "Copy"}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  className="flex-1 rounded-full py-3.5 items-center flex-row justify-center"
                  activeOpacity={0.8}
                  style={{ backgroundColor: tokens.primary }}
                  onPress={handleShareLink}
                  disabled={!group.invite_code}
                >
                  <Ionicons name="share-social-outline" size={16} color={tokens.onPrimary} style={{ marginRight: 6 }} />
                  <Text style={[typography.button, { fontSize: 14, color: tokens.onPrimary }]}>Share</Text>
                </TouchableOpacity>
              </View>
              <TouchableOpacity activeOpacity={0.7} onPress={handleRegenerateLink} disabled={regeneratingLink}>
                {regeneratingLink ? (
                  <ActivityIndicator color={tokens.error} size="small" />
                ) : (
                  <Text style={[typography.label, { color: tokens.error, textAlign: "center" }]}>
                    Regenerate link
                  </Text>
                )}
              </TouchableOpacity>
            </SectionCard>
          )}

          {isLeader && (
            <SectionCard title="Invite a Member" tokens={tokens}>
              <Text style={[typography.secondaryBody, { marginBottom: 12, color: tokens.textSecondary }]}>
                Only you, as group leader, can invite someone into this group.
              </Text>
              <View className="flex-row items-center" style={{ gap: 10 }}>
                <View
                  className="flex-1 flex-row items-center"
                  style={{ backgroundColor: tokens.card, borderRadius: 14, borderWidth: 1, borderColor: tokens.border, paddingHorizontal: 16, paddingVertical: 14 }}
                >
                  <TextInput
                    className="flex-1"
                    style={[typography.cardTitle, { color: tokens.textPrimary }]}
                    placeholder="Phone number"
                    placeholderTextColor={tokens.textSecondary}
                    value={phoneNumber}
                    onChangeText={setPhoneNumber}
                    keyboardType="phone-pad"
                  />
                </View>
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={handleSendInvite}
                  disabled={inviting}
                  style={{ backgroundColor: tokens.primary, borderRadius: radius.full, paddingHorizontal: 20, paddingVertical: 14, opacity: inviting ? 0.6 : 1 }}
                >
                  {inviting ? <ActivityIndicator color={tokens.onPrimary} size="small" /> : <Text style={[typography.button, { color: tokens.onPrimary }]}>Invite</Text>}
                </TouchableOpacity>
              </View>

              {outgoingInvites.length > 0 && (
                <View className="mt-4">
                  <Text style={[typography.label, { marginBottom: 8, color: tokens.textSecondary }]}>
                    Pending ({outgoingInvites.length})
                  </Text>
                  {outgoingInvites.map((invite) => (
                    <View
                      key={invite.user_id}
                      className="flex-row items-center justify-between py-2.5"
                      style={{ borderBottomWidth: 1, borderBottomColor: tokens.border }}
                    >
                      <View className="flex-row items-center flex-1">
                        <View className="mr-3">
                          <UserAvatar name={invite.fullName} seed={invite.user_id} photoUrl={invite.avatarUrl} size={32} />
                        </View>
                        <Text style={[typography.body, { color: tokens.textPrimary }]}>{invite.fullName}</Text>
                      </View>
                      <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>
                        Invite pending
                      </Text>
                    </View>
                  ))}
                </View>
              )}
            </SectionCard>
          )}

          {isLeader && (
            <SectionCard title="Transfer Leadership" tokens={tokens}>
              <Text style={[typography.secondaryBody, { marginBottom: 12, color: tokens.textSecondary }]}>
                Pick another active member to take over as leader. This happens immediately, no confirmation needed from them.
              </Text>
              {activeMembers.length === 0 ? (
                <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>No other active members yet.</Text>
              ) : (
                activeMembers.map((member, index) => (
                  <TouchableOpacity
                    key={member.user_id}
                    activeOpacity={0.7}
                    onPress={() => handleTransferLeadership(member)}
                    disabled={transferring}
                    className="flex-row items-center py-3"
                    style={{
                      opacity: transferring ? 0.6 : 1,
                      borderBottomWidth: index < activeMembers.length - 1 ? 1 : 0,
                      borderBottomColor: tokens.border,
                    }}
                  >
                    <View className="mr-3">
                      <UserAvatar name={member.fullName} seed={member.user_id} photoUrl={member.avatarUrl} size={40} />
                    </View>
                    <Text style={[typography.cardTitle, { flex: 1, color: tokens.textPrimary }]}>{member.fullName}</Text>
                    <Ionicons name="chevron-forward" size={18} color={tokens.textSecondary} />
                  </TouchableOpacity>
                ))
              )}
            </SectionCard>
          )}

          {isLeader ? (
            <SectionCard title="Dissolve Group" tokens={tokens}>
              <Text style={[typography.secondaryBody, { marginBottom: 16, color: tokens.textSecondary }]}>
                {isActive
                  ? "This group has active contributions and can't be dissolved from the app."
                  : "This permanently ends the group before any contributions have started."}
              </Text>
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={handleDissolve}
                disabled={actioning}
                style={{
                  borderRadius: radius.full,
                  paddingVertical: 14,
                  alignItems: "center",
                  borderWidth: 1,
                  borderColor: isActive ? tokens.border : `${tokens.error}66`,
                  backgroundColor: isActive ? tokens.background : `${tokens.error}1A`,
                  opacity: actioning ? 0.6 : 1,
                }}
              >
                {actioning ? (
                  <ActivityIndicator color={tokens.error} size="small" />
                ) : (
                  <Text style={[typography.button, { color: isActive ? tokens.textSecondary : tokens.error }]}>
                    Dissolve Group
                  </Text>
                )}
              </TouchableOpacity>
            </SectionCard>
          ) : (
            <SectionCard title="Leave Group" tokens={tokens}>
              <Text style={[typography.secondaryBody, { marginBottom: 16, color: tokens.textSecondary }]}>
                {isActive
                  ? "You can only leave before the group's cycle starts. Once contributions begin, reach out to your group leader."
                  : "You can leave freely — the cycle hasn't started yet."}
              </Text>
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={handleLeave}
                disabled={actioning}
                style={{
                  borderRadius: radius.full,
                  paddingVertical: 14,
                  alignItems: "center",
                  borderWidth: 1,
                  borderColor: isActive ? tokens.border : `${tokens.error}66`,
                  backgroundColor: isActive ? tokens.background : `${tokens.error}1A`,
                  opacity: actioning ? 0.6 : 1,
                }}
              >
                {actioning ? (
                  <ActivityIndicator color={tokens.error} size="small" />
                ) : (
                  <Text style={[typography.button, { color: isActive ? tokens.textSecondary : tokens.error }]}>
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

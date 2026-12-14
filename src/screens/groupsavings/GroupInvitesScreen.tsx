import { useCallback, useEffect, useState } from "react";
import { View, Text, TouchableOpacity, ScrollView, Alert, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { ApiError } from "../../lib/apiClient";
import { GroupInviteCard } from "../../components/GroupInviteCard";
import { fetchGroupInvites, acceptGroupInvite, declineGroupInvite, type GroupInvite } from "../../lib/groupInvites";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";

function EmptyState({ tokens }: { tokens: ThemeTokens }) {
  return (
    <View className="items-center justify-center" style={{ paddingVertical: 64 }}>
      <View className="h-16 w-16 rounded-full items-center justify-center mb-4" style={{ backgroundColor: tokens.card }}>
        <Ionicons name="mail-open-outline" size={30} color={tokens.primary} />
      </View>
      <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>No pending invitations</Text>
      <Text style={[typography.secondaryBody, { textAlign: "center", marginTop: 4, paddingHorizontal: 32, color: tokens.textSecondary }]}>
        When a group leader invites you, it will show up here.
      </Text>
    </View>
  );
}

export function GroupInvitesScreen({ navigation }: RootStackScreenProps<"GroupInvites">) {
  const { tokens } = useTheme();
  const [invites, setInvites] = useState<GroupInvite[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadInvites = useCallback(async () => {
    setLoading(true);
    try {
      setInvites(await fetchGroupInvites());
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
      await acceptGroupInvite(id);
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
      await declineGroupInvite(id);
      setInvites((prev) => prev.filter((i) => i.id !== id));
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Couldn't decline this invitation. Try again.";
      Alert.alert("Couldn't decline invitation", message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="px-5 pt-4 pb-4 flex-row items-center" style={{ backgroundColor: tokens.surface, borderBottomWidth: 1, borderBottomColor: tokens.border }}>
        <TouchableOpacity onPress={() => navigation.goBack()} className="flex-row items-center">
          <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
          <Text style={[typography.screenTitle, { marginLeft: 16, color: tokens.textPrimary }]}>Group Invitations</Text>
        </TouchableOpacity>
      </View>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 20, paddingTop: 16 }}>
        {loading ? (
          <View style={{ paddingVertical: 64, alignItems: "center" }}>
            <ActivityIndicator color={tokens.primary} />
          </View>
        ) : invites.length === 0 ? (
          <EmptyState tokens={tokens} />
        ) : (
          invites.map((invite) => (
            <GroupInviteCard
              key={invite.id}
              invite={invite}
              busy={busyId === invite.id}
              onAccept={() => handleAccept(invite.id, invite.groupName)}
              onDecline={() => handleDecline(invite.id)}
              tokens={tokens}
            />
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

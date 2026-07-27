
import { useEffect, useState } from "react";
import { View, Text, TouchableOpacity, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { apiRequest, ApiError } from "../../lib/apiClient";
import { UserAvatar } from "../../components/UserAvatar";

type Preview = {
  groupName: string;
  leaderName: string;
  leaderAvatarUrl: string | null;
  memberCount: number;
  maxMembers: number;
};

export function GroupInvitePreviewScreen({ navigation, route }: RootStackScreenProps<"GroupInvitePreview">) {
  const { tokens } = useTheme();
  const { inviteCode } = route.params;

  const [loading, setLoading] = useState(true);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);

  useEffect(() => {
    load();
  }, [inviteCode]);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const data = await apiRequest<Preview>(`/groups/invite/${inviteCode}/preview`);
      setPreview(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load this invitation. Check your connection.");
    } finally {
      setLoading(false);
    }
  }

  function handleCancel() {
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      navigation.reset({ index: 0, routes: [{ name: "MainTabs" }] });
    }
  }

  async function handleJoin() {
    setJoining(true);
    try {
      const data = await apiRequest<{ groupId: string }>("/groups/join", {
        method: "POST",
        body: { inviteCode },
      });
      navigation.reset({
        index: 0,
        routes: [{ name: "GroupDashboard", params: { groupId: data.groupId } }],
      });
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Couldn't join this group. Try again.";
      setError(message);
    } finally {
      setJoining(false);
    }
  }

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="flex-1 items-center justify-center px-6">
        {loading ? (
          <ActivityIndicator color={tokens.primary} />
        ) : !preview ? (
          <>
            <Ionicons name="link-outline" size={40} color={tokens.textSecondary} style={{ marginBottom: 16 }} />
            <Text style={[typography.cardTitle, { fontSize: 18, color: tokens.textPrimary, textAlign: "center", marginBottom: 8 }]}>
              Invalid or expired link
            </Text>
            <Text style={[typography.body, { color: tokens.textSecondary, textAlign: "center", marginBottom: 24 }]}>
              {error}
            </Text>
            <TouchableOpacity
              className="rounded-2xl px-6 py-3"
              activeOpacity={0.8}
              style={{ backgroundColor: tokens.primary }}
              onPress={handleCancel}
            >
              <Text style={[typography.button, { color: tokens.onPrimary }]}>Back to Home</Text>
            </TouchableOpacity>
          </>
        ) : (
          <View
            className="w-full rounded-3xl p-6 items-center"
            style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}
          >
            <View
              className="w-16 h-16 rounded-2xl items-center justify-center mb-4"
              style={{ backgroundColor: tokens.primary }}
            >
              <Ionicons name="people" size={28} color={tokens.onPrimary} />
            </View>
            <Text style={[typography.display, { fontSize: 22, color: tokens.textPrimary, textAlign: "center", marginBottom: 6 }]}>
              {preview.groupName}
            </Text>
            <Text style={[typography.body, { color: tokens.textSecondary, marginBottom: 20 }]}>
              You've been invited to join this group
            </Text>

            <View className="w-full flex-row justify-between mb-6">
              <View className="flex-1 items-center">
                <Text style={[typography.caption, { color: tokens.textSecondary, marginBottom: 4 }]}>Group Leader</Text>
                <View className="mb-1">
                  <UserAvatar name={preview.leaderName} photoUrl={preview.leaderAvatarUrl} size={32} />
                </View>
                <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>{preview.leaderName}</Text>
              </View>
              <View className="flex-1 items-center">
                <Text style={[typography.caption, { color: tokens.textSecondary, marginBottom: 4 }]}>Members</Text>
                <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>
                  {preview.memberCount}/{preview.maxMembers}
                </Text>
              </View>
            </View>

            {error ? (
              <Text style={[typography.secondaryBody, { color: tokens.error, textAlign: "center", marginBottom: 12 }]}>
                {error}
              </Text>
            ) : null}

            <TouchableOpacity
              className="w-full rounded-full py-4 items-center mb-3"
              activeOpacity={0.8}
              style={{ backgroundColor: tokens.primary, opacity: joining ? 0.7 : 1 }}
              onPress={handleJoin}
              disabled={joining}
            >
              {joining ? (
                <ActivityIndicator color={tokens.onPrimary} />
              ) : (
                <Text style={[typography.button, { color: tokens.onPrimary }]}>Join Group</Text>
              )}
            </TouchableOpacity>
            <TouchableOpacity className="w-full items-center py-2" activeOpacity={0.7} onPress={handleCancel} disabled={joining}>
              <Text style={[typography.button, { color: tokens.textSecondary }]}>Cancel</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>
    </SafeAreaView>
  );
}

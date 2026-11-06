import { useState, useCallback } from "react";
import { View, Text, TouchableOpacity, ScrollView, Modal, ActivityIndicator, Alert } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import { useNavigation, useFocusEffect } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import type { RootStackParamList } from "../navigation/types";
import { useTheme } from "../theme/ThemeProvider";
import { typography } from "../theme/typography";
import { apiRequest } from "../lib/apiClient";
import { clearSession } from "../lib/session";
import { unregisterPushToken } from "../lib/pushRegistration";
import { useProfile } from "../hooks/useProfile";
import { useAvatarActions } from "../hooks/useAvatarActions";
import { UserAvatar } from "../components/UserAvatar";

type MyGroup = {
  groupId: string;
  name: string;
  status: string;
  contributionAmount: number;
  frequency: string;
  currentCycle: number;
  cycleInRotation?: number;
  totalCyclesPlanned: number;
};

function formatMemberSince(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-NG", { month: "short", year: "numeric" });
}

type SettingsItemProps = {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle?: string;
  onPress?: () => void;
};

function SettingsItem({ icon, title, subtitle, onPress }: SettingsItemProps) {
  const { tokens } = useTheme();
  return (
    <TouchableOpacity
      className="flex-row items-center py-4"
      activeOpacity={0.7}
      onPress={onPress}
    >
      <Ionicons
        name={icon}
        size={26}
        color={tokens.primaryDark}
        style={{ width: 36 }}
      />
      <View className="flex-1 ml-3">
        <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>{title}</Text>
        {subtitle && (
          <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 2 }]}>{subtitle}</Text>
        )}
      </View>
      <Ionicons name="chevron-forward" size={20} color={tokens.textSecondary} />
    </TouchableOpacity>
  );
}

export function ProfileScreen() {
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { tokens } = useTheme();
  const { profile, refetch: refetchProfile } = useProfile();
  const { uploading, promptChange } = useAvatarActions({
    hasPhoto: !!profile?.profileImageUrl,
    onUpdated: () => refetchProfile(),
  });
  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [myGroups, setMyGroups] = useState<MyGroup[]>([]);
  const [groupsLoading, setGroupsLoading] = useState(true);

  const loadMyGroups = useCallback(async () => {
    try {
      const res = await apiRequest<{ groups: MyGroup[] }>("/groups/mine");
      setMyGroups(res.groups);
    } catch {
      setMyGroups([]);
    } finally {
      setGroupsLoading(false);
    }
  }, []);

  // Refetch on focus, not just mount — a group joined/created elsewhere
  // (Find Groups, an invite link) should show up here without a manual pull.
  useFocusEffect(
    useCallback(() => {
      loadMyGroups();
    }, [loadMyGroups])
  );

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await unregisterPushToken();
      await apiRequest("/auth/logout", { method: "POST" }).catch(() => {
        // Best-effort — logout must still succeed locally even if this call fails
        // (offline, expired token, etc). The client dropping its token is what matters.
      });
      await clearSession();
      setShowLogoutModal(false);
      navigation.reset({ index: 0, routes: [{ name: "Welcome" }] });
    } catch (err) {
      console.error("[LOGOUT] Failed to clear local session:", (err as Error).message);
      Alert.alert("Couldn't log out", "Something went wrong on this device. Please try again.");
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="flex-row items-center justify-between px-5 pt-2 pb-3">
        <TouchableOpacity activeOpacity={0.7} hitSlop={8}>
          <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
        </TouchableOpacity>
        <Text style={[typography.screenTitle, { color: tokens.primaryDark }]}>
          Profile
        </Text>
        <TouchableOpacity
          activeOpacity={0.7}
          hitSlop={8}
          onPress={() => navigation.navigate("EditProfile")}
        >
          <Text style={[typography.button, { color: tokens.primaryDark }]}>
            Edit
          </Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 40 }}
      >
        <View className="items-center pt-6 pb-2">
          <TouchableOpacity activeOpacity={0.85} onPress={promptChange} className="relative mb-5">
            <UserAvatar
              name={profile?.fullName ?? "?"}
              photoUrl={profile?.profileImageUrl}
              size={112}
              editable
              loading={uploading}
            />
          </TouchableOpacity>

          <Text style={[typography.screenTitle, { color: tokens.textPrimary, marginBottom: 4 }]}>
            {profile?.fullName ?? "—"}
          </Text>
          <Text style={[typography.body, { color: tokens.textSecondary, marginBottom: 4 }]}>{profile?.phone ?? "—"}</Text>
          {!!profile?.accountNumber && (
            <View className="flex-row items-center mb-1">
              <Text style={[typography.body, { color: tokens.textPrimary }]}>
                {profile.accountNumber}
              </Text>
              <TouchableOpacity
                className="ml-2"
                activeOpacity={0.7}
                hitSlop={8}
                onPress={async () => {
                  await Clipboard.setStringAsync(profile.accountNumber!);
                }}
              >
                <Ionicons name="copy-outline" size={18} color={tokens.textSecondary} />
              </TouchableOpacity>
            </View>
          )}
          <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>
            Member since {formatMemberSince(profile?.memberSince ?? null)}
          </Text>
        </View>

        <View className="mx-5 mt-4 mb-5">
          <View style={{ height: 1, backgroundColor: tokens.border }} />
        </View>

        <View className="px-5">
          <View className="flex-row items-center mb-4">
            <Text style={[typography.sectionTitle, { color: tokens.textPrimary }]}>My Groups</Text>
            <View
              className="ml-2.5 rounded-full items-center justify-center"
              style={{
                backgroundColor: tokens.border,
                width: 26,
                height: 26,
              }}
            >
              <Text style={[typography.label, { color: tokens.primaryDark }]}>
                {myGroups.length}
              </Text>
            </View>
          </View>

          {groupsLoading ? (
            <ActivityIndicator color={tokens.primary} style={{ paddingVertical: 12 }} />
          ) : myGroups.length === 0 ? (
            <TouchableOpacity
              className="rounded-2xl p-5 items-center"
              activeOpacity={0.7}
              style={{ borderWidth: 1, borderColor: tokens.border, borderStyle: "dashed" }}
              onPress={() => navigation.navigate("SavingPurpose")}
            >
              <Ionicons name="people-outline" size={28} color={tokens.textSecondary} />
              <Text style={[typography.cardTitle, { color: tokens.textPrimary, marginTop: 8 }]}>
                You're not in a group yet
              </Text>
              <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 2, textAlign: "center" }]}>
                Join or create a group savings circle to get started
              </Text>
            </TouchableOpacity>
          ) : (
            myGroups.map((group) => (
              <TouchableOpacity
                key={group.groupId}
                className="mb-3 rounded-2xl p-4"
                activeOpacity={0.7}
                style={{ borderWidth: 1, borderColor: tokens.border }}
                onPress={() => navigation.navigate("GroupDashboard", { groupId: group.groupId })}
              >
                <View className="flex-row">
                  <View className="flex-1">
                    <Text style={[typography.cardTitle, { color: tokens.textPrimary, marginBottom: 4 }]}>
                      {group.name}
                    </Text>
                    <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginBottom: 2 }]}>
                      Cycle {group.cycleInRotation ?? group.currentCycle} of {group.totalCyclesPlanned} · {group.status === "forming" ? "Forming" : "Active"}
                    </Text>
                    <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>
                      ₦{group.contributionAmount.toLocaleString()} / {group.frequency}
                    </Text>
                  </View>
                  <View className="flex-row items-center ml-3">
                    <Ionicons name="chevron-forward" size={18} color={tokens.textSecondary} />
                  </View>
                </View>
              </TouchableOpacity>
            ))
          )}
        </View>

        <View className="mx-5 my-5">
          <View style={{ height: 1, backgroundColor: tokens.border }} />
        </View>

        <View className="px-5">
          <Text style={[typography.sectionTitle, { color: tokens.textPrimary, marginBottom: 8 }]}>
            Account & Settings
          </Text>
          <SettingsItem
            icon="person-circle-outline"
            title="Personal Information"
            subtitle="Name, phone, BVN"
            onPress={() => navigation.navigate("PersonalProfile")}
          />
          <SettingsItem
            icon="gift-outline"
            title="Invite Friends"
            subtitle="Share your referral link"
            onPress={() => navigation.navigate("Referral")}
          />
          <SettingsItem
            icon="shield-outline"
            title="Security"
            subtitle="PIN, biometrics"
            onPress={() => navigation.navigate("Security")}
          />
          <SettingsItem
            icon="receipt-outline"
            title="Transaction History"
            subtitle="View all transactions"
            onPress={() => navigation.navigate("MainTabs", { screen: "Activity", params: undefined })}
          />
          <SettingsItem
            icon="business-outline"
            title="Linked Accounts"
            subtitle="Your account & withdrawal history"
            onPress={() => navigation.navigate("LinkedAccounts")}
          />
          <SettingsItem
            icon="notifications-outline"
            title="Notifications"
            subtitle="Push, email, SMS settings"
            onPress={() => navigation.navigate("Notifications")}
          />
          <SettingsItem
            icon="contrast-outline"
            title="Appearance"
            subtitle="Light, Dark, System Default"
            onPress={() => navigation.navigate("AppearanceSettings")}
          />
          <SettingsItem
            icon="color-palette-outline"
            title="Theme"
            subtitle="Accent color"
            onPress={() => navigation.navigate("ThemeSettings")}
          />
          <SettingsItem
            icon="settings-outline"
            title="Preferences"
            subtitle="Language, currency"
            onPress={() => Alert.alert("Coming Soon", "Language and currency preferences aren't available yet — Chiuba currently supports English and Naira only.")}
          />
        </View>

        <View className="mx-5 my-5">
          <View style={{ height: 1, backgroundColor: tokens.border }} />
        </View>

        <View className="px-5">
          <Text style={[typography.sectionTitle, { color: tokens.textPrimary, marginBottom: 8 }]}>
            Support & Legal
          </Text>
          <SettingsItem
            icon="help-circle-outline"
            title="Help & Support"
            subtitle="FAQ, live chat, tickets"
            onPress={() => navigation.navigate("HelpSupport")}
          />
          <SettingsItem
            icon="chatbubble-ellipses-outline"
            title="Feedback Centre"
            subtitle="Feedback, suggestions, ideas"
            onPress={() => navigation.navigate("FeedbackCentre")}
          />
          <SettingsItem
            icon="document-text-outline"
            title="Terms of Service"
            onPress={() => navigation.navigate("LegalDocument", { doc: "terms" })}
          />
          <SettingsItem
            icon="lock-closed-outline"
            title="Privacy Policy"
            onPress={() => navigation.navigate("LegalDocument", { doc: "privacy" })}
          />
          <SettingsItem
            icon="people-outline"
            title="Group Savings Terms"
            onPress={() => navigation.navigate("LegalDocument", { doc: "group-savings" })}
          />
          <SettingsItem
            icon="shield-checkmark-outline"
            title="Your Rights"
            subtitle="Consumer rights, plain and simple"
            onPress={() => navigation.navigate("LegalDocument", { doc: "consumer-rights" })}
          />
          <SettingsItem
            icon="information-circle-outline"
            title="Cookie Policy"
            onPress={() => navigation.navigate("LegalDocument", { doc: "cookies" })}
          />
        </View>

        <View className="mx-5 mt-6 mb-4">
          <TouchableOpacity
            className="rounded-full py-4 items-center"
            activeOpacity={0.7}
            style={{ backgroundColor: `${tokens.error}1A` }}
            onPress={() => setShowLogoutModal(true)}
          >
            <Text style={[typography.button, { color: tokens.error }]}>
              Log Out
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            className="items-center py-3"
            activeOpacity={0.7}
            onPress={() => navigation.navigate("DeleteAccount")}
          >
            <Text style={[typography.secondaryBody, { color: tokens.error }]}>
              Delete Account
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>

      <Modal
        visible={showLogoutModal}
        transparent
        animationType="fade"
        onRequestClose={() => { if (!loggingOut) setShowLogoutModal(false); }}
      >
        <View
          className="flex-1 items-center justify-center px-8"
          style={{ backgroundColor: "rgba(0,0,0,0.4)" }}
        >
          <View
            className="w-full rounded-3xl p-6"
            style={{ backgroundColor: tokens.surface }}
          >
            <Text style={[typography.cardTitle, { fontSize: 19, color: tokens.textPrimary, marginBottom: 8 }]}>
              Log out?
            </Text>
            <Text style={[typography.body, { color: tokens.textSecondary, marginBottom: 24 }]}>
              You will need to sign in again to access your account.
            </Text>
            <View className="flex-row gap-3">
              <TouchableOpacity
                className="flex-1 rounded-full py-4 items-center"
                activeOpacity={0.7}
                style={{ backgroundColor: tokens.card }}
                onPress={() => setShowLogoutModal(false)}
                disabled={loggingOut}
              >
                <Text style={[typography.button, { color: tokens.textPrimary }]}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                className="flex-1 rounded-full py-4 items-center"
                activeOpacity={0.7}
                style={{ backgroundColor: tokens.error }}
                onPress={handleLogout}
                disabled={loggingOut}
              >
                {loggingOut ? (
                  <ActivityIndicator color={tokens.onPrimary} />
                ) : (
                  <Text style={[typography.button, { color: tokens.onPrimary }]}>Log Out</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

import { useCallback, useEffect, useMemo, useState } from "react";
import { View, Text, ScrollView, TouchableOpacity, AppState, Alert } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation, useFocusEffect } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import type { RootStackParamList } from "../navigation/types";
import { BalanceCard } from "../components/BalanceCard";
import { HomeGroupCard } from "../components/HomeGroupCard";
import { QuickActions } from "../components/QuickActions";
import { PayAndBuy } from "../components/PayAndBuy";
import { TransactionItem } from "../components/TransactionItem";
import type { Transaction } from "../data/mockData";
import { useTheme } from "../theme/ThemeProvider";
import { typography } from "../theme/typography";
import { apiRequest } from "../lib/apiClient";
import { buildDetailsParams, type StatementEntry } from "./ActivityScreen";
import { categoryVisual } from "../lib/statementDisplay";
import { useProfile } from "../hooks/useProfile";
import { UserAvatar } from "../components/UserAvatar";
import { registerForPushNotifications, watchPushTokenChanges } from "../lib/pushRegistration";
import { GroupInviteCard } from "../components/GroupInviteCard";
import { fetchGroupInvites, acceptGroupInvite, declineGroupInvite, invitesErrorMessage, createInvitesController, wireInvitesRefresh, type InvitesState } from "../lib/groupInvites";
import { subscribeInvitesChanged } from "../lib/pendingInvite";

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function firstNameOf(fullName: string | null): string {
  if (!fullName) return "";
  return fullName.trim().split(/\s+/)[0];
}

function relativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.round(diffMs / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `Today, ${new Date(iso).toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit" })}`;
  const days = Math.round(hours / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString("en-NG", { day: "numeric", month: "short" });
}

// Adapts a real statement entry onto TransactionItem's existing display
// props — TransactionItem/its card visual stay exactly as designed; only
// the data source and navigation are real now, not the mock RECENT_TRANSACTIONS
// array this screen used to read.
function toDisplayTransaction(entry: StatementEntry): Transaction {
  const visual = categoryVisual(entry.category);
  return {
    id: entry.id,
    title: entry.counterparty ?? visual.title,
    subtitle: entry.description,
    amount: entry.amount.toLocaleString("en-NG", { minimumFractionDigits: 2 }),
    type: entry.entryType === "credit" ? "credit" : "debit",
    time: relativeTime(entry.createdAt),
    // "all" is a filter-only pseudo-status on StatementStatusKey — never a
    // real entry's own status — so entry.status is always a genuine one here.
    status: entry.status === "all" ? undefined : entry.status,
  };
}

export function HomeScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { tokens } = useTheme();
  const { profile } = useProfile();
  const [hasUnreadNotifications, setHasUnreadNotifications] = useState(false);
  const [invitesState, setInvitesState] = useState<InvitesState>({ invites: [], busyId: null });
  const pendingInvites = invitesState.invites;
  const [recentEntries, setRecentEntries] = useState<StatementEntry[]>([]);
  const [transactionsError, setTransactionsError] = useState(false);

  // Home is only reachable after PIN/biometric unlock, so this is the first
  // moment a push token can be safely tied to the authenticated user.
  useEffect(() => {
    void registerForPushNotifications();
    return watchPushTokenChanges();
  }, []);

  // Pending group invitations come from the server every time: when the screen is shown, when the app returns to the foreground, and the moment
  // an invitation link has been redeemed (so one opened before sign-in appears as soon as the person reaches Home). They stay until the person
  // accepts, declines or the invitation can no longer be accepted.
  // What the card does (loading, accepting, declining, one action at a time, never showing a stale answer) is in createInvitesController
  // (src/lib/groupInvites.ts, tested); this screen only supplies the phone-specific parts.
  const invites = useMemo(() => createInvitesController({
    fetch: fetchGroupInvites, accept: acceptGroupInvite, decline: declineGroupInvite,
    notify: (title, message) => Alert.alert(title, message), errorMessage: invitesErrorMessage, onChange: setInvitesState,
  }), []);
  const loadInvites = useCallback(() => { void invites.load(); }, [invites]);

  useEffect(() => wireInvitesRefresh({
    onAppState: (listener) => AppState.addEventListener("change", listener),
    subscribeChanged: subscribeInvitesChanged,
    load: loadInvites,
  }), [loadInvites]);

  useFocusEffect(
    useCallback(() => {
      apiRequest<{ unreadCount: number }>("/notifications/unread-count")
        .then((res) => setHasUnreadNotifications(res.unreadCount > 0))
        .catch(() => {}); // badge silently stays as-is on a transient failure — not worth an error UI for a dot

      loadInvites();

      const now = new Date();
      const params = new URLSearchParams({ month: String(now.getMonth() + 1), year: String(now.getFullYear()) });
      setTransactionsError(false);
      apiRequest<{ entries: StatementEntry[] }>(`/wallet/statement?${params.toString()}`)
        .then((res) => setRecentEntries(res.entries.slice(0, 4)))
        .catch(() => {
          setRecentEntries([]);
          setTransactionsError(true);
        });
    }, [loadInvites])
  );
  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }} edges={["top"]}>
      <View className="px-6 pt-2 pb-4">
        <View className="flex-row items-center justify-between">
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => navigation.navigate("PersonalProfile")}
            className="flex-row items-center"
          >
            <View className="mr-4">
              <UserAvatar name={profile?.fullName ?? "?"} photoUrl={profile?.profileImageUrl} size={56} showBadge />
            </View>
            <View>
              <Text style={[typography.body, { color: tokens.textSecondary }]}>{greeting()}</Text>
              <Text style={[typography.screenTitle, { color: tokens.textPrimary, marginTop: -1 }]}>
                {firstNameOf(profile?.fullName ?? null) || "there"}
              </Text>
            </View>
          </TouchableOpacity>
          <View className="flex-row gap-2">
            <TouchableOpacity
              onPress={() => navigation.navigate("HelpSupport")}
              activeOpacity={0.7}
              className="h-11 w-11 items-center justify-center rounded-full"
              style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}
            >
              <Ionicons name="headset-outline" size={20} color={tokens.textSecondary} />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => navigation.navigate("NotificationInbox")}
              activeOpacity={0.7}
              className="relative h-11 w-11 items-center justify-center rounded-full"
              style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}
            >
              <Ionicons name="notifications-outline" size={20} color={tokens.textSecondary} />
              {hasUnreadNotifications && (
                <View className="absolute top-2 right-2 h-2 w-2 rounded-full" style={{ backgroundColor: tokens.error }} />
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 24 }}>
        <View className="px-6 mt-2">
          <BalanceCard />
        </View>

        {pendingInvites.length > 0 && (
          <View className="px-6 mt-4">
            {pendingInvites.map((invite) => (
              <GroupInviteCard
                key={invite.id}
                invite={invite}
                collapsible
                busy={invitesState.busyId === invite.id}
                tokens={tokens}
                onAccept={() => void invites.accept(invite)}
                onDecline={() => void invites.decline(invite)}
              />
            ))}
          </View>
        )}

        {/* Invite cards already leave space below themselves, so the top margin is only needed without them. */}
        <View className={pendingInvites.length > 0 ? "px-6" : "px-6 mt-4"}>
          <HomeGroupCard />
        </View>

        <View className="px-6 mt-6">
          <QuickActions />
        </View>

        <View className="px-6 mt-6">
          <PayAndBuy />
        </View>

        <View className="px-6 mt-6">
          <View
            className="rounded-2xl p-5"
            style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}
          >
            <View className="flex-row items-center justify-between mb-5">
              <Text style={[typography.sectionTitle, { color: tokens.textPrimary }]}>Recent Transactions</Text>
              <TouchableOpacity
                className="flex-row items-center"
                activeOpacity={0.7}
                onPress={() => navigation.navigate("MainTabs", { screen: "Activity", params: undefined })}
              >
                <Text style={[typography.label, { color: tokens.primaryDark }]}>See All</Text>
              </TouchableOpacity>
            </View>

            {transactionsError ? (
              <Text style={[typography.secondaryBody, { color: tokens.textSecondary, paddingVertical: 8 }]}>
                Couldn't load recent transactions.
              </Text>
            ) : recentEntries.length === 0 ? (
              <Text style={[typography.secondaryBody, { color: tokens.textSecondary, paddingVertical: 8 }]}>
                No transactions yet this month.
              </Text>
            ) : (
              recentEntries.map((entry, index) => (
                <View key={entry.id}>
                  <TransactionItem
                    item={toDisplayTransaction(entry)}
                    onPress={() => navigation.navigate("TransactionDetails", buildDetailsParams(entry))}
                  />
                  {index < recentEntries.length - 1 && <View className="h-px my-1" style={{ backgroundColor: tokens.border }} />}
                </View>
              ))
            )}
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

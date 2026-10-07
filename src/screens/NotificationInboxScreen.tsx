import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View, Text, TouchableOpacity, ScrollView, ActivityIndicator, NativeSyntheticEvent, NativeScrollEvent } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../navigation/types";
import { useTheme } from "../theme/ThemeProvider";
import type { ThemeTokens } from "../theme/tokens";
import { typography } from "../theme/typography";
import { apiRequest, ApiError } from "../lib/apiClient";

type NotifType =
  | "auto-debit"
  | "payout"
  | "emergency"
  | "low-balance"
  | "bonus"
  | "group"
  | "transfer-sent"
  | "transfer-received"
  | "system";

type DeepLink =
  | { screen: "GroupDashboard"; params: { groupId: string } }
  | { screen: "EmergencyFund"; params: { groupId: string } }
  | { screen: "TicketDetail"; params: { ticketId: string } }
  | { screen: "Activity"; params: { initialFilter?: string } }
  | { screen: "BvnNin" }
  | { screen: "Security" }
  | null;

type Notification = {
  id: string;
  type: NotifType;
  title: string;
  body: string;
  time: string;
  createdAt: string;
  read: boolean;
  deepLink: DeepLink;
};

type ApiNotification = {
  id: string;
  canonicalEventId: string;
  category: string;
  priority: string | null;
  title: string;
  body: string;
  read: boolean;
  readAt: string | null;
  createdAt: string;
  deepLink: DeepLink;
};

type NotificationsResponse = {
  notifications: ApiNotification[];
  total: number;
  unreadCount: number;
  page: number;
  limit: number;
};

// ── Canonical event ID / category → display type ────────────────────────────
// The 9 visual types below were hand-designed for specific real scenarios —
// this maps the ~130 real canonical event IDs onto them rather than inventing
// new icons, per "do not redesign, reuse the correct icon for each type."
const ID_TYPE_OVERRIDES: Record<string, NotifType> = {
  "MM-01": "transfer-received", "MM-03": "transfer-sent", "MM-04": "transfer-received", "MM-06": "transfer-sent",
  "GS-19": "emergency", "GS-20": "emergency", "GS-21": "emergency", "GS-22": "emergency", "GS-23": "emergency", "GS-24": "emergency",
  "RL-05": "emergency", "RL-06": "emergency",
  "RW-01": "bonus", "RW-02": "bonus", "RW-03": "bonus", "RW-04": "bonus", "RW-05": "bonus", "RW-06": "bonus", "RW-07": "bonus",
};

const CATEGORY_TYPE_FALLBACK: Record<string, NotifType> = {
  group_contributions:  "auto-debit",
  payouts:               "payout",
  group_activity:         "group",
  low_balance:            "low-balance",
  transaction_alerts:     "system",
  security_alerts:        "low-balance", // reuses the warning visual — no dedicated alert icon exists in this set
  monthly_statements:     "system",
  receipts:               "system",
  promotions:             "bonus",
  account_verification:   "system",
  support_updates:        "system",
};

function inferNotifType(canonicalEventId: string, category: string | null): NotifType {
  return ID_TYPE_OVERRIDES[canonicalEventId] ?? CATEGORY_TYPE_FALLBACK[category ?? ""] ?? "system";
}

// ── Relative time, matching this screen's existing free-text style exactly ──
function formatRelativeTime(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);

  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin} min${diffMin === 1 ? "" : "s"} ago`;

  const isToday = date.toDateString() === now.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday = date.toDateString() === yesterday.toDateString();
  const timeLabel = date.toLocaleTimeString("en-NG", { hour: "numeric", minute: "2-digit" });

  if (isToday) return `Today, ${timeLabel}`;
  if (isYesterday) return `Yesterday, ${timeLabel}`;

  const diffDays = Math.floor(diffMs / 86400000);
  if (diffDays < 7) return `${diffDays} day${diffDays === 1 ? "" : "s"} ago`;

  const diffWeeks = Math.floor(diffDays / 7);
  if (diffWeeks < 5) return `${diffWeeks} week${diffWeeks === 1 ? "" : "s"} ago`;

  const diffMonths = Math.floor(diffDays / 30);
  return `${diffMonths} month${diffMonths === 1 ? "" : "s"} ago`;
}

function mapApiToNotification(n: ApiNotification): Notification {
  return {
    id: n.id,
    type: inferNotifType(n.canonicalEventId, n.category),
    title: n.title,
    body: n.body,
    time: formatRelativeTime(n.createdAt),
    createdAt: n.createdAt,
    read: n.read,
    deepLink: n.deepLink,
  };
}

// Category colors are a fixed legend; types that already reused the app's own
// brand green (auto-debit, emergency, transfer-received, system) tie to the
// theme instead — everything else (reward/gold, warning, category-purple)
// stays fixed, consistent with the rest of the app's status legends.
function typeConfig(type: NotifType, tokens: ThemeTokens): {
  icon: keyof typeof Ionicons.glyphMap; bg: string; color: string;
} {
  switch (type) {
    case "auto-debit":
      return { icon: "arrow-up-circle-outline", bg: tokens.card, color: tokens.primary };
    case "payout":
      return { icon: "cash-outline", bg: "#FEF9C3", color: "#CA8A04" };
    case "emergency":
      return { icon: "shield-outline", bg: tokens.card, color: tokens.primary };
    case "low-balance":
      return { icon: "warning-outline", bg: `${tokens.warning}26`, color: tokens.warning };
    case "bonus":
      return { icon: "gift-outline", bg: "#FEF9C3", color: "#CA8A04" };
    case "group":
      return { icon: "people-outline", bg: "#EDE9FE", color: "#7C3AED" };
    case "transfer-sent":
      return { icon: "arrow-up-outline", bg: "#EDE9FE", color: "#7C3AED" };
    case "transfer-received":
      return { icon: "arrow-down-outline", bg: tokens.card, color: tokens.primary };
    case "system":
      return { icon: "sparkles-outline", bg: tokens.card, color: tokens.primary };
  }
}

function groupByDate(notifications: Notification[]): Record<string, Notification[]> {
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);

  const groups: Record<string, Notification[]> = { Today: [], Yesterday: [], Earlier: [] };
  for (const n of notifications) {
    const d = new Date(n.createdAt);
    if (d.toDateString() === now.toDateString()) groups.Today.push(n);
    else if (d.toDateString() === yesterday.toDateString()) groups.Yesterday.push(n);
    else groups.Earlier.push(n);
  }
  return groups;
}

function NotifCard({ notif, tokens, onPress }: { notif: Notification; tokens: ThemeTokens; onPress: () => void }) {
  const cfg = typeConfig(notif.type, tokens);
  return (
    <TouchableOpacity
      activeOpacity={notif.deepLink ? 0.7 : 1}
      onPress={onPress}
      style={{
        flexDirection: "row",
        paddingVertical: 16,
        paddingHorizontal: 20,
        borderBottomWidth: 1,
        borderBottomColor: tokens.border,
        backgroundColor: notif.read ? tokens.surface : tokens.card,
      }}
    >
      {!notif.read && (
        <View
          style={{
            width: 7,
            height: 7,
            borderRadius: 4,
            backgroundColor: tokens.primary,
            position: "absolute",
            left: 8,
            top: 22,
          }}
        />
      )}
      <View
        style={{
          width: 44,
          height: 44,
          borderRadius: 14,
          backgroundColor: cfg.bg,
          alignItems: "center",
          justifyContent: "center",
          marginRight: 14,
          flexShrink: 0,
        }}
      >
        <Ionicons name={cfg.icon} size={22} color={cfg.color} />
      </View>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
          <Text
            style={[
              typography.cardTitle,
              { fontSize: 15, fontWeight: notif.read ? "600" : "700", color: tokens.textPrimary, flex: 1, marginRight: 8 },
            ]}
          >
            {notif.title}
          </Text>
          <Text style={[typography.caption, { flexShrink: 0, color: tokens.textSecondary }]}>{notif.time}</Text>
        </View>
        <Text style={[typography.secondaryBody, { lineHeight: 19, color: tokens.textSecondary }]}>{notif.body}</Text>
      </View>
    </TouchableOpacity>
  );
}

function SectionLabel({ label, tokens }: { label: string; tokens: ThemeTokens }) {
  return (
    <View style={{ paddingHorizontal: 20, paddingTop: 20, paddingBottom: 8, backgroundColor: tokens.background }}>
      <Text style={[typography.smallLabel, { color: tokens.textSecondary, letterSpacing: 0.8 }]}>
        {label.toUpperCase()}
      </Text>
    </View>
  );
}

const POLL_INTERVAL_MS = 25000;

export function NotificationInboxScreen({
  navigation,
}: RootStackScreenProps<"NotificationInbox">) {
  const { tokens } = useTheme();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadingMoreRef = useRef(false);

  const load = useCallback(async (targetPage: number, append: boolean) => {
    if (!append) { setLoading(true); setError(null); }
    try {
      const res = await apiRequest<NotificationsResponse>(`/notifications?page=${targetPage}&limit=20`);
      const mapped = res.notifications.map(mapApiToNotification);
      setNotifications(prev => (append ? [...prev, ...mapped] : mapped));
      setHasMore(targetPage * res.limit < res.total);
      setPage(targetPage);
    } catch (err) {
      if (!append) setError(err instanceof ApiError ? err.message : "Couldn't load notifications. Check your connection.");
    } finally {
      setLoading(false);
      setLoadingMore(false);
      loadingMoreRef.current = false;
    }
  }, []);

  // Refetch on focus (a reply/transfer/payout elsewhere should show up
  // without a manual pull — same pattern as MyTicketsScreen/TicketDetailScreen)
  // plus a light poll while the screen stays open. No websocket/Realtime lane
  // exists in this app (confirmed: no @supabase/supabase-js dependency, and
  // Realtime isn't even enabled on these tables at the database level) — this
  // is the same "cron/poll over a persistent connection" tradeoff
  // notificationQueue.ts itself already makes for dispatch, just on the read
  // side instead.
  useFocusEffect(
    useCallback(() => {
      load(1, false);
      const interval = setInterval(() => load(1, false), POLL_INTERVAL_MS);
      return () => clearInterval(interval);
    }, [load])
  );

  const unreadCount = notifications.filter((n) => !n.read).length;

  const markAllRead = async () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    try {
      await apiRequest("/notifications/read-all", { method: "POST" });
    } catch {
      // Local state already reflects the intent; a background sync failure
      // here will correct itself on the next focus/poll refetch.
    }
  };

  const handleNotifPress = async (notif: Notification) => {
    if (!notif.read) {
      setNotifications((prev) => prev.map((n) => (n.id === notif.id ? { ...n, read: true } : n)));
      apiRequest(`/notifications/${notif.id}/read`, { method: "POST" }).catch(() => {});
    }
    if (!notif.deepLink) return;
    switch (notif.deepLink.screen) {
      case "GroupDashboard":
        navigation.navigate("GroupDashboard", notif.deepLink.params);
        break;
      case "EmergencyFund":
        navigation.navigate("EmergencyFund", notif.deepLink.params);
        break;
      case "TicketDetail":
        navigation.navigate("TicketDetail", notif.deepLink.params);
        break;
      case "Activity":
        navigation.navigate("MainTabs", { screen: "Activity", params: undefined });
        break;
      case "BvnNin":
        navigation.navigate("BvnNin");
        break;
      case "Security":
        navigation.navigate("Security");
        break;
    }
  };

  const handleScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (loadingMoreRef.current || !hasMore || loading) return;
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    const distanceFromBottom = contentSize.height - contentOffset.y - layoutMeasurement.height;
    if (distanceFromBottom < 200) {
      loadingMoreRef.current = true;
      setLoadingMore(true);
      load(page + 1, true);
    }
  };

  const grouped = useMemo(() => groupByDate(notifications), [notifications]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.surface }}>
      {/* Header */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 20,
          paddingTop: 8,
          paddingBottom: 14,
          borderBottomWidth: 1,
          borderBottomColor: tokens.border,
        }}
      >
        <TouchableOpacity onPress={() => navigation.goBack()} activeOpacity={0.7} hitSlop={8}>
          <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
        </TouchableOpacity>
        <View style={{ flex: 1, alignItems: "center" }}>
          <Text style={[typography.screenTitle, { fontSize: 18, color: tokens.primaryDark }]}>
            Notifications
            {unreadCount > 0 ? (
              <Text style={{ color: tokens.primary }}> · {unreadCount}</Text>
            ) : null}
          </Text>
        </View>
        {unreadCount > 0 ? (
          <TouchableOpacity onPress={markAllRead} activeOpacity={0.7} hitSlop={8}>
            <Text style={[typography.label, { color: tokens.primary }]}>
              Mark all read
            </Text>
          </TouchableOpacity>
        ) : (
          <View style={{ width: 70 }} />
        )}
      </View>

      {loading ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <ActivityIndicator color={tokens.primary} />
        </View>
      ) : error ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 32 }}>
          <Ionicons name="cloud-offline-outline" size={40} color={tokens.disabled} />
          <Text style={[typography.cardTitle, { marginTop: 16, color: tokens.textSecondary, textAlign: "center" }]}>
            {error}
          </Text>
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => load(1, false)}
            style={{ marginTop: 16, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 999, backgroundColor: tokens.primary }}
          >
            <Text style={[typography.button, { color: tokens.onPrimary }]}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          style={{ flex: 1, backgroundColor: tokens.surface }}
          onScroll={handleScroll}
          scrollEventThrottle={200}
        >
          {Object.entries(grouped).map(([label, items]) =>
            items.length > 0 ? (
              <View key={label}>
                <SectionLabel label={label} tokens={tokens} />
                {items.map((n) => (
                  <NotifCard key={n.id} notif={n} tokens={tokens} onPress={() => handleNotifPress(n)} />
                ))}
              </View>
            ) : null
          )}

          {notifications.length === 0 && (
            <View style={{ alignItems: "center", paddingTop: 80, paddingHorizontal: 40 }}>
              <View
                style={{
                  width: 72,
                  height: 72,
                  borderRadius: 36,
                  backgroundColor: tokens.card,
                  alignItems: "center",
                  justifyContent: "center",
                  marginBottom: 20,
                }}
              >
                <Ionicons name="notifications-outline" size={32} color={tokens.primary} />
              </View>
              <Text style={[typography.screenTitle, { fontSize: 18, color: tokens.textPrimary, marginBottom: 8 }]}>
                You're all caught up
              </Text>
              <Text style={[typography.body, { textAlign: "center", lineHeight: 22, color: tokens.textSecondary }]}>
                When something happens in your group or wallet, it shows up here.
              </Text>
            </View>
          )}

          {loadingMore && (
            <View style={{ paddingVertical: 20, alignItems: "center" }}>
              <ActivityIndicator color={tokens.primary} size="small" />
            </View>
          )}

          <View style={{ height: 40 }} />
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

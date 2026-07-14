import { useState } from "react";
import { View, Text, TouchableOpacity, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../navigation/types";
import { useTheme } from "../theme/ThemeProvider";
import type { ThemeTokens } from "../theme/tokens";
import { typography } from "../theme/typography";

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

type Notification = {
  id: string;
  type: NotifType;
  title: string;
  body: string;
  time: string;
  read: boolean;
};

const NOTIFICATIONS: Notification[] = [
  {
    id: "n1",
    type: "low-balance",
    title: "Top up soon",
    body: "Your next debit is Mar 31. Add ₦5,000 before then to avoid a missed contribution.",
    time: "2 mins ago",
    read: false,
  },
  {
    id: "n-tr1",
    type: "transfer-received",
    title: "₦50,000 received",
    body: "John Chidi sent you money. It's in your CHiUBA wallet now.",
    time: "1 hour ago",
    read: false,
  },
  {
    id: "n-tr2",
    type: "transfer-sent",
    title: "₦25,000 sent",
    body: "Your transfer to Ada Nwosu (Zenith Bank) was successful.",
    time: "Today, 08:45 AM",
    read: false,
  },
  {
    id: "n2",
    type: "auto-debit",
    title: "₦5,000 contributed",
    body: "Your Week 4 contribution went through. Ogbete Market Traders.",
    time: "3 days ago",
    read: false,
  },
  {
    id: "n3",
    type: "emergency",
    title: "Payout protected",
    body: "Ada missed her slot but the Emergency Fund stepped in. Chidi got paid on time.",
    time: "3 days ago",
    read: true,
  },
  {
    id: "n4",
    type: "payout",
    title: "₦50,000 is yours",
    body: "Your turn arrived. The money is in your CHiUBA wallet.",
    time: "1 week ago",
    read: true,
  },
  {
    id: "n5",
    type: "bonus",
    title: "Bonus distributed",
    body: "₦900 landed in your wallet. Your Cycle 3 loyalty reward from the Emergency Fund.",
    time: "2 weeks ago",
    read: true,
  },
  {
    id: "n6",
    type: "group",
    title: "Your group is full",
    body: "Ogbete Market Traders now has 10 members. The cycle begins Feb 15.",
    time: "3 weeks ago",
    read: true,
  },
  {
    id: "n7",
    type: "auto-debit",
    title: "₦5,000 contributed",
    body: "Your Week 3 contribution went through. Ogbete Market Traders.",
    time: "4 weeks ago",
    read: true,
  },
  {
    id: "n8",
    type: "system",
    title: "Welcome to CHiUBA",
    body: "You joined your first group. Every contribution builds something real.",
    time: "1 month ago",
    read: true,
  },
];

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

const TODAY_IDS = ["n1", "n-tr1", "n-tr2"];
const YESTERDAY_IDS = ["n2", "n3"];
const EARLIER_IDS = ["n4", "n5", "n6", "n7", "n8"];

function NotifCard({ notif, tokens }: { notif: Notification; tokens: ThemeTokens }) {
  const cfg = typeConfig(notif.type, tokens);
  return (
    <View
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
    </View>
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

export function NotificationInboxScreen({
  navigation,
}: RootStackScreenProps<"NotificationInbox">) {
  const { tokens } = useTheme();
  const [notifications, setNotifications] = useState(NOTIFICATIONS);

  const unreadCount = notifications.filter((n) => !n.read).length;

  const markAllRead = () =>
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));

  const grouped = {
    Today: notifications.filter((n) => TODAY_IDS.includes(n.id)),
    Yesterday: notifications.filter((n) => YESTERDAY_IDS.includes(n.id)),
    Earlier: notifications.filter((n) => EARLIER_IDS.includes(n.id)),
  };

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

      <ScrollView showsVerticalScrollIndicator={false} style={{ backgroundColor: tokens.surface }}>
        {Object.entries(grouped).map(([label, items]) =>
          items.length > 0 ? (
            <View key={label}>
              <SectionLabel label={label} tokens={tokens} />
              {items.map((n) => (
                <NotifCard key={n.id} notif={n} tokens={tokens} />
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

        <View style={{ height: 40 }} />
      </ScrollView>
    </SafeAreaView>
  );
}

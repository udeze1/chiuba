import { useCallback, useState } from "react";
import { View, Text, TouchableOpacity, FlatList, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";
import { apiRequest, ApiError } from "../../lib/apiClient";

const FEEDBACK_TOPIC = "Feedback & Suggestions";

type TicketStatus = "Open" | "In Progress" | "Resolved" | "Closed";

type FeedbackTicket = {
  id: string;
  ref: string;
  title: string;
  date: string;
  updatedAgo: string;
  status: TicketStatus;
  ticket_type: string;
};

// Same status legend as MyTicketsScreen — Feedback IS a support_tickets row
// (ticket_type: "Feedback & Suggestions"), just filtered to that one type
// client-side (GET /support/tickets has no server-side type filter on the
// user-facing route today — filtering here avoids a backend change for a
// pure display concern).
function statusConfig(status: TicketStatus, tokens: ThemeTokens): {
  badge: string; badgeText: string; icon: keyof typeof Ionicons.glyphMap; iconBg: string; iconColor: string;
} {
  switch (status) {
    case "Open":
      return { badge: tokens.primary, badgeText: tokens.onPrimary, icon: "chatbubble-outline", iconBg: "#EDE9FE", iconColor: "#7C3AED" };
    case "In Progress":
      return { badge: "#DBEAFE", badgeText: "#1D4ED8", icon: "sync-outline", iconBg: "#FFF7ED", iconColor: "#EA580C" };
    case "Resolved":
      return { badge: `${tokens.success}26`, badgeText: tokens.success, icon: "checkmark-circle-outline", iconBg: tokens.card, iconColor: tokens.primary };
    case "Closed":
      return { badge: tokens.border, badgeText: tokens.textSecondary, icon: "close-circle-outline", iconBg: "#FEE2E2", iconColor: "#DC2626" };
  }
}

function FeedbackCard({ ticket, tokens, onPress }: { ticket: FeedbackTicket; tokens: ThemeTokens; onPress: () => void }) {
  const config = statusConfig(ticket.status, tokens);
  return (
    <TouchableOpacity
      activeOpacity={0.7}
      onPress={onPress}
      className="flex-row items-center px-4 py-4 mb-3 rounded-2xl"
      style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border }}
    >
      <View className="w-12 h-12 rounded-xl items-center justify-center mr-4" style={{ backgroundColor: config.iconBg }}>
        <Ionicons name={config.icon} size={24} color={config.iconColor} />
      </View>
      <View className="flex-1">
        <View className="flex-row items-center justify-between mb-1">
          <Text style={[typography.caption, { color: tokens.textSecondary }]}>{ticket.ref}</Text>
          <View className="px-2.5 py-0.5 rounded-full" style={{ backgroundColor: config.badge }}>
            <Text style={[typography.smallLabel, { fontSize: 12, color: config.badgeText }]}>{ticket.status}</Text>
          </View>
        </View>
        <Text style={[typography.cardTitle, { fontSize: 15, marginBottom: 4, color: tokens.textPrimary }]}>{ticket.title}</Text>
        <Text style={[typography.caption, { color: tokens.textSecondary }]}>{ticket.date}</Text>
        <Text style={[typography.caption, { marginTop: 2, color: tokens.textSecondary }]}>{ticket.updatedAgo}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={tokens.textSecondary} className="ml-2" />
    </TouchableOpacity>
  );
}

export function MyFeedbackScreen({ navigation }: RootStackScreenProps<"MyFeedback">) {
  const { tokens } = useTheme();
  const [feedback, setFeedback] = useState<FeedbackTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ tickets: FeedbackTicket[] }>("/support/tickets");
      setFeedback(res.tickets.filter((t) => t.ticket_type === FEEDBACK_TOPIC));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load your feedback. Check your connection.");
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="flex-row items-center px-5 pt-2 pb-4">
        <TouchableOpacity onPress={() => navigation.goBack()} activeOpacity={0.7} hitSlop={8}>
          <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
        </TouchableOpacity>
        <View className="flex-1 items-center">
          <Text style={[typography.screenTitle, { fontSize: 18, color: tokens.primaryDark }]}>My Feedback</Text>
        </View>
        <View style={{ width: 24 }} />
      </View>

      {loading ? (
        <View className="items-center justify-center py-16">
          <ActivityIndicator color={tokens.primary} />
        </View>
      ) : error ? (
        <View className="items-center justify-center py-16 px-8">
          <Ionicons name="cloud-offline-outline" size={40} color={tokens.disabled} />
          <Text style={[typography.cardTitle, { marginTop: 16, color: tokens.textSecondary, textAlign: "center" }]}>{error}</Text>
          <TouchableOpacity activeOpacity={0.7} onPress={load} className="mt-4 px-5 py-2.5 rounded-full" style={{ backgroundColor: tokens.primary }}>
            <Text style={[typography.button, { color: tokens.onPrimary }]}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={feedback}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <FeedbackCard ticket={item} tokens={tokens} onPress={() => navigation.navigate("TicketDetail", { ticketId: item.id })} />
          )}
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 40, paddingTop: 8 }}
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={
            <View className="items-center justify-center py-16">
              <Ionicons name="chatbubble-ellipses-outline" size={48} color={tokens.disabled} />
              <Text style={[typography.cardTitle, { marginTop: 16, color: tokens.textSecondary }]}>No feedback yet</Text>
              <Text style={[typography.secondaryBody, { fontSize: 14, marginTop: 4, textAlign: "center", color: tokens.textSecondary }]}>
                Submissions you make from the Feedback Centre will show up here
              </Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

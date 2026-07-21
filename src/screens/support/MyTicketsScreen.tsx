import { useCallback, useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  FlatList,
  ActivityIndicator,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";
import { apiRequest, ApiError } from "../../lib/apiClient";

type TicketStatus = "Open" | "In Progress" | "Resolved" | "Closed";

type Ticket = {
  id: string;
  ref: string;
  title: string;
  date: string;
  updatedAgo: string;
  status: TicketStatus;
};

// Status colors: "Open" reuses the brand accent (it's the primary/active
// state), "Resolved" ties to the semantic success token — both react to
// theme/appearance. "In Progress"/"Closed" stay fixed, distinguishable
// stage colors, matching the fixed-legend pattern used for statuses
// elsewhere in the app.
function statusConfig(status: TicketStatus, tokens: ThemeTokens): {
  badge: string; badgeText: string; icon: keyof typeof Ionicons.glyphMap; iconBg: string; iconColor: string;
} {
  switch (status) {
    case "Open":
      return { badge: tokens.primary, badgeText: tokens.onPrimary, icon: "help-circle-outline", iconBg: "#EDE9FE", iconColor: "#7C3AED" };
    case "In Progress":
      return { badge: "#DBEAFE", badgeText: "#1D4ED8", icon: "alert-circle-outline", iconBg: "#FFF7ED", iconColor: "#EA580C" };
    case "Resolved":
      return { badge: `${tokens.success}26`, badgeText: tokens.success, icon: "checkmark-circle-outline", iconBg: tokens.card, iconColor: tokens.primary };
    case "Closed":
      return { badge: tokens.border, badgeText: tokens.textSecondary, icon: "close-circle-outline", iconBg: "#FEE2E2", iconColor: "#DC2626" };
  }
}

const FILTERS: Array<"All" | TicketStatus> = ["All", "Open", "In Progress", "Resolved", "Closed"];

function TicketCard({ ticket, tokens, onPress }: { ticket: Ticket; tokens: ThemeTokens; onPress: () => void }) {
  const config = statusConfig(ticket.status, tokens);
  return (
    <TouchableOpacity
      activeOpacity={0.7}
      onPress={onPress}
      className="flex-row items-center px-4 py-4 mb-3 rounded-2xl"
      style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border }}
    >
      <View
        className="w-12 h-12 rounded-xl items-center justify-center mr-4"
        style={{ backgroundColor: config.iconBg }}
      >
        <Ionicons name={config.icon} size={24} color={config.iconColor} />
      </View>

      <View className="flex-1">
        <View className="flex-row items-center justify-between mb-1">
          <Text style={[typography.caption, { color: tokens.textSecondary }]}>
            {ticket.ref}
          </Text>
          <View
            className="px-2.5 py-0.5 rounded-full"
            style={{ backgroundColor: config.badge }}
          >
            <Text style={[typography.smallLabel, { fontSize: 12, color: config.badgeText }]}>
              {ticket.status}
            </Text>
          </View>
        </View>
        <Text style={[typography.cardTitle, { fontSize: 15, marginBottom: 4, color: tokens.textPrimary }]}>
          {ticket.title}
        </Text>
        <Text style={[typography.caption, { color: tokens.textSecondary }]}>
          {ticket.date}
        </Text>
        <Text style={[typography.caption, { marginTop: 2, color: tokens.textSecondary }]}>
          {ticket.updatedAgo}
        </Text>
      </View>

      <Ionicons name="chevron-forward" size={18} color={tokens.textSecondary} className="ml-2" />
    </TouchableOpacity>
  );
}

type TicketsResponse = {
  tickets: Array<{
    id: string; ref: string; title: string; date: string; updatedAgo: string; status: TicketStatus;
  }>;
};

export function MyTicketsScreen({ navigation }: RootStackScreenProps<"MyTickets">) {
  const { tokens } = useTheme();
  const [activeFilter, setActiveFilter] = useState<"All" | TicketStatus>("All");
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadTickets = useCallback(async (status: "All" | TicketStatus) => {
    setLoading(true);
    setError(null);
    try {
      const query = status === "All" ? "" : `?status=${encodeURIComponent(status)}`;
      const res = await apiRequest<TicketsResponse>(`/support/tickets${query}`);
      setTickets(res.tickets as Ticket[]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load tickets. Check your connection.");
    } finally {
      setLoading(false);
    }
  }, []);

  // Refetch every time the screen gains focus — a reply or new ticket
  // elsewhere in the app should be reflected without a manual pull.
  useFocusEffect(
    useCallback(() => {
      loadTickets(activeFilter);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeFilter])
  );

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      {/* Header */}
      <View className="flex-row items-center px-5 pt-2 pb-4">
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          activeOpacity={0.7}
          hitSlop={8}
        >
          <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
        </TouchableOpacity>
        <View className="flex-1 items-center">
          <Text style={[typography.screenTitle, { fontSize: 18, color: tokens.primaryDark }]}>
            My Tickets
          </Text>
        </View>
        <View style={{ width: 24 }} />
      </View>

      {/* Filter Tabs */}
      <View style={{ height: 48 }}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 20, alignItems: "center" }}
          style={{ flex: 1 }}
        >
          {FILTERS.map((filter, index) => {
            const isActive = activeFilter === filter;
            return (
              <TouchableOpacity
                key={filter}
                activeOpacity={0.85}
                onPress={() => setActiveFilter(filter)}
                style={{
                  height: 36,
                  paddingHorizontal: 16,
                  borderRadius: 18,
                  backgroundColor: isActive ? tokens.primary : tokens.surface,
                  borderWidth: 1,
                  borderColor: isActive ? tokens.primary : tokens.border,
                  alignItems: "center",
                  justifyContent: "center",
                  marginRight: index < FILTERS.length - 1 ? 8 : 0,
                }}
              >
                <Text
                  style={[typography.cardTitle, { fontSize: 14, color: isActive ? tokens.onPrimary : tokens.textSecondary }]}
                >
                  {filter}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {/* Ticket List */}
      {loading ? (
        <View className="items-center justify-center py-16">
          <ActivityIndicator color={tokens.primary} />
        </View>
      ) : error ? (
        <View className="items-center justify-center py-16 px-8">
          <Ionicons name="cloud-offline-outline" size={40} color={tokens.disabled} />
          <Text style={[typography.cardTitle, { marginTop: 16, color: tokens.textSecondary, textAlign: "center" }]}>
            {error}
          </Text>
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => loadTickets(activeFilter)}
            className="mt-4 px-5 py-2.5 rounded-full"
            style={{ backgroundColor: tokens.primary }}
          >
            <Text style={[typography.button, { color: tokens.onPrimary }]}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={tickets}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <TicketCard
              ticket={item}
              tokens={tokens}
              onPress={() => navigation.navigate("TicketDetail", { ticketId: item.id })}
            />
          )}
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 40, paddingTop: 8 }}
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={
            <View className="items-center justify-center py-16">
              <Ionicons name="albums-outline" size={48} color={tokens.disabled} />
              <Text style={[typography.cardTitle, { marginTop: 16, color: tokens.textSecondary }]}>
                No tickets found
              </Text>
              <Text style={[typography.secondaryBody, { fontSize: 14, marginTop: 4, color: tokens.textSecondary }]}>
                You have no {activeFilter !== "All" ? activeFilter.toLowerCase() : ""} tickets
              </Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

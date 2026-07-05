import { useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  FlatList,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";

type TicketStatus = "Open" | "In Progress" | "Resolved" | "Closed";

type Ticket = {
  id: string;
  ref: string;
  title: string;
  date: string;
  updatedAgo: string;
  status: TicketStatus;
};

const MOCK_TICKETS: Ticket[] = [
  {
    id: "1",
    ref: "#TK-2024-001234",
    title: "Money not received",
    date: "15 Jun 2026 at 18:10",
    updatedAgo: "Updated 9d ago",
    status: "Open",
  },
  {
    id: "2",
    ref: "#TK-2024-001233",
    title: "Failed transaction",
    date: "14 Jun 2026 at 18:10",
    updatedAgo: "Updated 10d ago",
    status: "In Progress",
  },
  {
    id: "3",
    ref: "#TK-2024-001232",
    title: "Refund not received",
    date: "12 Jun 2026 at 20:10",
    updatedAgo: "Updated 11d ago",
    status: "Resolved",
  },
  {
    id: "4",
    ref: "#TK-2024-001231",
    title: "Account verification",
    date: "9 Jun 2026 at 20:10",
    updatedAgo: "Updated 14d ago",
    status: "Closed",
  },
];

const STATUS_CONFIG: Record<
  TicketStatus,
  { badge: string; badgeText: string; icon: keyof typeof Ionicons.glyphMap; iconBg: string; iconColor: string }
> = {
  Open: {
    badge: "#07B33B",
    badgeText: "#fff",
    icon: "help-circle-outline",
    iconBg: "#EDE9FE",
    iconColor: "#7C3AED",
  },
  "In Progress": {
    badge: "#DBEAFE",
    badgeText: "#1D4ED8",
    icon: "alert-circle-outline",
    iconBg: "#FFF7ED",
    iconColor: "#EA580C",
  },
  Resolved: {
    badge: "#DCFCE7",
    badgeText: "#15803D",
    icon: "checkmark-circle-outline",
    iconBg: "#EAF9EF",
    iconColor: "#07B33B",
  },
  Closed: {
    badge: "#F3F4F6",
    badgeText: "#6B7280",
    icon: "close-circle-outline",
    iconBg: "#FEE2E2",
    iconColor: "#DC2626",
  },
};

const FILTERS: Array<"All" | TicketStatus> = ["All", "Open", "In Progress", "Resolved", "Closed"];

function TicketCard({ ticket }: { ticket: Ticket }) {
  const config = STATUS_CONFIG[ticket.status];
  return (
    <TouchableOpacity
      activeOpacity={0.7}
      className="flex-row items-center px-4 py-4 mb-3 rounded-2xl"
      style={{ backgroundColor: "#fff", borderWidth: 1, borderColor: "#D4F0DD" }}
    >
      <View
        className="w-12 h-12 rounded-xl items-center justify-center mr-4"
        style={{ backgroundColor: config.iconBg }}
      >
        <Ionicons name={config.icon} size={24} color={config.iconColor} />
      </View>

      <View className="flex-1">
        <View className="flex-row items-center justify-between mb-1">
          <Text className="text-[12px]" style={{ color: "#6B7280" }}>
            {ticket.ref}
          </Text>
          <View
            className="px-2.5 py-0.5 rounded-full"
            style={{ backgroundColor: config.badge }}
          >
            <Text className="text-[12px] font-bold" style={{ color: config.badgeText }}>
              {ticket.status}
            </Text>
          </View>
        </View>
        <Text className="text-[15px] font-bold mb-1" style={{ color: "#1F2937" }}>
          {ticket.title}
        </Text>
        <Text className="text-[12px]" style={{ color: "#6B7280" }}>
          {ticket.date}
        </Text>
        <Text className="text-[12px] mt-0.5" style={{ color: "#9CA3AF" }}>
          {ticket.updatedAgo}
        </Text>
      </View>

      <Ionicons name="chevron-forward" size={18} color="#9CA3AF" className="ml-2" />
    </TouchableOpacity>
  );
}

export function MyTicketsScreen({ navigation }: RootStackScreenProps<"MyTickets">) {
  const [activeFilter, setActiveFilter] = useState<"All" | TicketStatus>("All");

  const filtered =
    activeFilter === "All"
      ? MOCK_TICKETS
      : MOCK_TICKETS.filter((t) => t.status === activeFilter);

  return (
    <SafeAreaView className="flex-1 bg-white">
      {/* Header */}
      <View className="flex-row items-center px-5 pt-2 pb-4">
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          activeOpacity={0.7}
          hitSlop={8}
        >
          <Ionicons name="arrow-back" size={24} color="#1A1A1A" />
        </TouchableOpacity>
        <View className="flex-1 items-center">
          <Text className="text-[18px] font-bold" style={{ color: "#0B5D2A" }}>
            My Tickets
          </Text>
        </View>
        <TouchableOpacity activeOpacity={0.7} hitSlop={8}>
          <Ionicons name="funnel-outline" size={22} color="#1A1A1A" />
        </TouchableOpacity>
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
                  backgroundColor: isActive ? "#07B33B" : "#fff",
                  borderWidth: 1,
                  borderColor: isActive ? "#07B33B" : "#D4F0DD",
                  alignItems: "center",
                  justifyContent: "center",
                  marginRight: index < FILTERS.length - 1 ? 8 : 0,
                }}
              >
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: "600",
                    color: isActive ? "#fff" : "#6B7280",
                  }}
                >
                  {filter}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {/* Ticket List */}
      <FlatList
        data={filtered}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => <TicketCard ticket={item} />}
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 40, paddingTop: 8 }}
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={
          <View className="items-center justify-center py-16">
            <Ionicons name="albums-outline" size={48} color="#D1D5DB" />
            <Text className="text-[16px] font-semibold mt-4" style={{ color: "#9CA3AF" }}>
              No tickets found
            </Text>
            <Text className="text-[14px] mt-1" style={{ color: "#9CA3AF" }}>
              You have no {activeFilter !== "All" ? activeFilter.toLowerCase() : ""} tickets
            </Text>
          </View>
        }
      />
    </SafeAreaView>
  );
}

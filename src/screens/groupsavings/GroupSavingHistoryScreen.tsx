import { useState } from "react";
import { View, Text, TouchableOpacity, SectionList } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import type { RootStackParamList } from "../../navigation/types";

type TxType = "contribution" | "payout" | "emergency" | "bonus";

type Transaction = {
  id: string;
  type: TxType;
  title: string;
  subtitle: string;
  amount: number;
  credit: boolean;
  date: string;
};

const ALL_TRANSACTIONS: Transaction[] = [
  {
    id: "t1",
    type: "contribution",
    title: "Week 4 contribution",
    subtitle: "Ogbete Market Traders · Auto-debited",
    amount: 5000,
    credit: false,
    date: "Mar 8, 2026",
  },
  {
    id: "t2",
    type: "emergency",
    title: "Emergency Fund",
    subtitle: "3% allocated from Week 4 contribution",
    amount: 150,
    credit: false,
    date: "Mar 8, 2026",
  },
  {
    id: "t3",
    type: "contribution",
    title: "Week 3 contribution",
    subtitle: "Ogbete Market Traders · Auto-debited",
    amount: 5000,
    credit: false,
    date: "Mar 1, 2026",
  },
  {
    id: "t4",
    type: "emergency",
    title: "Emergency Fund",
    subtitle: "3% allocated from Week 3 contribution",
    amount: 150,
    credit: false,
    date: "Mar 1, 2026",
  },
  {
    id: "t5",
    type: "contribution",
    title: "Week 2 contribution",
    subtitle: "Ogbete Market Traders · Auto-debited",
    amount: 5000,
    credit: false,
    date: "Feb 22, 2026",
  },
  {
    id: "t6",
    type: "emergency",
    title: "Emergency Fund",
    subtitle: "3% allocated from Week 2 contribution",
    amount: 150,
    credit: false,
    date: "Feb 22, 2026",
  },
  {
    id: "t7",
    type: "contribution",
    title: "Week 1 contribution",
    subtitle: "Ogbete Market Traders · Auto-debited",
    amount: 5000,
    credit: false,
    date: "Feb 15, 2026",
  },
  {
    id: "t8",
    type: "emergency",
    title: "Emergency Fund",
    subtitle: "3% allocated from Week 1 contribution",
    amount: 150,
    credit: false,
    date: "Feb 15, 2026",
  },
  {
    id: "t9",
    type: "bonus",
    title: "Cycle 3 loyalty bonus",
    subtitle: "Emergency Fund distribution · 10 members",
    amount: 900,
    credit: true,
    date: "Feb 10, 2026",
  },
  {
    id: "t10",
    type: "payout",
    title: "Group payout received",
    subtitle: "Ogbete Market Traders · Week 8",
    amount: 50000,
    credit: true,
    date: "Jan 28, 2026",
  },
];

type FilterType = "All" | TxType;

const FILTERS: { key: FilterType; label: string }[] = [
  { key: "All", label: "All" },
  { key: "contribution", label: "Contributions" },
  { key: "payout", label: "Payouts" },
  { key: "emergency", label: "Emergency Fund" },
  { key: "bonus", label: "Bonuses" },
];

const TYPE_CONFIG: Record<TxType, {
  icon: keyof typeof Ionicons.glyphMap;
  bg: string;
  color: string;
}> = {
  contribution: { icon: "arrow-up-outline",     bg: "#F3F4F6", color: "#6B7280" },
  payout:       { icon: "cash-outline",          bg: "#FEF9C3", color: "#CA8A04" },
  emergency:    { icon: "shield-outline",        bg: "#EAF9EF", color: "#07B33B" },
  bonus:        { icon: "gift-outline",          bg: "#FEF9C3", color: "#CA8A04" },
};

function groupByMonth(txns: Transaction[]): { title: string; data: Transaction[] }[] {
  const map = new Map<string, Transaction[]>();
  txns.forEach((t) => {
    const [, month, year] = t.date.split(" ");
    const key = `${month} ${year}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(t);
  });
  return Array.from(map.entries()).map(([title, data]) => ({ title, data }));
}

function buildReceipt(item: Transaction): RootStackParamList["Receipt"] {
  const cfg = TYPE_CONFIG[item.type];
  const fieldMap: Record<TxType, Array<{ label: string; value: string; valueColor?: string }>> = {
    contribution: [
      { label: "Group",          value: "Ogbete Market Traders" },
      { label: "Cycle",          value: item.subtitle },
      { label: "Payout pool",    value: `₦${(item.amount * 0.97).toLocaleString()}` },
      { label: "Emergency Fund", value: `₦${(item.amount * 0.03).toLocaleString()} (3%)`, valueColor: "#07B33B" },
    ],
    payout: [
      { label: "Group",  value: "Ogbete Market Traders" },
      { label: "Week",   value: item.subtitle },
      { label: "Amount", value: `₦${item.amount.toLocaleString()}` },
    ],
    emergency: [
      { label: "Group",       value: "Ogbete Market Traders" },
      { label: "Allocation",  value: item.subtitle },
      { label: "Amount",      value: `₦${item.amount.toLocaleString()}` },
    ],
    bonus: [
      { label: "Group",  value: "Ogbete Market Traders" },
      { label: "Cycle",  value: item.subtitle },
      { label: "Bonus",  value: `₦${item.amount.toLocaleString()}`, valueColor: "#07B33B" },
    ],
  };
  return {
    transactionType: item.title,
    amount: `₦${item.amount.toLocaleString()}`,
    isCredit: item.credit,
    status: "successful",
    iconName: cfg.icon,
    iconBg: cfg.bg,
    iconColor: cfg.color,
    fields: fieldMap[item.type],
    reference: "CHB" + item.id.replace("t", "").padStart(6, "0"),
    timestamp: item.date,
  };
}

function TxRow({ item, onPress }: { item: Transaction; onPress: () => void }) {
  const cfg = TYPE_CONFIG[item.type];
  return (
    <TouchableOpacity
      activeOpacity={0.7}
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingVertical: 16,
        paddingHorizontal: 20,
        borderBottomWidth: 1,
        borderBottomColor: "#F9FAFB",
        backgroundColor: "#fff",
      }}
    >
      <View
        style={{
          width: 44,
          height: 44,
          borderRadius: 14,
          backgroundColor: cfg.bg,
          alignItems: "center",
          justifyContent: "center",
          marginRight: 14,
        }}
      >
        <Ionicons name={cfg.icon} size={20} color={cfg.color} />
      </View>

      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 15, fontWeight: "600", color: "#1F2937" }}>
          {item.title}
        </Text>
        <Text style={{ fontSize: 12, color: "#9CA3AF", marginTop: 3 }}>
          {item.subtitle}
        </Text>
      </View>

      <View style={{ alignItems: "flex-end" }}>
        <Text
          style={{
            fontSize: 15,
            fontWeight: "700",
            color: item.credit ? "#07B33B" : "#1F2937",
          }}
        >
          {item.credit ? "+" : "-"}₦{item.amount.toLocaleString()}
        </Text>
        <Text style={{ fontSize: 11, color: "#9CA3AF", marginTop: 3 }}>
          {item.date}
        </Text>
      </View>
    </TouchableOpacity>
  );
}

export function GroupSavingHistoryScreen({
  navigation,
}: RootStackScreenProps<"GroupSavingHistory">) {
  const [activeFilter, setActiveFilter] = useState<FilterType>("All");

  const filtered =
    activeFilter === "All"
      ? ALL_TRANSACTIONS
      : ALL_TRANSACTIONS.filter((t) => t.type === activeFilter);

  const sections = groupByMonth(filtered);

  const totalIn = filtered.filter((t) => t.credit).reduce((s, t) => s + t.amount, 0);
  const totalOut = filtered.filter((t) => !t.credit).reduce((s, t) => s + t.amount, 0);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: "#F9FAFB" }}>
      {/* Header */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 20,
          paddingTop: 8,
          paddingBottom: 14,
          backgroundColor: "#fff",
          borderBottomWidth: 1,
          borderBottomColor: "#F3F4F6",
        }}
      >
        <TouchableOpacity onPress={() => navigation.goBack()} activeOpacity={0.7} hitSlop={8}>
          <Ionicons name="arrow-back" size={24} color="#1A1A1A" />
        </TouchableOpacity>
        <Text
          style={{
            flex: 1,
            textAlign: "center",
            fontSize: 18,
            fontWeight: "700",
            color: "#0B5D2A",
            marginRight: 24,
          }}
        >
          Transaction History
        </Text>
      </View>

      {/* Summary Row */}
      <View
        style={{
          flexDirection: "row",
          backgroundColor: "#fff",
          paddingHorizontal: 20,
          paddingBottom: 16,
          gap: 12,
        }}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: "#EAF9EF",
            borderRadius: 14,
            padding: 14,
          }}
        >
          <Text style={{ fontSize: 12, color: "#07B33B", fontWeight: "600", marginBottom: 4 }}>
            Total received
          </Text>
          <Text style={{ fontSize: 18, fontWeight: "800", color: "#0B5D2A" }}>
            +₦{totalIn.toLocaleString()}
          </Text>
        </View>
        <View
          style={{
            flex: 1,
            backgroundColor: "#F3F4F6",
            borderRadius: 14,
            padding: 14,
          }}
        >
          <Text style={{ fontSize: 12, color: "#6B7280", fontWeight: "600", marginBottom: 4 }}>
            Total contributed
          </Text>
          <Text style={{ fontSize: 18, fontWeight: "800", color: "#1F2937" }}>
            -₦{totalOut.toLocaleString()}
          </Text>
        </View>
      </View>

      {/* Filters */}
      <View style={{ backgroundColor: "#fff", borderBottomWidth: 1, borderBottomColor: "#F3F4F6" }}>
        <SectionList
          horizontal
          sections={[{ title: "", data: [] }]}
          renderItem={() => null}
          ListHeaderComponent={
            <View style={{ flexDirection: "row", paddingHorizontal: 20, paddingBottom: 14, gap: 8 }}>
              {FILTERS.map((f) => {
                const isActive = activeFilter === f.key;
                return (
                  <TouchableOpacity
                    key={f.key}
                    activeOpacity={0.8}
                    onPress={() => setActiveFilter(f.key)}
                    style={{
                      height: 34,
                      paddingHorizontal: 14,
                      borderRadius: 17,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: isActive ? "#07B33B" : "#F3F4F6",
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: "600",
                        color: isActive ? "#fff" : "#6B7280",
                      }}
                    >
                      {f.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          }
          keyExtractor={() => "filters"}
        />
      </View>

      {/* Transaction List */}
      <SectionList
        sections={sections}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <TxRow item={item} onPress={() => navigation.navigate("Receipt", buildReceipt(item))} />
        )}
        renderSectionHeader={({ section }) => (
          <View
            style={{
              paddingHorizontal: 20,
              paddingTop: 18,
              paddingBottom: 8,
              backgroundColor: "#F9FAFB",
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: "700", color: "#9CA3AF", letterSpacing: 0.8 }}>
              {section.title.toUpperCase()}
            </Text>
          </View>
        )}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 40 }}
        ListEmptyComponent={
          <View style={{ alignItems: "center", paddingTop: 60 }}>
            <Ionicons name="receipt-outline" size={40} color="#D1D5DB" />
            <Text style={{ fontSize: 16, fontWeight: "600", color: "#9CA3AF", marginTop: 16 }}>
              No transactions yet
            </Text>
          </View>
        }
      />
    </SafeAreaView>
  );
}

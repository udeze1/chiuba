import { useCallback, useEffect, useState } from "react";
import { View, Text, TouchableOpacity, SectionList, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { TabScreenProps, RootStackParamList, StatementFilterKey } from "../navigation/types";
import { useTheme } from "../theme/ThemeProvider";
import type { ThemeTokens } from "../theme/tokens";
import { typography } from "../theme/typography";
import { apiRequest, ApiError } from "../lib/apiClient";

type StatementCategory = "sent" | "received" | "group_savings" | "bills";

type StatementEntry = {
  id: string;
  entryType: "debit" | "credit";
  category: StatementCategory;
  amount: number;
  balanceAfter: number;
  description: string;
  reference: string | null;
  transactionId: string;
  createdAt: string;
};

type StatementResponse = {
  success: boolean;
  month: number;
  year: number;
  summary: { totalIn: number; totalOut: number };
  entries: StatementEntry[];
};

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const FILTERS: { key: StatementFilterKey; label: string }[] = [
  { key: "all", label: "All" },
  { key: "sent", label: "Sent" },
  { key: "received", label: "Received" },
  { key: "group_savings", label: "Group Savings" },
  { key: "bills", label: "Bills" },
];

// Category icon/color is a fixed brand legend (not a theme accent) — mirrors
// the same reasoning already established in the group savings history view:
// these values also get baked into static Receipt-screen route params, which
// can't re-evaluate against a live theme after navigating away.
const CATEGORY_CONFIG: Record<StatementCategory, { icon: keyof typeof Ionicons.glyphMap; bg: string; color: string }> = {
  sent:           { icon: "arrow-up-outline",           bg: "#FFF3E0", color: "#E65100" },
  received:       { icon: "arrow-down-outline",         bg: "#EAF9EF", color: "#07B33B" },
  group_savings:  { icon: "people-outline",             bg: "#EAF9EF", color: "#07B33B" },
  bills:          { icon: "receipt-outline",            bg: "#FEF9C3", color: "#CA8A04" },
};

const CATEGORY_TITLE: Record<StatementCategory, string> = {
  sent: "Money Sent",
  received: "Money Received",
  group_savings: "Group Savings",
  bills: "Bill Payment",
};

function formatNaira(value: number): string {
  return `₦${value.toLocaleString("en-NG")}`;
}

function dayLabel(iso: string): string {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);

  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

  if (sameDay(date, today)) return "Today";
  if (sameDay(date, yesterday)) return "Yesterday";
  return date.toLocaleDateString("en-NG", { weekday: "short", day: "numeric", month: "short" });
}

function groupByDay(entries: StatementEntry[]): { title: string; data: StatementEntry[] }[] {
  const map = new Map<string, StatementEntry[]>();
  entries.forEach((e) => {
    const key = dayLabel(e.createdAt);
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(e);
  });
  return Array.from(map.entries()).map(([title, data]) => ({ title, data }));
}

function buildReceiptParams(entry: StatementEntry): RootStackParamList["Receipt"] {
  const cfg = CATEGORY_CONFIG[entry.category];
  const isCredit = entry.entryType === "credit";
  const date = new Date(entry.createdAt);

  return {
    transactionType: CATEGORY_TITLE[entry.category],
    amount: formatNaira(entry.amount),
    isCredit,
    status: "successful",
    iconName: cfg.icon,
    iconBg: cfg.bg,
    iconColor: cfg.color,
    fields: [
      { label: "Description", value: entry.description },
      { label: "Reference", value: entry.reference ?? "—" },
      { label: "Balance after", value: formatNaira(entry.balanceAfter) },
    ],
    reference: entry.reference ?? entry.transactionId.slice(0, 8).toUpperCase(),
    timestamp: date.toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" }),
  };
}

function EntryRow({ item, onPress, tokens }: { item: StatementEntry; onPress: () => void; tokens: ThemeTokens }) {
  const cfg = CATEGORY_CONFIG[item.category];
  const isCredit = item.entryType === "credit";
  return (
    <TouchableOpacity
      activeOpacity={0.7}
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingVertical: 14,
        paddingHorizontal: 20,
        backgroundColor: tokens.surface,
      }}
    >
      <View
        style={{
          width: 44, height: 44, borderRadius: 14,
          backgroundColor: cfg.bg, alignItems: "center", justifyContent: "center", marginRight: 14,
        }}
      >
        <Ionicons name={cfg.icon} size={20} color={cfg.color} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[typography.cardTitle, { fontSize: 15, color: tokens.textPrimary }]} numberOfLines={1}>
          {item.description}
        </Text>
        <Text style={[typography.caption, { marginTop: 3, color: tokens.textSecondary }]}>
          {new Date(item.createdAt).toLocaleTimeString("en-NG", { hour: "numeric", minute: "2-digit" })}
        </Text>
      </View>
      <Text style={[typography.cardTitle, { fontSize: 15, color: isCredit ? tokens.success : tokens.textPrimary }]}>
        {isCredit ? "+" : "-"}{formatNaira(item.amount)}
      </Text>
    </TouchableOpacity>
  );
}

export function ActivityScreen({ navigation, route }: TabScreenProps<"Activity">) {
  const { tokens } = useTheme();
  const now = new Date();
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [filter, setFilter] = useState<StatementFilterKey>(route.params?.initialFilter ?? "all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [data, setData] = useState<StatementResponse | null>(null);

  const load = useCallback(async (m: number, y: number) => {
    setLoading(true);
    setError("");
    try {
      const result = await apiRequest<StatementResponse>(`/wallet/statement?month=${m}&year=${y}`);
      setData(result);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load your statement. Check your connection.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(month, year);
  }, [month, year, load]);

  useEffect(() => {
    if (route.params?.initialFilter) setFilter(route.params.initialFilter);
  }, [route.params?.initialFilter]);

  const isCurrentMonth = month === now.getMonth() + 1 && year === now.getFullYear();

  function goPrevMonth() {
    if (month === 1) { setMonth(12); setYear((y) => y - 1); } else { setMonth((m) => m - 1); }
  }
  function goNextMonth() {
    if (isCurrentMonth) return;
    if (month === 12) { setMonth(1); setYear((y) => y + 1); } else { setMonth((m) => m + 1); }
  }

  const entries = data?.entries ?? [];
  const filtered = filter === "all" ? entries : entries.filter((e) => e.category === filter);
  const sections = groupByDay(filtered);

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="px-5 pt-4 pb-4" style={{ backgroundColor: tokens.surface, borderBottomWidth: 1, borderBottomColor: tokens.border }}>
        <Text style={[typography.screenTitle, { color: tokens.primaryDark }]}>Activity</Text>
      </View>

      {/* Month navigator */}
      <View className="flex-row items-center justify-between px-5 pt-4 pb-2">
        <TouchableOpacity onPress={goPrevMonth} activeOpacity={0.7} hitSlop={8}>
          <Ionicons name="chevron-back" size={22} color={tokens.textPrimary} />
        </TouchableOpacity>
        <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>
          {MONTH_NAMES[month - 1]} {year}
        </Text>
        <TouchableOpacity onPress={goNextMonth} activeOpacity={isCurrentMonth ? 1 : 0.7} hitSlop={8}>
          <Ionicons name="chevron-forward" size={22} color={isCurrentMonth ? tokens.disabled : tokens.textPrimary} />
        </TouchableOpacity>
      </View>

      {/* Summary cards */}
      <View className="flex-row px-5 pb-3" style={{ gap: 12 }}>
        <View className="flex-1 rounded-2xl p-4" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}>
          <Text style={[typography.label, { fontSize: 12, color: tokens.primaryDark, marginBottom: 4 }]}>Money In</Text>
          <Text style={[typography.cardTitle, { fontSize: 17, color: tokens.primaryDark }]}>
            +{formatNaira(data?.summary.totalIn ?? 0)}
          </Text>
        </View>
        <View className="flex-1 rounded-2xl p-4" style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border }}>
          <Text style={[typography.label, { fontSize: 12, color: tokens.textSecondary, marginBottom: 4 }]}>Money Out</Text>
          <Text style={[typography.cardTitle, { fontSize: 17, color: tokens.textPrimary }]}>
            -{formatNaira(data?.summary.totalOut ?? 0)}
          </Text>
        </View>
      </View>

      {/* Filters */}
      <View className="flex-row px-5 pb-3" style={{ gap: 8, flexWrap: "wrap" }}>
        {FILTERS.map((f) => {
          const isActive = filter === f.key;
          return (
            <TouchableOpacity
              key={f.key}
              activeOpacity={0.8}
              onPress={() => setFilter(f.key)}
              className="px-4 py-2 rounded-full"
              style={{ borderWidth: 1, backgroundColor: isActive ? tokens.primary : tokens.card, borderColor: isActive ? tokens.primary : tokens.border }}
            >
              <Text style={[typography.label, { color: isActive ? tokens.onPrimary : tokens.textPrimary }]}>{f.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={tokens.primary} />
        </View>
      ) : error ? (
        <View className="flex-1 items-center justify-center px-6">
          <Text style={[typography.body, { color: tokens.error, textAlign: "center", marginBottom: 16 }]}>{error}</Text>
          <TouchableOpacity className="rounded-full px-6 py-3" activeOpacity={0.8} style={{ backgroundColor: tokens.primary }} onPress={() => load(month, year)}>
            <Text style={[typography.button, { color: tokens.onPrimary }]}>Try Again</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <EntryRow item={item} onPress={() => navigation.navigate("Receipt", buildReceiptParams(item))} tokens={tokens} />
          )}
          renderSectionHeader={({ section }) => (
            <View className="px-5 pt-4 pb-2" style={{ backgroundColor: tokens.background }}>
              <Text className="uppercase" style={[typography.smallLabel, { color: tokens.textSecondary }]}>{section.title}</Text>
            </View>
          )}
          ItemSeparatorComponent={() => <View className="h-px mx-5" style={{ backgroundColor: tokens.border }} />}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 40 }}
          ListEmptyComponent={
            <View className="items-center pt-16">
              <Ionicons name="receipt-outline" size={40} color={tokens.disabled} />
              <Text style={[typography.cardTitle, { color: tokens.textSecondary, marginTop: 16 }]}>
                No transactions this month
              </Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

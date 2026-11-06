import { useCallback, useEffect, useRef, useState } from "react";
import { View, Text, TouchableOpacity, SectionList, ActivityIndicator, Modal } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { TabScreenProps, RootStackParamList, StatementCategoryKey, StatementStatusKey } from "../navigation/types";
import { useTheme } from "../theme/ThemeProvider";
import type { ThemeTokens } from "../theme/tokens";
import { typography } from "../theme/typography";
import { apiRequest, ApiError } from "../lib/apiClient";
import { CATEGORY_FILTERS, STATUS_FILTERS, categoryVisual, formatNaira, STATUS_VISUAL } from "../lib/statementDisplay";

export type StatementEntry = {
  id: string;
  transactionId: string;
  reference: string | null;
  entryType: "debit" | "credit" | null;
  category: StatementCategoryKey;
  status: StatementStatusKey;
  amount: number;
  feeAmount: number;
  balanceAfter: number | null;
  description: string;
  counterparty: string | null;
  channel: string;
  createdAt: string;
};

type MonthSummary = {
  totalIn: number; totalOut: number; count: number;
  // From the ledger, for the Nigerian calendar month; the balances are the account's, whatever filter is on.
  openingBalance?: number; closingBalance?: number;
};
type CurrentBalance = { amount: number; asOf: string };

type MonthPage = {
  key: string;
  month: number;
  year: number;
  summary: MonthSummary;
  currentBalance?: CurrentBalance;
  entries: StatementEntry[];
};

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const MAX_MONTHS_BACK = 36; // hard safety cap on how far infinite scroll will walk

export function buildDetailsParams(entry: StatementEntry): RootStackParamList["TransactionDetails"] {
  return {
    transactionId: entry.transactionId,
    reference: entry.reference,
    amount: entry.amount,
    isCredit: entry.entryType === "credit",
    status: entry.status,
    category: entry.category,
    description: entry.description,
    counterparty: entry.counterparty,
    feeAmount: entry.feeAmount,
    channel: entry.channel,
    balanceAfter: entry.balanceAfter,
    createdAt: entry.createdAt,
  };
}

function EntryRow({ item, onPress, tokens }: { item: StatementEntry; onPress: () => void; tokens: ThemeTokens }) {
  const visual = categoryVisual(item.category);
  const statusVisual = STATUS_VISUAL[item.status];
  const statusColor = { success: tokens.success, warning: tokens.warning, error: tokens.error, neutral: tokens.textSecondary }[statusVisual.tone];
  const isCredit = item.entryType === "credit";
  const showSign = item.entryType !== null;

  return (
    <TouchableOpacity activeOpacity={0.7} onPress={onPress} style={{ flexDirection: "row", alignItems: "center", paddingVertical: 14, paddingHorizontal: 20, backgroundColor: tokens.surface }}>
      <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: visual.bg, alignItems: "center", justifyContent: "center", marginRight: 14 }}>
        <Ionicons name={visual.icon} size={20} color={visual.color} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[typography.cardTitle, { fontSize: 15, color: tokens.textPrimary }]} numberOfLines={1}>{item.description}</Text>
        <View style={{ flexDirection: "row", alignItems: "center", marginTop: 3, gap: 6 }}>
          <Text style={[typography.caption, { color: tokens.textSecondary }]}>
            {new Date(item.createdAt).toLocaleDateString("en-NG", { day: "numeric", month: "short" })} · {new Date(item.createdAt).toLocaleTimeString("en-NG", { hour: "numeric", minute: "2-digit" })}
          </Text>
        </View>
      </View>
      <View style={{ alignItems: "flex-end" }}>
        <Text style={[typography.cardTitle, { fontSize: 15, color: showSign && isCredit ? tokens.success : tokens.textPrimary }]}>
          {showSign ? (isCredit ? "+" : "-") : ""}{formatNaira(item.amount)}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", marginTop: 3, gap: 3 }}>
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: statusColor }} />
          <Text style={[typography.caption, { fontSize: 11, color: statusColor }]}>{statusVisual.label}</Text>
        </View>
      </View>
    </TouchableOpacity>
  );
}

function FilterDropdown<T extends string>({
  label, options, value, onChange, tokens,
}: {
  label: string;
  options: { key: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  tokens: ThemeTokens;
}) {
  const [open, setOpen] = useState(false);
  const selected = options.find((o) => o.key === value);
  const isActive = value !== "all";

  return (
    <>
      <TouchableOpacity
        activeOpacity={0.8}
        onPress={() => setOpen(true)}
        style={{
          flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "space-between",
          paddingHorizontal: 14, paddingVertical: 12, borderRadius: 16,
          backgroundColor: isActive ? tokens.card : tokens.surface,
          borderWidth: 1, borderColor: isActive ? tokens.primary : tokens.border,
        }}
      >
        <Text style={[typography.label, { color: isActive ? tokens.primaryDark : tokens.textPrimary, flexShrink: 1 }]} numberOfLines={1}>
          {selected?.label ?? label}
        </Text>
        <Ionicons name="chevron-down" size={16} color={isActive ? tokens.primaryDark : tokens.textSecondary} />
      </TouchableOpacity>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <TouchableOpacity activeOpacity={1} onPress={() => setOpen(false)} style={{ flex: 1, backgroundColor: "#00000055", justifyContent: "flex-end" }}>
          <View style={{ backgroundColor: tokens.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 8, paddingBottom: 28, maxHeight: "70%" }}>
            <View style={{ alignItems: "center", paddingVertical: 10 }}>
              <View style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: tokens.border }} />
            </View>
            <Text style={[typography.sectionTitle, { color: tokens.textPrimary, paddingHorizontal: 20, paddingBottom: 8 }]}>{label}</Text>
            {options.map((opt) => {
              const active = opt.key === value;
              return (
                <TouchableOpacity
                  key={opt.key}
                  activeOpacity={0.7}
                  onPress={() => { onChange(opt.key); setOpen(false); }}
                  style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingVertical: 14 }}
                >
                  <Text style={[typography.body, { color: active ? tokens.primaryDark : tokens.textPrimary, fontWeight: active ? "600" : "400" }]}>
                    {opt.label}
                  </Text>
                  {active ? <Ionicons name="checkmark-circle" size={20} color={tokens.primary} /> : null}
                </TouchableOpacity>
              );
            })}
          </View>
        </TouchableOpacity>
      </Modal>
    </>
  );
}

type EmptyReason = "none-ever" | "no-results" | "network" | "server" | null;

function EmptyState({ reason, onRetry, onClearFilters, tokens }: { reason: EmptyReason; onRetry: () => void; onClearFilters: () => void; tokens: ThemeTokens }) {
  const config: Record<Exclude<EmptyReason, null>, { icon: keyof typeof Ionicons.glyphMap; title: string; body: string; action?: { label: string; onPress: () => void } }> = {
    "none-ever": { icon: "receipt-outline", title: "No transactions yet", body: "Once you send, receive, or pay for something, it'll show up here." },
    "no-results": { icon: "filter-outline", title: "No matching transactions", body: "Try a different category, status, or time range.", action: { label: "Clear filters", onPress: onClearFilters } },
    network: { icon: "cloud-offline-outline", title: "No internet connection", body: "Check your connection and try again.", action: { label: "Try Again", onPress: onRetry } },
    server: { icon: "server-outline", title: "Chiuba is having trouble", body: "Our servers are temporarily unavailable. Please try again shortly.", action: { label: "Try Again", onPress: onRetry } },
  };
  if (!reason) return null;
  const c = config[reason];
  return (
    <View style={{ alignItems: "center", paddingTop: 72, paddingHorizontal: 32 }}>
      <View style={{ width: 72, height: 72, borderRadius: 24, backgroundColor: tokens.card, alignItems: "center", justifyContent: "center", marginBottom: 20 }}>
        <Ionicons name={c.icon} size={32} color={tokens.primary} />
      </View>
      <Text style={[typography.cardTitle, { color: tokens.textPrimary, marginBottom: 6, textAlign: "center" }]}>{c.title}</Text>
      <Text style={[typography.secondaryBody, { color: tokens.textSecondary, textAlign: "center", marginBottom: 20 }]}>{c.body}</Text>
      {c.action ? (
        <TouchableOpacity activeOpacity={0.8} onPress={c.action.onPress} style={{ borderRadius: 9999, paddingHorizontal: 24, paddingVertical: 12, backgroundColor: tokens.primary }}>
          <Text style={[typography.button, { color: tokens.onPrimary }]}>{c.action.label}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

export function ActivityScreen({ navigation, route }: TabScreenProps<"Activity">) {
  const { tokens } = useTheme();
  const now = new Date();

  const [category, setCategory] = useState<StatementCategoryKey>(route.params?.initialFilter ?? "all");
  const [status, setStatus] = useState<StatementStatusKey>("all");
  const [pages, setPages] = useState<MonthPage[]>([]);
  const [cursor, setCursor] = useState({ month: now.getMonth() + 1, year: now.getFullYear() });
  const [accountCreatedAt, setAccountCreatedAt] = useState<string | null>(null);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reachedEnd, setReachedEnd] = useState(false);
  const [emptyReason, setEmptyReason] = useState<EmptyReason>(null);
  const requestId = useRef(0);

  const fetchMonth = useCallback(async (month: number, year: number, cat: StatementCategoryKey, stat: StatementStatusKey) => {
    const params = new URLSearchParams({ month: String(month), year: String(year) });
    if (cat !== "all") params.set("category", cat);
    if (stat !== "all") params.set("status", stat);
    return apiRequest<{ success: boolean; summary: MonthSummary; currentBalance?: CurrentBalance; entries: StatementEntry[]; accountCreatedAt: string | null }>(
      `/wallet/statement?${params.toString()}`
    );
  }, []);

  const reload = useCallback(async (cat: StatementCategoryKey, stat: StatementStatusKey) => {
    const myRequest = ++requestId.current;
    setLoadingInitial(true);
    setEmptyReason(null);
    setReachedEnd(false);
    const startMonth = now.getMonth() + 1;
    const startYear = now.getFullYear();
    try {
      const result = await fetchMonth(startMonth, startYear, cat, stat);
      if (myRequest !== requestId.current) return;
      setAccountCreatedAt(result.accountCreatedAt);
      setPages([{ key: `${startYear}-${startMonth}`, month: startMonth, year: startYear, summary: result.summary, currentBalance: result.currentBalance, entries: result.entries }]);
      setCursor({ month: startMonth, year: startYear });

      const createdDate = result.accountCreatedAt ? new Date(result.accountCreatedAt) : null;
      const atBoundary = !!createdDate && createdDate.getFullYear() === startYear && createdDate.getMonth() + 1 === startMonth;
      if (atBoundary) setReachedEnd(true);

      if (result.entries.length === 0) {
        if (atBoundary) {
          setEmptyReason(cat === "all" && stat === "all" ? "none-ever" : "no-results");
        }
      }
    } catch (err) {
      if (myRequest !== requestId.current) return;
      if (err instanceof ApiError) setEmptyReason(err.status >= 500 ? "server" : "no-results");
      else setEmptyReason("network");
      setPages([]);
    } finally {
      if (myRequest === requestId.current) setLoadingInitial(false);
    }
  }, [fetchMonth, now]);

  useEffect(() => {
    reload(category, status);
  }, [category, status, reload]);

  useEffect(() => {
    if (route.params?.initialFilter) setCategory(route.params.initialFilter);
  }, [route.params?.initialFilter]);

  const loadMore = useCallback(async () => {
    if (loadingMore || loadingInitial || reachedEnd) return;
    setLoadingMore(true);
    try {
      let { month, year } = cursor;
      let monthsWalked = 0;
      let appended = false;

      while (!appended && monthsWalked < 6) {
        month -= 1;
        if (month < 1) { month = 12; year -= 1; }
        monthsWalked += 1;

        const result = await fetchMonth(month, year, category, status);
        const createdDate = accountCreatedAt ? new Date(accountCreatedAt) : null;
        const atBoundary = !!createdDate && (year < createdDate.getFullYear() || (year === createdDate.getFullYear() && month <= createdDate.getMonth() + 1));
        const beyondCap = monthsWalked + pages.length > MAX_MONTHS_BACK;

        setPages((prev) => [...prev, { key: `${year}-${month}`, month, year, summary: result.summary, entries: result.entries }]);
        setCursor({ month, year });
        appended = true;

        if (atBoundary || beyondCap) {
          setReachedEnd(true);
          break;
        }
      }
    } catch {
      // silent — infinite scroll failures shouldn't blow away what's already loaded
    } finally {
      setLoadingMore(false);
    }
  }, [cursor, category, status, accountCreatedAt, pages.length, fetchMonth, loadingMore, loadingInitial, reachedEnd]);

  const sections = pages.map((p) => ({
    title: `${MONTH_NAMES[p.month - 1]} ${p.year}`,
    summary: p.summary,
    currentBalance: p.currentBalance,
    data: p.entries,
  }));

  const clearFilters = () => { setCategory("all"); setStatus("all"); };

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="flex-row items-center justify-between px-5 pt-4 pb-4" style={{ backgroundColor: tokens.surface, borderBottomWidth: 1, borderBottomColor: tokens.border }}>
        <Text style={[typography.screenTitle, { color: tokens.primaryDark }]}>Transaction History</Text>
        <TouchableOpacity activeOpacity={0.7} onPress={() => navigation.navigate("DownloadStatement")} hitSlop={8}>
          <Text style={[typography.button, { color: tokens.primary }]}>Download</Text>
        </TouchableOpacity>
      </View>

      <View className="flex-row px-5 pt-4 pb-3" style={{ gap: 10 }}>
        <FilterDropdown label="Category" options={CATEGORY_FILTERS} value={category} onChange={setCategory} tokens={tokens} />
        <FilterDropdown label="Status" options={STATUS_FILTERS} value={status} onChange={setStatus} tokens={tokens} />
      </View>

      {loadingInitial ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={tokens.primary} />
        </View>
      ) : emptyReason ? (
        <EmptyState reason={emptyReason} onRetry={() => reload(category, status)} onClearFilters={clearFilters} tokens={tokens} />
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <EntryRow item={item} onPress={() => navigation.navigate("TransactionDetails", buildDetailsParams(item))} tokens={tokens} />
          )}
          renderSectionHeader={({ section }) => (
            <View className="px-5 pt-5 pb-3" style={{ backgroundColor: tokens.background }}>
              <Text style={[typography.cardTitle, { color: tokens.textPrimary, marginBottom: 10 }]}>{section.title}</Text>
              <View className="flex-row" style={{ gap: 10 }}>
                <View className="flex-1 rounded-2xl p-3" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}>
                  <Text style={[typography.caption, { color: tokens.primaryDark, marginBottom: 2 }]}>Money In</Text>
                  <Text style={[typography.cardTitle, { fontSize: 14, color: tokens.primaryDark }]}>+{formatNaira(section.summary.totalIn)}</Text>
                </View>
                <View className="flex-1 rounded-2xl p-3" style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border }}>
                  <Text style={[typography.caption, { color: tokens.textSecondary, marginBottom: 2 }]}>Money Out</Text>
                  <Text style={[typography.cardTitle, { fontSize: 14, color: tokens.textPrimary }]}>-{formatNaira(section.summary.totalOut)}</Text>
                </View>
                <View className="flex-1 rounded-2xl p-3" style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border }}>
                  <Text style={[typography.caption, { color: tokens.textSecondary, marginBottom: 2 }]}>Total</Text>
                  <Text style={[typography.cardTitle, { fontSize: 14, color: tokens.textPrimary }]}>{section.summary.count}</Text>
                </View>
              </View>
              {section.summary.openingBalance != null && section.summary.closingBalance != null ? (
                <Text style={[typography.caption, { color: tokens.textSecondary, marginTop: 8 }]}>
                  Opening balance {formatNaira(section.summary.openingBalance)} · Closing balance {formatNaira(section.summary.closingBalance)}
                </Text>
              ) : null}
              {section.currentBalance ? (
                <Text style={[typography.caption, { color: tokens.textSecondary, marginTop: 2 }]}>
                  Balance now {formatNaira(section.currentBalance.amount)} (as of {new Date(section.currentBalance.asOf).toLocaleTimeString("en-NG", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" })} WAT)
                </Text>
              ) : null}
            </View>
          )}
          renderSectionFooter={({ section }) =>
            section.data.length === 0 ? (
              <View className="px-5 pb-2">
                <Text style={[typography.caption, { color: tokens.textSecondary, fontStyle: "italic" }]}>No transactions this month</Text>
              </View>
            ) : null
          }
          ItemSeparatorComponent={() => <View className="h-px mx-5" style={{ backgroundColor: tokens.border }} />}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 40 }}
          onEndReachedThreshold={0.4}
          onEndReached={loadMore}
          ListFooterComponent={
            loadingMore ? (
              <View className="py-6 items-center"><ActivityIndicator color={tokens.primary} /></View>
            ) : reachedEnd ? (
              <View className="py-6 items-center">
                <Text style={[typography.caption, { color: tokens.textSecondary }]}>You've reached the beginning of your account</Text>
              </View>
            ) : undefined
          }
        />
      )}
    </SafeAreaView>
  );
}
